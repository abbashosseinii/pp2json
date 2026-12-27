import type { CheckIssue, UnitStatus } from '../types';

export interface ValidationOutcome {
  status: Extract<UnitStatus, 'ready' | 'ready_with_warnings' | 'failed'>;
  formattedJson: string | null;
  checks: CheckIssue[];
  problems: string[];
  errorMessage: string | null;
  finishReason: string | null;
}

const NORMAL_FINISH_REASONS = new Set([
  'STOP',
  'END_TURN',
  'COMPLETED',
  'FINISH_REASON_STOP',
  'FINISH_REASON_UNSPECIFIED',
]);

export function formatFinishReasonPersian(reason: string): string {
  const upper = reason.toUpperCase();
  if (upper.includes('MAX_TOKENS') || upper.includes('INCOMPLETE') || upper.includes('LENGTH')) {
    return `پاسخ پیش از پایان کامل قطع شد (${reason}).`;
  }
  if (upper.includes('SAFETY')) {
    return `پاسخ به دلیل محدودیت ایمنی مسدود شد (${reason}).`;
  }
  if (upper.includes('RECITATION')) {
    return `پاسخ به دلیل احتمال بازتولید متن دارای حق نشر مسدود شد (${reason}).`;
  }
  if (upper.includes('PROHIBITED') || upper.includes('BLOCKLIST') || upper.includes('BLOCK')) {
    return `پاسخ توسط فیلترهای محتوا مسدود شد (${reason}).`;
  }
  if (upper.includes('BUDGET_EXCEEDED')) {
    return `سقف مصرف توکن/بودجه مدل به پایان رسید (${reason}).`;
  }
  if (upper.includes('REQUIRES_ACTION')) {
    return `مدل برای ادامه نیازمند اقدام اضافی است (${reason}).`;
  }
  if (upper.includes('FAILED')) {
    return `پردازش در سمت سرور Gemini با خطا متوقف شد (${reason}).`;
  }
  if (upper.includes('CANCEL')) {
    return `پردازش لغو شد (${reason}).`;
  }
  return `پاسخ با وضعیت غیرعادی پایان یافت (${reason}).`;
}

export function isAbnormalFinishReason(reason: string | null | undefined): boolean {
  if (!reason) return false;
  const trimmed = reason.trim();
  if (!trimmed) return false;
  return !NORMAL_FINISH_REASONS.has(trimmed.toUpperCase());
}

/**
 * Strips matching outer markdown code fences (```json ... ``` or ``` ... ```).
 * Never repairs, completes, or alters JSON content.
 */
export function stripMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json|JSON)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/);
  if (match) {
    return match[1].trim();
  }
  return trimmed;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractStrings(value: unknown): string[] {
  if (typeof value === 'string') {
    const t = value.trim();
    return t.length > 0 ? [t] : [];
  }
  if (Array.isArray(value)) {
    const result: string[] = [];
    for (const item of value) {
      result.push(...extractStrings(item));
    }
    return result;
  }
  return [];
}

function collectExercises(root: Record<string, unknown>): Array<Record<string, unknown>> {
  const result: Array<Record<string, unknown>> = [];

  if (Array.isArray(root.exercises)) {
    for (const ex of root.exercises) {
      if (isPlainObject(ex)) result.push(ex);
    }
  } else if (Array.isArray(root.sections)) {
    for (const sec of root.sections) {
      if (isPlainObject(sec) && Array.isArray(sec.exercises)) {
        for (const ex of sec.exercises) {
          if (isPlainObject(ex)) result.push(ex);
        }
      }
    }
  }

  return result;
}

function getExerciseLabel(ex: Record<string, unknown>, idx: number): string {
  const id = ex.id ?? ex.number ?? ex.num;
  const title = typeof ex.title === 'string' && ex.title.trim() ? ex.title.trim() : '';
  if (id !== undefined && id !== null && String(id).trim() !== '') {
    return title ? `تمرین ${String(id)} (${title})` : `تمرین ${String(id)}`;
  }
  if (title) return `تمرین ${idx + 1} (${title})`;
  return `تمرین ${idx + 1}`;
}

function extractItemNumber(item: Record<string, unknown>): number | null {
  for (const key of ['num', 'number', 'n', 'id']) {
    if (!(key in item)) continue;
    const val = item[key];
    if (typeof val === 'number' && Number.isInteger(val)) {
      return val;
    }
    if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
      return parseInt(val.trim(), 10);
    }
  }
  return null;
}

function isExampleItem(item: Record<string, unknown>, itemNum: number | null): boolean {
  if (item.is_example === true || item.example === true || item.isExample === true) {
    return true;
  }
  if (itemNum === 0) return true;
  return false;
}

function isAnswersEmpty(val: unknown): boolean {
  if (val === null || val === undefined) return true;
  if (typeof val === 'string') return val.trim().length === 0;
  if (Array.isArray(val)) {
    if (val.length === 0) return true;
    return val.every((entry) => isAnswersEmpty(entry));
  }
  return false;
}

const SKIPPED_EMPTY_ANSWER_TYPES = new Set(['open', 'write', 'speak']);

export function validateUnitOutput(
  rawText: string,
  unitNum: number,
  unitPart: string,
  finishReason: string | null = null
): ValidationOutcome {
  const checks: CheckIssue[] = [];
  const problems: string[] = [];

  if (!rawText || rawText.trim().length === 0) {
    const reasonText = finishReason ? formatFinishReasonPersian(finishReason) : 'پاسخی از مدل دریافت نشد.';
    return {
      status: 'failed',
      formattedJson: null,
      checks: [
        {
          checkNumber: 1,
          title: 'ساختار JSON',
          message: `خروجی خالی است. ${reasonText}`,
          severity: 'error',
        },
      ],
      problems: [],
      errorMessage: reasonText,
      finishReason,
    };
  }

  // Never treat truncated, blocked, or abnormal finishes as valid finished files
  if (isAbnormalFinishReason(finishReason)) {
    const reasonMsg = formatFinishReasonPersian(finishReason!);
    return {
      status: 'failed',
      formattedJson: null,
      checks: [
        {
          checkNumber: 1,
          title: 'پایان غیرعادی پاسخ',
          message: `${reasonMsg} متن خام برای بررسی حفظ شده است.`,
          severity: 'error',
        },
      ],
      problems: [],
      errorMessage: reasonMsg,
      finishReason,
    };
  }

  // Check 1: Parses as one JSON object (after stripping markdown fences if present)
  const stripped = stripMarkdownFences(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch (err) {
    const parseErr = err instanceof Error ? err.message : String(err);
    return {
      status: 'failed',
      formattedJson: null,
      checks: [
        {
          checkNumber: 1,
          title: 'تجزیه JSON',
          message: `متن خروجی به عنوان یک JSON معتبر قابل تجزیه نیست: ${parseErr}`,
          severity: 'error',
        },
      ],
      problems: [],
      errorMessage: 'خروجی JSON معتبر نیست.',
      finishReason,
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      status: 'failed',
      formattedJson: null,
      checks: [
        {
          checkNumber: 1,
          title: 'تجزیه JSON',
          message: 'خروجی باید دقیقاً یک آبجکت JSON (شروع با { و پایان با }) باشد.',
          severity: 'error',
        },
      ],
      problems: [],
      errorMessage: 'ریشه JSON باید یک آبجکت باشد.',
      finishReason,
    };
  }

  // Format with 2-space indent; JSON.stringify preserves UTF-8 Persian characters unescaped.
  const formattedJson = JSON.stringify(parsed, null, 2);

  // Check 2: "unit" equals the number in ID; if ID has a letter, "part" equals that letter.
  if ('unit' in parsed && parsed.unit !== undefined) {
    const rawUnit = parsed.unit;
    const numericUnit =
      typeof rawUnit === 'number'
        ? rawUnit
        : typeof rawUnit === 'string' && /^\d+$/.test(rawUnit.trim())
        ? parseInt(rawUnit.trim(), 10)
        : NaN;

    if (!Number.isFinite(numericUnit) || numericUnit !== unitNum) {
      checks.push({
        checkNumber: 2,
        title: 'مطابقت شماره واحد (unit)',
        message: `مقدار فیلد "unit" برابر ${JSON.stringify(rawUnit)} است اما باید ${unitNum} باشد.`,
        severity: 'warning',
      });
    }
  }

  if (unitPart.length > 0 && 'part' in parsed && parsed.part !== undefined) {
    const rawPart = String(parsed.part ?? '').trim().toLowerCase();
    if (rawPart !== unitPart.toLowerCase()) {
      checks.push({
        checkNumber: 2,
        title: 'مطابقت بخش (part)',
        message: `مقدار فیلد "part" برابر ${JSON.stringify(parsed.part)} است اما باید "${unitPart}" باشد.`,
        severity: 'warning',
      });
    }
  }

  // Collect exercises for Checks 3, 4, 5
  const exercises = collectExercises(parsed);
  if (exercises.length > 0) {
    const numberingIssues: string[] = [];
    const emptyAnswerIssues: string[] = [];
    const wrongOverlapIssues: string[] = [];

    exercises.forEach((ex, exIdx) => {
      if (!Array.isArray(ex.items) || ex.items.length === 0) return;
      const exLabel = getExerciseLabel(ex, exIdx);
      const exType = typeof ex.type === 'string' ? ex.type.trim().toLowerCase() : '';

      const itemNumbers: number[] = [];
      let allItemsHaveNum = true;

      ex.items.forEach((rawItem, itemIdx) => {
        if (!isPlainObject(rawItem)) {
          allItemsHaveNum = false;
          return;
        }

        const itemNum = extractItemNumber(rawItem);
        if (itemNum === null) {
          allItemsHaveNum = false;
        } else {
          itemNumbers.push(itemNum);
        }

        const itemLabel = itemNum !== null ? `آیتم ${itemNum}` : `آیتم ردیف ${itemIdx + 1}`;
        const example = isExampleItem(rawItem, itemNum);
        const itemType =
          typeof rawItem.type === 'string' && rawItem.type.trim()
            ? rawItem.type.trim().toLowerCase()
            : exType;

        // Check 4: non-example, not open/write/speak, empty "answers"
        if (
          'answers' in rawItem &&
          !example &&
          !SKIPPED_EMPTY_ANSWER_TYPES.has(itemType) &&
          isAnswersEmpty(rawItem.answers)
        ) {
          emptyAnswerIssues.push(
            `${exLabel} - ${itemLabel}${itemType ? ` (نوع: ${itemType})` : ''}`
          );
        }

        // Check 5: No string in "wrong" also appears in "answers" or "also" (ignore case)
        if ('wrong' in rawItem && ('answers' in rawItem || 'also' in rawItem)) {
          const wrongList = extractStrings(rawItem.wrong);
          const acceptedSet = new Set<string>();
          for (const a of extractStrings(rawItem.answers)) {
            acceptedSet.add(a.toLowerCase());
          }
          for (const a of extractStrings(rawItem.also)) {
            acceptedSet.add(a.toLowerCase());
          }

          const duplicates = new Set<string>();
          for (const w of wrongList) {
            if (acceptedSet.has(w.toLowerCase())) {
              duplicates.add(w);
            }
          }
          if (duplicates.size > 0) {
            wrongOverlapIssues.push(
              `${exLabel} - ${itemLabel}: هم‌پوشانی در ${Array.from(duplicates)
                .map((d) => `"${d}"`)
                .join('، ')}`
            );
          }
        }
      });

      // Check 3: sequential item numbering with no gap or repeat (solved example may be 0)
      if (allItemsHaveNum && itemNumbers.length > 0) {
        const problemsInSeq: string[] = [];
        const seen = new Set<number>();
        const repeats: number[] = [];

        for (const n of itemNumbers) {
          if (seen.has(n)) repeats.push(n);
          seen.add(n);
        }

        if (itemNumbers[0] !== 0 && itemNumbers[0] !== 1) {
          problemsInSeq.push(`شروع از ${itemNumbers[0]} (به‌جای 0 یا 1)`);
        }

        for (let i = 1; i < itemNumbers.length; i++) {
          const prev = itemNumbers[i - 1];
          const curr = itemNumbers[i];
          if (curr === prev) continue; // reported as repeat
          if (curr !== prev + 1 && !seen.has(curr)) {
            // checked below as gap/order issue
          }
          if (curr > prev + 1) {
            problemsInSeq.push(`پرش از ${prev} به ${curr}`);
          } else if (curr < prev) {
            problemsInSeq.push(`به‌هم‌ریختگی ترتیب از ${prev} به ${curr}`);
          }
        }

        if (repeats.length > 0) {
          const uniq = Array.from(new Set(repeats));
          problemsInSeq.push(`تکرار شماره ${uniq.join('، ')}`);
        }

        if (problemsInSeq.length > 0) {
          numberingIssues.push(
            `${exLabel}: [${itemNumbers.join(', ')}] — ${problemsInSeq.join('؛ ')}`
          );
        }
      }
    });

    if (numberingIssues.length > 0) {
      checks.push({
        checkNumber: 3,
        title: 'ترتیب شماره‌گذاری آیتم‌ها',
        message: 'در شماره‌گذاری آیتم‌های برخی تمرین‌ها پرش، تکرار یا بی‌نظمی دیده شد:',
        details: numberingIssues,
        severity: 'warning',
      });
    }

    if (emptyAnswerIssues.length > 0) {
      checks.push({
        checkNumber: 4,
        title: 'پاسخ‌های خالی',
        message: 'آیتم‌های زیر مثال نیستند، نوع آن‌ها open/write/speak نیست، اما فیلد "answers" خالی است:',
        details: emptyAnswerIssues,
        severity: 'warning',
      });
    }

    if (wrongOverlapIssues.length > 0) {
      checks.push({
        checkNumber: 5,
        title: 'هم‌پوشانی گزینه‌های غلط با پاسخ صحیح',
        message: 'مقادیر زیر هم در "wrong" و هم در "answers" یا "also" آمده‌اند:',
        details: wrongOverlapIssues,
        severity: 'warning',
      });
    }
  }

  // Check 6: In every entry of "cards", "answer" appears letter for letter in "example_en"
  if ('cards' in parsed && Array.isArray(parsed.cards)) {
    const cardIssues: string[] = [];
    parsed.cards.forEach((card, idx) => {
      if (!isPlainObject(card)) return;
      if (typeof card.answer !== 'string' || typeof card.example_en !== 'string') return;
      const answer = card.answer;
      const exampleEn = card.example_en;
      if (answer.length === 0 || !exampleEn.includes(answer)) {
        cardIssues.push(
          `کارت ${idx + 1}: "${answer}" دقیقاً (حرف‌به‌حرف) داخل "${exampleEn}" پیدا نشد.`
        );
      }
    });
    if (cardIssues.length > 0) {
      checks.push({
        checkNumber: 6,
        title: 'مطابقت answer در example_en کارت‌ها',
        message: 'در برخی کارت‌ها، مقدار "answer" عیناً در "example_en" وجود ندارد:',
        details: cardIssues,
        severity: 'warning',
      });
    }
  }

  // Check 7: Show everything in the "problems" array
  if ('problems' in parsed && Array.isArray(parsed.problems) && parsed.problems.length > 0) {
    for (const entry of parsed.problems) {
      if (typeof entry === 'string') {
        problems.push(entry);
      } else {
        try {
          problems.push(JSON.stringify(entry));
        } catch {
          problems.push(String(entry));
        }
      }
    }
  }

  const hasWarnings = checks.length > 0 || problems.length > 0;
  return {
    status: hasWarnings ? 'ready_with_warnings' : 'ready',
    formattedJson,
    checks,
    problems,
    errorMessage: null,
    finishReason,
  };
}

/**
 * Builds the follow-up message sent after the untouched prompt + PDF when the user
 * chooses "run again with these errors".
 */
export function buildErrorCorrectionPrompt(
  checks: CheckIssue[],
  problems: string[],
  errorMessage: string | null
): string {
  const lines: string[] = [
    'The previous JSON output failed the following validation checks:',
  ];

  if (errorMessage) {
    lines.push(`- Error: ${errorMessage}`);
  }

  for (const check of checks) {
    lines.push(`- [Check ${check.checkNumber}] ${check.title}: ${check.message}`);
    if (check.details && check.details.length > 0) {
      for (const detail of check.details) {
        lines.push(`  * ${detail}`);
      }
    }
  }

  if (problems.length > 0) {
    lines.push('- Reported entries in "problems":');
    for (const prob of problems) {
      lines.push(`  * ${prob}`);
    }
  }

  lines.push('');
  lines.push(
    'Please fix all of the issues listed above and return the complete, corrected JSON object only.'
  );

  return lines.join('\n');
}

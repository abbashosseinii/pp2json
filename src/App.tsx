import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  FileArchive,
  FileCode2,
  Loader2,
  Moon,
  Play,
  RefreshCw,
  Square,
  Sun,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  MODEL_OPTIONS,
  type ModelId,
  type PersistedUnitResult,
  type UnitRecord,
  type UnpairedFiles,
} from './types';
import { DropZone } from './components/DropZone';
import { InspectorModal } from './components/InspectorModal';
import { compareUnitIds, pairFiles } from './lib/pairing';
import {
  buildErrorCorrectionPrompt,
  formatFinishReasonPersian,
  validateUnitOutput,
} from './lib/validator';
import { clearAllResults, loadAllResults, saveResult } from './lib/db';
import { copyToClipboard, downloadReadyZip, downloadSingleJson } from './lib/export';
import { formatElapsed, formatNumber } from './lib/format';

function toPersistedRecord(unit: UnitRecord): PersistedUnitResult | null {
  if (unit.status === 'running' || unit.status === 'waiting') return null;
  return {
    id: unit.id,
    num: unit.num,
    part: unit.part,
    status: unit.status,
    promptFileName: unit.promptFile?.name,
    pdfFileName: unit.pdfFile?.name,
    jsonFileName: unit.existingJsonFile?.name,
    rawText: unit.rawText,
    formattedJson: unit.formattedJson,
    finishReason: unit.finishReason,
    errorMessage: unit.errorMessage,
    checks: unit.checks,
    problems: unit.problems,
    modelUsed: unit.modelUsed,
    charCount: unit.charCount,
    elapsedMs: unit.elapsedMs,
    updatedAt: unit.updatedAt ?? Date.now(),
    fromExistingFile: unit.fromExistingFile,
  };
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );
  const [model, setModel] = useState<ModelId>('gemini-helium');
  const [units, setUnits] = useState<UnitRecord[]>([]);
  const [unpaired, setUnpaired] = useState<UnpairedFiles>({
    promptsWithoutPdf: [],
    pdfsWithoutPrompt: [],
  });
  const [hydrated, setHydrated] = useState(false);
  const [activeUnitId, setActiveUnitId] = useState<string | null>(null);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(null);
  const [inspectUnitId, setInspectUnitId] = useState<string | null>(null);
  const [copiedUnitId, setCopiedUnitId] = useState<string | null>(null);
  const [includeWarningsInZip, setIncludeWarningsInZip] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const stopRequestedRef = useRef(false);
  const isRunningRef = useRef(false);
  const batchDelayTimerRef = useRef<number | null>(null);
  const unitsRef = useRef<UnitRecord[]>([]);
  unitsRef.current = units;

  const noticeTimerRef = useRef<number | null>(null);
  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 3200);
  }, []);

  // Theme sync
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      try {
        localStorage.setItem('theme', 'dark');
      } catch {}
    } else {
      root.classList.remove('dark');
      try {
        localStorage.setItem('theme', 'light');
      } catch {}
    }
  }, [darkMode]);

  // Restore saved results from IndexedDB on load
  useEffect(() => {
    let active = true;
    loadAllResults()
      .then((saved) => {
        if (!active) return;
        if (saved.length > 0) {
          const restored: UnitRecord[] = saved
            .map((rec): UnitRecord => ({
              id: rec.id,
              num: rec.num,
              part: rec.part,
              promptFile: null,
              pdfFile: null,
              existingJsonFile: null,
              status: rec.status,
              includeWhenDone: false,
              rawText: rec.rawText,
              formattedJson: rec.formattedJson,
              finishReason: rec.finishReason,
              errorMessage: rec.errorMessage,
              checks: rec.checks ?? [],
              problems: rec.problems ?? [],
              modelUsed: rec.modelUsed,
              charCount: rec.charCount,
              elapsedMs: rec.elapsedMs,
              isThinking: false,
              retryNote: null,
              retryDetail: null,
              updatedAt: rec.updatedAt,
              fromExistingFile: rec.fromExistingFile,
            }))
            .sort(compareUnitIds);
          setUnits(restored);
        }
      })
      .finally(() => {
        if (active) setHydrated(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Handle selected / dropped files
  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      const { units: paired, unpaired: nextUnpaired } = pairFiles(files);
      setUnpaired(nextUnpaired);

      if (paired.length === 0) {
        showNotice('هیچ جفت فایل معتبری (prompt<ID>.txt و unit<ID>.pdf) پیدا نشد.');
        return;
      }

      // Pre-read existing unit<ID>.json texts if present so users can view them
      const existingJsonTexts = new Map<string, string>();
      await Promise.all(
        paired.map(async (item) => {
          if (item.existingJsonFile) {
            try {
              const txt = await item.existingJsonFile.text();
              existingJsonTexts.set(item.id, txt);
            } catch {
              // ignore unreadable existing json
            }
          }
        })
      );

      setUnits((prev) => {
        const map = new Map<string, UnitRecord>();
        for (const u of prev) {
          map.set(u.id, u);
        }

        for (const p of paired) {
          const existing = map.get(p.id);
          const jsonText = existingJsonTexts.get(p.id);

          if (existing) {
            // Preserve previous generated/saved result, attach the newly selected source files
            map.set(p.id, {
              ...existing,
              promptFile: p.promptFile,
              pdfFile: p.pdfFile,
              existingJsonFile: p.existingJsonFile ?? existing.existingJsonFile,
            });
          } else if (p.existingJsonFile) {
            let formatted: string | null = jsonText ?? null;
            if (jsonText) {
              try {
                formatted = JSON.stringify(JSON.parse(jsonText), null, 2);
              } catch {
                formatted = jsonText;
              }
            }
            map.set(p.id, {
              id: p.id,
              num: p.num,
              part: p.part,
              promptFile: p.promptFile,
              pdfFile: p.pdfFile,
              existingJsonFile: p.existingJsonFile,
              status: 'already_done',
              includeWhenDone: false,
              rawText: jsonText ?? '',
              formattedJson: formatted,
              finishReason: null,
              errorMessage: null,
              checks: [],
              problems: [],
              modelUsed: null,
              charCount: jsonText ? jsonText.length : 0,
              elapsedMs: 0,
              isThinking: false,
              retryNote: null,
              retryDetail: null,
              updatedAt: Date.now(),
              fromExistingFile: true,
            });
          } else {
            map.set(p.id, {
              id: p.id,
              num: p.num,
              part: p.part,
              promptFile: p.promptFile,
              pdfFile: p.pdfFile,
              existingJsonFile: null,
              status: 'waiting',
              includeWhenDone: false,
              rawText: '',
              formattedJson: null,
              finishReason: null,
              errorMessage: null,
              checks: [],
              problems: [],
              modelUsed: null,
              charCount: 0,
              elapsedMs: 0,
              isThinking: false,
              retryNote: null,
              retryDetail: null,
              updatedAt: null,
              fromExistingFile: false,
            });
          }
        }

        return Array.from(map.values()).sort(compareUnitIds);
      });

      showNotice(`${paired.length} واحد شناسایی شد.`);
    },
    [showNotice]
  );

  // Core runner for a single unit via SSE streaming
  const runUnit = useCallback(
    async (
      unitId: string,
      withErrors: boolean
    ): Promise<'ready' | 'ready_with_warnings' | 'failed' | 'aborted'> => {
      const target = unitsRef.current.find((u) => u.id === unitId);
      if (!target || !target.promptFile || !target.pdfFile) {
        showNotice(`برای اجرای واحد ${unitId}، فایل‌های پرامپت و PDF آن را دوباره انتخاب کنید.`);
        return 'failed';
      }

      const promptText = await target.promptFile.text();
      if (stopRequestedRef.current) return 'aborted';

      const errorFeedback = withErrors
        ? buildErrorCorrectionPrompt(target.checks, target.problems, target.errorMessage)
        : '';

      const controller = new AbortController();
      abortControllerRef.current = controller;
      setActiveUnitId(unitId);

      const startedAt = Date.now();
      let accumulatedText = '';
      let finishReason: string | null = null;
      let streamError: string | null = null;

      setUnits((prev) =>
        prev.map((u) =>
          u.id === unitId
            ? {
                ...u,
                status: 'running',
                rawText: '',
                formattedJson: null,
                finishReason: null,
                errorMessage: null,
                checks: [],
                problems: [],
                charCount: 0,
                elapsedMs: 0,
                isThinking: true,
                retryNote: null,
                retryDetail: null,
                modelUsed: model,
                fromExistingFile: false,
              }
            : u
        )
      );

      // Live elapsed timer
      const timerId = window.setInterval(() => {
        setUnits((prev) =>
          prev.map((u) =>
            u.id === unitId && u.status === 'running'
              ? { ...u, elapsedMs: Date.now() - startedAt }
              : u
          )
        );
      }, 250);

      try {
        const formData = new FormData();
        formData.append('pdf', target.pdfFile, target.pdfFile.name);
        formData.append('promptText', promptText);
        formData.append('model', model);
        if (errorFeedback) {
          formData.append('errorFeedback', errorFeedback);
        }

        const response = await fetch('/api/generate', {
          method: 'POST',
          body: formData,
          signal: controller.signal,
        });

        if (!response.ok) {
          let errText = `خطای سرور (${response.status})`;
          try {
            const errJson = (await response.json()) as { error?: string };
            if (errJson?.error) errText = errJson.error;
          } catch {
            // ignore json parse failure
          }
          throw new Error(errText);
        }

        const reader = response.body?.getReader();
        if (!reader) {
          throw new Error('امکان خواندن جریان پاسخ از سرور وجود ندارد.');
        }

        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let lastUiFlush = 0;
        const streamMeta: {
          receivedDone: boolean;
          eventCount: number | null;
          doneStatus: string | null;
          doneUsage: Record<string, number> | null;
        } = {
          receivedDone: false,
          eventCount: null,
          doneStatus: null,
          doneUsage: null,
        };

        const processEventBlock = (rawEvent: string) => {
          const lines = rawEvent.split(/\r?\n/);
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const jsonPayload = line.slice(5).trim();
            if (!jsonPayload) continue;

            let event: Record<string, unknown>;
            try {
              event = JSON.parse(jsonPayload) as Record<string, unknown>;
            } catch {
              continue;
            }

            const type = event.type;
            if (type === 'delta' && typeof event.text === 'string') {
              accumulatedText += event.text;
              const now = Date.now();
              if (now - lastUiFlush > 80) {
                lastUiFlush = now;
                const len = accumulatedText.length;
                setUnits((prev) =>
                  prev.map((u) =>
                    u.id === unitId
                      ? {
                          ...u,
                          isThinking: false,
                          retryNote: null,
                          retryDetail: null,
                          charCount: len,
                          elapsedMs: now - startedAt,
                        }
                      : u
                  )
                );
              }
            } else if (type === 'ping') {
              // Keepalive frame from server; no UI change needed
              return;
            } else if (type === 'thinking') {
              setUnits((prev) =>
                prev.map((u) =>
                  u.id === unitId
                    ? { ...u, isThinking: true, retryNote: null, retryDetail: null }
                    : u
                )
              );
            } else if (type === 'retry') {
              const attempt = Number(event.attempt ?? 1);
              const maxRetries = Number(event.maxRetries ?? 3);
              const delaySecs = Math.max(1, Math.round(Number(event.delayMs ?? 2000) / 1000));
              const retryMsg =
                typeof event.message === 'string' && event.message.trim()
                  ? event.message.trim()
                  : null;
              setUnits((prev) =>
                prev.map((u) =>
                  u.id === unitId
                    ? {
                        ...u,
                        retryNote: `تلاش مجدد ${attempt} از ${maxRetries} (صبر ${delaySecs} ثانیه)...`,
                        retryDetail: retryMsg,
                      }
                    : u
                )
              );
            } else if (type === 'done') {
              streamMeta.receivedDone = true;
              if (typeof event.status === 'string' && event.status.trim()) {
                streamMeta.doneStatus = event.status.trim();
              }
              if (typeof event.finishReason === 'string' && event.finishReason.trim()) {
                finishReason = event.finishReason.trim();
              }
              if (typeof event.eventCount === 'number') {
                streamMeta.eventCount = event.eventCount;
              }
              if (event.usage && typeof event.usage === 'object') {
                streamMeta.doneUsage = event.usage as Record<string, number>;
              }
            } else if (type === 'error') {
              streamMeta.receivedDone = true;
              if (typeof event.finishReason === 'string' && event.finishReason.trim()) {
                finishReason = event.finishReason.trim();
              }
              streamError =
                typeof event.message === 'string'
                  ? event.message
                  : 'خطا در دریافت پاسخ از Gemini API.';
            }
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const events = buffer.split(/\r?\n\r?\n/);
          buffer = events.pop() ?? '';

          for (const rawEvent of events) {
            if (rawEvent.trim()) processEventBlock(rawEvent);
          }
        }

        // Flush any remaining buffered bytes/events after stream closes
        buffer += decoder.decode();
        if (buffer.trim()) {
          const tailEvents = buffer.split(/\r?\n\r?\n/);
          for (const rawEvent of tailEvents) {
            if (rawEvent.trim()) processEventBlock(rawEvent);
          }
        }

        const totalElapsed = Date.now() - startedAt;

        if (!streamMeta.receivedDone && !streamError) {
          streamError =
            accumulatedText.length > 0
              ? 'اتصال استریم پیش از دریافت پایان پاسخ قطع شد. متن ناقص دریافتی برای بررسی حفظ شده است.'
              : 'اتصال به سرور پیش از دریافت پاسخ قطع شد (ممکن است زمان پردازش PDF طولانی شده باشد). دوباره تلاش کنید.';
        }

        if (streamError) {
          const reasonMsg = finishReason
            ? formatFinishReasonPersian(finishReason)
            : streamError;
          setUnits((prev) => {
            const next = prev.map((u): UnitRecord =>
              u.id === unitId
                ? {
                    ...u,
                    status: 'failed',
                    rawText: accumulatedText,
                    formattedJson: null,
                    finishReason,
                    errorMessage: reasonMsg,
                    checks: [],
                    problems: [],
                    charCount: accumulatedText.length,
                    elapsedMs: totalElapsed,
                    isThinking: false,
                    retryNote: null,
                    retryDetail: null,
                    updatedAt: Date.now(),
                  }
                : u
            );
            const updated = next.find((u) => u.id === unitId);
            if (updated) {
              const p = toPersistedRecord(updated);
              if (p) void saveResult(p);
            }
            return next;
          });
          return 'failed';
        }

        // Run all 7 validation checks
        const validation = validateUnitOutput(
          accumulatedText,
          target.num,
          target.part,
          finishReason
        );

        let finalErrorMessage = validation.errorMessage;
        if (validation.status === 'failed' && accumulatedText.trim().length === 0) {
          const metaParts: string[] = [];
          if (streamMeta.doneStatus) metaParts.push(`status: ${streamMeta.doneStatus}`);
          if (streamMeta.eventCount !== null) metaParts.push(`events: ${streamMeta.eventCount}`);
          const usage = streamMeta.doneUsage;
          if (usage) {
            const outTok = usage.total_output_tokens ?? usage.output_tokens;
            const thoughtTok = usage.total_thought_tokens ?? usage.thought_tokens;
            if (typeof outTok === 'number') metaParts.push(`output_tokens: ${outTok}`);
            if (typeof thoughtTok === 'number') metaParts.push(`thought_tokens: ${thoughtTok}`);
          }
          if (metaParts.length > 0 && finalErrorMessage) {
            finalErrorMessage = `${finalErrorMessage} (${metaParts.join(' · ')})`;
          }
        }

        setUnits((prev) => {
          const next = prev.map((u): UnitRecord =>
            u.id === unitId
              ? {
                  ...u,
                  status: validation.status,
                  rawText: accumulatedText,
                  formattedJson: validation.formattedJson,
                  finishReason: validation.finishReason,
                  errorMessage: finalErrorMessage,
                  checks: validation.checks,
                  problems: validation.problems,
                  charCount: accumulatedText.length,
                  elapsedMs: totalElapsed,
                  isThinking: false,
                  retryNote: null,
                  retryDetail: null,
                  updatedAt: Date.now(),
                }
              : u
          );
          const updated = next.find((u) => u.id === unitId);
          if (updated) {
            const p = toPersistedRecord(updated);
            if (p) void saveResult(p);
          }
          return next;
        });
        return validation.status;
      } catch (err) {
        const totalElapsed = Date.now() - startedAt;
        const isAbort =
          controller.signal.aborted ||
          (err instanceof Error && err.name === 'AbortError');

        if (isAbort) {
          setUnits((prev) => {
            const next = prev.map((u): UnitRecord => {
              if (u.id !== unitId) return u;
              if (accumulatedText.length === 0) {
                return {
                  ...u,
                  status: 'waiting',
                  rawText: '',
                  formattedJson: null,
                  finishReason: null,
                  errorMessage: null,
                  charCount: 0,
                  elapsedMs: 0,
                  isThinking: false,
                  retryNote: null,
                  retryDetail: null,
                };
              }
              return {
                ...u,
                status: 'failed',
                rawText: accumulatedText,
                formattedJson: null,
                finishReason: 'CANCELLED',
                errorMessage: 'پردازش توسط کاربر متوقف شد. متن دریافتی حفظ شده است.',
                checks: [],
                problems: [],
                charCount: accumulatedText.length,
                elapsedMs: totalElapsed,
                isThinking: false,
                retryNote: null,
                retryDetail: null,
                updatedAt: Date.now(),
              };
            });
            const updated = next.find((u) => u.id === unitId);
            if (updated) {
              const p = toPersistedRecord(updated);
              if (p) void saveResult(p);
            }
            return next;
          });
          return 'aborted';
        }

        const message = err instanceof Error ? err.message : String(err);
        setUnits((prev) => {
          const next = prev.map((u): UnitRecord =>
            u.id === unitId
              ? {
                  ...u,
                  status: 'failed',
                  rawText: accumulatedText,
                  formattedJson: null,
                  finishReason,
                  errorMessage: message,
                  checks: [],
                  problems: [],
                  charCount: accumulatedText.length,
                  elapsedMs: totalElapsed,
                  isThinking: false,
                  retryNote: null,
                  retryDetail: null,
                  updatedAt: Date.now(),
                }
              : u
          );
          const updated = next.find((u) => u.id === unitId);
          if (updated) {
            const p = toPersistedRecord(updated);
            if (p) void saveResult(p);
          }
          return next;
        });
        return 'failed';
      } finally {
        window.clearInterval(timerId);
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        setActiveUnitId((curr) => (curr === unitId ? null : curr));
      }
    },
    [model, showNotice]
  );

  const handleRunSingle = useCallback(
    (unitId: string, withErrors = false) => {
      if (isRunningRef.current || activeUnitId || isBatchRunning) return;
      isRunningRef.current = true;
      stopRequestedRef.current = false;
      void runUnit(unitId, withErrors).finally(() => {
        isRunningRef.current = false;
      });
    },
    [activeUnitId, isBatchRunning, runUnit]
  );

  const waitBetweenUnits = useCallback((ms: number) => {
    return new Promise<void>((resolve) => {
      if (stopRequestedRef.current) {
        resolve();
        return;
      }
      const timer = window.setTimeout(() => {
        batchDelayTimerRef.current = null;
        resolve();
      }, ms);
      batchDelayTimerRef.current = timer;
    });
  }, []);

  const handleRunAll = useCallback(async () => {
    if (isRunningRef.current || activeUnitId || isBatchRunning) return;

    const queue = unitsRef.current.filter((u) => {
      if (!u.promptFile || !u.pdfFile) return false;
      if (u.status === 'waiting' || u.status === 'failed') return true;
      if (u.status === 'already_done' && u.includeWhenDone) return true;
      return false;
    });

    if (queue.length === 0) {
      showNotice('واحدی در صف انتظار یا ناموفق برای اجرا وجود ندارد.');
      return;
    }

    isRunningRef.current = true;
    stopRequestedRef.current = false;
    setIsBatchRunning(true);
    setBatchProgress({ current: 0, total: queue.length });

    try {
      for (let i = 0; i < queue.length; i++) {
        if (stopRequestedRef.current) break;
        const item = queue[i];
        setBatchProgress({ current: i + 1, total: queue.length });

        // Brief cooldown between consecutive PDF units to avoid API burst limits
        if (i > 0) {
          showNotice(`در حال آماده‌سازی واحد ${item.id} (${i + 1} از ${queue.length})...`);
          await waitBetweenUnits(2500);
          if (stopRequestedRef.current) break;
        }

        const outcome = await runUnit(item.id, false);
        if (outcome === 'failed') {
          showNotice(`اجرای همه به دلیل خطا در واحد ${item.id} متوقف شد.`);
          break;
        }
        if (outcome === 'aborted') {
          break;
        }
      }
    } finally {
      if (batchDelayTimerRef.current !== null) {
        window.clearTimeout(batchDelayTimerRef.current);
        batchDelayTimerRef.current = null;
      }
      setBatchProgress(null);
      setIsBatchRunning(false);
      isRunningRef.current = false;
    }
  }, [activeUnitId, isBatchRunning, runUnit, showNotice, waitBetweenUnits]);

  const handleStop = useCallback(() => {
    stopRequestedRef.current = true;
    if (batchDelayTimerRef.current !== null) {
      window.clearTimeout(batchDelayTimerRef.current);
      batchDelayTimerRef.current = null;
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    showNotice('درخواست توقف ارسال شد.');
  }, [showNotice]);

  const handleToggleIncludeDone = (unitId: string) => {
    setUnits((prev) =>
      prev.map((u) =>
        u.id === unitId ? { ...u, includeWhenDone: !u.includeWhenDone } : u
      )
    );
  };

  const handleToggleAllDone = (checked: boolean) => {
    setUnits((prev) =>
      prev.map((u) =>
        u.status === 'already_done' ? { ...u, includeWhenDone: checked } : u
      )
    );
  };

  const handleCopyRow = async (unit: UnitRecord) => {
    const content = unit.formattedJson ?? unit.rawText;
    if (!content) return;
    const ok = await copyToClipboard(content);
    if (ok) {
      setCopiedUnitId(unit.id);
      setTimeout(() => setCopiedUnitId((curr) => (curr === unit.id ? null : curr)), 1600);
    }
  };

  const handleDownloadAllZip = async () => {
    const count = await downloadReadyZip(units, includeWarningsInZip);
    if (count > 0) {
      showNotice(`فایل ZIP شامل ${count} واحد آماده دانلود شد.`);
    } else {
      showNotice('فایل آماده‌ای برای دانلود در ZIP وجود ندارد.');
    }
  };

  const handleClearAll = async () => {
    if (activeUnitId || isBatchRunning) return;
    await clearAllResults();
    setUnits([]);
    setUnpaired({ promptsWithoutPdf: [], pdfsWithoutPrompt: [] });
    setInspectUnitId(null);
    setConfirmClear(false);
    showNotice('همه نتایج ذخیره‌شده پاک شدند.');
  };

  const isBusy = Boolean(activeUnitId || isBatchRunning);

  const stats = useMemo(() => {
    let ready = 0;
    let warnings = 0;
    let failed = 0;
    let waiting = 0;
    let done = 0;
    let runnable = 0;
    let exportable = 0;

    for (const u of units) {
      if (u.status === 'ready') {
        ready++;
        if (u.formattedJson) exportable++;
      } else if (u.status === 'ready_with_warnings') {
        warnings++;
        if (includeWarningsInZip && u.formattedJson) exportable++;
      } else if (u.status === 'failed') {
        failed++;
        if (u.promptFile && u.pdfFile) runnable++;
      } else if (u.status === 'waiting') {
        waiting++;
        if (u.promptFile && u.pdfFile) runnable++;
      } else if (u.status === 'already_done') {
        done++;
        if (u.includeWhenDone && u.promptFile && u.pdfFile) runnable++;
      }
    }

    return {
      total: units.length,
      ready,
      warnings,
      failed,
      waiting,
      done,
      runnable,
      exportable,
    };
  }, [units, includeWarningsInZip]);

  const inspectedUnit = useMemo(
    () => units.find((u) => u.id === inspectUnitId) ?? null,
    [units, inspectUnitId]
  );

  const alreadyDoneRows = useMemo(
    () => units.filter((u) => u.status === 'already_done'),
    [units]
  );
  const allDoneTicked =
    alreadyDoneRows.length > 0 && alreadyDoneRows.every((u) => u.includeWhenDone);

  const hasUnpaired =
    unpaired.promptsWithoutPdf.length > 0 || unpaired.pdfsWithoutPrompt.length > 0;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-[#0b0f19] dark:text-slate-100">
      {/* Top Bar (3-zone contract) */}
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          {/* Zone 1: Brand wordmark */}
          <h1 className="shrink-0 whitespace-nowrap text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
            تبدیل واحدهای کتاب به JSON
          </h1>

          {/* Zone 2: Quiet unboxed summary metadata */}
          <div className="hidden items-center gap-2 text-xs text-slate-500 md:flex dark:text-slate-400">
            {stats.total === 0 ? (
              <span>آماده دریافت فایل‌ها</span>
            ) : (
              <>
                <span className="tabular-nums">{stats.total} واحد</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums text-emerald-700 dark:text-emerald-400">
                  {stats.ready} آماده
                </span>
                {stats.warnings > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums text-amber-700 dark:text-amber-400">
                      {stats.warnings} هشدار
                    </span>
                  </>
                )}
                {stats.failed > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums text-red-700 dark:text-red-400">
                      {stats.failed} ناموفق
                    </span>
                  </>
                )}
                {stats.done > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums text-sky-700 dark:text-sky-400">
                      {stats.done} قبلاً انجام شده
                    </span>
                  </>
                )}
              </>
            )}
          </div>

          {/* Zone 3: Theme + Primary Action */}
          <div className="flex shrink-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              aria-label={darkMode ? 'تغییر به حالت روشن' : 'تغییر به حالت تیره'}
              title={darkMode ? 'حالت روشن' : 'حالت تیره'}
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              disabled={stats.exportable === 0}
              onClick={handleDownloadAllZip}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-teal-600 dark:hover:bg-teal-500"
            >
              <FileArchive className="h-4 w-4" />
              <span>دانلود همه</span>
              {stats.exportable > 0 && (
                <span className="font-mono tabular-nums">({stats.exportable})</span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        {/* Toolbar */}
        <section className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <label
              htmlFor="model-select"
              className="whitespace-nowrap text-sm font-medium text-slate-600 dark:text-slate-300"
            >
              مدل:
            </label>
            <select
              id="model-select"
              value={model}
              disabled={isBusy}
              onChange={(e) => setModel(e.target.value as ModelId)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition-colors focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-teal-400"
            >
              {MODEL_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label} — {opt.hint}
                </option>
              ))}
            </select>

            {stats.warnings > 0 && (
              <label className="flex cursor-pointer items-center gap-2 whitespace-nowrap text-xs text-slate-600 dark:text-slate-400">
                <input
                  type="checkbox"
                  checked={includeWarningsInZip}
                  onChange={(e) => setIncludeWarningsInZip(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 dark:border-slate-600 dark:bg-slate-800"
                />
                <span>شامل هشداردارها در ZIP</span>
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isBusy ? (
              <button
                type="button"
                onClick={handleStop}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-red-700"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>توقف</span>
                {batchProgress && (
                  <span className="font-mono tabular-nums">
                    ({batchProgress.current}/{batchProgress.total})
                  </span>
                )}
              </button>
            ) : (
              <button
                type="button"
                disabled={stats.runnable === 0}
                onClick={handleRunAll}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>اجرای همه</span>
                {stats.runnable > 0 && (
                  <span className="font-mono tabular-nums">({stats.runnable})</span>
                )}
              </button>
            )}

            {units.length > 0 && !confirmClear && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-red-900/60 dark:hover:bg-red-950/30 dark:hover:text-red-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
                پاک کردن
              </button>
            )}

            {confirmClear && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="whitespace-nowrap rounded-lg bg-red-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-red-700"
                >
                  تأیید پاک کردن
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  انصراف
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Transient status notice */}
        {notice && (
          <div className="rounded-lg border border-teal-200 bg-teal-50/70 px-4 py-2.5 text-sm text-teal-900 dark:border-teal-900/50 dark:bg-teal-950/30 dark:text-teal-200">
            {notice}
          </div>
        )}

        {/* Drop Zone */}
        <DropZone
          compact={units.length > 0}
          onFilesSelected={handleFilesSelected}
          disabled={isBusy}
        />

        {/* Unpaired files warning */}
        {hasUnpaired && (
          <section className="rounded-xl border border-amber-200 bg-amber-50/50 px-5 py-4 dark:border-amber-900/50 dark:bg-amber-950/20">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>فایل‌های بدون جفت</span>
            </div>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              {unpaired.promptsWithoutPdf.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-amber-800 dark:text-amber-300">
                    پرامپت بدون PDF ({unpaired.promptsWithoutPdf.length}):
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-700 dark:text-slate-300">
                    {unpaired.promptsWithoutPdf.map((name) => (
                      <span key={name} className="ltr font-mono">
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {unpaired.pdfsWithoutPrompt.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-amber-800 dark:text-amber-300">
                    PDF بدون پرامپت ({unpaired.pdfsWithoutPrompt.length}):
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-700 dark:text-slate-300">
                    {unpaired.pdfsWithoutPrompt.map((name) => (
                      <span key={name} className="ltr font-mono">
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* Units Table */}
        {hydrated && units.length > 0 && (
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] border-collapse text-right text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                    <th className="w-10 px-4 py-3 text-center">
                      {alreadyDoneRows.length > 0 && (
                        <input
                          type="checkbox"
                          checked={allDoneTicked}
                          disabled={isBusy}
                          onChange={(e) => handleToggleAllDone(e.target.checked)}
                          title="انتخاب همه واحدهای قبلاً انجام‌شده"
                          aria-label="انتخاب همه واحدهای قبلاً انجام‌شده"
                          className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 dark:border-slate-600 dark:bg-slate-800"
                        />
                      )}
                    </th>
                    <th className="w-20 px-3 py-3">شناسه</th>
                    <th className="px-3 py-3">فایل‌ها</th>
                    <th className="w-64 px-3 py-3">وضعیت</th>
                    <th className="px-4 py-3 text-left">عملیات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {units.map((unit) => {
                    const hasSourceFiles = Boolean(unit.promptFile && unit.pdfFile);
                    const hasOutput = Boolean(
                      unit.formattedJson || unit.rawText || unit.errorMessage
                    );
                    const hasIssues =
                      unit.status === 'failed' ||
                      unit.status === 'ready_with_warnings' ||
                      unit.checks.length > 0 ||
                      unit.problems.length > 0;
                    const issueCount = unit.checks.length + unit.problems.length;

                    return (
                      <tr
                        key={unit.id}
                        className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                      >
                        {/* Tick checkbox for already_done */}
                        <td className="px-4 py-3 text-center align-middle">
                          {unit.status === 'already_done' && (
                            <input
                              type="checkbox"
                              checked={unit.includeWhenDone}
                              disabled={isBusy || !hasSourceFiles}
                              onChange={() => handleToggleIncludeDone(unit.id)}
                              title="شامل کردن در اجرای همه"
                              aria-label={`شامل کردن واحد ${unit.id} در اجرای همه`}
                              className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 dark:border-slate-600 dark:bg-slate-800"
                            />
                          )}
                        </td>

                        {/* ID */}
                        <td className="px-3 py-3 align-middle">
                          <span className="ltr font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {unit.id}
                          </span>
                        </td>

                        {/* Files found */}
                        <td className="px-3 py-3 align-middle">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {unit.promptFile ? (
                              <span className="ltr font-mono text-slate-700 dark:text-slate-300">
                                {unit.promptFile.name}
                              </span>
                            ) : (
                              <span className="ltr font-mono opacity-60">
                                prompt{unit.id}.txt
                              </span>
                            )}
                            <span aria-hidden="true">·</span>
                            {unit.pdfFile ? (
                              <span className="ltr font-mono text-slate-700 dark:text-slate-300">
                                {unit.pdfFile.name}
                              </span>
                            ) : (
                              <span className="ltr font-mono opacity-60">
                                unit{unit.id}.pdf
                              </span>
                            )}
                            {unit.existingJsonFile && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="ltr font-mono text-sky-700 dark:text-sky-400">
                                  {unit.existingJsonFile.name}
                                </span>
                              </>
                            )}
                          </div>
                          {!hasSourceFiles && unit.status !== 'waiting' && (
                            <div className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
                              ذخیره‌شده در مرورگر (برای اجرای دوباره، فایل‌ها را اضافه کنید)
                            </div>
                          )}
                        </td>

                        {/* Status */}
                        <td className="px-3 py-3 align-middle">
                          {unit.status === 'waiting' && (
                            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                              <Clock className="h-3.5 w-3.5" />
                              در انتظار
                            </span>
                          )}

                          {unit.status === 'already_done' && (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 dark:text-sky-400">
                              <FileCode2 className="h-3.5 w-3.5" />
                              قبلاً انجام شده
                            </span>
                          )}

                          {unit.status === 'running' && (
                            <div className="space-y-0.5">
                              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 dark:text-teal-400">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                <span>
                                  {unit.retryNote
                                    ? unit.retryNote
                                    : unit.isThinking && unit.charCount === 0
                                    ? 'در حال تفکر...'
                                    : 'در حال اجرا'}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="font-mono tabular-nums">
                                  {formatNumber(unit.charCount)}
                                </span>
                                <span>نویسه</span>
                                <span aria-hidden="true">·</span>
                                <span className="ltr font-mono tabular-nums">
                                  {formatElapsed(unit.elapsedMs)}
                                </span>
                              </div>
                              {unit.retryDetail && (
                                <div
                                  dir="ltr"
                                  title={unit.retryDetail}
                                  className="max-w-[260px] break-words rounded border border-amber-200 bg-amber-50/70 px-2 py-1 font-mono text-[10px] leading-4 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200"
                                >
                                  {unit.retryDetail.length > 180
                                    ? `${unit.retryDetail.slice(0, 180)}…`
                                    : unit.retryDetail}
                                </div>
                              )}
                            </div>
                          )}

                          {unit.status === 'ready' && (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                آماده
                              </span>
                              {(unit.charCount > 0 || unit.elapsedMs > 0) && (
                                <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                  <span className="font-mono tabular-nums">
                                    {formatNumber(unit.charCount)}
                                  </span>
                                  <span>نویسه</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="ltr font-mono tabular-nums">
                                    {formatElapsed(unit.elapsedMs)}
                                  </span>
                                </div>
                              )}
                            </div>
                          )}

                          {unit.status === 'ready_with_warnings' && (
                            <div className="space-y-0.5">
                              <button
                                type="button"
                                onClick={() => setInspectUnitId(unit.id)}
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 hover:underline dark:text-amber-400"
                              >
                                <AlertTriangle className="h-3.5 w-3.5" />
                                <span>آماده با هشدار</span>
                                {issueCount > 0 && (
                                  <span className="tabular-nums">({issueCount})</span>
                                )}
                              </button>
                              <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="font-mono tabular-nums">
                                  {formatNumber(unit.charCount)}
                                </span>
                                <span>نویسه</span>
                                <span aria-hidden="true">·</span>
                                <span className="ltr font-mono tabular-nums">
                                  {formatElapsed(unit.elapsedMs)}
                                </span>
                              </div>
                            </div>
                          )}

                          {unit.status === 'failed' && (
                            <div className="space-y-0.5">
                              <button
                                type="button"
                                onClick={() => setInspectUnitId(unit.id)}
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 hover:underline dark:text-red-400"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                <span>ناموفق</span>
                                {unit.finishReason && (
                                  <span className="ltr font-mono text-[11px]">
                                    ({unit.finishReason})
                                  </span>
                                )}
                              </button>
                              {unit.errorMessage && (
                                <div
                                  dir="auto"
                                  title={unit.errorMessage}
                                  className="max-w-[280px] break-words text-[11px] leading-4 text-red-700/90 dark:text-red-300/90"
                                >
                                  {unit.errorMessage.length > 180
                                    ? `${unit.errorMessage.slice(0, 180)}…`
                                    : unit.errorMessage}
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        {/* Actions */}
                        <td className="px-4 py-3 text-left align-middle">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {unit.status === 'running' && (
                              <button
                                type="button"
                                onClick={handleStop}
                                className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-red-700"
                              >
                                <Square className="h-3 w-3 fill-current" />
                                توقف
                              </button>
                            )}

                            {(unit.status === 'waiting' || unit.status === 'already_done') &&
                              hasSourceFiles && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleRunSingle(unit.id, false)}
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
                                >
                                  <Play className="h-3 w-3 fill-current" />
                                  اجرا
                                </button>
                              )}

                            {hasOutput && unit.status !== 'running' && (
                              <button
                                type="button"
                                onClick={() => setInspectUnitId(unit.id)}
                                className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                نمایش
                              </button>
                            )}

                            {unit.formattedJson && unit.status !== 'running' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleCopyRow(unit)}
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                                  title="کپی JSON"
                                  aria-label={`کپی JSON واحد ${unit.id}`}
                                >
                                  {copiedUnitId === unit.id ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    downloadSingleJson(unit.id, unit.formattedJson!)
                                  }
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-teal-700 transition-colors hover:bg-teal-50 dark:border-slate-700 dark:bg-slate-800 dark:text-teal-400 dark:hover:bg-slate-700"
                                  title={`دانلود unit${unit.id}.json`}
                                  aria-label={`دانلود unit${unit.id}.json`}
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}

                            {hasIssues && hasSourceFiles && unit.status !== 'running' && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleRunSingle(unit.id, false)}
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                                  title="اجرای دوباره"
                                >
                                  <RefreshCw className="h-3 w-3" />
                                  دوباره
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleRunSingle(unit.id, true)}
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-amber-600 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-45"
                                  title="ارسال مجدد پرامپت و PDF همراه با فهرست خطاها"
                                >
                                  <Wrench className="h-3 w-3" />
                                  با خطاها
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Quiet privacy note */}
        <footer className="pt-2 text-center text-xs text-slate-400 dark:text-slate-500">
          نتایج به‌صورت محلی در مرورگر (IndexedDB) نگهداری می‌شوند و فایل‌ها فقط به Gemini API ارسال می‌شوند.
        </footer>
      </main>

      {/* JSON & Validation Inspector Modal */}
      <InspectorModal
        unit={inspectedUnit}
        onClose={() => setInspectUnitId(null)}
        onRunAgain={(id) => handleRunSingle(id, false)}
        onRunWithErrors={(id) => handleRunSingle(id, true)}
        isBusy={isBusy}
      />
    </div>
  );
}

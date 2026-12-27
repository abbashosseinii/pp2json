export type ModelId = 'gemini-helium' | 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite';

export interface ModelOption {
  id: ModelId;
  label: string;
  hint: string;
}

export const MODEL_OPTIONS: ModelOption[] = [
  {
    id: 'gemini-helium',
    label: 'Gemini Helium',
    hint: 'پیش‌فرض · بهترین برای PDF و JSON',
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    hint: 'دقیق · پشتیبانی از تفکر بالا',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    hint: 'سریع و سبک',
  },
];

export type UnitStatus =
  | 'waiting'
  | 'running'
  | 'ready'
  | 'ready_with_warnings'
  | 'failed'
  | 'already_done';

export interface CheckIssue {
  checkNumber: number;
  title: string;
  message: string;
  details?: string[];
  severity: 'error' | 'warning';
}

export interface PersistedUnitResult {
  id: string;
  num: number;
  part: string;
  status: Exclude<UnitStatus, 'running' | 'waiting'>;
  promptFileName?: string;
  pdfFileName?: string;
  jsonFileName?: string;
  rawText: string;
  formattedJson: string | null;
  finishReason: string | null;
  errorMessage: string | null;
  checks: CheckIssue[];
  problems: string[];
  modelUsed: string | null;
  charCount: number;
  elapsedMs: number;
  updatedAt: number;
  fromExistingFile?: boolean;
}

export interface UnitRecord {
  id: string;
  num: number;
  part: string;
  promptFile: File | null;
  pdfFile: File | null;
  existingJsonFile: File | null;
  status: UnitStatus;
  /** Whether already-done units are ticked to be included in Run All */
  includeWhenDone: boolean;
  rawText: string;
  formattedJson: string | null;
  finishReason: string | null;
  errorMessage: string | null;
  checks: CheckIssue[];
  problems: string[];
  modelUsed: string | null;
  charCount: number;
  elapsedMs: number;
  isThinking: boolean;
  retryNote: string | null;
  retryDetail: string | null;
  updatedAt: number | null;
  fromExistingFile?: boolean;
}

export interface UnpairedFiles {
  promptsWithoutPdf: string[];
  pdfsWithoutPrompt: string[];
}

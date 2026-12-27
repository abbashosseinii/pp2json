import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  RefreshCw,
  Wrench,
  X,
  XCircle,
  CheckCircle2,
  FileCode2,
} from 'lucide-react';
import type { UnitRecord } from '../types';
import { JsonViewer } from './JsonViewer';
import { copyToClipboard, downloadSingleJson } from '../lib/export';
import { formatElapsed, formatNumber } from '../lib/format';

interface InspectorModalProps {
  unit: UnitRecord | null;
  onClose: () => void;
  onRunAgain: (unitId: string) => void;
  onRunWithErrors: (unitId: string) => void;
  isBusy: boolean;
}

export const InspectorModal: React.FC<InspectorModalProps> = ({
  unit,
  onClose,
  onRunAgain,
  onRunWithErrors,
  isBusy,
}) => {
  const [viewMode, setViewMode] = useState<'formatted' | 'raw'>('formatted');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!unit) return;
    setViewMode(unit.formattedJson ? 'formatted' : 'raw');
    setCopied(false);
  }, [unit?.id, unit?.formattedJson]);

  useEffect(() => {
    if (!unit) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [unit, onClose]);

  if (!unit) return null;

  const canRunFiles = Boolean(unit.promptFile && unit.pdfFile);
  const displayText =
    viewMode === 'formatted' && unit.formattedJson ? unit.formattedJson : unit.rawText;
  const hasIssues =
    unit.status === 'failed' ||
    unit.status === 'ready_with_warnings' ||
    unit.checks.length > 0 ||
    unit.problems.length > 0;

  const handleCopy = async () => {
    const content = unit.formattedJson ?? unit.rawText;
    if (!content) return;
    const ok = await copyToClipboard(content);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownload = () => {
    if (!unit.formattedJson) return;
    downloadSingleJson(unit.id, unit.formattedJson);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="inspector-title"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-3">
              <h2
                id="inspector-title"
                className="text-lg font-semibold text-slate-900 dark:text-slate-100"
              >
                واحد <span className="ltr font-mono">{unit.id}</span>
              </h2>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              {unit.status === 'ready' && (
                <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  آماده
                </span>
              )}
              {unit.status === 'ready_with_warnings' && (
                <span className="inline-flex items-center gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="h-4 w-4" />
                  آماده با هشدار
                </span>
              )}
              {unit.status === 'failed' && (
                <span className="inline-flex items-center gap-1.5 text-sm font-medium text-red-700 dark:text-red-400">
                  <XCircle className="h-4 w-4" />
                  ناموفق
                </span>
              )}
              {unit.status === 'already_done' && (
                <span className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-700 dark:text-sky-400">
                  <FileCode2 className="h-4 w-4" />
                  قبلاً انجام شده
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="ltr font-mono">unit{unit.id}.json</span>
              {unit.modelUsed && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="ltr font-mono">{unit.modelUsed}</span>
                </>
              )}
              {unit.charCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{formatNumber(unit.charCount)}</span>
                  <span>نویسه</span>
                </>
              )}
              {unit.elapsedMs > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="ltr font-mono">{formatElapsed(unit.elapsedMs)}</span>
                </>
              )}
              {unit.finishReason && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>پایان:</span>
                  <span className="ltr font-mono font-medium text-red-600 dark:text-red-400">
                    {unit.finishReason}
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            aria-label="بستن"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Error / Warning summary */}
          {(unit.errorMessage || unit.checks.length > 0 || unit.problems.length > 0) && (
            <div className="space-y-4">
              {unit.errorMessage && (
                <div className="rounded-lg border border-red-200 bg-red-50/70 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
                  <div className="font-semibold">خطای پردازش</div>
                  <p
                    dir="auto"
                    className="mt-1.5 whitespace-pre-wrap break-words font-mono text-xs leading-6"
                  >
                    {unit.errorMessage}
                  </p>
                </div>
              )}

              {unit.checks.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    نتایج بررسی خودکار ({unit.checks.length} مورد)
                  </h3>
                  <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {unit.checks.map((issue, idx) => (
                      <div key={idx} className="p-3.5 text-sm">
                        <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                          {issue.severity === 'error' ? (
                            <XCircle className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
                          ) : (
                            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                          )}
                          <span>
                            بررسی {issue.checkNumber}: {issue.title}
                          </span>
                        </div>
                        <p className="mt-1 pr-6 text-slate-600 dark:text-slate-300">
                          {issue.message}
                        </p>
                        {issue.details && issue.details.length > 0 && (
                          <ul className="mt-2 list-disc space-y-1 pr-10 text-xs text-slate-600 dark:text-slate-400">
                            {issue.details.map((detail, dIdx) => (
                              <li key={dIdx} className="leading-relaxed">
                                {detail}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {unit.problems.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    موارد آرایه <span className="ltr font-mono">problems</span> ({unit.problems.length} مورد)
                  </h3>
                  <ul className="list-disc space-y-1.5 rounded-lg border border-amber-200 bg-amber-50/60 py-3 pr-8 pl-4 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-200">
                    {unit.problems.map((prob, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {prob}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Output viewer controls */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                <button
                  type="button"
                  disabled={!unit.formattedJson}
                  onClick={() => setViewMode('formatted')}
                  className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    viewMode === 'formatted'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  JSON قالب‌بندی‌شده
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('raw')}
                  className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    viewMode === 'raw'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  متن خام دریافتی
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!displayText}
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      کپی شد
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      کپی
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={!unit.formattedJson}
                  onClick={handleDownload}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>دانلود</span>
                  <span className="ltr font-mono">unit{unit.id}.json</span>
                </button>
              </div>
            </div>

            {displayText ? (
              <JsonViewer
                text={displayText}
                highlight={viewMode === 'formatted' && Boolean(unit.formattedJson)}
              />
            ) : (
              <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
                متنی برای نمایش وجود ندارد.
              </div>
            )}
          </div>
        </div>

        {/* Footer actions for re-run */}
        {canRunFiles && hasIssues && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-6 py-3 dark:border-slate-800 dark:bg-slate-900/80">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                onClose();
                onRunAgain(unit.id);
              }}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              اجرای دوباره
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                onClose();
                onRunWithErrors(unit.id);
              }}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-amber-600 dark:hover:bg-amber-500"
            >
              <Wrench className="h-3.5 w-3.5" />
              اجرای دوباره با این خطاها
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

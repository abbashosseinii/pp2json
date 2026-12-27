import React, { useRef, useState } from 'react';
import { FolderOpen, Upload } from 'lucide-react';
import { extractDroppedFiles } from '../lib/pairing';

interface DropZoneProps {
  compact: boolean;
  onFilesSelected: (files: File[]) => void;
  disabled?: boolean;
}

export const DropZone: React.FC<DropZoneProps> = ({
  compact,
  onFilesSelected,
  disabled = false,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (disabled) return;
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (disabled) return;
    const files = await extractDroppedFiles(e.dataTransfer);
    if (files.length > 0) {
      onFilesSelected(files);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (list && list.length > 0) {
      onFilesSelected(Array.from(list));
    }
    e.target.value = '';
  };

  const hiddenInputs = (
    <>
      <input
        ref={filesInputRef}
        type="file"
        multiple
        accept=".txt,.pdf,.json"
        onChange={handleInputChange}
        className="hidden"
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        onChange={handleInputChange}
        className="hidden"
        {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
      />
    </>
  );

  if (compact) {
    return (
      <div
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`flex flex-wrap items-center justify-between gap-4 rounded-xl border border-dashed px-5 py-3.5 transition-colors ${
          isDragging
            ? 'border-teal-600 bg-teal-50/70 dark:border-teal-400 dark:bg-teal-950/30'
            : 'border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900'
        }`}
      >
        {hiddenInputs}
        <div className="flex items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
          <Upload className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
          <span>
            فایل‌های بیشتر یا یک پوشه را اینجا رها کنید
            <span className="mx-2 text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <span className="ltr font-mono text-xs text-slate-500 dark:text-slate-400">
              prompt&lt;ID&gt;.txt + unit&lt;ID&gt;.pdf
            </span>
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={() => filesInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Upload className="h-3.5 w-3.5" />
            افزودن فایل‌ها
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => folderInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            انتخاب پوشه
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-16 text-center transition-colors ${
        isDragging
          ? 'border-teal-600 bg-teal-50/70 dark:border-teal-400 dark:bg-teal-950/30'
          : 'border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900'
      }`}
    >
      {hiddenInputs}
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-teal-700 dark:border-slate-700 dark:bg-slate-800 dark:text-teal-400">
        <Upload className="h-6 w-6" />
      </div>

      <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
        فایل‌ها یا پوشه واحدهای کتاب را اینجا رها کنید
      </h2>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-500 dark:text-slate-400">
        فایل‌های <span className="ltr font-mono text-slate-700 dark:text-slate-300">prompt&lt;ID&gt;.txt</span> و{' '}
        <span className="ltr font-mono text-slate-700 dark:text-slate-300">unit&lt;ID&gt;.pdf</span> به‌صورت خودکار جفت می‌شوند. اگر{' '}
        <span className="ltr font-mono text-slate-700 dark:text-slate-300">unit&lt;ID&gt;.json</span> از قبل موجود باشد، به‌عنوان «قبلاً انجام شده» علامت می‌خورد و سایر فایل‌ها نادیده گرفته می‌شوند.
      </p>

      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          disabled={disabled}
          onClick={() => filesInputRef.current?.click()}
          className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500"
        >
          <Upload className="h-4 w-4" />
          انتخاب فایل‌ها
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => folderInputRef.current?.click()}
          className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          <FolderOpen className="h-4 w-4" />
          انتخاب پوشه
        </button>
      </div>
    </div>
  );
};

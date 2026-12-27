import type { UnpairedFiles } from '../types';

const PROMPT_RE = /^prompt(\d+)([a-zA-Z]?)\.txt$/i;
const PDF_RE = /^unit(\d+)([a-zA-Z]?)\.pdf$/i;
const JSON_RE = /^unit(\d+)([a-zA-Z]?)\.json$/i;

export interface ParsedUnitId {
  id: string;
  num: number;
  part: string;
}

export function parseUnitId(rawNum: string, rawPart: string): ParsedUnitId {
  const num = parseInt(rawNum, 10);
  const part = rawPart.toLowerCase();
  const id = `${num}${part}`;
  return { id, num, part };
}

export function compareUnitIds(
  a: { num: number; part: string; id: string },
  b: { num: number; part: string; id: string }
): number {
  if (a.num !== b.num) return a.num - b.num;
  if (a.part !== b.part) return a.part.localeCompare(b.part);
  return a.id.localeCompare(b.id);
}

export interface PairedBundle {
  units: Array<{
    id: string;
    num: number;
    part: string;
    promptFile: File;
    pdfFile: File;
    existingJsonFile: File | null;
  }>;
  unpaired: UnpairedFiles;
}

/**
 * Pairs prompt<ID>.txt with unit<ID>.pdf and detects existing unit<ID>.json.
 * Ignores all other files.
 */
export function pairFiles(files: File[]): PairedBundle {
  const prompts = new Map<string, { meta: ParsedUnitId; file: File }>();
  const pdfs = new Map<string, { meta: ParsedUnitId; file: File }>();
  const jsons = new Map<string, { meta: ParsedUnitId; file: File }>();

  for (const file of files) {
    const name = file.name;

    const pMatch = name.match(PROMPT_RE);
    if (pMatch) {
      const meta = parseUnitId(pMatch[1], pMatch[2]);
      prompts.set(meta.id, { meta, file });
      continue;
    }

    const pdfMatch = name.match(PDF_RE);
    if (pdfMatch) {
      const meta = parseUnitId(pdfMatch[1], pdfMatch[2]);
      pdfs.set(meta.id, { meta, file });
      continue;
    }

    const jsonMatch = name.match(JSON_RE);
    if (jsonMatch) {
      const meta = parseUnitId(jsonMatch[1], jsonMatch[2]);
      jsons.set(meta.id, { meta, file });
      continue;
    }
  }

  const allPairedIds: Array<{
    id: string;
    num: number;
    part: string;
    promptFile: File;
    pdfFile: File;
    existingJsonFile: File | null;
  }> = [];

  const promptsWithoutPdf: Array<{ meta: ParsedUnitId; name: string }> = [];
  const pdfsWithoutPrompt: Array<{ meta: ParsedUnitId; name: string }> = [];

  for (const [id, pEntry] of prompts.entries()) {
    const pdfEntry = pdfs.get(id);
    if (pdfEntry) {
      const jsonEntry = jsons.get(id);
      allPairedIds.push({
        id,
        num: pEntry.meta.num,
        part: pEntry.meta.part,
        promptFile: pEntry.file,
        pdfFile: pdfEntry.file,
        existingJsonFile: jsonEntry ? jsonEntry.file : null,
      });
    } else {
      promptsWithoutPdf.push({ meta: pEntry.meta, name: pEntry.file.name });
    }
  }

  for (const [id, pdfEntry] of pdfs.entries()) {
    if (!prompts.has(id)) {
      pdfsWithoutPrompt.push({ meta: pdfEntry.meta, name: pdfEntry.file.name });
    }
  }

  allPairedIds.sort(compareUnitIds);
  promptsWithoutPdf.sort((a, b) => compareUnitIds(a.meta, b.meta));
  pdfsWithoutPrompt.sort((a, b) => compareUnitIds(a.meta, b.meta));

  return {
    units: allPairedIds,
    unpaired: {
      promptsWithoutPdf: promptsWithoutPdf.map((x) => x.name),
      pdfsWithoutPrompt: pdfsWithoutPrompt.map((x) => x.name),
    },
  };
}

// Type-safe minimal FileSystemEntry interfaces for recursive folder drop
interface FsEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
}

interface FsFileEntry extends FsEntry {
  isFile: true;
  file: (success: (file: File) => void, error?: (err: unknown) => void) => void;
}

interface FsDirectoryReader {
  readEntries: (success: (entries: FsEntry[]) => void, error?: (err: unknown) => void) => void;
}

interface FsDirectoryEntry extends FsEntry {
  isDirectory: true;
  createReader: () => FsDirectoryReader;
}

async function readEntryRecursively(entry: FsEntry): Promise<File[]> {
  if (entry.isFile) {
    const fileEntry = entry as FsFileEntry;
    return new Promise((resolve) => {
      fileEntry.file(
        (file) => resolve([file]),
        () => resolve([])
      );
    });
  }

  if (entry.isDirectory) {
    const dirEntry = entry as FsDirectoryEntry;
    const reader = dirEntry.createReader();
    const collected: File[] = [];

    const readBatch = (): Promise<FsEntry[]> =>
      new Promise((resolve) => {
        reader.readEntries(
          (entries) => resolve(entries),
          () => resolve([])
        );
      });

    while (true) {
      const batch = await readBatch();
      if (!batch || batch.length === 0) break;
      for (const child of batch) {
        const childFiles = await readEntryRecursively(child);
        collected.push(...childFiles);
      }
    }
    return collected;
  }

  return [];
}

/**
 * Extracts all files from a DragEvent, recursively traversing dropped folders when supported.
 */
export async function extractDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
  const items = dataTransfer.items;
  if (items && items.length > 0) {
    const entries: FsEntry[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i] as DataTransferItem & {
        webkitGetAsEntry?: () => FsEntry | null;
      };
      if (typeof item.webkitGetAsEntry === 'function') {
        const entry = item.webkitGetAsEntry();
        if (entry) entries.push(entry);
      }
    }
    if (entries.length > 0) {
      const all: File[] = [];
      for (const entry of entries) {
        const nested = await readEntryRecursively(entry);
        all.push(...nested);
      }
      return all;
    }
  }
  return Array.from(dataTransfer.files ?? []);
}

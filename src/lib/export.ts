import JSZip from 'jszip';
import type { UnitRecord } from '../types';

export function downloadSingleJson(unitId: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `unit${unitId}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadReadyZip(
  units: UnitRecord[],
  includeWarnings: boolean
): Promise<number> {
  const eligible = units.filter((u) => {
    if (!u.formattedJson) return false;
    if (u.status === 'ready') return true;
    if (includeWarnings && u.status === 'ready_with_warnings') return true;
    return false;
  });

  if (eligible.length === 0) return 0;

  const zip = new JSZip();
  for (const unit of eligible) {
    zip.file(`unit${unit.id}.json`, unit.formattedJson!);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'units-json.zip';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);

  return eligible.length;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
}

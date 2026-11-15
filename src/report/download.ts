import { ATTR_UI } from '@/lib/ns';

/**
 * Hands the user a JSON file to save. The file is made in memory on this
 * device and offered through an ordinary download link. Nothing is uploaded.
 */
export function downloadJson(doc: Document, fileName: string, data: unknown): void {
  const view = doc.defaultView;
  if (!view) return;
  const blob = new view.Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = view.URL.createObjectURL(blob);
  const link = doc.createElement('a');
  link.setAttribute(ATTR_UI, 'download');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  (doc.body ?? doc.documentElement).append(link);
  link.click();
  link.remove();
  view.setTimeout(() => view.URL.revokeObjectURL(url), 10_000);
}

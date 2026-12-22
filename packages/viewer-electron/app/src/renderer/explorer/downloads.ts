import type { FileEntry } from '@/domain/contracts';
import { downloadLimit } from '@/domain/files/downloads';
import { plural } from '@/domain/plural';
import { announce } from '@/renderer/state/core';

/** Downloads files from iCloud or their provider; `signal` stops waiting for them. */
export async function download(paths: readonly string[], signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const id = crypto.randomUUID();
  const cancel = () => void window.viewer.downloadCancel(id).catch(() => {});
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    await window.viewer.download([...paths], id);
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

/** Download Now for the selected files that are not on this Mac yet. */
export async function downloadItems(entries: readonly FileEntry[]): Promise<void> {
  const absent = entries.filter((entry) => entry.notDownloaded);
  if (!absent.length) return;
  if (absent.length > downloadLimit)
    throw new Error(`Select ${downloadLimit} items or fewer to download at once.`);
  const what = absent.length === 1 ? `“${absent[0]!.name}”` : plural(absent.length, 'item');
  announce(`Downloading ${what}…`);
  await download(absent.map((entry) => entry.path));
  announce(`Downloaded ${what}.`);
}

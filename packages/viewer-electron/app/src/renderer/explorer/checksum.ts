import { tr } from '@/domain/language/text';
import type { FileEntry } from '@/domain/contracts';
import { announce } from '@/renderer/state/core';
import { copyText } from '@/renderer/state/ui';

/** The most files one command reads for their checksums. */
export const checksumFiles = 100;

/** Reads a file's SHA-256; aborting stops the read. */
export async function sha256(path: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const requestID = crypto.randomUUID();
  const cancel = () => void window.viewer.checksumCancel(requestID).catch(() => {});
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    return await window.viewer.checksum(path, requestID);
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

/** Copies one file's SHA-256, or a line for each of several, as `shasum -a 256` writes them. */
export async function copyChecksums(entries: readonly FileEntry[]): Promise<void> {
  if (entries.length > checksumFiles)
    throw new Error(
      tr('Select {checksumFiles} files or fewer to copy their SHA-256.', { checksumFiles }),
    );
  const lines: string[] = [];
  for (const entry of entries) {
    announce(
      entries.length === 1
        ? tr('Reading “{name}”…', { name: entry.name })
        : tr('Reading “{name}”, {value} of {count}…', {
            name: entry.name,
            value: lines.length + 1,
            count: entries.length,
          }),
    );
    const hash = await sha256(entry.path);
    lines.push(entries.length === 1 ? hash : `${hash}  ${entry.name}`);
  }
  await copyText(lines.join('\n'));
  announce(
    entries.length === 1
      ? tr('SHA-256 copied.')
      : tr('SHA-256 of {count} files copied.', { count: lines.length }),
  );
}

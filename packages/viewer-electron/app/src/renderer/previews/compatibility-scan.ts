import type { FileEntry } from '../../domain/contracts';
import { embeddedPackage } from '../../domain/previews/documents/embedded';
import { compatibilityReport } from '../../domain/previews/compatibility';
import { sameCapturedItem } from '../../domain/files/entries';

const limit = 10000;
const folderLimit = 250;

export async function scanCompatibility(
  directory: string,
  selection: readonly FileEntry[],
  recursive: boolean,
  signal: AbortSignal,
) {
  const queue: Array<{ path: string; expected?: FileEntry }> = [];
  const entries: FileEntry[] = [];
  const seen = new Set<string>();
  let failed = 0,
    hidden = 0,
    limited = false,
    visited = 0;
  const add = (file: FileEntry, chosen = false) => {
    if (!chosen && file.hidden) {
      hidden++;
      return;
    }
    if (file.kind === 'directory' && !file.error && !embeddedPackage(file)) {
      if (chosen || recursive) queue.push({ path: file.path, expected: file });
      else entries.push(file);
    } else entries.push(file);
  };
  if (!selection.length) queue.push({ path: directory });
  else
    for (const file of selection) {
      if (++visited > limit) {
        limited = true;
        break;
      }
      add(file, true);
    }
  while (queue.length && !limited) {
    signal.throwIfAborted();
    const next = queue.shift()!;
    if (seen.has(next.path)) continue;
    if (seen.size === folderLimit) {
      limited = true;
      break;
    }
    seen.add(next.path);
    try {
      const before = await window.viewer.stat(next.path);
      signal.throwIfAborted();
      if (
        before.kind !== 'directory' ||
        (next.expected && !sameCapturedItem(next.expected, before))
      ) {
        failed++;
        continue;
      }
      const result = await window.viewer.list(next.path);
      signal.throwIfAborted();
      const after = await window.viewer.stat(next.path);
      if (!sameCapturedItem(before, after) || result.path !== next.path) {
        failed++;
        continue;
      }
      for (const entry of result.entries) {
        if (++visited > limit) {
          limited = true;
          break;
        }
        add(entry);
      }
    } catch {
      signal.throwIfAborted();
      failed++;
    }
  }
  signal.throwIfAborted();
  return { ...compatibilityReport(entries), limited, failed, hidden };
}

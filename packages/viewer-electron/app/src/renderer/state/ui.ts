// Transient window state: Quick Look, the file clipboard and copied text.
import { focusFiles } from '@/renderer/workspace/sessions';
import { getState, update } from './core';
import { noteFirstRunStep } from './preferences';
import type { ClipboardPaste } from '@/domain/files/clipboard';
import type { FileEntry } from '@/domain/contracts';
import { previewsAsFile } from '@/domain/previews/documents/embedded';
import {
  forgetServerCopy,
  refreshServerCopy,
  serverCopyAvailable,
} from '@/renderer/remote/clipboard';

export function quickPreview(
  paths: string | string[] | null,
  origin?: { paneID?: string; workspaceID: string },
  together = false,
  folders?: readonly FileEntry[],
): void {
  const old = getState().quickPreview;
  update({
    ...getState(),
    quickPreview: paths
      ? {
          paths: typeof paths === 'string' ? [paths] : paths,
          index: 0,
          ...(together ? { together: true } : {}),
          ...(folders?.length ? { folders } : {}),
          paneID: origin?.paneID ?? getState().activePane,
          workspaceID: origin?.workspaceID ?? getState().saved.activeWorkspace,
        }
      : null,
  });
  if (!paths && old?.paneID) focusFiles(old.paneID);
  if (paths) noteFirstRunStep('quick-preview');
}
/** The folders among `files`, which Quick Preview shows as cards: a document package is a file. */
const foldersOf = (files: readonly FileEntry[]) => files.filter((file) => !previewsAsFile(file));
/** Quick Preview over what is selected, files and folders alike, as Space opens it. */
export function previewSelection(
  files: readonly FileEntry[],
  origin: { paneID?: string; workspaceID: string },
): void {
  quickPreview(
    files.map((file) => file.path),
    origin,
    false,
    foldersOf(files),
  );
}
export function stepQuickPreview(delta: number): void {
  const quick = getState().quickPreview;
  if (quick)
    update({
      ...getState(),
      quickPreview: {
        ...quick,
        index: (quick.index + delta + quick.paths.length) % quick.paths.length,
      },
    });
}
/**
 * Quick Preview shows what its plane now selects, as Finder's Quick Look follows the selection:
 * the item at the plane's cursor among them, a folder as its card.
 */
export function followQuickPreview(files: readonly FileEntry[], cursor?: string): void {
  const quick = getState().quickPreview;
  if (!quick || !files.length) return;
  const paths = files.map((file) => file.path);
  const index = Math.max(0, cursor ? paths.indexOf(cursor) : 0);
  if (index === quick.index && paths.join('\0') === quick.paths.join('\0')) return;
  update({
    ...getState(),
    quickPreview: {
      ...quick,
      paths,
      index,
      folders: foldersOf(files),
    },
  });
}
/** Background discovery must not block navigation or retain stale copied items.
 * An actual Paste uses strict refresh and reports the native access failure. */
export async function refreshClipboard(quiet = false): Promise<void> {
  // what the person copied on a server, which the desktop holds for every window of theirs
  if (serverCopyAvailable()) await refreshServerCopy();
  try {
    const clipboard = await window.viewer.clipboardRead();
    update({ ...getState(), clipboard });
  } catch (error) {
    update({ ...getState(), clipboard: null });
    if (!quiet) throw error;
  }
}
export async function writeFileClipboard(paths: string[], cut: boolean): Promise<void> {
  await window.viewer.clipboardWrite(paths, cut);
  forgetServerCopy();
  update({ ...getState(), clipboard: { paths, cut } });
}
/** Paste rereads in the desktop so its files-first decision and image bytes stay together. */
export async function pasteClipboard(destination: string): Promise<ClipboardPaste | null> {
  try {
    const result = await window.viewer.clipboardPaste(destination);
    if (!result) update({ ...getState(), clipboard: null });
    return result;
  } catch (error) {
    update({ ...getState(), clipboard: null });
    throw error;
  }
}
/**
 * Copied text replaces a copied or cut file on the pasteboard, so Paste is read again. Settings
 * keeps no workspace state and offers no Paste.
 */
async function afterTextCopy(): Promise<void> {
  if (getState()) await refreshClipboard(true);
}
/** Copies paths as text, one per line, through the desktop pasteboard. */
export async function copyPaths(paths: readonly string[]): Promise<void> {
  await window.viewer.copyPaths([...paths]);
  await afterTextCopy();
}
export async function copyText(text: string): Promise<void> {
  await window.viewer.clipboardWriteText(text);
  await afterTextCopy();
}

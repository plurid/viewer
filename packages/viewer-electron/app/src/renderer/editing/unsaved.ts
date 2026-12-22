import { tr } from '@/domain/language/text';
import { rememberFile } from '@/renderer/state/recent-files';
import { effectiveWindowSettings } from '@/renderer/state/effective-ui';
import type { Pane } from '@/domain/contracts';
import { textChangedCode, trimTrailingWhitespace } from '@/domain/editing/documents';
import { languageByID, newFileExtension } from '@/domain/editing/languages';
import { baseName } from '@/domain/workspaces/planes';
import { plural } from '@/domain/plural';
import {
  activeWorkspace,
  addPane,
  addScratchPane,
  announce,
  getState,
  report,
  updatePane,
} from '@/renderer/state/store';
import { discardFillDraft, heldFillDraft } from '@/renderer/previews/pdf/fill-drafts';
import { discardSubtitleDraft, heldSubtitleDraft } from '@/renderer/previews/media/subtitle-drafts';
import { discardBuffer, readBuffer } from './buffers';
import { editingPlane } from './planes';
import { flushNote, flushNotes } from '@/renderer/notes/sessions';

/** The name a plane's unsaved text is asked about under. */
const unsavedName = (pane: Pane) =>
  pane.type === 'scratch' ? (pane.title ?? tr('Untitled')) : baseName(pane.path);
/** A scratch plane's file name for Save As: its title, and the configured extension when it is one
 * of the plane's language, its language's own otherwise. */
export function scratchFileName(
  title: string,
  language: string | undefined,
  preferred = effectiveWindowSettings(getState()).browsing.newFileExtension,
): string {
  const own = languageByID(language) ?? languageByID('plaintext');
  if (own?.extensions.includes(preferred.toLowerCase())) return `${title}.${preferred}`;
  const extension = own && newFileExtension(own);
  if (extension) return `${title}.${extension}`;
  // a language known by file name alone saves under that name, so the file reopens in it
  return own?.names?.[0] ?? `${title}.txt`;
}

/** What is filled in on a previewed PDF, whether or not its plane is on screen. */
const filledForm = (pane: Pane) => {
  const draft = pane.type === 'preview' ? heldFillDraft(pane.id, pane.path) : undefined;
  return draft?.dirty ? draft : undefined;
};
/** Subtitles made from a previewed recording and not saved. */
const newSubtitles = (pane: Pane) => {
  const draft = pane.type === 'preview' ? heldSubtitleDraft(pane.id, pane.path) : undefined;
  return draft?.dirty ? draft : undefined;
};
async function unsaved(pane: Pane): Promise<boolean> {
  if (filledForm(pane) || newSubtitles(pane)) return true;
  const plane = editingPlane(pane.id);
  if (plane?.save) return plane.dirty();
  if (pane.type === 'preview' || pane.type === 'diff')
    return !!pane.bufferID && !!(await readBuffer(pane.bufferID));
  if (pane.type !== 'scratch') return false;
  const buffer = await readBuffer(pane.bufferID);
  if (buffer?.text) return true;
  return false;
}
/** Saves a plane's unsaved text, through its editor when it is open. */
async function save(pane: Pane): Promise<boolean> {
  const form = filledForm(pane);
  if (form) {
    try {
      await form.save(await window.viewer.stat(pane.path));
      return true;
    } catch (error) {
      report(error);
      return false;
    }
  }
  const subtitles = newSubtitles(pane);
  if (subtitles) {
    try {
      return await subtitles.save();
    } catch (error) {
      report(error);
      return false;
    }
  }
  const plane = editingPlane(pane.id);
  if (plane?.save) return plane.save();
  // a save from the close prompt trims as the editor's own does
  const prepared = (text: string) =>
    effectiveWindowSettings(getState()).editor.trimTrailingWhitespace
      ? trimTrailingWhitespace(text)
      : text;
  if (pane.type === 'scratch') {
    const buffer = await readBuffer(pane.bufferID);
    if (!buffer) return true;
    const saved = await window.viewer.textSaveAs(
      prepared(buffer.text),
      scratchFileName(pane.title ?? tr('Untitled'), buffer.language ?? pane.language),
      crypto.randomUUID(),
    );
    if (!saved) return false;
    rememberFile(saved.file);
    await discardBuffer(pane.bufferID);
    return true;
  }
  if ((pane.type !== 'preview' && pane.type !== 'diff') || !pane.bufferID) return true;
  const buffer = await readBuffer(pane.bufferID);
  if (!buffer) return true;
  if (!buffer.file || !buffer.base) {
    announce(
      tr('Open {baseName} to review its unsaved edits before saving them.', {
        baseName: baseName(pane.path),
      }),
    );
    return false;
  }
  try {
    await window.viewer.textSave(
      buffer.file,
      prepared(buffer.text),
      buffer.base,
      crypto.randomUUID(),
      buffer.bom ?? false,
    );
  } catch (error) {
    if ((error as { code?: string }).code === textChangedCode)
      announce(
        tr('{baseName} changed on disk since it was edited. Open it to review the edits.', {
          baseName: baseName(pane.path),
        }),
      );
    else report(error);
    return false;
  }
  rememberFile(buffer.file);
  await discardBuffer(pane.bufferID);
  updatePane(pane.id, { bufferID: undefined });
  return true;
}
async function discard(pane: Pane): Promise<void> {
  if (filledForm(pane)) return discardFillDraft(pane.id, pane.path);
  if (newSubtitles(pane)) return discardSubtitleDraft(pane.id, pane.path);
  const plane = editingPlane(pane.id);
  if (plane?.discard) return plane.discard();
  if (pane.type === 'scratch') await discardBuffer(pane.bufferID);
  else if ((pane.type === 'preview' || pane.type === 'diff') && pane.bufferID) {
    await discardBuffer(pane.bufferID);
    updatePane(pane.id, { bufferID: undefined });
  }
}

/** A closing plane's recording is not transcribed any further. */
function endTranscription(pane: Pane): void {
  if (pane.type === 'preview') discardSubtitleDraft(pane.id, pane.path);
}

/**
 * Prompts finish before any discard. The caller commits only after its desktop operation accepts,
 * so a refusal or a later Cancel leaves earlier editors' text available.
 */
export type PreparedClose = () => Promise<void>;

export async function prepareClose(
  ids: readonly string[],
  panes: readonly Pane[] = activeWorkspace().panes,
): Promise<PreparedClose | undefined> {
  const discards: Pane[] = [];
  for (const pane of panes.filter((item) => ids.includes(item.id))) {
    if (pane.type === 'note') {
      await flushNote(pane.id);
      continue;
    }
    if (!(await unsaved(pane))) {
      if (pane.type === 'scratch') discards.push(pane);
      continue;
    }
    const answer = await window.viewer.textPrompt(
      filledForm(pane) ? 'form' : newSubtitles(pane) ? 'subtitles' : 'close',
      unsavedName(pane),
    );
    if (answer === 'cancel') return undefined;
    if (answer === 'save') {
      if (!(await save(pane))) return undefined;
    } else discards.push(pane);
  }
  // Desktop acceptance can still fail after the prompts. Keep the text until it succeeds.
  return async () => {
    for (const pane of discards) await discard(pane);
    for (const pane of panes) if (ids.includes(pane.id)) endTranscription(pane);
  };
}

export async function confirmClose(ids: readonly string[]): Promise<boolean> {
  const commit = await prepareClose(ids);
  if (!commit) return false;
  await commit();
  return true;
}

/** Planes' unsaved text dropped without asking, as vim's `:q!`. Files are not touched:
 * only text typed and never saved is lost. */
export async function discardUnsaved(ids: readonly string[]): Promise<void> {
  for (const pane of activeWorkspace().panes.filter((item) => ids.includes(item.id))) {
    if (pane.type === 'note') {
      await flushNote(pane.id);
      continue;
    }
    if (await unsaved(pane)) await discard(pane);
    endTranscription(pane);
  }
}
/** A plane's unsaved text saved, when it holds any (`:x`); true when nothing is left unsaved. */
export async function saveUnsaved(id: string): Promise<boolean> {
  const pane = activeWorkspace().panes.find((item) => item.id === id);
  if (pane?.type === 'note') {
    await flushNote(pane.id);
    return true;
  }
  if (!pane || !(await unsaved(pane))) return true;
  return save(pane);
}
/**
 * Every edited file in the workspace saved, as vim's `:wa`. A scratch plane has no
 * file yet: it is counted, not asked about, as vim leaves a buffer without a name.
 */
export async function saveAll(): Promise<{ saved: number; failed: number; unnamed: number }> {
  await flushNotes();
  const result = { saved: 0, failed: 0, unnamed: 0 };
  for (const pane of activeWorkspace().panes) {
    if (!(await unsaved(pane))) continue;
    if (pane.type === 'scratch') result.unnamed++;
    else if (await save(pane)) result.saved++;
    else result.failed++;
  }
  return result;
}

/**
 * At launch, unsaved text no plane holds comes back as planes: a scratch plane's, or a file's edits
 * beside it. A buffer is never dropped because nothing refers to it: a reset, a downgrade or a
 * closed plane forgotten can all leave one. Empty scratch text has nothing to keep.
 */
export async function recoverBuffers(): Promise<number> {
  const { buffers, problems, remembered = [] } = await window.viewer.bufferList();
  for (const problem of problems) report(new Error(problem));
  const held = new Set(
    getState().saved.workspaces.flatMap((space) =>
      space.panes.flatMap((pane) =>
        pane.type === 'scratch' ||
        ((pane.type === 'preview' || pane.type === 'diff') && pane.bufferID)
          ? [pane.bufferID!]
          : [],
      ),
    ),
  );
  for (const id of remembered) held.add(id);
  let recovered = 0;
  for (const buffer of buffers) {
    if (held.has(buffer.id)) continue;
    if (buffer.kind === 'scratch' && !buffer.bytes) {
      await discardBuffer(buffer.id);
      continue;
    }
    try {
      if (buffer.kind === 'scratch')
        addScratchPane({ bufferID: buffer.id, title: buffer.title, language: buffer.language });
      else if (buffer.file)
        updatePane(addPane(buffer.file, 'preview', true).id, { bufferID: buffer.id });
      else continue;
      recovered++;
    } catch (error) {
      // a full workspace: the rest stay kept, for the next launch
      report(error);
      break;
    }
  }
  if (recovered)
    announce(
      tr('Recovered unsaved text in {count}. Save or discard it from each plane.', {
        count: plural(recovered, 'plane'),
      }),
    );
  return recovered;
}

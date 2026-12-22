import { tr } from '@/domain/language/text';
import type { NoteDocument } from '@/domain/editing/notes';
import { noteSchema } from '@/domain/editing/notes';
import { errorText } from '@/renderer/ui/error-text';

export interface NoteSession {
  editorKey: string;
  document: NoteDocument;
  text: string;
  title: string;
  error?: string;
  timer?: ReturnType<typeof setTimeout>;
  pending?: Promise<void>;
}
const sessions = new Map<string, NoteSession>();
const loading = new Map<string, Promise<void>>();
const retired = new Set<string>();
const removalLocks = new Set<string>();
const trashedNotes = new Set<string>();
const listeners = new Set<() => void>();
let generation = 0;
const notify = () => {
  generation++;
  for (const listener of listeners) listener();
};
export const noteGeneration = () => generation;
export const subscribeNotes = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const noteSession = (paneID: string) => sessions.get(paneID);
function releaseRetired(paneID: string): void {
  if (!retired.has(paneID) || loading.has(paneID)) return;
  const session = sessions.get(paneID);
  if (
    session &&
    (session.pending ||
      session.text !== session.document.text ||
      session.title !== session.document.title)
  )
    return;
  if (session) clearTimeout(session.timer);
  sessions.delete(paneID);
  retired.delete(paneID);
}
/** Keep open views and bounded arrangement Undo; dirty or pending writes retain their owner. */
export function trimNoteSessions(keep: ReadonlySet<string>): void {
  for (const paneID of new Set([...sessions.keys(), ...loading.keys()])) {
    if (keep.has(paneID)) retired.delete(paneID);
    else {
      retired.add(paneID);
      releaseRetired(paneID);
    }
  }
}
/** A typed task handoff carries only its new blank note. It never needs a private
 * read during agent dispatch, and retries cannot overwrite a person's edits. */
export function initializeTaskNote(paneID: string, input: NoteDocument): void {
  retired.delete(paneID);
  const document = noteSchema.parse(input);
  if (document.text || document.revision !== 0 || document.kind !== 'note')
    throw new Error(tr('A new task can only start with a blank note.'));
  const current = sessions.get(paneID);
  if (current) {
    if (current.document.id !== document.id)
      throw new Error(tr('This note view already belongs to another document.'));
    return;
  }
  sessions.set(paneID, {
    editorKey: crypto.randomUUID(),
    document,
    text: '',
    title: document.title,
  });
  notify();
}
export const noteLocked = (id: string) => removalLocks.has(id);
export async function prepareNoteTrash(id: string): Promise<void> {
  removalLocks.add(id);
  notify();
  await Promise.all(
    [...sessions]
      .filter(([, session]) => session.document.id === id)
      .map(([paneID]) => flushNote(paneID)),
  );
}
export function finishNoteTrash(id: string, trashed: boolean): void {
  removalLocks.delete(id);
  if (trashed) {
    trashedNotes.add(id);
    for (const [paneID, session] of sessions) {
      if (session.document.id !== id) continue;
      clearTimeout(session.timer);
      sessions.delete(paneID);
      retired.delete(paneID);
    }
  }
  notify();
}
export async function loadNote(paneID: string, id: string, refresh = false): Promise<void> {
  retired.delete(paneID);
  if (trashedNotes.has(id)) throw new Error(tr('This note was moved to Trash.'));
  const held = sessions.get(paneID);
  if (
    held &&
    (!refresh ||
      held.pending ||
      held.text !== held.document.text ||
      held.title !== held.document.title)
  )
    return;
  if (loading.has(paneID)) return loading.get(paneID);
  const pending = window.viewer
    .notes({ kind: 'read', id })
    .then((reply) => {
      if (trashedNotes.has(id)) return;
      if (reply.kind !== 'document') throw new Error(tr('Viewer couldn’t open this note.'));
      const latest = sessions.get(paneID);
      if (
        latest &&
        (latest.pending ||
          latest.text !== latest.document.text ||
          latest.title !== latest.document.title)
      )
        return;
      if (
        latest?.document.id === reply.document.id &&
        latest.document.revision === reply.document.revision
      )
        return;
      sessions.set(paneID, {
        editorKey: crypto.randomUUID(),
        document: reply.document,
        text: reply.document.text,
        title: reply.document.title,
      });
      notify();
    })
    .finally(() => {
      loading.delete(paneID);
      releaseRetired(paneID);
    });
  loading.set(paneID, pending);
  return pending;
}
export function changeNote(
  paneID: string,
  change: { text?: string; title?: string },
  options?: { fromEditor?: boolean },
): void {
  const session = sessions.get(paneID);
  if (!session || noteLocked(session.document.id)) return;
  Object.assign(session, change);
  // Text changed outside CodeMirror (such as accepted dictation) remounts the editor to show it.
  if (change.text !== undefined && !options?.fromEditor) session.editorKey = crypto.randomUUID();
  clearTimeout(session.timer);
  session.timer = setTimeout(() => {
    void flushNote(paneID).catch(() => {});
  }, 500);
  notify();
}
export async function flushNote(paneID: string): Promise<void> {
  const session = sessions.get(paneID);
  if (!session) return;
  clearTimeout(session.timer);
  session.timer = undefined;
  if (session.pending) {
    await session.pending;
    return flushNote(paneID);
  }
  if (session.text === session.document.text && session.title === session.document.title) return;
  const text = session.text,
    rawTitle = session.title,
    title = rawTitle.trim() || tr('Untitled note');
  session.pending = window.viewer
    .notes({
      kind: 'write',
      id: session.document.id,
      revision: session.document.revision,
      title,
      text,
    })
    .then((reply) => {
      if (reply.kind !== 'document')
        throw new Error(tr('Viewer couldn’t save this note. Try again.'));
      session.document = reply.document;
      if (session.title === rawTitle) session.title = reply.document.title;
      session.error = undefined;
    })
    .catch((error: unknown) => {
      session.error = errorText(error);
      throw error;
    })
    .finally(() => {
      session.pending = undefined;
      releaseRetired(paneID);
      notify();
    });
  notify();
  await session.pending;
  if (session.text !== session.document.text || session.title !== session.document.title)
    await flushNote(paneID);
}
export async function flushNotes(): Promise<void> {
  await Promise.all([...sessions.keys()].map(flushNote));
}

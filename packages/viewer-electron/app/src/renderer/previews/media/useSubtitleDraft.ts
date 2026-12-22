import { useEffect, useEffectEvent, useMemo, useSyncExternalStore } from 'react';
import { baseName } from '@/domain/workspaces/planes';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { registerEditingPlane } from '@/renderer/editing/planes';
import { getState, report } from '@/renderer/state/store';
import { discardSubtitleDraft, subtitleDraft } from './subtitle-drafts';

const never = () => () => {};
const zero = () => 0;

/**
 * Making subtitles from the recording a plane shows (ADR 0038). Only in a plane of its own, for a
 * file of the person's own; undefined elsewhere, as in Quick Look or an archive.
 */
export function useSubtitleDraft(context: PreviewContext) {
  const { resource } = context;
  const { entry } = resource;
  const paneID = context.editing?.paneID;
  const offered =
    !!paneID &&
    !resource.ranged &&
    !resource.derivation &&
    entry.kind === 'file' &&
    entry.path.startsWith('/') &&
    getState().bootstrap.platform === 'darwin';
  const draft = useMemo(
    () => (offered ? subtitleDraft(paneID, entry.path) : undefined),
    [offered, paneID, entry.path],
  );
  useSyncExternalStore(draft?.subscribe ?? never, draft?.snapshot ?? zero);
  const open = !!draft?.open;

  const save = async (): Promise<boolean> => {
    if (!draft || draft.blank) return false;
    try {
      return await draft.save();
    } catch (error) {
      report(error);
      return false;
    }
  };
  const done = async () => {
    if (!draft) return;
    if (draft.dirty) {
      const answer = await window.viewer.textPrompt('subtitles', baseName(entry.path));
      if (answer === 'cancel' || (answer === 'save' && !(await save()))) return;
    }
    draft.reset();
  };

  // the plane's Undo, Save and Close act on the subtitles, as they do on a text's edits
  const saveNow = useEffectEvent(save);
  const doneNow = useEffectEvent(done);
  useEffect(() => {
    if (!open || !draft || !paneID) return;
    const editor = () =>
      document.querySelector(`[data-pane="${CSS.escape(paneID)}"] .subtitle-editor`);
    return registerEditingPlane(paneID, {
      save: () => saveNow(),
      done: () => doneNow(),
      dirty: () => draft.dirty,
      discard: async () => discardSubtitleDraft(paneID, draft.path),
      editor: {
        undo: () => draft.phase === 'idle' && draft.undo(),
        redo: () => draft.phase === 'idle' && draft.redo(),
        selectAll: () => {
          const field = document.activeElement;
          if (field instanceof HTMLTextAreaElement) field.select();
          return true;
        },
        find: () => {},
        focus: () => editor()?.querySelector('textarea')?.focus(),
        hasFocus: () => !!editor()?.contains(document.activeElement),
        text: () => draft.state.map((line) => line.text).join('\n'),
        trimTrailingWhitespace: () => {},
      },
    });
  }, [open, draft, paneID]);

  return {
    draft,
    open,
    start: () => void draft?.start().catch(report),
    stop: () => void draft?.stop().catch(report),
    done: () => void done().catch(report),
  };
}
export type SubtitleMaking = ReturnType<typeof useSubtitleDraft>;

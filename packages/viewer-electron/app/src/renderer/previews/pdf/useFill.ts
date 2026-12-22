import { tr } from '@/domain/language/text';
import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from 'react';
import type { PageViewport, PDFDocumentProxy } from 'pdfjs-dist';
import { pdfFillProblem } from '@/domain/previews/documents/pdf-fill';
import { baseName } from '@/domain/workspaces/planes';
import { registerEditingPlane } from '@/renderer/editing/planes';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { announce, getState, report } from '@/renderer/state/store';
import { discardFillDraft, fillDraft } from './fill-drafts';
import { isFormField, isSigned, type FormField } from './fill-fields';

/** A page as it is laid out: what is filled in stands on it. */
export interface ShownPage {
  page: number;
  viewport: PageViewport;
}

/**
 * Filling in and marking a PDF where it is read (ADR 0037). Only in a plane of its own, on a file
 * of the person's own; what is written is kept in memory and goes into a copy.
 */
export function useFill(
  context: PreviewContext & { printable?: boolean },
  pdf: PDFDocumentProxy | null,
  shown: ShownPage | undefined,
  find: () => void,
) {
  const { resource, signal } = context;
  const paneID = context.editing?.paneID;
  const { entry } = resource;
  const offered =
    !!paneID &&
    context.printable !== false &&
    !resource.derivation &&
    !resource.ranged &&
    entry.kind === 'file' &&
    entry.extension.toLowerCase() === 'pdf' &&
    getState().bootstrap.platform === 'darwin';
  const draft = useMemo(
    () => (offered ? fillDraft(paneID, entry.path) : undefined),
    [offered, paneID, entry.path],
  );
  useSyncExternalStore(draft?.subscribe ?? never, draft?.snapshot ?? zero);
  const open = !!draft?.open;
  const [saving, setSaving] = useState(false);

  const [fields, setFields] = useState<{ page: number; items: FormField[] }>();
  const page = shown?.page;
  useEffect(() => {
    if (!open || !pdf || !page) return;
    let live = true;
    void pdf
      .getPage(page)
      .then((sheet) => sheet.getAnnotations())
      .then((items) => {
        if (live) setFields({ page, items: items.filter(isFormField) });
      })
      .catch(report);
    return () => {
      live = false;
    };
  }, [open, pdf, page]);

  const start = async () => {
    if (!draft || !pdf) return;
    const info = (await pdf.getMetadata()).info as Record<string, unknown>;
    const problem =
      pdfFillProblem({
        encrypted: !!info.EncryptFilterName,
        signed: !!info.IsSignaturesPresent && (await isSigned(resource.url, signal)),
      }) ??
      (info.IsXFAPresent && !info.IsAcroFormPresent
        ? tr('This form works only in Adobe Acrobat. Viewer can’t fill it in.')
        : undefined);
    if (signal.aborted) return;
    if (problem) announce(problem);
    else draft.setOpen(true);
  };
  const save = async (): Promise<boolean> => {
    if (!draft || draft.blank || saving) return false;
    setSaving(true);
    try {
      await draft.save(entry);
      return true;
    } catch (error) {
      report(error);
      return false;
    } finally {
      setSaving(false);
    }
  };
  const done = async () => {
    if (!draft) return;
    if (draft.dirty) {
      const answer = await window.viewer.textPrompt('form', baseName(entry.path));
      if (answer === 'cancel' || (answer === 'save' && !(await save()))) return;
      if (answer !== 'save') draft.clear();
    }
    draft.setOpen(false);
  };

  // the plane's Undo, Save and Close act on what is filled in, as they do on a text's edits
  const saveNow = useEffectEvent(save);
  const doneNow = useEffectEvent(done);
  const findNow = useEffectEvent(find);
  useEffect(() => {
    if (!open || !draft || !paneID) return;
    const plane = () => document.querySelector(`[data-pane="${CSS.escape(paneID)}"]`);
    return registerEditingPlane(paneID, {
      save: () => saveNow(),
      done: () => doneNow(),
      dirty: () => draft.dirty,
      discard: async () => {
        draft.clear();
        discardFillDraft(paneID, draft.path);
      },
      editor: {
        undo: () => draft.undo(),
        redo: () => draft.redo(),
        selectAll: () => {
          const field = document.activeElement;
          if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
            field.select();
          return true;
        },
        find: () => findNow(),
        focus: () => {},
        hasFocus: () => !!plane()?.querySelector('.pdf-viewer')?.contains(document.activeElement),
        text: () => '',
        trimTrailingWhitespace: () => {},
      },
    });
  }, [open, draft, paneID]);

  return {
    /** Undefined where this PDF cannot be filled in here, as in Quick Look or the Trash. */
    draft,
    open,
    saving,
    fields: fields && fields.page === page ? fields.items : [],
    start: () => void start().catch(report),
    save: () => void save(),
    done: () => void done().catch(report),
  };
}
const never = () => () => {};
const zero = () => 0;

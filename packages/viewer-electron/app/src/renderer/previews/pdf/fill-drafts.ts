import type { FileEntry } from '@/domain/contracts';
import type { PDFFieldValue, PDFMark } from '@/domain/previews/documents/pdf-fill';
import { baseName } from '@/domain/workspaces/planes';
import { holdsUnsaved, MemoryDraft, tellUnsaved } from '@/renderer/editing/memory-draft';
import { sourceVersion } from '@/domain/files/inspection';

export interface PlacedMark {
  id: string;
  mark: PDFMark;
}
export interface FillState {
  /** Answers by the name of their field, which may be shown in several places. */
  answers: Readonly<Record<string, PDFFieldValue>>;
  marks: readonly PlacedMark[];
}
const empty: FillState = { answers: {}, marks: [] };

/**
 * What a person is filling in on one plane's PDF, with its undo. It lives in this window's memory
 * and nowhere else: a form's answers and a signature are written only into the copy that is saved.
 */
export class FillDraft extends MemoryDraft<FillState> {
  /** The plane is filling in, not only reading. */
  open = false;
  constructor(path: string) {
    super(path, empty);
  }
  get blank(): boolean {
    return !this.state.marks.length && !Object.keys(this.state.answers).length;
  }
  setOpen(open: boolean) {
    this.open = open;
    this.endTyping();
    this.publish();
  }
  answer(name: string, value: PDFFieldValue) {
    this.change(
      { ...this.state, answers: { ...this.state.answers, [name]: value } },
      value.kind === 'text' ? name : undefined,
    );
  }
  add(mark: PDFMark): string {
    const id = crypto.randomUUID();
    this.change({ ...this.state, marks: [...this.state.marks, { id, mark }] });
    return id;
  }
  replace(id: string, mark: PDFMark) {
    this.change({
      ...this.state,
      marks: this.state.marks.map((item) => (item.id === id ? { id, mark } : item)),
    });
  }
  remove(id: string) {
    this.change({ ...this.state, marks: this.state.marks.filter((item) => item.id !== id) });
  }
  /** Starts the copy; it is written, with its progress and Undo, as any other file operation. */
  async save(entry: FileEntry) {
    const state = this.state;
    await window.viewer.pdfFill({
      path: entry.path,
      version: sourceVersion(entry),
      fill: { fields: Object.values(state.answers), marks: state.marks.map((item) => item.mark) },
    });
    this.markSaved(state);
  }
}

const drafts = new Map<string, FillDraft>();
/** The draft of a plane's PDF, kept while the plane shows something else or is off screen. */
export function fillDraft(paneID: string, path: string): FillDraft {
  const key = `${paneID}\n${path}`;
  let draft = drafts.get(key);
  if (!draft) drafts.set(key, (draft = new FillDraft(path)));
  return draft;
}
export function heldFillDraft(paneID: string, path: string): FillDraft | undefined {
  return drafts.get(`${paneID}\n${path}`);
}
export function discardFillDraft(paneID: string, path: string): void {
  drafts.delete(`${paneID}\n${path}`);
  tellUnsaved();
}
holdsUnsaved('form', () =>
  [...drafts.values()].filter((draft) => draft.dirty).map((draft) => baseName(draft.path)),
);

/** A signature's lines, from its own top left corner, y down, one unit wide. */
export interface Signature {
  lines: number[][];
  /** Its height, where its width is 1. */
  height: number;
}
let kept: Signature | undefined;
/** The last signature drawn, to use again until Viewer quits. It is never written to disk. */
export const keptSignature = () => kept;
export function keepSignature(signature: Signature | undefined): void {
  kept = signature;
}

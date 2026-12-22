import { randomUUID } from 'node:crypto';
import type { PDFFill } from '@/domain/previews/documents/pdf-fill';

/** Enough for the copies a person can still redo. */
const keptDrafts = 20;

/**
 * What a person wrote in a form and drew on its pages, between Save and the copy being written.
 * It stays in memory: the operation's record on disk names the draft and counts what is in it.
 */
export class PDFDrafts {
  private drafts = new Map<string, { path: string; fill: PDFFill }>();
  keep(path: string, fill: PDFFill): string {
    const id = randomUUID();
    this.drafts.set(id, { path, fill });
    if (this.drafts.size > keptDrafts) this.drafts.delete(this.drafts.keys().next().value!);
    return id;
  }
  /** The draft, for the file it was made for. */
  read(id: string, path: string): PDFFill {
    const draft = this.drafts.get(id);
    if (!draft || draft.path !== path)
      throw new Error('Viewer no longer has what was filled in here. Save the copy from the PDF.');
    return draft.fill;
  }
}

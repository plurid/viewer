/** ONE FILE'S CODES: a picture as its preview shows it, or a PDF drawn a page at a time. */
import type { FileEntry } from '@/domain/contracts';
import { codeBatchLimits, codeFileKind } from '@/domain/barcodes/batch';
import type { FoundCode, FoundCodes } from '@/domain/barcodes/found';
import { foundCodeLimit } from '@/domain/barcodes/found';
import { tr } from '@/domain/language/text';

/** The PDF pages all files of one reading may still take. */
export interface PageBudget {
  left: number;
}
/** Takes the codes of one picture or page; `page` is the PDF's, from 1. */
export type CodesFound = (codes: readonly FoundCode[], page?: number) => void;

/** Rejects as soon as `signal` aborts, whatever the work itself does about it. */
function stoppable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

const more = () =>
  tr('It holds more than the {foundCodeLimit} codes listed for one picture.', { foundCodeLimit });

async function readPicture(
  file: FileEntry,
  signal: AbortSignal,
  found: CodesFound,
): Promise<string | undefined> {
  const resource = await window.viewer.resource(file.path);
  const requestID = crypto.randomUUID();
  const cancel = () => void window.viewer.cancelDocument(resource.id, requestID).catch(() => {});
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    const read = await window.viewer.imageCodes(resource.id, requestID);
    found(read.codes);
    return read.truncated ? more() : undefined;
  } finally {
    signal.removeEventListener('abort', cancel);
    void window.viewer.release(resource.id).catch(() => {});
  }
}

async function readDocument(
  file: FileEntry,
  signal: AbortSignal,
  budget: PageBudget,
  found: CodesFound,
): Promise<string | undefined> {
  // PDF.js loads with the first PDF read, not with the window
  const { openLayoutDocument } = await import('@/renderer/layout/pdf');
  const document = await openLayoutDocument(file.path, signal);
  try {
    const count = document.pages.length;
    const last = Math.min(count, codeBatchLimits.pagesPerFile);
    let truncated = false;
    let page = 1;
    for (; page <= last && budget.left > 0; page++) {
      signal.throwIfAborted();
      budget.left--;
      // PNG: the reader takes nothing else, and fine bars keep their edges
      const drawn = await document.drawing(page, codeBatchLimits.pageSide, 'image/png');
      signal.throwIfAborted();
      const read: FoundCodes = await window.viewer.pictureCodes(drawn.data);
      signal.throwIfAborted();
      found(read.codes, page);
      truncated ||= read.truncated;
    }
    const pages = page - 1;
    if (pages < count) return tr('{pages} of its {count} pages were read.', { pages, count });
    return truncated ? more() : undefined;
  } finally {
    document.close();
  }
}

/**
 * Reads one file, handing over its codes as each page is read. Resolves to what was left out of
 * it, in words, or to nothing when all of it was read.
 */
export function readFileCodes(
  file: FileEntry,
  signal: AbortSignal,
  budget: PageBudget,
  found: CodesFound,
): Promise<string | undefined> {
  const live: CodesFound = (codes, page) => {
    if (!signal.aborted) found(codes, page);
  };
  return stoppable(
    codeFileKind(file) === 'pdf'
      ? readDocument(file, signal, budget, live)
      : readPicture(file, signal, live),
    signal,
  );
}

import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerURL from 'pdfjs-dist/build/pdf.worker.mjs?url';
import { paperInfo } from '../../../domain/previews/bibliography/papers';
import { rangedPDF } from './ranged';

// each range costs a server round trip, so fewer, larger ones than pdf.js's 64 KB
const rangedChunkBytes = 512 * 1024;

/**
 * Opens a PDF for reading. With `ranged`, it is read in the ranges its pages need, never whole:
 * a large PDF on a server (`Resource.ranged`).
 */
export function loadPDF(url: string, ranged?: { size: number; failed(error: unknown): void }) {
  GlobalWorkerOptions.workerSrc = workerURL;
  const local = new URL('/pdfjs/', document.baseURI).href;
  return getDocument({
    ...(ranged
      ? { range: rangedPDF(url, ranged.size, ranged.failed), rangeChunkSize: rangedChunkBytes }
      : { url }),
    disableAutoFetch: true,
    disableStream: true,
    enableXfa: false,
    useSystemFonts: true,
    cMapUrl: local + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: local + 'standard_fonts/',
    wasmUrl: local + 'wasm/',
  });
}

export async function inspectPaper(pdf: PDFDocumentProxy) {
  const meta = await pdf.getMetadata().catch(() => undefined);
  const info: Record<string, unknown> = { ...meta?.info };
  for (const [key, field] of Object.entries({
    Title: 'dc:title',
    Author: 'dc:creator',
    DOI: 'prism:doi',
    ISBN: 'prism:isbn',
    Abstract: 'dc:description',
  })) {
    const value = meta?.metadata?.get(field);
    if (!info[key] && value) info[key] = Array.isArray(value) ? value.join('; ') : value;
  }
  const text = await pdf
    .getPage(1)
    .then((page) => page.getTextContent())
    .catch(() => undefined);
  return paperInfo(
    info,
    text?.items
      .slice(0, 4000)
      .flatMap((item) => ('str' in item ? [item.str] : []))
      .join(' ') ?? '',
  );
}

export async function inspectLocalPDF(url: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const task = loadPDF(url);
  const stop = () => void task.destroy().catch(() => {});
  signal.addEventListener('abort', stop, { once: true });
  try {
    return await inspectPaper(await task.promise);
  } finally {
    signal.removeEventListener('abort', stop);
    if (!signal.aborted) await task.destroy();
  }
}

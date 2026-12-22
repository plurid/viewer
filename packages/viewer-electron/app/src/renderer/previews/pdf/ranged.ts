import { PDFDataRangeTransport } from 'pdfjs-dist';
import { sourceBytes } from '@/renderer/previews/binary/source';

/** The most one request for a range of a PDF asks for: pdf.js may ask for larger ones. */
const pieceBytes = 8 * 1024 * 1024;

/**
 * A PDF that pdf.js reads in the ranges its pages need, from a preview URL that answers ranges:
 * a large PDF on a server, of which only what is shown is read (ADR 0023). A range that cannot be
 * read is told to `failed`, since pdf.js would wait for it forever.
 */
export function rangedPDF(
  url: string,
  length: number,
  failed: (error: unknown) => void,
  request: typeof fetch = fetch,
): PDFDataRangeTransport {
  const stop = new AbortController();
  const bytes = sourceBytes(url, length, stop.signal, request);
  const transport = new PDFDataRangeTransport(length, null);
  const load = async (begin: number, end: number) => {
    const chunk = new Uint8Array(end - begin);
    try {
      for (let at = begin; at < end; at += pieceBytes) {
        chunk.set(await bytes.read(at, Math.min(pieceBytes, end - at)), at - begin);
      }
    } catch (error) {
      if (!stop.signal.aborted) failed(error);
      return;
    }
    if (stop.signal.aborted) return;
    try {
      transport.onDataRange(begin, chunk);
    } catch {
      // pdf.js stopped waiting for this range: no reader is left to give it to
    }
  };
  transport.requestDataRange = (begin, end) => void load(begin, end);
  transport.abort = () => stop.abort();
  return transport;
}

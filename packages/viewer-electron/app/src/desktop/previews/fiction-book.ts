import type { DocumentData } from '../../domain/services';
import { fictionBookLimits, readFictionBook } from '../../domain/previews/documents/fiction-book';
import { documentBytes } from './formats';
import { readingDocument } from './reading-book';

/** A FictionBook as the book reader reads an EPUB: chapters, with the book's pictures carried as
 * `data:` URLs, each within the reader's size and pixel bounds. Caller must hold a read
 * coordination claim for this file. */
export async function extractFictionBook(file: string): Promise<DocumentData> {
  const book = readFictionBook(await documentBytes(file, fictionBookLimits.bytes));
  return readingDocument(file, book);
}

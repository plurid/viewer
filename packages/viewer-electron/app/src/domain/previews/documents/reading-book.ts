import type { EPUBChapter } from './epub';

export const mobiFormats: readonly string[] = ['mobi', 'azw', 'azw3', 'prc'];

export interface BookImage {
  /** The path the book's chapters name it by: `images/1.jpg`. */
  path: string;
  type: string;
  data: Uint8Array;
}
export interface ReadingBook {
  /** `title`, `creator`, `language`, `date`, `publisher`, `subject` and `series`, as EPUB names them. */
  metadata: Record<string, string>;
  chapters: EPUBChapter[];
  images: BookImage[];
  /** Chapters, pictures or text past the reader's limits were left out. */
  truncated: boolean;
}

const signatures: readonly [
  type: string,
  extension: string,
  test: (data: Uint8Array) => boolean,
][] = [
  ['image/png', 'png', (data) => data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e],
  ['image/jpeg', 'jpg', (data) => data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff],
  ['image/gif', 'gif', (data) => data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46],
  [
    'image/webp',
    'webp',
    (data) => data[0] === 0x52 && data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42,
  ],
];

export function bookPicture(data: Uint8Array) {
  return signatures.find(([, , test]) => test(data));
}

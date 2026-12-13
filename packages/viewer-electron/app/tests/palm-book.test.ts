import { describe, expect, it } from 'vitest';
import { unpackPalmText } from '../src/domain/previews/documents/palm-records';
import { readPalmBook } from '../src/domain/previews/documents/palm-book';
import { samplePalmBook } from '../tools/playground/samples/palm-book';

describe('Mobipocket and Kindle books', () => {
  it('decodes overlapping PalmDOC matches and rejects invalid lookbacks and overflow', () => {
    const bytes = Uint8Array.from([65, 66, 0x80, 0x11, 0xe7, 2, 0xe9, 0xc3]);
    const output = new Uint8Array(10);
    expect(unpackPalmText(bytes, output)).toBe(10);
    expect(Array.from(output)).toEqual([65, 66, 65, 66, 65, 66, 32, 103, 233, 195]);
    for (const bad of [[0x80, 8], [0x80], [65, 0x80, 0], [3, 65], [0xfa, 0xfb]])
      expect(() => unpackPalmText(Uint8Array.from(bad), new Uint8Array(2))).toThrow(/record/i);
  });

  it.each(['mobi', 'azw3'])(
    'opens %s chapters and images and keeps search targets stable',
    (extension) => {
      const book = readPalmBook(samplePalmBook(extension));
      expect(book.metadata).toMatchObject({ title: 'The orchard', creator: 'A. Vale' });
      expect(book.chapters.map(({ title }) => title)).toEqual(['Winter', 'Spring']);
      expect(book.chapters[0]?.html).toContain('Pears in the cellar.');
      expect(book.chapters[1]?.html).toContain('The first blossoms.');
      expect(book.chapters[1]?.html).toContain('src="images/1.png"');
      expect(book.images).toMatchObject([{ path: 'images/1.png', type: 'image/png' }]);
      expect(book.truncated).toBe(false);
    },
  );

  it('refuses protected books, bad record offsets and hostile expansion sizes', () => {
    for (const [at, value, reason] of [
      [12, 2, /protected/i],
      [0, 17480, /compression/i],
    ] as const) {
      const file = samplePalmBook('mobi');
      file.writeUInt16BE(value, file.readUInt32BE(78) + at);
      expect(() => readPalmBook(file)).toThrow(reason);
    }
    const huge = samplePalmBook('mobi');
    huge.writeUInt32BE(0x7fffffff, huge.readUInt32BE(78) + 4);
    expect(() => readPalmBook(huge)).toThrow(/limit/i);
    const invalid = samplePalmBook('mobi');
    invalid.writeUInt32BE(1, 86);
    expect(() => readPalmBook(invalid)).toThrow(/record/i);
    expect(() => readPalmBook(new Uint8Array(100))).toThrow(/Mobipocket/i);
  });
});

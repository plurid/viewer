import type { ReadingBook } from './reading-book';
import { bookPicture } from './reading-book';
import { epubImageLimit } from './epub';
import { kindleChapters } from './kindle-index';
import type { PalmRecords } from './palm-records';
import { palmBookLimits, palmRecords, requireRecord } from './palm-records';
import { decodeEntities } from '@/domain/previews/saved-page';

function publication({ header }: PalmRecords, decoder: TextDecoder) {
  const title = decoder
    .decode(header.slice(header.number(84), header.number(88)))
    .replace(/\0/g, '')
    .trim();
  let cover: number | undefined;
  const data: Record<string, string> = { title: title.slice(0, 1000) };
  const names: Readonly<Record<number, string>> = {
    100: 'creator',
    101: 'publisher',
    106: 'date',
    503: 'title',
    524: 'language',
  };
  const at = 16 + header.number(20);
  if (at >= 132 && header.number(128) & 64) {
    requireRecord(header.tag(at) === 'EXTH');
    const end = at + header.number(at + 4);
    const count = header.number(at + 8);
    requireRecord(count <= 4096 && end <= header.bytes.length);
    let cursor = at + 12;
    for (let i = 0; i < count; i++) {
      const field = names[header.number(cursor)];
      const size = header.number(cursor + 4);
      requireRecord(size >= 8 && cursor + size <= end);
      if (header.number(cursor) === 201 && size === 12) cover = header.number(cursor + 8) + 1;
      if (field && size <= 8192) {
        const value = decoder
          .decode(header.slice(cursor + 8, size - 8))
          .replace(/\0/g, '')
          .trim();
        if (value)
          data[field] =
            field === 'creator' && data.creator
              ? (data.creator + ', ' + value).slice(0, 1000)
              : value.slice(0, 1000);
      }
      cursor += size;
    }
  }
  return { metadata: data, cover };
}

function legacyChapters(book: PalmRecords, decoder: TextDecoder) {
  const html = decoder.decode(book.text);
  const marker = /<mbp:pagebreak\b[^>]*>(?:<\/mbp:pagebreak\s*>)?/gi;
  const encoder = new TextEncoder();
  const sections: string[] = [];
  const offsets: number[] = [];
  let from = 0;
  let start = 0;
  const add = (to: number) => {
    const section = html.slice(from, to);
    if (/<img\b/i.test(section) || section.replace(/<[^<>]*>/g, '').trim()) {
      sections.push(section);
      offsets.push(start);
    }
  };
  for (const match of html.matchAll(marker)) {
    add(match.index);
    if (sections.length > palmBookLimits.chapters) break;
    const end = match.index + match[0].length;
    start +=
      decoder.encoding === 'utf-8' ? encoder.encode(html.slice(from, end)).length : end - from;
    from = end;
  }
  if (sections.length <= palmBookLimits.chapters) add(html.length);
  const find = (at: number) => {
    let low = 0,
      high = offsets.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (offsets[mid]! > at) high = mid;
      else low = mid + 1;
    }
    return Math.max(0, low - 1);
  };
  return sections.map((section) =>
    section.replace(
      /<a\b([^>]*)>/gi,
      (_, attributes: string) =>
        '<a' +
        attributes.replace(/\bfilepos\s*=\s*["']?(\d+)["']?/i, (all, position: string) =>
          Number(position) < book.text.length ? 'href="' + path(find(Number(position))) + '"' : all,
        ) +
        '>',
    ),
  );
}

const path = (index: number) => 'part-' + (index + 1) + '.html';

function modernChapters(book: PalmRecords, decoder: TextDecoder) {
  const { sections, owners } = kindleChapters(book);
  return sections.map((section) =>
    decoder
      .decode(section)
      .replace(/kindle:pos:fid:([a-v0-9]+):off:[a-v0-9]+/gi, (_all, id: string) => {
        const owner = owners[Number.parseInt(id, 32)];
        return owner === undefined ? '' : path(owner);
      }),
  );
}

function flowPicture(book: PalmRecords, id: number): number | undefined {
  const table = book.header.number(192);
  if (table >= book.count || id > 1024) return;
  const record = book.record(table);
  if (record.tag() !== 'FDST' || record.number(8) <= id) return;
  const start = record.number(12 + 8 * id);
  const end = record.number(16 + 8 * id);
  if (start >= end || end > book.text.length || end - start > 100_000) return;
  const reference = /<image\b[^>]*\bhref\s*=\s*["']kindle:embed:([a-v0-9]+)/i.exec(
    new TextDecoder().decode(book.text.subarray(start, end)),
  );
  return reference && reference[1] ? Number.parseInt(reference[1], 32) : undefined;
}

function chapterTitle(html: string, fallback: string) {
  const first = html.slice(0, 10000);
  for (const tag of ['h1', 'h2', 'p', 'title']) {
    const pattern = new RegExp('<' + tag + '\\b[^<>]*>([\\s\\S]{1,2048}?)</' + tag + '\\s*>', 'gi');
    for (const match of first.matchAll(pattern)) {
      const title = decodeEntities(match[1]!.replace(/<[^<>]*>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (title) return title.replace(/^"(.+)"$/, '$1').slice(0, 160);
    }
  }
  return fallback;
}

export function readPalmBook(bytes: Uint8Array): ReadingBook {
  const book = palmRecords(bytes);
  const encoding = book.header.number(28);
  if (encoding !== 65001 && encoding !== 1252)
    throw new Error('This book uses an unsupported text encoding.');
  const decoder = new TextDecoder(encoding === 65001 ? 'utf-8' : 'windows-1252');
  const { metadata, cover } = publication(book, decoder);
  const sections = book.mode >= 8 ? modernChapters(book, decoder) : legacyChapters(book, decoder);
  if (!sections.length) throw new Error('This book contains no readable chapters.');
  const images: ReadingBook['images'] = [];
  const known = new Map<number, string>();
  const flows = new Map<number, number | undefined>();
  let total = 0;
  let truncated = sections.length > palmBookLimits.chapters;
  const picture = (id: number) => {
    if (known.has(id)) return known.get(id);
    const record = book.header.number(108) + id - 1;
    if (id < 1 || record >= book.count || images.length >= 1000) return;
    const data = book.record(record).bytes;
    const signature = bookPicture(data);
    if (!signature || data.length > epubImageLimit || total + data.length > 16_000_000) return;
    const path = 'images/' + id + '.' + signature[1];
    known.set(id, path);
    total += data.length;
    images.push({ path, data, type: signature[0] });
    return path;
  };
  const chapters = sections.slice(0, palmBookLimits.chapters).map((source, index) => {
    let html = source.replace(/<img\b[^>]*>/gi, (tag) => {
      const old = /\brecindex\s*=\s*["']?(\d+)/i.exec(tag);
      const ref = /\bsrc\s*=\s*["']kindle:(embed|flow):([a-v0-9]+)/i.exec(tag);
      let id = old ? Number(old[1]) : ref ? Number.parseInt(ref[2]!, 32) : undefined;
      if (ref?.[1]?.toLowerCase() === 'flow' && id !== undefined) {
        if (!flows.has(id)) flows.set(id, flowPicture(book, id));
        id = flows.get(id);
      }
      const path = id !== undefined ? picture(id) : undefined;
      if (!path) {
        truncated = true;
        return '';
      }
      return '<img src="' + path + '">';
    });
    if (html.length > palmBookLimits.chapterCharacters) {
      html = html.slice(0, palmBookLimits.chapterCharacters);
      truncated = true;
    }
    return {
      title: chapterTitle(
        html,
        index === 0 && metadata.title ? metadata.title : 'Part ' + (index + 1),
      ),
      html,
      path: path(index),
    };
  });
  if (cover && !known.has(cover) && chapters[0]) {
    const coverPath = picture(cover);
    if (coverPath)
      chapters[0].html = '<img src="' + coverPath + '" alt="Cover">' + chapters[0].html;
  }
  return { metadata, chapters, images, truncated };
}

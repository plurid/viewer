import type { PalmRecords } from './palm-records';
import { palmBookLimits, requireRecord } from './palm-records';

interface Field {
  tag: number;
  unit: number;
  count?: number;
  length?: number;
}
interface Entry {
  key: string;
  tags: Map<number, number[]>;
}

/** Each index row starts with a label and bit fields describing the values that follow it.
 * Values are big-endian groups of seven bits, with the high bit set on the last group. */
function entry(bytes: Uint8Array, controls: number, layout: Uint8Array): Entry {
  const nameLength = bytes[0]!;
  const flags = 1 + nameLength;
  let cursor = flags + controls;
  requireRecord(cursor <= bytes.length);
  const number = () => {
    let value = 0;
    for (let index = 0; index < 5; index++) {
      const current = bytes[cursor++];
      requireRecord(current !== undefined);
      value = value * 128 + (current & 127);
      if (current & 128) return value;
    }
    throw new Error('The Kindle index contains an invalid number.');
  };
  const fields: Field[] = [];
  let control = 0;
  for (let index = 0; index < layout.length; index += 4) {
    if (layout[index + 3]) {
      control++;
      continue;
    }
    const tag = layout[index]!;
    const unit = layout[index + 1]!;
    const mask = layout[index + 2]!;
    requireRecord(control < controls && unit > 0 && unit <= 8 && mask);
    const bits = bytes[flags + control]! & mask;
    if (!bits) continue;
    const low = mask & -mask;
    if (bits === mask && mask !== low) fields.push({ tag, unit, length: number() });
    else fields.push({ tag, unit, count: (bits / low) * unit });
  }
  const tags = new Map<number, number[]>();
  for (const { tag, length, count } of fields) {
    const values: number[] = [];
    const end = cursor + (length ?? 0);
    requireRecord(end <= bytes.length);
    while (cursor < end || values.length < (count ?? 0)) {
      requireRecord(values.length < 128);
      values.push(number());
    }
    if (length !== undefined) requireRecord(cursor === end);
    tags.set(tag, values);
  }
  return { key: new TextDecoder().decode(bytes.subarray(1, flags)), tags };
}

function table(book: PalmRecords, start: number) {
  const header = book.record(start);
  requireRecord(header.tag() === 'INDX');
  const first = header.number(4);
  requireRecord(header.tag(first) === 'TAGX');
  const controls = header.number(first + 8);
  const size = header.number(first + 4);
  requireRecord(size >= 16 && size <= 512 && size % 4 === 0 && controls <= 16);
  const layout = header.slice(first + 12, size - 12);
  const pages = header.number(24);
  requireRecord(pages <= 512 && start + pages < book.count);
  const entries: Entry[] = [];
  for (let page = 1; page <= pages; page++) {
    const record = book.record(start + page);
    const at = record.number(20);
    const count = record.number(24);
    requireRecord(record.tag() === 'INDX' && record.tag(at) === 'IDXT');
    requireRecord(entries.length + count <= palmBookLimits.entries);
    for (let index = 0; index < count; index++) {
      const from = record.word(at + 4 + 2 * index);
      const to = index + 1 < count ? record.word(at + 6 + 2 * index) : at;
      requireRecord(from < to && to <= at);
      entries.push(entry(record.slice(from, to - from), controls, layout));
    }
  }
  return entries;
}

export function kindleIndexes(book: PalmRecords) {
  const fragments = table(book, book.header.number(248));
  const skeletons = table(book, book.header.number(252));
  return { fragments, skeletons };
}

/** A KF8 chapter consists of a skeleton followed by spans of markup. Their insertion
 * positions refer to the reconstructed byte stream, before decoding UTF-8. */
export function kindleChapters(book: PalmRecords) {
  const { fragments, skeletons } = kindleIndexes(book);
  const owners: number[] = [];
  const sections: Uint8Array[] = [];
  let next = 0;
  let previousEnd = 0;
  for (const [index, skeleton] of skeletons.entries()) {
    const count = skeleton.tags.get(1)?.[0];
    const [start, length] = skeleton.tags.get(6) ?? [];
    requireRecord(start !== undefined && length !== undefined && count !== undefined);
    requireRecord(
      start >= previousEnd &&
        start + length <= book.text.length &&
        next + count <= fragments.length,
    );
    const pieces: Uint8Array[] = [];
    let cursor = start;
    let inserted = 0;
    const end = start + length;
    for (let i = 0; i < count; i++) {
      const fragment = fragments[next]!;
      const at = Number(fragment.key) - inserted;
      const [offset, bytes] = fragment.tags.get(6) ?? [];
      requireRecord(
        fragment.tags.get(3)?.[0] === index &&
          Number.isSafeInteger(at) &&
          at >= cursor &&
          at <= end,
      );
      requireRecord(
        offset === inserted && bytes !== undefined && end + offset + bytes <= book.text.length,
      );
      pieces.push(
        book.text.subarray(cursor, at),
        book.text.subarray(end + offset, end + offset + bytes),
      );
      inserted += bytes;
      cursor = at;
      owners[next++] = index;
    }
    previousEnd = end + inserted;
    const section = new Uint8Array(length + inserted);
    let at = 0;
    for (const piece of pieces) {
      section.set(piece, at);
      at += piece.length;
    }
    section.set(book.text.subarray(cursor, end), at);
    sections.push(section);
  }
  requireRecord(next === fragments.length && sections.length > 0);
  return { sections, owners };
}

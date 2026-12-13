export const palmBookLimits = {
  bytes: 64_000_000,
  textBytes: 24_000_000,
  records: 32_768,
  entries: 50_000,
  chapters: 300,
  chapterCharacters: 400_000,
};

export function requireRecord(condition: unknown): asserts condition {
  if (!condition) throw new Error('This book contains an incomplete or invalid record.');
}

export class RecordBytes {
  readonly view: DataView;
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  word(offset: number) {
    requireRecord(offset >= 0 && offset + 2 <= this.bytes.length);
    return this.view.getUint16(offset);
  }
  number(offset: number) {
    requireRecord(offset >= 0 && offset + 4 <= this.bytes.length);
    return this.view.getUint32(offset);
  }
  slice(start: number, length: number) {
    requireRecord(start >= 0 && length >= 0 && start + length <= this.bytes.length);
    return this.bytes.subarray(start, start + length);
  }
  tag(offset = 0, length = 4) {
    return new TextDecoder('latin1').decode(this.slice(offset, length));
  }
}

/** Text records end with reverse length fields and, optionally, overlapping UTF-8 bytes.
 * Neither participates in decompression. */
function content(data: Uint8Array, flags: number) {
  let end = data.length;
  for (let bits = flags >>> 1; bits; bits >>>= 1) {
    if (!(bits & 1)) continue;
    let length = 0;
    for (let i = 1; i <= 4; i++) {
      const byte = data[end - i];
      requireRecord(byte !== undefined);
      length += (byte & 127) * 2 ** (7 * (i - 1));
      if (byte & 128) {
        requireRecord(length >= i && length <= end);
        end -= length;
        break;
      }
      requireRecord(i < 4);
    }
  }
  if (flags & 1) end -= 1 + (data[end - 1]! & 3);
  requireRecord(end >= 0);
  return data.subarray(0, end);
}

/** PalmDOC byte pairs never reach into another record, even when a match overlaps itself. */
export function unpackPalmText(input: Uint8Array, output: Uint8Array): number {
  let used = 0;
  const put = (value: number) => {
    requireRecord(used < output.length);
    output[used++] = value;
  };
  for (let index = 0; index < input.length; index++) {
    const byte = input[index]!;
    if (byte === 0 || (byte >= 9 && byte < 128)) put(byte);
    else if (byte < 9) {
      requireRecord(index + byte < input.length);
      for (let i = 0; i < byte; i++) put(input[++index]!);
    } else if (byte >= 192) {
      put(32);
      put(byte ^ 128);
    } else {
      requireRecord(++index < input.length);
      const pair = ((byte & 63) << 8) | input[index]!;
      const distance = pair >>> 3;
      requireRecord(distance > 0 && distance <= used);
      for (let i = 0; i < (pair & 7) + 3; i++) put(output[used - distance]!);
    }
  }
  return used;
}

export function palmRecords(bytes: Uint8Array) {
  if (bytes.length > palmBookLimits.bytes)
    throw new Error('This book exceeds the 64 MB file limit.');
  const file = new RecordBytes(bytes);
  if (bytes.length < 86 || file.tag(60, 8) !== 'BOOKMOBI')
    throw new Error('This file does not contain a Mobipocket or Kindle book.');
  const count = file.word(76);
  requireRecord(count > 1 && count <= palmBookLimits.records);
  const offsets: number[] = [];
  for (let i = 0; i < count; i++) {
    const at = file.number(78 + i * 8);
    requireRecord(at >= (offsets.at(-1) ?? 78 + 8 * count) && at <= bytes.length);
    offsets.push(at);
  }
  const record = (index: number) => {
    requireRecord(Number.isInteger(index) && index >= 0 && index < count);
    return new RecordBytes(bytes.subarray(offsets[index], offsets[index + 1]));
  };
  const header = record(0);
  requireRecord(header.tag(16) === 'MOBI' && header.number(20) >= 96);
  if (header.word(12)) throw new Error('This book is protected. Open it in its authorized reader.');
  const compression = header.word(0);
  if (compression !== 1 && compression !== 2)
    throw new Error('This book uses an unsupported compression method.');
  const length = header.number(4);
  const block = header.word(10);
  const records = header.word(8);
  const mode = header.number(36);
  const flags = header.number(20) >= 228 && mode >= 5 ? header.word(242) : 0;
  if (length > palmBookLimits.textBytes)
    throw new Error('Book text exceeds the 24 MB reading limit.');
  requireRecord(length > 0 && block > 0 && records < count && length <= records * block);
  const text = new Uint8Array(length);
  let written = 0;
  for (let i = 1; i <= records; i++) {
    const data = content(record(i).bytes, flags);
    const target = text.subarray(written, written + block);
    if (compression === 2) written += unpackPalmText(data, target);
    else {
      requireRecord(data.length <= target.length);
      target.set(data);
      written += data.length;
    }
  }
  requireRecord(written === length);
  return { header, record, text, count, mode };
}

export type PalmRecords = ReturnType<typeof palmRecords>;

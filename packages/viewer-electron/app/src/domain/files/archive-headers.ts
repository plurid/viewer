/**
 * What an archive's own bytes say beyond its kind: that it is one volume of several, that its
 * headers are encrypted, or which of its files are. Viewer reads only the few header fields named
 * here; every offset is checked against the bytes given.
 */

const rar4Mark = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00];
const rar5Mark = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00];
const sevenZipMark = [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c];
const zipSpanMark = [0x50, 0x4b, 0x07, 0x08];
/** The 7-Zip coder that encrypts with AES-256. */
const sevenZipAES = [0x06, 0xf1, 0x07, 0x01];

const starts = (bytes: Uint8Array, mark: readonly number[]) =>
  bytes.length >= mark.length && mark.every((byte, index) => bytes[index] === byte);

function includes(bytes: Uint8Array, mark: readonly number[]): boolean {
  for (let at = 0; at + mark.length <= bytes.length; at++)
    if (mark.every((byte, index) => bytes[at + index] === byte)) return true;
  return false;
}

interface RarNumber {
  value: number;
  next: number;
}
/** A RAR 5 number: seven bits a byte, low bits first, the high bit set while more follow. */
function rarNumber(bytes: Uint8Array, at: number): RarNumber | undefined {
  let value = 0;
  for (let index = 0; index < 10; index++) {
    const byte = bytes[at + index];
    if (byte === undefined) return undefined;
    value += (byte & 0x7f) * 2 ** (7 * index);
    if (!Number.isSafeInteger(value)) return undefined;
    if (!(byte & 0x80)) return { value, next: at + index + 1 };
  }
  return undefined;
}

export type ArchiveHeadState = 'split' | 'encrypted';

/** A RAR 5 archive, whose blocks `rarBlock` reads from `rarFirstBlock` on. */
export const isRAR5 = (head: Uint8Array) => starts(head, rar5Mark);
export const rarFirstBlock = rar5Mark.length;

/** `head` is the start of the file; 64 bytes are enough. */
export function archiveHeadState(head: Uint8Array): ArchiveHeadState | undefined {
  // a split ZIP's first part opens with the spanning mark where a whole one has an entry
  if (starts(head, zipSpanMark)) return 'split';
  if (isRAR5(head)) {
    const block = rarBlock(head.subarray(rarFirstBlock));
    if (!block || 'needed' in block) return undefined;
    // an encryption header in place of the main one: the headers themselves are encrypted
    if (block.type === rarBlockTypes.encryption) return 'encrypted';
    return block.volume ? 'split' : undefined;
  }
  // RAR 4: a two-byte checksum, the main header's type, then its flags
  if (starts(head, rar4Mark) && head.length >= 12 && head[9] === 0x73) {
    const flags = head[10]! | (head[11]! << 8);
    if (flags & 0x0080) return 'encrypted';
    if (flags & 0x0001) return 'split';
  }
  return undefined;
}

export const rarBlockTypes = { main: 1, file: 2, service: 3, encryption: 4, end: 5 } as const;

export interface RarBlock {
  type: number;
  /** Bytes from the start of this block to the start of the next. */
  length: number;
  /** A main header of one volume of several. */
  volume?: boolean;
  /** A file header's name, and whether a password closes its data. */
  file?: { name: string; directory: boolean; encrypted: boolean };
}
/** The bytes given end before the block's header does: read `needed` from its start. */
export interface RarBlockShort {
  needed: number;
}

const rarHeaderLimit = 2 * 1024 * 1024;
const rarName = new TextDecoder('utf-8');

/** One RAR 5 block, from the bytes at its start. Nothing for bytes that are not a block. */
export function rarBlock(bytes: Uint8Array): RarBlock | RarBlockShort | undefined {
  // a checksum of four bytes, then the header's size counted from the field after it
  const size = rarNumber(bytes, 4);
  if (!size || !size.value || size.value > rarHeaderLimit) return undefined;
  const end = size.next + size.value;
  if (end > bytes.length) return { needed: end };
  const header = bytes.subarray(0, end);
  const type = rarNumber(header, size.next);
  const flags = type && rarNumber(header, type.next);
  if (!type || !flags) return undefined;
  let at = flags.next;
  let extra = 0;
  let data = 0;
  if (flags.value & 1) {
    const field = rarNumber(header, at);
    if (!field) return undefined;
    extra = field.value;
    at = field.next;
  }
  if (flags.value & 2) {
    const field = rarNumber(header, at);
    if (!field) return undefined;
    data = field.value;
    at = field.next;
  }
  if (extra > end - at || !Number.isSafeInteger(end + data)) return undefined;
  const block: RarBlock = { type: type.value, length: end + data };
  if (type.value === rarBlockTypes.main) {
    const archive = rarNumber(header, at);
    if (archive) block.volume = !!(archive.value & 1);
    return block;
  }
  if (type.value !== rarBlockTypes.file) return block;
  const fileFlags = rarNumber(header, at);
  const unpacked = fileFlags && rarNumber(header, fileFlags.next);
  const attributes = unpacked && rarNumber(header, unpacked.next);
  if (!fileFlags || !attributes) return undefined;
  // a modification time and a checksum of four bytes each, when the flags say so
  at = attributes.next + (fileFlags.value & 2 ? 4 : 0) + (fileFlags.value & 4 ? 4 : 0);
  const compression = rarNumber(header, at);
  const host = compression && rarNumber(header, compression.next);
  const length = host && rarNumber(header, host.next);
  if (!length || length.next + length.value > end - extra) return undefined;
  const name = rarName.decode(header.subarray(length.next, length.next + length.value));
  // the extra area closes the header: records of a size, a type and their data
  let encrypted = false;
  at = end - extra;
  while (at < end) {
    const record = rarNumber(header, at);
    const kind = record && rarNumber(header, record.next);
    if (!record || !kind || !record.value || record.next + record.value > end) break;
    if (kind.value === 1) encrypted = true;
    at = record.next + record.value;
  }
  block.file = { name, directory: !!(fileFlags.value & 1), encrypted };
  return block;
}

/** Where a 7-Zip archive keeps its list of files, from the 32 bytes at its start. */
export function sevenZipHeader(
  head: Uint8Array,
  size: number,
): { at: number; length: number } | undefined {
  if (!starts(head, sevenZipMark) || head.length < 32) return undefined;
  const view = new DataView(head.buffer, head.byteOffset, 32);
  const offset = view.getBigUint64(12, true);
  const length = view.getBigUint64(20, true);
  const limit = BigInt(size);
  if (!length || offset > limit || length > limit || 32n + offset + length > limit)
    return undefined;
  return { at: Number(32n + offset), length: Number(length) };
}

/** A 7-Zip list of files that is itself packed with the AES coder: its names are encrypted. */
export function sevenZipHeaderEncrypted(header: Uint8Array): boolean {
  return header[0] === 0x17 && includes(header.subarray(0, 4096), sevenZipAES);
}

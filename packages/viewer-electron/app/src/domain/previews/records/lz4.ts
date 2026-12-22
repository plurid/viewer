import { asView } from '@/domain/previews/data/bytes';
import { capacity, maxBytes, valid } from './column-limits';

/** Arrow uses a frame with one or more blocks. Each reference must resolve to bytes already written. */
export function lz4Frame(bytes: Uint8Array, length: number): Uint8Array {
  const view = asView(bytes);
  capacity(Number.isSafeInteger(length) && length >= 0 && length <= maxBytes);
  valid(bytes.length >= 11 && view.getUint32(0, true) === 0x184d2204);
  const flags = bytes[4]!;
  valid((flags & 0xc3) === 0x40);
  const sizeCode = (bytes[5]! >> 4) & 7;
  valid(sizeCode >= 4);
  const blockLimit = 1 << (8 + sizeCode * 2);
  let at = 6;
  if (flags & 8) {
    valid(Number(view.getBigUint64(at, true)) === length);
    at += 8;
  }
  at++;
  const result = new Uint8Array(length);
  let emitted = 0;
  while (at + 4 <= bytes.length) {
    const block = view.getUint32(at, true);
    at += 4;
    if (!block) {
      valid(at + (flags & 4 ? 4 : 0) === bytes.length && emitted === length);
      return result;
    }
    const size = block & 0x7fffffff;
    const end = at + size,
      start = emitted;
    valid(size > 0 && size <= blockLimit && end <= bytes.length);
    if (block >>> 31) {
      valid(emitted + size <= length);
      result.set(bytes.subarray(at, end), emitted);
      emitted += size;
      at = end;
    } else {
      const run = (n: number) => {
        if (n === 15) {
          let next;
          do {
            valid(at < end);
            next = bytes[at++]!;
            n += next;
          } while (next === 255);
        }
        return n;
      };
      while (at < end) {
        const token = bytes[at++]!;
        const literals = run(token >>> 4);
        valid(at + literals <= end && emitted + literals <= length);
        result.set(bytes.subarray(at, at + literals), emitted);
        emitted += literals;
        at += literals;
        if (at === end) break;
        valid(at + 2 <= end);
        const offset = view.getUint16(at, true);
        at += 2;
        const count = run(token & 15) + 4;
        valid(offset && offset <= emitted - (flags & 32 ? start : 0) && emitted + count <= length);
        for (let i = 0; i < count; i++) {
          result[emitted] = result[emitted - offset]!;
          emitted++;
        }
      }
      valid(emitted - start <= blockLimit);
    }
    if (flags & 16) at += 4;
  }
  valid(false);
}

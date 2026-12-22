/**
 * RAR 5 volumes with their files stored as they are: no program here makes a RAR archive. Each
 * volume is the signature, a main header, one file header with its share of the data, and an end.
 */
import { crc32 } from 'node:zlib';

const mark = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);
function number(value: number): Buffer {
  const bytes: number[] = [];
  do {
    const rest = Math.floor(value / 128);
    bytes.push((value % 128) | (rest ? 0x80 : 0));
    value = rest;
  } while (value);
  return Buffer.from(bytes);
}
function block(...fields: Buffer[]): Buffer {
  const header = Buffer.concat(fields);
  const sized = Buffer.concat([number(header.length), header]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32LE(crc32(sized));
  return Buffer.concat([sum, sized]);
}

/** The volumes of an archive that holds `name`, its data cut into `parts` shares. */
export function rarVolumes(name: string, data: Buffer, parts: number): Buffer[] {
  const share = Math.ceil(data.length / parts);
  return Array.from({ length: parts }, (_item, index) => {
    const piece = data.subarray(index * share, (index + 1) * share);
    const last = index === parts - 1;
    // the data follows; it goes on from the volume before, and into the next
    const flags = 2 | (index ? 8 : 0) | (last ? 0 : 16);
    const sum = Buffer.alloc(4);
    // the checksum of the whole file closes its last share, and each other has its own
    sum.writeUInt32LE(crc32(last ? data : piece));
    const encoded = Buffer.from(name);
    return Buffer.concat([
      mark,
      // a volume; from the second on, with its number
      block(number(1), number(0), number(index ? 3 : 1), ...(index ? [number(index)] : [])),
      block(
        number(2),
        number(flags),
        number(piece.length),
        number(4),
        number(data.length),
        number(0o100644),
        sum,
        number(0),
        number(1),
        number(encoded.length),
        encoded,
      ),
      piece,
      block(number(5), number(0), number(last ? 0 : 1)),
    ]);
  });
}

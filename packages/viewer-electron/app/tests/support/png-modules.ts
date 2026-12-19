import { inflateSync } from 'node:zlib';

/** The pixels of a one-bit PNG as Viewer writes a code: 1 for dark. */
export function readCodePNG(file: Uint8Array): {
  side: number;
  pixel(x: number, y: number): number;
} {
  const bytes = Buffer.from(file);
  let side = 0;
  const data: Buffer[] = [];
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (type === 'IHDR') side = bytes.readUInt32BE(offset + 8);
    if (type === 'IDAT') data.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const rows = inflateSync(Buffer.concat(data));
  const stride = 1 + Math.ceil(side / 8);
  return {
    side,
    pixel: (x, y) => (rows[y * stride + 1 + (x >>> 3)]! >>> (7 - (x & 7))) & 1,
  };
}

/** The modules of a code drawn with `quiet` light modules around it, from its picture. */
export function pngModules(file: Uint8Array, quiet = 4): { size: number; modules: Uint8Array } {
  const picture = readCodePNG(file);
  // the first dark pixel on the diagonal is the corner of the top left finder
  let first = 0;
  while (first < picture.side && !picture.pixel(first, first)) first++;
  const scale = first / quiet;
  const size = picture.side / scale - quiet * 2;
  const modules = new Uint8Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      modules[y * size + x] = picture.pixel((x + quiet) * scale, (y + quiet) * scale);
  return { size, modules };
}

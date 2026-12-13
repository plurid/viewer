import { Unzlib } from 'fflate';
import { asView } from './bytes';

/** Limit each push as well as total decoded data. fflate leaves the Adler-32 check to the caller. */
export function inflateChecked(bytes: Uint8Array, limit: number) {
  if (bytes.length < 6) throw new Error('The compressed data is damaged or incomplete.');
  const pieces: Uint8Array[] = [];
  let size = 0,
    a = 1,
    b = 0;
  const stream = new Unzlib((chunk) => {
    size += chunk.length;
    if (size > limit) throw new Error('The derived preview exceeds its memory limit.');
    pieces.push(chunk);
    for (let i = 0; i < chunk.length; i++) {
      a = (a + chunk[i]!) % 65521;
      b = (b + a) % 65521;
    }
  });
  const piece = 4096;
  for (let offset = 0; offset < bytes.length; offset += piece)
    stream.push(bytes.subarray(offset, offset + piece), offset + piece >= bytes.length);
  if (asView(bytes).getUint32(bytes.length - 4) !== b * 65536 + a)
    throw new Error('The compressed data is damaged or incomplete.');
  if (pieces.length === 1) return pieces[0]!;
  const result = new Uint8Array(size);
  let start = 0;
  for (const chunk of pieces) {
    result.set(chunk, start);
    start += chunk.length;
  }
  return result;
}

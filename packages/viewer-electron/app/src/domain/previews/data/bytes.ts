/** Random access to one granted resource. A short read always fails. */
export interface PreviewBytes {
  size: number;
  read(start: number, length: number): Promise<Uint8Array>;
}

export function asView(data: Uint8Array): DataView {
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

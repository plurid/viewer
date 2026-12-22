import { CompressionType, Type, setCompressionCodec, tableFromIPC } from '@uwdata/flechette';
import { decompressZstd } from 'hyparquet-compressors';
import { asView, type PreviewBytes } from '@/domain/previews/data/bytes';
import { capacity, maxBytes, valid, type DataColumns } from './column-limits';
import { lz4Frame } from './lz4';

function readIPC(bytes: Uint8Array) {
  let remaining = maxBytes;
  const codec = (decompress: (input: Uint8Array, length: number) => Uint8Array) => ({
    encode() {
      throw new Error('Read only.');
    },
    decode(input: Uint8Array, length: number) {
      capacity(Number.isSafeInteger(length) && length >= 0 && (remaining -= length) >= 0);
      const expanded = decompress(input, length);
      valid(expanded.length === length);
      return expanded;
    },
  });
  setCompressionCodec(CompressionType.LZ4_FRAME, codec(lz4Frame));
  setCompressionCodec(
    CompressionType.ZSTD,
    codec((data, length) => decompressZstd(data, new Uint8Array(length))),
  );
  return tableFromIPC(bytes, { useBigInt: true, useDate: true });
}

export async function arrowColumns(source: PreviewBytes, extension: string): Promise<DataColumns> {
  capacity(source.size <= maxBytes);
  valid(source.size >= 16);
  const bytes = await source.read(0, source.size);
  const marker = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 6));
  const isFile = marker(0) === 'ARROW1';
  if (isFile) {
    valid(marker(bytes.length - 6) === 'ARROW1');
    const footer = asView(bytes).getUint32(bytes.length - 10, true);
    valid(footer > 0 && footer <= bytes.length - 18);
    capacity(footer <= 4 * 1024 * 1024);
  } else valid(asView(bytes).getUint32(0, true) === 0xffffffff);
  const table = readIPC(bytes.byteOffset ? new Uint8Array(bytes) : bytes);
  const fields = table.schema.fields.map(({ name, type }) => {
    const label =
      Object.keys(Type).find((key) => Type[key as keyof typeof Type] === type.typeId) ?? 'Unknown';
    return { name, type: label + ('bitWidth' in type ? String(type.bitWidth) : '') };
  });
  return {
    format: extension === 'feather' ? 'Feather v2' : isFile ? 'Arrow' : 'Arrow stream',
    count: table.numRows,
    fields,
    value: (r, c) => table.getChildAt(c)!.at(r),
  };
}

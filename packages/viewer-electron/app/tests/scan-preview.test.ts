import { it, expect } from 'vitest';
import { byteSource } from './support/byte-source';
import { dicomData, niftiData } from '../tools/playground/samples/scans';
import { dicom } from '../src/domain/previews/arrays/dicom';
import { nifti } from '../src/domain/previews/arrays/nifti';
import { waves } from '../tools/playground/samples/arrays';
import { gzipSync } from 'fflate';

it.each([false, true])(
  'reads signed 12-bit monochrome DICOM, implicit %s, without returning any patient tags',
  async (implicit) => {
    const [series] = await dicom(byteSource(dicomData(implicit)));
    expect(series!.info).toMatchObject({
      width: 64,
      height: 48,
      frames: 2,
      medical: true,
      format: 'DICOM',
      type: 'int12',
    });
    const slice = await series!.read(1);
    expect([...slice.values.slice(0, 100)]).toEqual(
      waves(2)
        .slice(64 * 48, 64 * 48 + 100)
        .map((n) => n * 2 - 10),
    );
    expect(JSON.stringify(series)).not.toMatch(/PRIVATE|17659|UNRELATED/i);
  },
);
it('refuses encapsulated and partial image data', async () => {
  const data = dicomData(false);
  data.write('1.2.840.10008.1.2.4', data.indexOf('1.2.840.10008.1.2.1'));
  await expect(dicom(byteSource(data))).rejects.toThrow(/uncompressed/);
  await expect(dicom(byteSource(dicomData(true).subarray(0, 760)))).rejects.toThrow();
});
it.each([1, 2])(
  'reads NIfTI-%d in either byte order and expands a bounded gzip stream',
  async (v) => {
    for (const be of [true, false]) {
      const raw = niftiData(v, be);
      for (const data of [raw, gzipSync(raw)]) {
        const [series] = await nifti(byteSource(data));
        expect(series!.info).toMatchObject({
          width: 64,
          height: 48,
          frames: 3,
          medical: true,
          format: 'NIfTI-' + v,
        });
        expect((await series!.read(2)).values[0]).toBe(waves(3)[64 * 48 * 2]! * 0.5 - 5);
        expect(JSON.stringify(series)).not.toMatch(/PRIVATE/);
      }
    }
  },
);
it('refuses data outside a NIfTI volume, split pairs and invalid headers', async () => {
  for (const patch of [
    (b: Buffer) => b.writeFloatLE(16, 108),
    (b: Buffer) => b.write('ni1', 344),
    (b: Buffer) => b.writeInt16LE(0, 42),
  ]) {
    const file = niftiData(1, false);
    patch(file);
    await expect(nifti(byteSource(file))).rejects.toThrow();
  }
});

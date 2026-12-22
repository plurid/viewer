import type { Sample } from '@tools/playground/types';
import { gzipSync } from 'fflate';
import { waves } from './arrays';
import { sample } from './documents';

function element(
  group: number,
  tag: number,
  vr: string,
  value: string | number | Buffer,
  implicit = false,
) {
  let bytes: Buffer;
  if (typeof value === 'number') {
    bytes = Buffer.alloc(vr === 'UL' ? 4 : 2);
    bytes.writeUIntLE(value, 0, bytes.length);
  } else if (typeof value === 'string')
    bytes = Buffer.from(value + (value.length % 2 ? (vr === 'UI' ? '\0' : ' ') : ''));
  else bytes = value;
  const wide = !implicit && ['OB', 'OW'].includes(vr);
  const header = Buffer.alloc(wide ? 12 : 8);
  header.writeUInt16LE(group, 0);
  header.writeUInt16LE(tag, 2);
  if (!implicit) header.write(vr, 4);
  if (wide || implicit) header.writeUInt32LE(bytes.length, wide ? 8 : 4);
  else header.writeUInt16LE(bytes.length, 6);
  return Buffer.concat([header, bytes]);
}
export function dicomData(implicit = false) {
  const syntax = implicit ? '1.2.840.10008.1.2' : '1.2.840.10008.1.2.1';
  const sop = '1.2.840.10008.5.1.4.1.1.7.3',
    instance = '2.25.17659';
  const preamble = Buffer.alloc(132);
  preamble.write('DICM', 128);
  const meta = Buffer.concat([
    element(2, 1, 'OB', Buffer.from([0, 1])),
    element(2, 2, 'UI', sop),
    element(2, 3, 'UI', instance),
    element(2, 16, 'UI', syntax),
    element(2, 18, 'UI', '2.25.398912345'),
  ]);
  const pixels = Buffer.alloc(2 * 64 * 48 * 2);
  waves(2).forEach((value, i) => pixels.writeUInt16LE(value & 4095, i * 2));
  const data = (group: number, tag: number, vr: string, value: string | number | Buffer) =>
    element(group, tag, vr, value, implicit);
  const pixel = (tag: number, value: number) => data(40, tag, 'US', value);
  return Buffer.concat([
    preamble,
    element(2, 0, 'UL', meta.length),
    meta,
    data(8, 22, 'UI', sop),
    data(8, 24, 'UI', instance),
    data(8, 96, 'CS', 'OT'),
    data(16, 16, 'PN', 'PRIVATE^SYNTHETIC'),
    data(16, 32, 'LO', 'UNRELATED'),
    pixel(2, 1),
    data(40, 4, 'CS', 'MONOCHROME2'),
    data(40, 8, 'IS', '2'),
    pixel(16, 48),
    pixel(17, 64),
    pixel(256, 16),
    pixel(257, 12),
    pixel(258, 11),
    pixel(259, 1),
    data(40, 4178, 'DS', '-10'),
    data(40, 4179, 'DS', '2'),
    data(0x7fe0, 16, 'OW', pixels),
  ]);
}
export function niftiData(version: number, be = false) {
  const second = version === 2,
    start = second ? 544 : 352,
    bytes = Buffer.alloc(start + 3 * 64 * 48 * 2);
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  d.setInt32(0, start - 4, !be);
  bytes.write(second ? 'n+2\0\r\n\x1a\n' : 'n+1\0', second ? 4 : 344);
  d.setInt16(second ? 12 : 70, 4, !be);
  d.setInt16(second ? 14 : 72, 16, !be);
  [3, 64, 48, 3, 1, 1, 1, 1].forEach((x, i) =>
    second ? d.setBigInt64(16 + 8 * i, BigInt(x), !be) : d.setInt16(40 + 2 * i, x, !be),
  );
  for (let i = 0; i < 8; i++)
    if (second) d.setFloat64(104 + 8 * i, 1, !be);
    else d.setFloat32(76 + 4 * i, 1, !be);
  if (second) {
    d.setBigInt64(168, 544n, !be);
    d.setFloat64(176, 0.5, !be);
    d.setFloat64(184, -5, !be);
  } else {
    d.setFloat32(108, 352, !be);
    d.setFloat32(112, 0.5, !be);
    d.setFloat32(116, -5, !be);
  }
  bytes.write('PRIVATE', second ? 240 : 148);
  waves(3).forEach((n, i) => d.setInt16(start + i * 2, n, !be));
  return bytes;
}

export function scanSamples(): Sample[] {
  return [
    sample(
      'previews/arrays/Synthetic.dcm',
      ['dcm'],
      'Two synthetic frames',
      'Computed waves with no patient data.',
      dicomData(),
    ),
    sample(
      'previews/arrays/Waves.dicom',
      ['dicom'],
      'Implicit VR',
      'Computed monochrome wave fields.',
      dicomData(true),
    ),
    sample(
      'previews/arrays/Waves.nii',
      ['nii'],
      'NIfTI-1 volume',
      'Three synthetic slices.',
      niftiData(1),
    ),
    sample(
      'previews/arrays/Volume.nii.gz',
      ['nii.gz'],
      'Compressed NIfTI-2',
      'Three synthetic slices.',
      Buffer.from(gzipSync(niftiData(2))),
    ),
  ];
}

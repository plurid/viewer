import { execFile } from 'node:child_process';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { processorFolder } from '@/desktop/native/assets';
import { fakeCameraHelper, type FakeCamera } from '@tests/support/fake-cameras';

const run = promisify(execFile);

/** How each small picture is cut from the sample photograph: its size, and where it starts. */
const cuts = [
  [359, 0, 140],
  [200, 20, 0],
  [240, 110, 380],
  [180, 0, 300],
  [300, 50, 0],
  [160, 190, 200],
] as const;

/**
 * A stand-in phone and camera for a scene, holding the documentation's sample photograph under many
 * names: no device is connected and none is asked for.
 */
export async function sampleCameras(folder: string, repositoryRoot: string): Promise<string> {
  await mkdir(folder, { recursive: true });
  const picture = path.join(repositoryRoot, 'docs/media/source.jpg');
  const { size } = await stat(picture);
  const ffmpeg = path.resolve('assets', processorFolder, 'ffmpeg');
  const small = await Promise.all(
    cuts.map(async ([side, top, left], index) => {
      const output = path.join(folder, `small-${index}.png`);
      const crop = `crop=${side}:${side}:${left}:${top},scale=160:160`;
      await run(ffmpeg, [
        '-loglevel',
        'error',
        '-i',
        picture,
        '-vf',
        crop,
        '-frames:v',
        '1',
        output,
      ]);
      return output;
    }),
  );
  const morning = Date.UTC(2026, 9, 3, 8, 12);
  const phone: FakeCamera = {
    id: 'phone',
    name: 'Ana’s iPhone',
    kind: 'iPhone',
    items: Array.from({ length: 64 }, (_, index) => ({
      name: `IMG_${2100 + index}.${index % 9 === 4 ? 'MOV' : 'HEIC'}`,
      file: picture,
      size,
      taken: morning + index * 11 * 60 * 1000,
      png: small[index % small.length],
    })),
  };
  const camera: FakeCamera = { id: 'camera', name: 'Field Camera', kind: 'Camera', items: [] };
  return fakeCameraHelper(folder, [phone, camera]);
}

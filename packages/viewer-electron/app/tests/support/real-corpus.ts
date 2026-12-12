import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { RemoteSample } from '../../tools/playground/types';
import { defaultPlaygroundDirectory } from '../../tools/playground/main';
import { sha256 } from '../../tools/playground/files';
import { cloneTree } from '../../tools/clone';

export const sampleCache = path.resolve('out/test-samples');

/** An explicit corpus is authoritative. Only supplement missing playground samples. */
function sampleFile(sample: RemoteSample) {
  const corpus = process.env.VIEWER_TEST_REAL_CORPUS;
  if (corpus) return path.resolve(corpus, sample.path);
  const primary = path.join(defaultPlaygroundDirectory, sample.path);
  return existsSync(primary) ? primary : path.join(sampleCache, sample.path);
}
/** Whether the corpus holds a pinned sample; a test that reads one is skipped without it. */
export const holds = (sample: RemoteSample) => existsSync(sampleFile(sample));
/** A pinned sample's bytes, refused unless they are its pinned size and hash. */
export async function pinned(sample: RemoteSample, file = sampleFile(sample)): Promise<Buffer> {
  const bytes = await readFile(file);
  if (bytes.length !== sample.size || sha256(bytes) !== sample.sha256)
    throw new Error(`${sample.path} is not the pinned sample.`);
  return bytes;
}
/** A pinned sample at `target`, checked against its pins, then cloned: a test's copy of a camera
 * RAW or an Office reference costs no disk. */
export async function placePinned(sample: RemoteSample, target: string): Promise<void> {
  const source = sampleFile(sample);
  await pinned(sample, source);
  await cloneTree(source, target);
}

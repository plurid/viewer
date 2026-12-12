/** Publish an immutable index only after every selected capture is ready. */
import {
  copyFile,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { comparePictures, decodePNG, encodePNG } from './png';
import type { RunResults } from './types';

interface BaselineIndex {
  version: 1;
  /** Scene-wide entries from builds before variant selection. */
  scenes: Record<string, { run: string; accepted: string }>;
  captures?: Record<string, { run: string; folder: string; accepted: string }>;
}

async function readIndex(baseline: string) {
  const files: string[] = await readdir(baseline).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
  const revision = files.reduce((latest, file) => {
    const number = /^index-(\d+)\.json$/.exec(file)?.[1];
    return number ? Math.max(latest, Number(number)) : latest;
  }, 0);
  const name = revision ? 'index-' + revision + '.json' : 'index.json';
  if (!files.includes(name)) return { revision, index: undefined };
  const index = JSON.parse(await readFile(path.join(baseline, name), 'utf8')) as BaselineIndex;
  if (index.version !== 1 || !index.scenes) throw new Error('Unsupported review baseline.');
  return { revision, index };
}

export async function hasAcceptedCaptures(reviewRoot: string): Promise<boolean> {
  return !!(await readIndex(path.join(reviewRoot, 'baseline'))).index;
}

/** Compares each capture of the run with its accepted capture, writing the difference beside it. */
export async function compareWithBaseline(
  reviewRoot: string,
  runFolder: string,
  results: RunResults,
): Promise<void> {
  const baseline = path.join(reviewRoot, 'baseline');
  const { index } = await readIndex(baseline);
  if (!index) return;
  for (const scene of results.scenes)
    for (const capture of scene.captures) {
      if (!capture.image) continue;
      const file = path.join(scene.id, capture.variant.id + '.png');
      const source = index.captures?.[file];
      const acceptedRun = source?.run ?? index.scenes[scene.id]?.run;
      if (!acceptedRun) continue;
      const accepted = path.join(baseline, source?.folder ?? '', file);
      if (
        !source &&
        !(await lstat(accepted).catch((error: unknown) => {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
          throw error;
        }))
      )
        continue;
      const before = decodePNG(await readFile(accepted));
      const after = decodePNG(await readFile(path.join(runFolder, capture.image)));
      const stem = path.join(scene.id, capture.variant.id);
      if (before.width !== after.width || before.height !== after.height) {
        await copyFile(accepted, path.join(runFolder, stem + '.baseline.png'));
        capture.baseline = { image: stem + '.baseline.png', sameSize: false, acceptedRun };
        continue;
      }
      const difference = comparePictures(before, after);
      if (difference.changed === 0) {
        capture.baseline = { changed: 0, sameSize: true, acceptedRun };
        continue;
      }
      await copyFile(accepted, path.join(runFolder, stem + '.baseline.png'));
      await writeFile(
        path.join(runFolder, stem + '.difference.png'),
        encodePNG(difference.picture),
        { flag: 'wx' },
      );
      capture.baseline = {
        image: stem + '.baseline.png',
        difference: stem + '.difference.png',
        changed: difference.changed,
        sameSize: true,
        acceptedRun,
      };
    }
}

/** A filtered run updates only its successful variants. A failed run cannot become a baseline. */
export async function acceptRun(
  reviewRoot: string,
  runFolder: string,
  results: RunResults,
): Promise<void> {
  if (results.stopped) throw new Error('Cannot accept an interrupted review.');
  const files = new Set<string>();
  for (const scene of results.scenes) {
    if (scene.blocked || scene.newerBuild) continue;
    if (!scene.captures.length) throw new Error('Incomplete review of ' + scene.id);
    for (const capture of scene.captures) {
      if (capture.newerBuild) continue;
      const id = capture.variant.id;
      const file = path.join(scene.id, id + '.png');
      if (
        capture.error ||
        capture.image !== file ||
        ![scene.id, id].every(
          (part) => part && !part.startsWith('.') && path.basename(part) === part,
        ) ||
        files.has(file)
      )
        throw new Error('Failed or incomplete capture of ' + file);
      files.add(file);
    }
  }
  if (!files.size) throw new Error('No completed captures to accept.');
  const baseline = path.join(reviewRoot, 'baseline');
  await mkdir(baseline, { recursive: true });
  const { index, revision } = await readIndex(baseline);
  const snapshot = await mkdtemp(path.join(baseline, 'snapshot-'));
  const captures = { ...index?.captures };
  const accepted = new Date().toISOString();
  for (const file of files) {
    const source = path.join(runFolder, file);
    if (!(await lstat(source)).isFile()) throw new Error('Missing capture ' + file);
    const bytes = await readFile(source);
    decodePNG(bytes);
    const target = path.join(snapshot, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, bytes, { flag: 'wx' });
    captures[file] = { run: results.run, folder: path.basename(snapshot), accepted };
  }
  const next: BaselineIndex = { version: 1, scenes: index?.scenes ?? {}, captures };
  const manifest = path.join(snapshot, 'index.json');
  await writeFile(manifest, JSON.stringify(next, null, 2) + '\n', { flag: 'wx' });
  // An interrupted write is invisible. Concurrent acceptances of the same revision cannot win twice.
  await link(manifest, path.join(baseline, 'index-' + (revision + 1) + '.json'));
}

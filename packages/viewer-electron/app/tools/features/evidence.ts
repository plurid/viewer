/** What the review runs left: each scene's newest picture, and the commands its steps ran. */
import { access, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { RunResults, Scene } from '@tools/review/types';

export interface ScenePicture {
  scene: string;
  /** The picture, from the review folder: `<run>/<scene>/<variant>.png`. */
  image: string;
  run: string;
  /** What the automatic checks found in that capture and nobody has allowed. */
  problems: readonly string[];
}

export interface Evidence {
  pictures: Map<string, ScenePicture>;
  /** The scenes that ran a command, by its label in lower case. */
  scenesByLabel: Map<string, Set<string>>;
}

/** Reads every run in `reviewRoot`, newest first; a run that never finished has no results. */
export async function readEvidence(reviewRoot: string): Promise<Evidence> {
  const names = await readdir(reviewRoot).catch(() => [] as string[]);
  const runs = names.filter((name) => /^\d{8}-\d{6}$/.test(name)).sort((a, b) => (a < b ? 1 : -1));
  const pictures = new Map<string, ScenePicture>();
  const scenesByLabel = new Map<string, Set<string>>();
  for (const run of runs) {
    const text = await readFile(path.join(reviewRoot, run, 'results.json'), 'utf8').catch(() => '');
    if (!text) continue;
    for (const scene of (JSON.parse(text) as RunResults).scenes) {
      for (const label of scene.captures.flatMap((capture) => capture.commands)) {
        const known = scenesByLabel.get(label.toLowerCase()) ?? new Set();
        scenesByLabel.set(label.toLowerCase(), known.add(scene.id));
      }
      if (pictures.has(scene.id)) continue;
      const capture = scene.captures.find((item) => item.image && !item.error);
      if (!capture?.image) continue;
      const image = path.join(run, capture.image);
      // a run's folder can have been moved to the Trash in part
      if (
        !(await access(path.join(reviewRoot, image)).then(
          () => true,
          () => false,
        ))
      )
        continue;
      pictures.set(scene.id, {
        scene: scene.id,
        image,
        run,
        problems: capture.findings
          .filter((finding) => !finding.allowed)
          .map((finding) => finding.detail),
      });
    }
  }
  return { pictures, scenesByLabel };
}

/** A command more scenes than this cover or run is their way to something else, as Settings… is. */
const mostShowing = 10;

/**
 * The scenes that show a command: those that name it in `shows`, then those that cover it or ran
 * it. Commands for this Mac and for servers share labels, so each keeps to scenes of its own side.
 */
export function scenesOf(
  command: { id: string; label?: string },
  scenes: readonly Scene[],
  evidence: Evidence,
): string[] {
  const named = scenes.filter((scene) => scene.shows?.includes(command.id));
  const ran = evidence.scenesByLabel.get(command.label?.toLowerCase() ?? '');
  const forServers = command.id.split('-').includes('server');
  const reached = scenes.filter(
    (scene) =>
      scene.covers?.commands?.includes(command.id) ||
      (ran?.has(scene.id) && !!scene.setup.servers === forServers),
  );
  const shown = reached.length > mostShowing ? named : [...named, ...reached];
  return [...new Set(shown.map((scene) => scene.id))];
}

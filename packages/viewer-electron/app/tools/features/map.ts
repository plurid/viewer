/** Joins the feature list with the app's commands, the review's scenes and the manual checks. */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { readCatalog } from '../review/coverage';
import { reviewAreas } from '../review/scenes';
import { lastResults } from '../try/results';
import { situations } from '../try/situations';
import { behindSwitches } from './behind';
import { readChecks, readFeatures } from './catalog';
import type { Feature } from './catalog';
import { readEvidence, scenesOf } from './evidence';
import type { FeaturePage, PageArea, PageCheck, PageRow, PageScene } from './page';

/** Every feature: those the documentation lists, then those still behind a switch. */
export async function allFeatures(documents: string): Promise<Feature[]> {
  const page = await readFile(path.join(documents, 'reference/capabilities.md'), 'utf8');
  return [...readFeatures(page), ...behindSwitches];
}

/** The commands with an id of their own that neither the page, in a row or its text, nor a switch's
 * features name. */
export async function unnamedCommands(
  appRoot: string,
  documents: string,
): Promise<{ id: string; label: string }[]> {
  const page = await readFile(path.join(documents, 'reference/capabilities.md'), 'utf8');
  const off = new Set(behindSwitches.flatMap((item) => item.commands.map((command) => command.id)));
  const { commands } = await readCatalog(appRoot);
  return commands
    .filter(({ id }) => !id.includes('*') && !off.has(id) && !page.includes('`' + id + '`'))
    .map(({ id, label }) => ({ id, label }));
}

export async function featureMap(appRoot: string, documents: string): Promise<FeaturePage> {
  const [features, checkPage, evidence, results] = await Promise.all([
    allFeatures(documents),
    readFile(path.join(documents, 'development/server-checks.md'), 'utf8'),
    readEvidence(path.join(appRoot, 'out/review')),
    lastResults(appRoot),
  ]);
  const scenes = reviewAreas.flatMap((area) => area.scenes);
  const titles = new Map(scenes.map((scene) => [scene.id, scene.title]));
  const pageScene = (id: string): PageScene => ({
    id,
    title: titles.get(id) ?? id,
    picture: evidence.pictures.get(id),
    result: results.get('scene:' + id),
  });
  const prepared = new Set(situations.flatMap((item) => item.checks));
  const checks = new Map(
    readChecks(checkPage).map((check): [number, PageCheck] => [
      check.number,
      {
        ...check,
        prepared: prepared.has(check.number),
        result: results.get('check:' + check.number),
      },
    ]),
  );
  const shown = new Set<string>();
  const areas = new Map<string, PageRow[]>();
  for (const feature of features) {
    const ids = [
      ...new Set([
        ...(feature.scenes ?? []),
        ...feature.commands.flatMap((command) => scenesOf(command, scenes, evidence)),
      ]),
    ];
    for (const id of ids) shown.add(id);
    const { area, checks: numbers, scenes: _scenes, ...row } = feature;
    const rows = areas.get(area) ?? [];
    areas.set(area, rows);
    rows.push({
      ...row,
      scenes: ids.map(pageScene),
      checks: (numbers ?? []).flatMap((number) => checks.get(number) ?? []),
      attempt: ids[0] ?? feature.commands.find((command) => !command.id.includes('<'))?.id,
    });
  }
  // every other screen the review shows, by its own area, so nothing it shows is left out
  const others = reviewAreas.flatMap((area) =>
    area.scenes
      .filter((scene) => !shown.has(scene.id))
      .map((scene): PageRow => ({
        group: area.title,
        name: scene.title,
        key: '',
        commands: [],
        menu: '',
        learn: '',
        scenes: [pageScene(scene.id)],
        checks: [],
        attempt: scene.id,
      })),
  );
  const pageAreas: PageArea[] = [...areas].map(([title, rows]) => ({ title, rows }));
  if (others.length) pageAreas.push({ title: 'More screens', rows: others });
  return {
    areas: pageAreas,
    made: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
    unnamed: await unnamedCommands(appRoot, documents),
  };
}

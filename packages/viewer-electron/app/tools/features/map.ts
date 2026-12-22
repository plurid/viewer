/** Joins the feature list with the app's commands, the review's scenes and the manual checks. */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { readCatalog } from '@tools/review/coverage';
import { reviewAreas } from '@tools/review/scenes';
import { lastResults } from '@tools/try/results';
import { situations } from '@tools/try/situations';
import { behindSwitches } from './behind';
import { commandsIn, readChecks, readFeatures, readGaps } from './catalog';
import type { Feature, ManualCheck } from './catalog';
import { readEvidence, scenesOf } from './evidence';
import { linkedChecks, linkedScenes } from './linked-scenes';
import type { ReviewArea } from '@tools/review/types';
import type { FeaturePage, PageArea, PageCheck, PageRow, PageScene } from './page';

/** The review area with a scene for every kind of preview. */
const kindsArea = 'kinds';

/** Every feature: those the documentation lists, then those still behind a switch. */
export async function allFeatures(documents: string): Promise<Feature[]> {
  const page = await readFile(path.join(documents, 'reference/capabilities.md'), 'utf8');
  return [...readFeatures(page), ...behindSwitches];
}

/** The pages of numbered checks: the everyday ones start at 101, so a number means one check. */
const checkPages = ['development/server-checks.md', 'development/everyday-checks.md'];

export async function allChecks(documents: string): Promise<ManualCheck[]> {
  const pages = await Promise.all(
    checkPages.map((page) => readFile(path.join(documents, page), 'utf8')),
  );
  return pages.flatMap(readChecks);
}

/** The commands with an id of their own that neither the page, in a row or its text, nor a switch's
 * features name. */
export function unnamedCommands(
  commands: readonly { id: string; label: string }[],
  page: string,
): { id: string; label: string }[] {
  const off = new Set(behindSwitches.flatMap((item) => item.commands.map((command) => command.id)));
  return commands
    .filter(({ id }) => !id.includes('*') && !off.has(id) && !page.includes('`' + id + '`'))
    .map(({ id, label }) => ({ id, label }));
}

export async function featureMap(appRoot: string, documents: string): Promise<FeaturePage> {
  const [features, page, allOfThem, gaps, evidence, results, catalog] = await Promise.all([
    allFeatures(documents),
    readFile(path.join(documents, 'reference/capabilities.md'), 'utf8'),
    allChecks(documents),
    readFile(path.join(documents, 'research/file-manager-gaps.md'), 'utf8'),
    readEvidence(path.join(appRoot, 'out/review')),
    lastResults(appRoot),
    readCatalog(appRoot),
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
    allOfThem.map((check): [number, PageCheck] => [
      check.number,
      {
        ...check,
        prepared: prepared.has(check.number),
        result: results.get('check:' + check.number),
      },
    ]),
  );
  /** The first feature with a command a check is about shows that check. */
  const checksOf = new Map<Feature, number[]>();
  for (const check of allOfThem)
    for (const { id } of commandsIn(check.about ?? '')) {
      const feature = features.find((item) => item.commands.some((command) => command.id === id));
      if (!feature) throw new Error(`Check ${check.number} is about ${id}, which the map lacks.`);
      const numbers = checksOf.get(feature) ?? [];
      if (!numbers.includes(check.number)) checksOf.set(feature, [...numbers, check.number]);
    }
  const shown = new Set<string>();
  const areas = new Map<string, PageRow[]>();
  for (const feature of [...features, ...readGaps(gaps)]) {
    const ids = [
      ...new Set([
        ...(feature.scenes ?? []),
        ...(linkedScenes[feature.name] ?? []),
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
      checks: [
        ...(numbers ?? []),
        ...(linkedChecks[feature.name] ?? []),
        ...(checksOf.get(feature) ?? []),
      ].flatMap((number) => checks.get(number) ?? []),
      attempt: ids[0] ?? feature.commands.find((command) => !command.id.includes('<'))?.id,
    });
  }
  // the kinds of file Viewer reads beside those with commands of their own, then every other screen
  // the review shows, by its own area, so nothing it shows is left out
  const rest = (from: readonly ReviewArea[]) =>
    from.flatMap((area) =>
      area.scenes
        .filter((scene) => !shown.has(scene.id))
        .map((scene): PageRow => ({
          group: area.title,
          name: scene.title.replace(/^Preview: /, ''),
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
  const formats = rest(reviewAreas.filter((area) => area.id === kindsArea));
  const others = rest(reviewAreas.filter((area) => area.id !== kindsArea));
  const afterPreviews = pageAreas.findIndex((area) => area.title === 'Previews') + 1;
  if (formats.length) pageAreas.splice(afterPreviews, 0, { title: 'More formats', rows: formats });
  if (others.length) pageAreas.push({ title: 'More screens', rows: others });
  return {
    areas: pageAreas,
    made: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
    unnamed: unnamedCommands(catalog.commands, page),
  };
}

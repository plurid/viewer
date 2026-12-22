import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { behindSwitches } from '@tools/features/behind';
import {
  commandsIn,
  featureTables,
  previewGroup,
  readChecks,
  readFeatures,
  readGaps,
} from '@tools/features/catalog';
import { scenesOf } from '@tools/features/evidence';
import type { Evidence } from '@tools/features/evidence';
import { linkedScenes } from '@tools/features/linked-scenes';
import { allChecks, unnamedCommands } from '@tools/features/map';
import { featurePage, inline } from '@tools/features/page';
import type { PageRow } from '@tools/features/page';
import { readCatalog } from '@tools/review/coverage';
import { reviewAreas } from '@tools/review/scenes';
import type { Scene } from '@tools/review/types';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const documents = path.resolve(appRoot, '../../../docs');
const page = (file: string) => readFile(path.join(documents, file), 'utf8');

describe('the feature map', () => {
  // reading the registry parses the whole source: once is enough
  let commands: Awaited<ReturnType<typeof readCatalog>>['commands'];
  beforeAll(async () => {
    ({ commands } = await readCatalog(appRoot));
  }, 60_000);

  it('names every command Viewer has', async () => {
    const unnamed = unnamedCommands(commands, await page('reference/capabilities.md'));
    expect(
      unnamed,
      'Add each to docs/reference/capabilities.md, or to tools/features/behind.ts while a switch keeps it off.',
    ).toEqual([]);
  });

  it('names no command behind a switch that Viewer does not have', () => {
    const known = new Set(commands.map((command) => command.id));
    const named = behindSwitches.flatMap((item) => item.commands.map((command) => command.id));
    expect(named.filter((id) => !known.has(id))).toEqual([]);
  });

  it('gives each server scene and each numbered check to one feature', async () => {
    const checks = readChecks(await page('development/server-checks.md'));
    expect(checks.map((check) => check.number)).toEqual(checks.map((_, index) => index + 1));
    const numbers = behindSwitches.flatMap((item) => item.checks ?? []);
    expect(numbers.toSorted((a, b) => a - b)).toEqual(checks.map((check) => check.number));
    const servers = reviewAreas.find((area) => area.id === 'servers')!;
    const shown = behindSwitches
      .filter((item) => item.area === 'Servers')
      .flatMap((item) => item.scenes ?? []);
    expect(shown.toSorted()).toEqual(servers.scenes.map((scene) => scene.id).toSorted());
  });

  it('has every feature a scene says it shows', async () => {
    const features = [
      ...readFeatures(await page('reference/capabilities.md')),
      ...behindSwitches,
    ].flatMap((item) => item.commands.map((command) => command.id));
    const named = new Set(features);
    const shown = reviewAreas.flatMap((area) => area.scenes.flatMap((scene) => scene.shows ?? []));
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.filter((id) => !named.has(id))).toEqual([]);
  });

  it('links each switched-off feature to a heading its guide has', async () => {
    const headings = (await page('guides/servers.md'))
      .split('\n')
      .filter((line) => /^##+ /.test(line))
      .map((line) =>
        line
          .replace(/^#+ /, '')
          .toLowerCase()
          .replace(/[^\w\s-]/g, '')
          .replaceAll(' ', '-'),
      );
    for (const { learn } of behindSwitches) {
      const section = /servers\.md#([\w-]+)/.exec(learn)?.[1];
      if (section) expect(headings, learn).toContain(section);
    }
  });

  it('reads every table row of the page: none has run into a paragraph', async () => {
    const text = await page('reference/capabilities.md');
    const strays = text
      .split('\n\n')
      .filter((block) => block.includes(' | ') && !/^\|.*\n\| -/.test(block.trim()))
      .filter((block) => block.startsWith('|'));
    expect(strays).toEqual([]);
    expect(readFeatures(text).length).toBeGreaterThan(240);
  });
});

describe('what the map leaves out', () => {
  it('reads every table of the page, whatever its shape', async () => {
    const text = await page('reference/capabilities.md');
    const heads = text
      .split('\n')
      .filter((line, index, lines) => line.startsWith('|') && !lines[index - 1]?.startsWith('|'));
    const known = Object.entries(featureTables);
    for (const head of heads) {
      const cells = head.split('|').slice(1, -1);
      expect(known, head).toContainEqual([cells[0]!.trim(), cells.length]);
    }
    const previews = readFeatures(text).filter((item) => item.group === previewGroup);
    expect(previews.length).toBeGreaterThan(14);
  });

  it('links scenes and features that exist', async () => {
    const names = new Set(
      readFeatures(await page('reference/capabilities.md')).map((item) => item.name),
    );
    expect(Object.keys(linkedScenes).filter((name) => !names.has(name))).toEqual([]);
    const scenes = new Set(reviewAreas.flatMap((area) => area.scenes.map((scene) => scene.id)));
    const linked = Object.values(linkedScenes).flat();
    expect(linked.filter((id) => !scenes.has(id))).toEqual([]);
  });

  it('gives each everyday check a number of its own and features that exist', async () => {
    const everyday = readChecks(await page('development/everyday-checks.md'));
    expect(everyday.map((check) => check.number)).toEqual(everyday.map((_, index) => 101 + index));
    const numbers = (await allChecks(documents)).map((check) => check.number);
    expect(new Set(numbers).size).toBe(numbers.length);
    const ids = new Set(
      readFeatures(await page('reference/capabilities.md')).flatMap((item) =>
        item.commands.map((command) => command.id),
      ),
    );
    for (const check of everyday) {
      const about = commandsIn(check.about ?? '').map((command) => command.id);
      expect(about, check.title).not.toEqual([]);
      expect(about.filter((id) => !ids.has(id))).toEqual([]);
    }
  });

  it('lists each known gap as not built, with links that lead to its page', () => {
    const [gap] = readGaps(
      [
        '## Small',
        '| Feature | Viewer today | Proposal |',
        '| --- | --- | --- |',
        '| Recent files | Only folders. | See [disks](disks.md). |',
        '',
        '| Other | Table | Here |',
        '| --- | --- | --- |',
        '| not | a | gap |',
      ].join('\n'),
    );
    expect(gap).toMatchObject({
      area: 'Not built',
      group: 'Small',
      name: 'Recent files',
      planned: { today: 'Only folders.', proposal: 'See [disks](../research/disks.md).' },
    });
  });
});

describe('reading the pages', () => {
  it('takes a row’s cells, its commands and the section it is in', () => {
    const [first, second] = readFeatures(
      [
        '## Files',
        '### Open',
        '| Feature | Key | ⌘K command | Menu | Learn |',
        '| --- | --- | --- | --- | --- |',
        '| Go back | **⌘[** | **Back** `back`, `view-grid` | **Go \\| Back** | [Files](../guides/files.md) |',
        '',
        '| Other | Table |',
        '| --- | --- |',
        '| not | one |',
        '## Search',
        '| Feature | Key | ⌘K command | Menu | Learn |',
        '| --- | --- | --- | --- | --- |',
        '| Find | | | | |',
      ].join('\n'),
    );
    expect(first).toMatchObject({
      area: 'Files',
      group: 'Open',
      name: 'Go back',
      commands: [{ id: 'back', label: 'Back' }, { id: 'view-grid' }],
      menu: '**Go | Back**',
    });
    expect(second).toMatchObject({ area: 'Search', group: undefined, name: 'Find', commands: [] });
    expect(commandsIn('Type them in **⌘F**')).toEqual([]);
  });

  it('takes a check’s setup, steps and result, with its code', () => {
    const [check, next] = readChecks(
      [
        '## Drag',
        '7. **A drag.**',
        '   - Setup: two',
        '     windows.',
        '   - Steps: drag it.',
        '   - Must see: a copy.',
        '',
        '      ```js',
        '      drag();',
        '      ```',
        '',
        '8. **Another.**',
        '   - Must see: nothing.',
      ].join('\n'),
    );
    expect(check).toEqual({
      number: 7,
      title: 'A drag',
      section: 'Drag',
      setup: 'two windows.',
      steps: 'drag it.',
      mustSee: 'a copy.\n```js\ndrag();\n```',
    });
    expect(next).toEqual({ number: 8, title: 'Another', section: 'Drag', mustSee: 'nothing.' });
  });

  it('finds a command’s scenes by what they declare, then by what their steps ran', () => {
    const scene = (id: string, commands?: string[], more: Partial<Scene> = {}) =>
      ({ id, title: id, setup: {}, covers: { commands }, ...more }) as unknown as Scene;
    const evidence: Evidence = {
      pictures: new Map(),
      scenesByLabel: new Map([['lay out…', new Set(['ran-it', 'gone'])]]),
    };
    // a command nearly every scene passes through is not what they show
    const passing = Array.from({ length: 11 }, (_, index) => scene('page-' + index, ['settings']));
    const naming = scene('names-it', [], { shows: ['settings'] });
    expect(scenesOf({ id: 'settings' }, [...passing, naming], evidence)).toEqual(['names-it']);
    expect(
      scenesOf(
        { id: 'lay-out', label: 'Lay Out…' },
        [scene('ran-it'), scene('declares-it', ['lay-out']), scene('other')],
        evidence,
      ),
    ).toEqual(['ran-it', 'declares-it']);
    // the same label on a server is another command
    const onServer = scene('ran-it', [], { setup: { servers: true } as Scene['setup'] });
    expect(scenesOf({ id: 'lay-out', label: 'Lay Out…' }, [onServer], evidence)).toEqual([]);
    expect(scenesOf({ id: 'server-lay-out', label: 'Lay Out…' }, [onServer], evidence)).toEqual([
      'ran-it',
    ]);
  });
});

describe('the feature page', () => {
  it('escapes what the pages say, and links to their files', () => {
    expect(inline('**A** `<id>` [Guide](../guides/files.md) [Terms](terms.md)')).toBe(
      '<strong>A</strong> <code>&lt;id&gt;</code> ' +
        '<a href="../../../../../docs/guides/files.md">Guide</a> ' +
        '<a href="../../../../../docs/reference/terms.md">Terms</a>',
    );
  });

  it('runs its script in a page that has none of the build tool’s helpers', () => {
    const html = featurePage({ made: '', unnamed: [], areas: [] }, '');
    const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!;
    expect(script).toContain('const __name');
    expect(() => new Function(script)).not.toThrow();
  });

  it('has Viewer’s icon in its tab', async () => {
    const html = featurePage({ made: '', unnamed: [], areas: [] }, '');
    const icon = /<link rel="icon"[^>]* href="([^"]+)"/.exec(html)![1]!;
    const bytes = await readFile(path.resolve(appRoot, 'out/features', icon));
    expect(bytes.subarray(1, 4).toString()).toBe('PNG');
  });

  it('gives each area an id of its own, apart from the search field’s', () => {
    const areas = ['Search', 'Count', 'Files and views'].map((title) => ({ title, rows: [] }));
    const html = featurePage({ made: '', unnamed: [], areas }, '');
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]!);
    expect(ids).toContain('search');
    expect(new Set(ids).size).toBe(ids.length);
    const nav = /<nav[\s\S]*<\/nav>/.exec(html)![0];
    const links = [...nav.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]!);
    expect(links).toHaveLength(areas.length);
    expect(links.filter((link) => !ids.includes(link))).toEqual([]);
  });

  it('says what is off, what failed and what is left to check', () => {
    const row = (extra: Partial<PageRow>): PageRow => ({
      name: 'A feature',
      key: '',
      commands: [],
      menu: '',
      learn: '',
      scenes: [],
      checks: [],
      ...extra,
    });
    const check = { number: 74, title: 'A drag', section: 'Drag', mustSee: 'a copy.' };
    const html = featurePage(
      {
        made: 'today',
        unnamed: [],
        areas: [
          {
            title: 'Servers',
            rows: [
              row({ behind: 'VIEWER_REMOTE=1', checks: [{ ...check, prepared: true }] }),
              row({
                checks: [
                  {
                    ...check,
                    prepared: false,
                    result: {
                      item: 'check:74',
                      result: 'fail',
                      note: '<lost>',
                      build: '',
                      at: '2026-12-21T09:00:00Z',
                    },
                  },
                ],
              }),
            ],
          },
        ],
      },
      '',
    );
    expect(html).toContain('Off · <code>VIEWER_REMOTE=1</code>');
    expect(html).toContain('data-copy="pnpm try 74"');
    expect(html).toContain('Failed 2026-12-21: &lt;lost&gt;');
    expect(html).toContain('Set up by hand');
    expect(html).toMatch(/Has a problem <span>1<\/span>/);
    expect(html).toMatch(/To check <span>1<\/span>/);
  });
});

/**
 * What a moving camera costs with many planes open: main-thread time a frame and the functions it
 * goes to, in a packaged build with a hidden window.
 *
 *   VIEWER_TEST_PRESERVE=1 VIEWER_TEST_NO_REMOVAL=1 VIEWER_TEST_BINARY=<Viewer executable> \
 *   node --import tsx tests/native/camera-profile.ts 24
 *
 * The argument is the number of folder planes, 1 to 60. Fixtures are kept.
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { CURRENT_STATE_VERSION, type FolderPane, type SavedState } from '@/domain/contracts';
import { defaultSettings } from '@/domain/services';
import { normalizePreferences } from '@/domain/preferences/ui';
import { temporaryRoot } from '@tools/temporary';
import { ownedApp, until } from '@tests/owned-app';
import { countOf } from './runtime/page';

assert.equal(process.env.VIEWER_TEST_PRESERVE, '1');
assert.equal(process.env.VIEWER_TEST_NO_REMOVAL, '1');
const binary = process.env.VIEWER_TEST_BINARY;
assert.ok(binary, 'Set VIEWER_TEST_BINARY to a packaged Viewer executable.');
const count = Number(process.argv[2] ?? 24);
assert.ok(Number.isInteger(count) && count > 0 && count <= 60, 'Give a plane count, 1 to 60.');

interface ProfileNode {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number };
  children?: number[];
}
interface Profile {
  nodes: ProfileNode[];
  samples: number[];
  timeDeltas: number[];
}
interface Metrics {
  metrics: { name: string; value: number }[];
}

const root = await temporaryRoot('viewer-native-camera-');
const files = path.join(root, 'Files');
const profile = path.join(root, 'Profile');
await mkdir(files);
await mkdir(profile);
const panes: FolderPane[] = [];
for (let index = 0; index < count; index++) {
  const folder = path.join(files, `Folder ${String(index).padStart(2, '0')}`);
  await mkdir(folder);
  for (let file = 0; file < 40; file++)
    await writeFile(path.join(folder, `Note ${String(file).padStart(2, '0')}.txt`), 'Note\n');
  panes.push({
    id: `plane-${index}`,
    type: 'folder',
    path: folder,
    mode: 'list',
    sort: 'name',
    descending: false,
    showHidden: false,
    history: [folder],
    historyIndex: 0,
  });
}
const settings = defaultSettings(files);
settings.hotkey.enabled = false;
settings.providers = [];
const ui = normalizePreferences();
ui.sidebar.inNewPlanes = false;
const saved: SavedState = {
  version: CURRENT_STATE_VERSION,
  look: 'dark',
  activeWorkspace: 'planes',
  favorites: [],
  recents: [],
  ui,
  workspaces: [
    {
      id: 'planes',
      name: 'Planes',
      roots: panes.map((pane) => pane.id),
      activePane: 'plane-0',
      arrangement: {},
      panes,
    },
  ],
};
await writeFile(path.join(profile, 'config.jsonc'), JSON.stringify({ version: 1, settings, ui }));
await writeFile(path.join(profile, 'viewer-state-v1.json'), JSON.stringify(saved));

const launched = await ownedApp(binary, profile, {
  environment: { VIEWER_TEST_PRESERVE: '1', VIEWER_TEST_NO_REMOVAL: '1' },
});
const connection = await launched.connect();
const spent = async () => {
  const { metrics } = await connection.command<Metrics>('Performance.getMetrics');
  const read = (name: string) => metrics.find((metric) => metric.name === name)!.value * 1000;
  return {
    task: read('TaskDuration'),
    script: read('ScriptDuration'),
    style: read('RecalcStyleDuration'),
    layout: read('LayoutDuration'),
  };
};
try {
  await until(
    () => connection.evaluate(countOf('.plane-controls')),
    (planes) => planes === count,
    `${count} planes`,
    30_000,
  );
  await delay(4000);
  await connection.command('Performance.enable');
  await connection.command('Profiler.enable');
  await connection.command('Profiler.setSamplingInterval', { interval: 200 });
  for (const [name, modifiers] of [
    ['pan', 0],
    ['zoom', 4],
    ['rotate', 8],
  ] as const) {
    const before = await spent();
    await connection.command('Profiler.start');
    const steps = 90;
    for (let step = 0; step < steps; step++) {
      const forward = step % 30 < 15 ? 1 : -1;
      await connection.command('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: 4,
        y: 450,
        deltaX: 12 * forward,
        deltaY: 8 * forward,
        modifiers,
      });
      await delay(8);
    }
    await delay(400);
    const { profile: sampled } = await connection.command<{ profile: Profile }>('Profiler.stop');
    const after = await spent();
    const self = new Map<string, number>();
    const byID = new Map(sampled.nodes.map((node) => [node.id, node]));
    sampled.samples.forEach((id, index) => {
      const { functionName, url, lineNumber, columnNumber } = byID.get(id)!.callFrame;
      const place = url ? ` ${path.basename(url)}:${lineNumber + 1}:${columnNumber + 1}` : '';
      const key = (functionName || '(anonymous)') + place;
      self.set(key, (self.get(key) ?? 0) + sampled.timeDeltas[index]! / 1000);
    });
    console.log(
      JSON.stringify(
        {
          workload: name,
          planes: count,
          perStep: Object.fromEntries(
            Object.entries(after).map(([part, value]) => [
              part,
              Number(((value - before[part as keyof typeof before]) / steps).toFixed(2)),
            ]),
          ),
          top: [...self]
            .filter(([key]) => !['(idle)', '(program)', '(root)'].includes(key))
            .sort((left, right) => right[1] - left[1])
            .slice(0, 22)
            .map(([key, ms]) => `${ms.toFixed(1)} ms  ${key}`),
        },
        null,
        1,
      ),
    );
  }
} finally {
  await launched.close(connection);
}

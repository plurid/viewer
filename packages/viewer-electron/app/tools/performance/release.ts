/**
 * Measures a packaged Viewer for a release: the start, memory after it settles, processor time over
 * an idle minute and the app's size. It runs hidden, on a generated folder and profile, and prints
 * a short comparison with the last measurement.
 *
 *   VIEWER_TEST_PRESERVE=1 VIEWER_TEST_NO_REMOVAL=1 \
 *   node --import tsx tools/performance/release.ts <Viewer executable>
 *
 * Results go to out/perf/<time>/release.json. Quit other heavy programs first: the numbers are only
 * as quiet as the Mac.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { CURRENT_STATE_VERSION } from '@/domain/contracts';
import type { FolderPane, SavedState } from '@/domain/contracts';
import { normalizePreferences } from '@/domain/preferences/ui';
import { defaultSettings } from '@/domain/services';
import { performanceReportsIn } from '@/desktop/diagnostics/performance';
import { ownedApp, until } from '@tests/owned-app';
import { pageCall } from '@tests/native/runtime/page-function';
import { temporaryRoot } from '@tools/temporary';
import {
  comparisonText,
  measurementVersion,
  medianMarks,
  memoryByRole,
  parseMeasurement,
  processColumns,
  processReadings,
  processTree,
  processorByRole,
} from './measurements';
import type { ReleaseMeasurement, StartMarks } from './measurements';

/** Chromium keeps compiled code only after a few starts, so the first ones are left out. */
const warmUpStarts = 3;
const warmStarts = 5;
const settleSeconds = 30;
const idleSeconds = 60;
const files = 500;
const resultName = 'release.json';

const run = promisify(execFile);
const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const results = path.join(app, 'out/perf');

/** A folder of small files, and a profile that opens on it. */
async function fixture(): Promise<string> {
  const root = await temporaryRoot('viewer-release-performance-');
  const folder = path.join(root, 'Files');
  const profile = path.join(root, 'Profile');
  await mkdir(folder);
  await mkdir(profile);
  for (let index = 0; index < files; index++)
    await writeFile(
      path.join(folder, `Note ${String(index).padStart(3, '0')}.txt`),
      `Note ${index}\n`,
      { flag: 'wx' },
    );
  const settings = defaultSettings(folder);
  settings.hotkey.enabled = false;
  settings.providers = [];
  const ui = normalizePreferences();
  const pane: FolderPane = {
    id: 'files',
    type: 'folder',
    path: folder,
    mode: 'list',
    sort: 'name',
    descending: false,
    showHidden: false,
    history: [folder],
    historyIndex: 0,
  };
  const state: SavedState = {
    version: CURRENT_STATE_VERSION,
    look: 'dark',
    activeWorkspace: 'measured',
    favorites: [],
    recents: [],
    ui,
    workspaces: [
      {
        id: 'measured',
        name: 'Measured',
        roots: [pane.id],
        activePane: pane.id,
        arrangement: {},
        panes: [pane],
      },
    ],
  };
  await writeFile(
    path.join(profile, 'config.jsonc'),
    JSON.stringify({ version: 1, settings, ui }),
    { flag: 'wx' },
  );
  await writeFile(path.join(profile, 'viewer-state-v1.json'), JSON.stringify(state), {
    flag: 'wx',
  });
  return profile;
}

/** The page's marks and paints in epoch milliseconds, and the scripts it has loaded. */
function pageReadings() {
  const at = (entry: PerformanceEntry) => [entry.name, performance.timeOrigin + entry.startTime];
  const scripts = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter(
    (entry) => new URL(entry.name).pathname.endsWith('.js'),
  );
  return {
    marks: Object.fromEntries(
      [...performance.getEntriesByType('mark'), ...performance.getEntriesByType('paint')].map(at),
    ) as Record<string, number>,
    scripts: {
      files: scripts.length,
      bytes: scripts.reduce((sum, entry) => sum + entry.decodedBodySize, 0),
    },
  };
}

type Launched = Awaited<ReturnType<typeof ownedApp>>;
type Connection = Awaited<ReturnType<Launched['connect']>>;

const usable = (connection: Connection) =>
  until(
    () => connection.evaluate(pageCall(pageReadings)),
    (page) => 'viewer:first-rows' in page.marks,
    'the first folder rows',
    30_000,
  );

async function measureStart(binary: string, profile: string) {
  const spawned = Date.now();
  const launched = await ownedApp(binary, profile, {
    environment: { VIEWER_PERF: '1' },
    label: 'release-performance',
  });
  const connection = await launched.connect();
  try {
    const page = await usable(connection);
    const reports = await until(
      async () => performanceReportsIn(launched.output()),
      (reports) => reports.at(-1)?.marks['bootstrap:done'] !== undefined,
      'the main process’s startup marks',
    );
    const marks: StartMarks = Object.fromEntries(
      Object.entries({ ...reports.at(-1)!.marks, ...page.marks }).map(([name, epoch]) => [
        name,
        Math.round(epoch - spawned),
      ]),
    );
    return { marks, scripts: page.scripts };
  } finally {
    await launched.close(connection);
  }
}

async function readTree(root: number) {
  // the command holds only the app's own switches; its environment is never read
  const { stdout } = await run('/bin/ps', ['-axo', processColumns], {
    maxBuffer: 16 * 1024 * 1024,
  });
  const tree = processTree(processReadings(stdout), root);
  assert.ok(tree.length, 'Viewer ended while it was measured.');
  return tree;
}

/** Without VIEWER_PERF, whose reports and delay meter are work of their own. */
async function measureRest(binary: string, profile: string) {
  const launched = await ownedApp(binary, profile, { label: 'release-performance' });
  const connection = await launched.connect();
  try {
    await usable(connection);
    const root = launched.child.pid;
    assert.ok(root, 'Viewer has a process.');
    await delay(settleSeconds * 1000);
    const before = await readTree(root);
    const started = performance.now();
    await delay(idleSeconds * 1000);
    const after = await readTree(root);
    return {
      memory: memoryByRole(after, root),
      idle: {
        seconds: Math.round((performance.now() - started) / 100) / 10,
        processorSeconds: processorByRole(before, after, root),
      },
    };
  } finally {
    await launched.close(connection);
  }
}

/** The bytes of a folder's files; a link counts as itself and is not followed. */
async function folderBytes(folder: string): Promise<number> {
  let bytes = 0;
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    bytes += entry.isDirectory() ? await folderBytes(file) : (await lstat(file)).size;
  }
  return bytes;
}

async function appSize(binary: string): Promise<ReleaseMeasurement['size']> {
  const contents = path.resolve(path.dirname(binary), '..');
  const bundle = path.dirname(contents);
  assert.ok(bundle.endsWith('.app'), 'Name the executable inside a packaged Viewer.app.');
  const archive = await lstat(path.join(contents, 'Resources/app.asar'));
  return { app: await folderBytes(bundle), archive: archive.size };
}

/** The last measurement kept in out/perf that can still be read. */
async function lastMeasurement(): Promise<ReleaseMeasurement | undefined> {
  const folders = await readdir(results).catch(() => []);
  for (const folder of folders.sort().reverse()) {
    const text = await readFile(path.join(results, folder, resultName), 'utf8').catch(() => '');
    const measured = parseMeasurement(text);
    if (measured) return measured;
  }
  return undefined;
}

async function releaseOf(binary: string): Promise<string> {
  const plist = path.join(path.dirname(binary), '../Info.plist');
  const value = async (key: string) =>
    (await run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist])).stdout.trim();
  return `${await value('CFBundleShortVersionString')} (${await value('CFBundleVersion')})`;
}

async function measure(binary: string): Promise<ReleaseMeasurement> {
  const started = new Date().toISOString();
  const loadAverage = Math.round(os.loadavg()[0]! * 100) / 100;
  const size = await appSize(binary);
  const release = await releaseOf(binary);
  const profile = await fixture();
  const starts: Awaited<ReturnType<typeof measureStart>>[] = [];
  for (let index = 0; index < warmUpStarts + warmStarts; index++) {
    console.log(`Start ${index + 1} of ${warmUpStarts + warmStarts}…`);
    starts.push(await measureStart(binary, profile));
  }
  console.log(`Memory and idle: ${settleSeconds + idleSeconds} seconds…`);
  const rest = await measureRest(binary, profile);
  return {
    version: measurementVersion,
    started,
    release,
    binary,
    machine: {
      model: os.cpus()[0]?.model ?? 'unknown',
      processors: os.cpus().length,
      system: `${os.platform()} ${os.release()}`,
      loadAverage,
    },
    start: {
      first: starts[0]!.marks,
      warm: medianMarks(starts.slice(warmUpStarts).map((start) => start.marks)),
      warmStarts,
    },
    scripts: starts.at(-1)!.scripts,
    ...rest,
    size,
  };
}

assert.equal(process.env.VIEWER_TEST_PRESERVE, '1', 'Set VIEWER_TEST_PRESERVE=1.');
assert.equal(process.env.VIEWER_TEST_NO_REMOVAL, '1', 'Set VIEWER_TEST_NO_REMOVAL=1.');
const named = process.argv[2] ?? process.env.VIEWER_TEST_BINARY;
assert.ok(named, 'Name a packaged Viewer executable.');
const previous = await lastMeasurement();
const measured = await measure(path.resolve(named));
const output = path.join(results, measured.started.replace(/[:.]/g, '-'));
await mkdir(output, { recursive: true });
await writeFile(path.join(output, resultName), JSON.stringify(measured, null, 2) + '\n', {
  flag: 'wx',
});
console.log(comparisonText(measured, previous));
console.log('Saved:', path.join(output, resultName));

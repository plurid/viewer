/**
 * `pnpm review`: drives the packaged app, in hidden windows with generated profiles and files,
 * through every scene, captures each variant, runs the automatic checks and writes the review
 * sheet to out/review/<run>/index.html.
 */
import {
  interfaceLanguages,
  loadCatalog,
  type InterfaceLanguage,
} from '@/domain/language/languages';
import assert from 'node:assert/strict';
import { lstat, mkdir, open, readFile, realpath, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { pageCall } from '@tests/native/runtime/page-function';
import { buildFakeSSH, fakeSSHExecutable } from '@tests/support/remote-transport';
import type { FakeSSHFixture } from '@tests/support/remote-transport';
import { sampleCameras } from './sample-camera';
import { answersByAddress, fakeWebDAVHelper } from '@tests/support/fake-webdav-mount';
import { screenshot } from '@tools/docs/record';
import { temporaryRoot } from '@tools/temporary';
import { finishTestRun, startTestRun } from '@tools/test-cleanup';
import { applyAllowances } from './allowlist';
import { whyNotCaptured } from './blocked';
import { acceptRun, compareWithBaseline, hasAcceptedCaptures } from './baseline';
import { checkSelectors, runChecks } from './checks';
import { coverage, readCatalog } from './coverage';
import { launchHidden, quit, readTemplate, RunStop } from './launch';
import { leftInEnglish, shownTexts } from './left-in-english';
import type { ReviewConnection } from './launch';
import { NewerBuildNeeded, ReviewPage } from './page';
import { setPageLanguage } from './page-language';
import { writeProfile } from './profile';
import type { ProfileTemplate } from './profile';
import { reviewSheet } from './report';
import {
  cloudSample,
  createKindSamples,
  createSamples,
  sampleFolders,
  serverTree,
} from './samples';
import { reviewAreas } from './scenes';
import type {
  Capture,
  Finding,
  Requirement,
  RunResults,
  Scene,
  SceneResult,
  Variant,
} from './types';
import { standardVariants } from './variants';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const reviewRoot = path.join(appRoot, 'out/review');
const repositoryRoot = path.resolve(appRoot, '../../..');

/** A path as the sheet prints it: from the repository when inside it, else from ~, never from
 * the disk root of someone's home folder. */
function displayPath(file: string): string {
  const relative = path.relative(repositoryRoot, file);
  if (!relative.startsWith('..') && !path.isAbsolute(relative)) return relative;
  const home = os.homedir();
  return file === home || file.startsWith(home + path.sep) ? '~' + file.slice(home.length) : file;
}

/** At most this many hidden apps run at once, each on its own profile. */
const maximumParallel = 3;

interface Options {
  areas: string[];
  scenes: string[];
  variants: string[];
  binary: string;
  accept: boolean;
  acceptRun?: string;
  list: boolean;
  parallel: number;
  language: InterfaceLanguage;
}

function parseOptions(argv: string[]): Options {
  const options: Options = {
    areas: [],
    scenes: [],
    variants: [],
    binary:
      process.env.VIEWER_TEST_BINARY ||
      path.join(appRoot, `out/Viewer-darwin-${process.arch}/Viewer.app/Contents/MacOS/Viewer`),
    accept: false,
    list: false,
    parallel: maximumParallel,
    language: 'en',
  };
  for (let index = 0; index < argv.length; index++) {
    const name = argv[index]!;
    const value = () => {
      const next = argv[++index];
      if (!next || next.startsWith('--')) throw new Error(name + ' needs a value.');
      return next;
    };
    const values = () =>
      value()
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    if (name === '--area') options.areas.push(...values());
    else if (name === '--scene') options.scenes.push(...values());
    else if (name === '--variant') options.variants.push(...values());
    else if (name === '--binary') options.binary = path.resolve(value());
    else if (name === '--accept') options.accept = true;
    else if (name === '--accept-run') options.acceptRun = value();
    else if (name === '--list') options.list = true;
    else if (name === '--language') {
      const chosen = value();
      const language = interfaceLanguages.find((tag) => tag === chosen);
      if (!language) throw new Error('--language takes ' + interfaceLanguages.join(' or ') + '.');
      options.language = language;
    } else if (name === '--parallel') {
      options.parallel = Number(value());
      if (!Number.isInteger(options.parallel) || options.parallel < 1)
        throw new Error('--parallel takes a whole number from 1 to ' + maximumParallel + '.');
      options.parallel = Math.min(options.parallel, maximumParallel);
    } else throw new Error('Unknown option ' + name + '. See docs/development/review.md.');
  }
  if (options.accept && options.language !== 'en')
    throw new Error('The accepted pictures are the English ones.');
  return options;
}

/** A sortable, readable run name: the local date and time. */
function runName(date = new Date()): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-` +
    `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`
  );
}

interface LockState {
  pid: number;
  run: string;
  started: string;
  state: 'running' | 'finished';
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/** One run at a time. The lock is a small state file that is rewritten, never removed. */
async function lock(run: string): Promise<(state: LockState['state']) => Promise<void>> {
  const file = path.join(reviewRoot, 'review.lock');
  await mkdir(reviewRoot, { recursive: true });
  const write = async (state: LockState['state'], flag: 'wx' | 'w') =>
    writeFile(
      file,
      JSON.stringify({ pid: process.pid, run, started: new Date().toISOString(), state }) + '\n',
      { flag },
    );
  try {
    await write('running', 'wx');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const held = JSON.parse(await readFile(file, 'utf8')) as LockState;
    if (held.state === 'running' && held.pid !== process.pid && alive(held.pid))
      throw new Error(
        `Another review run (${held.run}, process ${held.pid}) is running. Wait for it to finish.`,
      );
    await write('running', 'w');
  }
  return (state) => write(state, 'w');
}

const allScenes = () =>
  reviewAreas.flatMap((area) => area.scenes.map((scene) => ({ area: area.id, scene })));

function selectScenes(options: Options) {
  const ids = new Set<string>();
  for (const { scene } of allScenes()) {
    assert.ok(
      /^[a-z0-9]+(-[a-z0-9]+)*$/.test(scene.id),
      'Scene ids are lowercase words: ' + scene.id,
    );
    assert.ok(!ids.has(scene.id), 'Two scenes share the id ' + scene.id);
    ids.add(scene.id);
  }
  for (const area of options.areas)
    if (!reviewAreas.some((item) => item.id === area)) throw new Error('No review area ' + area);
  for (const id of options.scenes) if (!ids.has(id)) throw new Error('No scene ' + id);
  return allScenes().filter(
    ({ area, scene }) =>
      (!options.areas.length || options.areas.includes(area)) &&
      (!options.scenes.length || options.scenes.includes(scene.id)),
  );
}

interface RunContext {
  root: string;
  home: string;
  binary: string;
  runFolder: string;
  template: ProfileTemplate;
  /** Whether the binary has the QA runtime's hooks (launch.ts readTemplate). */
  qaHooks: boolean;
  /** Every command the app listed during the run, by id. */
  commands: Map<string, string>;
  /** With `--language`: each text the page showed, with the scenes that showed it. */
  texts: Map<string, Set<string>>;
  /** The stand-in for ssh, built once for the scenes that show servers. */
  ssh?: Promise<FakeSSHFixture>;
}

/**
 * What a scene with servers starts the app with: the switch for the build that connects to
 * servers, a stand-in for ssh of this capture's own, serving the sample folder, and one for the
 * WebDAV mount helper.
 */
async function serverEnvironment(
  context: RunContext,
  profile: string,
  latencyMs?: number,
): Promise<Record<string, string>> {
  context.ssh ??= mkdir(path.join(context.root, 'ssh'), { recursive: true }).then(() =>
    buildFakeSSH(path.join(context.root, 'ssh')),
  );
  const folder = path.join(profile, 'ssh');
  await mkdir(folder, { recursive: true });
  const log = path.join(folder, 'ssh.jsonl');
  // one tree for all of a server's channels: a copy made on one shows in the list of another
  await writeFile(log + '.mode', JSON.stringify({ tree: serverTree, shared: true, latencyMs }), {
    flag: 'wx',
  });
  // WebDAV: a stand-in for the mount helper that mounts nothing and answers by address
  const webdav = path.join(profile, 'webdav');
  await mkdir(webdav, { recursive: true });
  const helper = await fakeWebDAVHelper(
    webdav,
    answersByAddress(
      [['files.example.com/team', { mounted: path.join(context.home, sampleFolders.projects) }]],
      { failed: 61 },
    ),
  );
  return {
    VIEWER_TEST_SSH: await fakeSSHExecutable(await context.ssh, folder, log),
    VIEWER_TEST_WEBDAV_MOUNT: helper,
  };
}

/** What a scene needs and this build lacks, or undefined when it has everything. */
async function missing(
  page: ReviewPage,
  context: RunContext,
  requirements: readonly Requirement[],
): Promise<string | undefined> {
  for (const requirement of requirements) {
    if ('qaHooks' in requirement && !context.qaHooks)
      return 'The QA runtime’s Trash, places, markers and command list.';
    if ('command' in requirement && !(await page.offers(requirement.command)))
      return 'The command “' + requirement.command + '”.';
    if ('text' in requirement && !(await page.shows(requirement.text))) return requirement.what;
    if ('selector' in requirement)
      try {
        await page.needs(requirement.selector, requirement.what);
      } catch (error) {
        return (error as Error).message;
      }
  }
  return undefined;
}

/** The commands the app lists, in a build with the QA runtime's hooks. */
interface ReviewCommandsWindow {
  viewerReviewCommands?: () => { id: string; label: string }[];
}

const homeSpellings = (home: string) => [home, home.replace(/^\/private\//, '/')];

async function captureVariant(
  context: RunContext,
  scene: Scene,
  variant: Variant,
): Promise<Capture> {
  const started = Date.now();
  const capture: Capture = { variant, findings: [], milliseconds: 0, commands: [], dialogs: [] };
  const profile = path.join(context.root, 'Profiles', scene.id, variant.id);
  await writeProfile(profile, context.home, scene.setup, variant, context.template);
  const app = await launchHidden(context.binary, profile, context.home, {
    ...(scene.setup.cameras
      ? {
          VIEWER_TEST_CAMERAS: await sampleCameras(path.join(profile, 'cameras'), repositoryRoot),
        }
      : {}),
    ...(scene.setup.servers
      ? await serverEnvironment(context, profile, scene.setup.serverLatency)
      : {}),
    VIEWER_TEST_NOT_DOWNLOADED: path.join(context.home, cloudSample),
  });
  let page: ReviewPage | undefined;
  let main: ReviewConnection | undefined;
  try {
    main = await app.connect();
    page = new ReviewPage(app, main, context.home, variant);
    await page.applyViewport();
    // the window is ready once its first plane shows: the folder's files, or the stopped terminal
    await page.waitFor(
      scene.setup.stoppedTerminal || scene.setup.serverTerminal
        ? '.stopped-terminal'
        : '[data-file-path]',
      1,
      30000,
    );
    await page.settle(600);
    const lacking = await missing(page, context, scene.requires ?? []);
    if (lacking) throw new NewerBuildNeeded(lacking);
    const timer = new AbortController();
    try {
      await Promise.race([
        scene.steps(page, variant),
        delay(120000, undefined, { signal: timer.signal }).then(() => {
          throw new Error('The steps took more than two minutes.');
        }),
      ]);
    } finally {
      timer.abort();
    }
    await page.settle(400);
  } catch (error) {
    if (app.child.exitCode !== null || app.child.signalCode !== null)
      throw new RunStop(
        `The app exited during ${scene.id} (${app.child.exitCode ?? app.child.signalCode}).`,
      );
    if (error instanceof NewerBuildNeeded) capture.newerBuild = error.message;
    else capture.error = (error as Error).message.slice(0, 2000);
  }
  try {
    if (page && !capture.newerBuild) {
      const image = path.join(scene.id, variant.id + '.png');
      await mkdir(path.join(context.runFolder, scene.id), { recursive: true });
      await screenshot(page.connection, path.join(context.runFolder, image));
      capture.image = image;
      const state = await page.evaluate(
        pageCall(() => ({
          width: innerWidth,
          height: innerHeight,
          dialogs: [...document.querySelectorAll('dialog[open], [role="dialog"]')].map(
            (dialog) => dialog.getAttribute('aria-label') ?? '',
          ),
        })),
      );
      capture.viewport = { width: state.width, height: state.height };
      capture.dialogs = state.dialogs.filter(Boolean);
      const findings: Finding[] = [
        ...(await page.evaluate(
          runChecks({
            homes: homeSpellings(context.home),
            nameCells: [...checkSelectors.nameCells, ...(scene.nameCells ?? [])],
            nameFields: checkSelectors.nameFields,
            content: checkSelectors.content,
            horizontalScrollers: checkSelectors.horizontalScrollers,
            focus: [...(scene.focus ?? [])],
          }),
        )),
        ...page.findings,
      ];
      capture.findings = applyAllowances(findings, scene.id, variant.id);
      capture.commands = [...page.commands];
      const listed = await page.main.evaluate(
        pageCall(() => (window as ReviewCommandsWindow).viewerReviewCommands?.() ?? []),
      );
      for (const command of listed) context.commands.set(command.id, command.label);
      if (variant.language !== 'en')
        for (const text of await page.evaluate(shownTexts())) {
          const scenes = context.texts.get(text) ?? new Set();
          context.texts.set(text, scenes.add(scene.id));
        }
    }
  } catch (error) {
    capture.error = [capture.error, 'Capture: ' + (error as Error).message]
      .filter(Boolean)
      .join('\n');
  }
  for (const finish of page?.afterCapture ?? []) {
    try {
      await finish();
    } catch (error) {
      capture.error = [capture.error, 'After capture: ' + (error as Error).message]
        .filter(Boolean)
        .join('\n');
    }
  }
  await quit(app, main);
  capture.milliseconds = Date.now() - started;
  return capture;
}

async function writeSheet(runFolder: string, written: RunResults): Promise<void> {
  // nothing the sheet prints starts at the operator's home folder
  const home = os.homedir();
  const results = JSON.parse(
    JSON.stringify(written)
      .split(JSON.stringify(home).slice(1, -1) + '/')
      .join('~/'),
  ) as RunResults;
  const hasBaseline = await hasAcceptedCaptures(reviewRoot);
  await writeFile(path.join(runFolder, 'results.json'), JSON.stringify(results, null, 2) + '\n', {
    flag: 'wx',
  });
  await writeFile(path.join(runFolder, 'index.html'), await reviewSheet(results, hasBaseline), {
    flag: 'wx',
  });
}

async function acceptExisting(run: string): Promise<void> {
  const runFolder = path.join(reviewRoot, run);
  const results = JSON.parse(await readFile(path.join(runFolder, 'results.json'), 'utf8'));
  await acceptRun(reviewRoot, runFolder, results as RunResults);
  console.log('Accepted ' + run + ' as the baseline.');
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  if (options.list) {
    for (const area of reviewAreas) {
      console.log(area.id + ': ' + area.title);
      for (const scene of area.scenes) console.log('  ' + scene.id + ': ' + scene.title);
    }
    return;
  }
  if (options.acceptRun) return acceptExisting(options.acceptRun);
  assert.equal(process.platform, 'darwin', 'Review runs drive the macOS app.');
  // the app moves nothing to the Trash; the samples and profiles go once the run is over
  process.env.VIEWER_TEST_PRESERVE = '1';
  process.env.VIEWER_TEST_NO_REMOVAL = '1';
  const binary = options.binary;
  const info = await lstat(binary).catch(() => undefined);
  if (!info?.isFile()) throw new Error('No packaged app at ' + binary + '. Package it first.');
  const selected = selectScenes(options);
  if (options.language) setPageLanguage(await loadCatalog(options.language));
  const run = runName();
  const release = await lock(run);
  const started = Date.now();
  const runFolder = path.join(reviewRoot, run);
  await mkdir(runFolder);
  // In /tmp, like the documentation captures: Columns lists every folder above the sample home,
  // and above /tmp there are only system folders.
  const cleanup = startTestRun();
  const root = await realpath(await temporaryRoot('viewer-review-', '/tmp'));
  const home = path.join(root, 'Home');
  await createSamples(home, appRoot);
  await createKindSamples(home);
  const results: RunResults = {
    version: 1,
    run,
    binary: displayPath(binary),
    parallel: options.parallel,
    commandSource: 'source',
    started: new Date(started).toISOString(),
    milliseconds: 0,
    samples: root,
    areas: reviewAreas.map((area) => ({ id: area.id, title: area.title })),
    scenes: [],
    coverage: { commands: [], dialogs: [], settings: [], previews: [] },
  };
  // every scene has its place in the sheet before the workers fill them in, in any order
  const queue = selected.map(({ area, scene }) => {
    const blocked = whyNotCaptured(scene, options.scenes);
    const result: SceneResult = {
      id: scene.id,
      area,
      title: scene.title,
      mustBeTrue: scene.mustBeTrue,
      captures: [],
      covers: scene.covers ?? {},
      ...(blocked ? { blocked } : {}),
    };
    results.scenes.push(result);
    return { scene, result };
  });
  const log = await open(path.join(runFolder, 'progress.log'), 'wx');
  const say = async (line: string) => {
    console.log(line);
    await log.write(line + '\n');
  };
  let context: RunContext | undefined;
  try {
    const template = await readTemplate(root, home, binary);
    context = {
      root,
      home,
      binary,
      runFolder,
      template: template.profile,
      qaHooks: template.qaHooks,
      commands: new Map(),
      texts: new Map(),
    };
    const shared = context;
    let next = 0;
    // Each worker takes the next scene and captures its variants one launch at a time; a stop
    // in any worker lets the others finish their capture and take no more.
    const worker = async () => {
      while (!results.stopped && next < queue.length) {
        const { scene, result } = queue[next++]!;
        if (result.blocked) {
          await say(`${scene.id}: not captured. ${result.blocked}`);
          continue;
        }
        const variants = (scene.variants ?? standardVariants)
          .filter((item) => !options.variants.length || options.variants.includes(item.id))
          .map((item) => ({ ...item, language: scene.language ?? options.language }));
        for (const variant of variants) {
          if (results.stopped) return;
          let capture: Capture;
          try {
            capture = await captureVariant(shared, scene, variant);
          } catch (error) {
            if (!(error instanceof RunStop)) throw error;
            results.stopped = error.message;
            await say('Stopped: ' + error.message);
            return;
          }
          result.captures.push(capture);
          if (capture.newerBuild) {
            // the same build lacks it in every variant
            result.newerBuild = capture.newerBuild;
            await say(`${scene.id}: needs a newer build. ${capture.newerBuild}`);
            break;
          }
          const open = capture.findings.filter((finding) => !finding.allowed).length;
          await say(
            `${scene.id} ${variant.id}: ${open} problems` +
              (capture.error ? ', failed: ' + capture.error.split('\n')[0] : '') +
              ` (${(capture.milliseconds / 1000).toFixed(1)} s)`,
          );
        }
      }
    };
    await Promise.all(Array.from({ length: options.parallel }, worker));
  } catch (error) {
    if (!(error instanceof RunStop)) throw error;
    results.stopped = error.message;
    console.error('Stopped: ' + error.message);
  } finally {
    await log.close();
    results.milliseconds = Date.now() - started;
    const catalog = await readCatalog(appRoot);
    if (context?.commands.size) {
      results.commandSource = 'runtime';
      catalog.commands = [...context.commands]
        .map(([id, label]) => ({ id, label, source: 'runtime' }))
        .sort((a, b) => a.id.localeCompare(b.id));
    }
    results.coverage = coverage(catalog, results.scenes);
    const translation = await loadCatalog(options.language);
    if (context && translation) {
      const left = leftInEnglish([...context.texts.keys()], translation).map(
        (text) => `${text}\t${[...context!.texts.get(text)!].join(', ')}`,
      );
      await writeFile(path.join(runFolder, 'english.txt'), left.join('\n') + '\n', { flag: 'wx' });
      console.log(
        `${left.length} texts still look English: ${path.join(runFolder, 'english.txt')}`,
      );
    }
    await compareWithBaseline(reviewRoot, runFolder, results);
    await writeSheet(runFolder, results);
    await release('finished');
  }
  if (options.accept && !results.stopped) {
    await acceptRun(reviewRoot, runFolder, results);
    console.log('Accepted this run as the baseline.');
  }
  const captures = results.scenes.flatMap((scene) => scene.captures);
  const failed = captures.filter((capture) => capture.error).length;
  const problems = captures.reduce(
    (total, capture) => total + capture.findings.filter((item) => !item.allowed).length,
    0,
  );
  console.log(
    `Review sheet: ${path.join(runFolder, 'index.html')}\n` +
      `${results.scenes.length} scenes, ${problems} open problems, ${failed} failed, ` +
      `${Math.round(results.milliseconds / 1000)} s.`,
  );
  if (results.stopped) process.exitCode = 1;
  await finishTestRun(cleanup, !results.stopped && !problems && !failed);
}

await main();

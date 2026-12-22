/**
 * `pnpm try <what>`: opens the packaged app, shown, already where one feature is, for a person to
 * use. It takes a review scene, a prepared check or its number, or any command of the feature map.
 * Every try has its own profile and sample home; a server is a throwaway container on this Mac.
 */
import { lstat, mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { pageCall } from '@tests/native/runtime/page-function';
import { ownedApp, until } from '@tests/owned-app';
import { answersByAddress, fakeWebDAVHelper } from '@tests/support/fake-webdav-mount';
import { screenshot } from '@tools/docs/record';
import { plain } from '@tools/features/catalog';
import type { ManualCheck } from '@tools/features/catalog';
import { readEvidence, scenesOf } from '@tools/features/evidence';
import { allChecks, allFeatures } from '@tools/features/map';
import { readTemplate } from '@tools/review/launch';
import type { ReviewApp, ReviewConnection } from '@tools/review/launch';
import { ReviewPage } from '@tools/review/page';
import { writeProfile } from '@tools/review/profile';
import {
  createKindSamples,
  createSamples,
  sampleFiles,
  sampleFolders,
} from '@tools/review/samples';
import { transferSamples } from '@tools/review/samples';
import { reviewAreas } from '@tools/review/scenes';
import type { SceneSetup, Variant } from '@tools/review/types';
import { variant } from '@tools/review/variants';
import { temporaryRoot } from '@tools/temporary';
import { finishTestRun, startTestRun } from '@tools/test-cleanup';
import { findTrial } from './find';
import { fillHome } from './home';
import type { Trial } from './find';
import { recordResult } from './results';
import { dockerProblem, startTryServer } from './server';
import type { TryServer } from './server';
import { dragVerdict, situations } from './situations';
import type { DragObservation, Situation, Verdict } from './situations';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const documents = path.resolve(appRoot, '../../../docs');
const scenes = reviewAreas.flatMap((area) => area.scenes);
const say = (text = '') => console.log(text);
/** Set by a check marked as failed, or a try that stopped: its folder is kept for a look. */
let failed = false;

interface Options {
  words: string[];
  light: boolean;
  narrow: boolean;
  /** For an agent and the tests: prepares it in hidden windows, keeps a picture and quits. */
  hidden: boolean;
  list: boolean;
  binary: string;
}

function readOptions(args: readonly string[]): Options {
  const options: Options = {
    words: [],
    light: false,
    narrow: false,
    hidden: false,
    list: false,
    binary: path.join(
      appRoot,
      `out/Viewer-darwin-${process.arch}/Viewer.app/Contents/MacOS/Viewer`,
    ),
  };
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]!;
    if (argument === '--') continue;
    if (argument === '--help' || argument === '-h') return { ...options, words: [] };
    if (argument === '--light') options.light = true;
    else if (argument === '--narrow') options.narrow = true;
    else if (argument === '--hidden') options.hidden = true;
    else if (argument === '--list') options.list = true;
    else if (argument === '--binary') options.binary = path.resolve(args[++index] ?? '');
    else if (argument.startsWith('--')) throw new Error('Unknown option ' + argument);
    else options.words.push(argument);
  }
  return options;
}

const usage = [
  'pnpm try <what>      Open Viewer where one feature is, with sample files.',
  '',
  '  <what>             A review scene, a prepared check, a check’s number, a command id,',
  '                     or words to look for: pnpm try 74, pnpm try contact sheet',
  '  --list             Everything there is to try',
  '  --light, --narrow  The light appearance; a small window',
  '  --hidden           Prepare it without showing it, keep a picture, quit',
  '  --binary <path>    Another packaged Viewer',
].join('\n');

/** A shown window keeps the size it has: only a hidden one is drawn at the variant's size. */
class TryPage extends ReviewPage {
  constructor(
    app: ReviewApp,
    main: ReviewConnection,
    home: string,
    look: Variant,
    private readonly shown: boolean,
  ) {
    super(app, main, home, look);
  }
  override async applyViewport(): Promise<void> {
    if (this.shown) await this.settle();
    else await super.applyViewport();
  }
}

const serverRow = '.sidebar-servers button.location[aria-label^="Build box, "]';
const serverItem = (name: string) => `.server-folder .file-row [data-file-name="${name}"]`;
/** The sample server file the watched drags are about. */
const dragged = 'robots.txt';

/** Everything one try has open, for its steps, its watch and its end. */
interface Stage {
  options: Options;
  app: ReviewApp;
  page: TryPage;
  home: string;
  look: Variant;
  server?: TryServer;
  second?: TryPage;
}

/** Opens a second window and gives its page. */
async function secondWindow(stage: Stage): Promise<TryPage> {
  const targets = async () => {
    const list = (await (await fetch(`http://127.0.0.1:${stage.app.port}/json/list`)).json()) as {
      id: string;
      url: string;
    }[];
    return list.filter(
      (target) =>
        target.url.startsWith('viewer-app://app/') && !target.url.includes('window=settings'),
    );
  };
  const before = new Set((await targets()).map((target) => target.id));
  await stage.page.evaluate(pageCall(() => window.viewer.newWindow()));
  const [added] = await until(
    async () => (await targets()).filter((target) => !before.has(target.id)),
    (found) => found.length === 1,
    'The second window',
  );
  const connection = await stage.app.connect(false, added!.id);
  const page = new TryPage(stage.app, connection, stage.home, stage.look, !stage.options.hidden);
  await page.applyViewport();
  await page.waitFor('[data-file-path]', 1, 30_000);
  await page.settle(600);
  return page;
}

/** Puts a shown window on one half of the screen, above the terminal with the steps. */
const placeWindow = (page: TryPage, half: 'left' | 'right') =>
  page.evaluate(
    pageCall((half: string) => {
      // Viewer's own least width, on a small screen: the windows then overlap a little
      const width = Math.max(780, Math.floor(screen.availWidth / 2));
      const left = (screen as unknown as { availLeft: number }).availLeft;
      const top = (screen as unknown as { availTop: number }).availTop;
      window.resizeTo(width, Math.round(screen.availHeight * 0.75));
      window.moveTo(half === 'right' ? left + screen.availWidth - width : left, top);
    }, half),
  );

async function goTo(page: TryPage, folder: string): Promise<void> {
  await page.palette('Go to Folder…');
  await page.waitFor('dialog[open] input');
  await page.type('dialog[open] input', folder);
  await page.key('Enter', 'Enter');
  await page.gone('dialog[open]');
  await page.settle(400);
}

async function openServer(page: TryPage, index = 0): Promise<void> {
  await page.clickNth(serverRow, index);
  await page.waitFor('.server-folder .file-row', 5);
}

/** Leaves the app as a situation says it is handed over. */
async function openSituation(stage: Stage, situation: Situation): Promise<void> {
  const { page } = stage;
  if (situation.open === 'saved' || situation.open === 'files') return;
  if (situation.open === 'pair') {
    await page.select(page.path(transferSamples.uploaded, sampleFiles.text));
    await page.palette('View Side by Side');
    await openServer(page, 1);
    // both planes whole: a drag needs to see where it starts and where it ends
    await page.palette('Frame All Planes');
    return;
  }
  await openServer(page);
  if (situation.open === 'connected') return;
  const second = await secondWindow(stage);
  stage.second = second;
  if (situation.open === 'window-of-this-mac')
    await goTo(second, second.path(transferSamples.uploaded));
  else {
    await openServer(second);
    await second.click(serverItem('releases'));
    await second.key('ArrowDown', 'ArrowDown', 4);
    await second.waitFor(serverItem('release-notes.pdf'));
  }
  if (!stage.options.hidden) {
    await placeWindow(page, 'left');
    await placeWindow(second, 'right');
  }
}

/** Shows a feature that has no scene: its command found in **⌘K**, over sample files. */
async function openCommand(
  stage: Stage,
  trial: Extract<Trial, { kind: 'command' }>,
): Promise<void> {
  const { page } = stage;
  const label = trial.command.label;
  if (!label) {
    await page.openPalette(trial.command.id);
    return;
  }
  // a command shows only where it applies: try it with nothing selected, then with each file
  const { picture, text, pdf, model, movie } = sampleFiles;
  for (const file of [undefined, picture, text, pdf, model, movie]) {
    if (file) await page.select(page.path(sampleFolders.samples, file));
    if (await page.offers(label)) {
      await page.openPalette(label);
      return;
    }
  }
  await page.openPalette(label);
  say('Viewer does not offer this for the sample files as they are. The feature list says where:');
  say(
    '  ' +
      plain(trial.feature.name) +
      (trial.feature.menu ? ' · ' + plain(trial.feature.menu) : ''),
  );
}

interface WatchedWindow {
  viewerTry?: { types: string[]; dropped: boolean; token: string };
}

/**
 * The watched drag without a pointer, for a hidden try: the first window starts it as a row's drag
 * does, and the second window gets its data as a drop would bring it. It tests everything but the
 * one thing only a person's drag can: whether macOS carries the data from window to window.
 */
async function sendDrag(stage: Stage): Promise<void> {
  const data = await stage.page.evaluate(
    pageCall((selector: string) => {
      const data = new DataTransfer();
      document
        .querySelector(selector)!
        .closest('.file-row')!
        .dispatchEvent(
          new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: data }),
        );
      return data.types.map((type) => [type, data.getData(type)] as const);
    }, serverItem(dragged)),
  );
  await stage.page.settle();
  await stage.second!.evaluate(
    pageCall((carried: readonly (readonly [string, string])[]) => {
      const data = new DataTransfer();
      for (const [type, value] of carried) data.setData(type, value);
      // a file's row, as under a pointer: the plane's own folder takes the drop
      const target = [...document.querySelectorAll('.file-row')].at(-1)!;
      for (const type of ['dragenter', 'dragover', 'drop'])
        target.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }),
        );
    }, data),
  );
}

/** Watches a drag into the second window and says what it proved, or nothing if the app quit. */
async function watchDrag(
  stage: Stage,
  watched: NonNullable<Situation['watched']>,
): Promise<Verdict | undefined> {
  const { second, server } = stage;
  await second!.evaluate(
    pageCall(() => {
      const seen = { types: [] as string[], dropped: false, token: '' };
      (window as WatchedWindow).viewerTry = seen;
      const fromServer = 'application/x-viewer-server-items';
      window.addEventListener(
        'dragover',
        (event) => (seen.types = [...(event.dataTransfer?.types ?? [])]),
        true,
      );
      window.addEventListener(
        'drop',
        (event) => {
          seen.types = [...(event.dataTransfer?.types ?? [])];
          seen.token = event.dataTransfer?.getData(fromServer) ?? '';
          seen.dropped = true;
        },
        true,
      );
    }),
  );
  const local = path.join(stage.home, transferSamples.uploaded, dragged);
  const onServer = (file: string) =>
    server!.shell(`test -e '${file}' && echo yes || echo no`).then((answer) => answer === 'yes');
  const exists = (file: string) =>
    lstat(file).then(
      () => true,
      () => false,
    );
  if (stage.options.hidden) await sendDrag(stage);
  let droppedAt: number | undefined;
  while (stage.app.child.exitCode === null && stage.app.child.signalCode === null) {
    const page = await second!
      .evaluate(pageCall(() => (window as WatchedWindow).viewerTry))
      .catch(() => undefined);
    if (!page) return undefined;
    if (page.dropped) droppedAt ??= Date.now();
    const seen: DragObservation = {
      ...page,
      arrived:
        page.dropped &&
        (watched === 'copied-to-this-mac'
          ? await exists(local)
          : await onServer('/srv/site/releases/' + dragged)),
      kept: page.dropped ? await onServer('/srv/site/' + dragged) : true,
    };
    const verdict = dragVerdict(watched, seen, !!droppedAt && Date.now() - droppedAt > 15_000);
    if (verdict) return verdict;
    await delay(250);
  }
  return undefined;
}

function sayCheck(check: ManualCheck): void {
  say(`${check.number}. ${plain(check.title)}`);
  const lines = [
    ['Setup', check.setup],
    ['Do', check.steps],
    ['See', check.mustSee.replace(/\n```[\s\S]*?```/g, '')],
  ] as const;
  for (const [name, text] of lines) if (text) say(`   ${name}: ${plain(text)}`);
  say();
}

function sayServer(server: TryServer, situation: Situation): void {
  if (!situation.server) return;
  say('Server A is Build box. Server B is Staging, behind a jump host. Both are one container on');
  say(`this Mac. A shell there: ${server.terminal}`);
  say('Archive has no server behind it: it shows what an unreachable one looks like.');
  if (situation.server.signIn === 'password') say('Password: ' + server.password);
  if (situation.server.signIn === 'passphrase') say('Passphrase: ' + server.passphrase);
  say();
}

/** Asks for each item's result until all are answered, the person stops or the app quits. */
async function askResults(
  stage: Stage,
  items: readonly { item: string; title: string }[],
  build: string,
): Promise<void> {
  if (!process.stdin.isTTY) {
    await stage.app.exited;
    return;
  }
  const input = createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl-C is the prompt's while it reads: hand it on
  input.on('SIGINT', () => process.kill(process.pid, 'SIGINT'));
  const closed = new AbortController();
  void stage.app.exited.then(() => closed.abort());
  const network = stage.server ? ' · cut or back: the server’s network' : '';
  say(`p: pass · f <what you saw>: fail · s: skip${network} · q: quit`);
  try {
    for (const { item, title } of items) {
      for (;;) {
        const answer = (await input.question(`${title}: `, { signal: closed.signal })).trim();
        if (answer === 'q') return;
        if (answer === 's') break;
        if (answer === 'cut' && stage.server) {
          await stage.server.cut();
          say('The server no longer answers. Viewer notices within a minute.');
        } else if (answer === 'back' && stage.server) {
          await stage.server.restore();
          say('The server answers again.');
        } else if (answer === 'p' || /^f(\s|$)/.test(answer)) {
          const note = answer.slice(1).trim();
          if (answer !== 'p') failed = true;
          await recordResult(appRoot, {
            item,
            result: answer === 'p' ? 'pass' : 'fail',
            ...(note ? { note } : {}),
            build,
            at: new Date().toISOString(),
          });
          break;
        }
      }
    }
    say('All answered. Quit Viewer when you are done.');
    await stage.app.exited;
  } catch (error) {
    // the person quit the app while a question was open
    if (!closed.signal.aborted) throw error;
  } finally {
    input.close();
  }
}

async function main(): Promise<void> {
  const options = readOptions(process.argv.slice(2));
  const features = await allFeatures(documents);
  const checks = await allChecks(documents);
  if (options.list) {
    say('Prepared checks');
    for (const item of situations) say(`  ${item.id}: ${item.title} (${item.checks.join(', ')})`);
    for (const area of reviewAreas) {
      say(area.title);
      for (const scene of area.scenes) say(`  ${scene.id}: ${scene.title}`);
    }
    say('Every command id of docs/reference/capabilities.md works too.');
    return;
  }
  if (!options.words.length) return say(usage);
  const query = options.words.join(' ');
  const evidence = await readEvidence(path.join(appRoot, 'out/review'));
  const trial = findTrial(query, scenes, features, (command) =>
    scenesOf(command, scenes, evidence),
  );
  if (Array.isArray(trial)) {
    const byHand = checks.find((check) => String(check.number) === query);
    if (byHand) {
      say('This check is set up by hand, as docs/development/server-checks.md says:');
      say();
      return sayCheck(byHand);
    }
    say(trial.length ? `“${query}” could be:` : `Nothing to try is called “${query}”.`);
    for (const match of trial.slice(0, 40)) say(`  pnpm try ${match.id}   ${plain(match.title)}`);
    if (trial.length > 40) say(`  and ${trial.length - 40} more`);
    process.exitCode = 1;
    return;
  }
  if (process.platform !== 'darwin') throw new Error('Viewer is tried on a Mac.');
  const packaged = await lstat(options.binary).catch(() => undefined);
  if (!packaged?.isFile())
    throw new Error('No packaged Viewer at ' + options.binary + '. Run pnpm package first.');
  const build = packaged.mtime.toISOString();
  await open(options, trial, checks, build);
}

async function open(
  options: Options,
  trial: Trial,
  checks: readonly ManualCheck[],
  build: string,
): Promise<void> {
  process.env.VIEWER_TEST_PRESERVE = '1';
  const situation = trial.kind === 'situation' ? trial.situation : undefined;
  const scene = trial.kind === 'scene' ? trial.scene : undefined;
  const blocked = scene?.blocked;
  if (blocked) throw new Error('This scene cannot run yet: ' + blocked);
  const behind = trial.kind === 'command' ? trial.feature.behind : undefined;
  const setup: SceneSetup = scene?.setup ?? {
    folder: situation?.open === 'pair' ? transferSamples.uploaded : sampleFolders.samples,
    view: 'list',
    sidebar: true,
    ...(situation?.server || behind === 'VIEWER_REMOTE=1' ? { servers: true } : {}),
    ...(behind === 'VIEWER_LIVE_INPUT=1' ? { liveInput: true } : {}),
  };
  if (setup.servers) {
    const problem = await dockerProblem();
    if (problem) throw new Error(problem);
  }
  const look =
    scene?.variants?.[0] ??
    variant(options.narrow ? 'narrow' : 'wide', options.light ? 'light' : 'dark');
  // in /tmp, as the review's: Columns lists every folder above the sample home
  const cleanup = startTestRun();
  const root = await realpath(await temporaryRoot('viewer-try-', '/tmp'));
  const home = path.join(root, 'Home');
  const wanted = trial.kind === 'situation' ? trial.checks : [];
  const asked = checks.filter((check) => wanted.includes(check.number));
  // before Viewer opens: its windows can cover the terminal
  if (!options.hidden)
    for (const check of asked)
      sayCheck(
        situation?.watched && !situation.thenDo
          ? { ...check, steps: `drag ${dragged} from the left window onto the right one.` }
          : check,
      );
  say(
    'Viewer opens a sample home, not yours: its Desktop, Documents and the rest hold sample files.',
  );
  say('Preparing the sample files' + (setup.servers ? ' and a server…' : '…'));
  let startingServer: Promise<TryServer> | undefined;
  /** The short first launch that reads the settings Viewer starts with; it closes itself. */
  let firstLaunch: ReturnType<typeof readTemplate> | undefined;
  let startingApp: Promise<ReviewApp> | undefined;
  let connecting: Promise<ReviewConnection> | undefined;
  let ending: Promise<void> | undefined;
  /** Ends what was started, also what is still starting: a container outlives this process. */
  const end = () =>
    (ending ??= (async () => {
      await firstLaunch?.catch(() => undefined);
      const app = await startingApp?.catch(() => undefined);
      if (app && app.child.exitCode === null && app.child.signalCode === null) {
        const connection = await (connecting ??= app.connect()).catch(() => undefined);
        await app.close(connection).catch((error: Error) => {
          process.exitCode = 1;
          say(error.message);
        });
      }
      await startingServer?.then((server) => server.stop()).catch(() => undefined);
      // a hidden try's pictures are in there, to be looked at
      await finishTestRun(cleanup, !options.hidden && !failed && !process.exitCode);
    })());
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
    process.on(signal, () => void end().finally(() => process.exit(130)));
  try {
    if (setup.servers)
      startingServer = startTryServer(
        path.join(root, 'server'),
        situation?.server ?? { signIn: 'key', hostKey: 'known' },
      );
    const [server] = await Promise.all([
      startingServer,
      createSamples(home, appRoot)
        .then(() => createKindSamples(home))
        // a scene opens the home its captures show
        .then(() => (scene ? undefined : fillHome(home))),
    ]);
    if (ending) return;
    firstLaunch = readTemplate(root, home, options.binary);
    const { profile: template } = await firstLaunch;
    const profile = path.join(root, 'Profiles', 'try');
    await writeProfile(profile, home, setup, look, template);
    const webdav = path.join(root, 'webdav');
    await mkdir(webdav);
    if (ending) return;
    startingApp = ownedApp(options.binary, profile, {
      mode: options.hidden ? 'hidden' : 'foreground',
      label: 'try',
      mockKeychain: true,
      environment: {
        HOME: home,
        ...(options.hidden ? {} : { VIEWER_VISIBLE_TEST: '1' }),
        // only a person at the window moves a sample file to this Mac's own Trash
        VIEWER_TEST_NO_REMOVAL:
          situation?.macTrash && !options.hidden && process.env.VIEWER_TEST_NO_REMOVAL !== '1'
            ? '0'
            : '1',
        ...(setup.liveInput ? { VIEWER_LIVE_INPUT: '1' } : {}),
        ...(server
          ? {
              VIEWER_REMOTE: '1',
              VIEWER_TEST_SSH: server.ssh,
              VIEWER_TEST_WEBDAV_MOUNT: await fakeWebDAVHelper(
                webdav,
                answersByAddress(
                  [
                    [
                      'files.example.com/team',
                      { mounted: path.join(home, sampleFolders.projects) },
                    ],
                  ],
                  { failed: 61 },
                ),
              ),
            }
          : {}),
      },
    });
    const app = await startingApp;
    const main = await (connecting ??= app.connect());
    const page = new TryPage(app, main, home, look, !options.hidden);
    const stage: Stage = { options, app, page, home, look, server };
    await page.applyViewport();
    await page.waitFor(
      setup.stoppedTerminal || setup.serverTerminal ? '.stopped-terminal' : '[data-file-path]',
      1,
      30_000,
    );
    await page.settle(600);
    if (scene) await scene.steps(page, look);
    else if (situation) await openSituation(stage, situation);
    else if (trial.kind === 'command') await openCommand(stage, trial);
    if (options.hidden) {
      if (situation?.watched) {
        const verdict = await watchDrag(stage, situation.watched);
        say(`Without a pointer: ${verdict?.result ?? 'no result'}. ${verdict?.detail ?? ''}`);
        if (verdict?.result !== 'pass') process.exitCode = 1;
        await stage.second!.settle(600);
      }
      const pictures = [stage.page, ...(stage.second ? [stage.second] : [])];
      for (const [index, shown] of pictures.entries()) {
        const picture = path.join(root, `window-${index + 1}.png`);
        await screenshot(shown.connection, picture);
        say(picture);
      }
      return;
    }
    // the windows' own focus from here on: the debugger had each believe it was in front
    for (const shown of [stage.page, stage.second])
      await shown?.command('Emulation.setFocusEmulationEnabled', { enabled: false });
    say();
    if (situation) {
      if (server) sayServer(server, situation);
      if (situation.macTrash)
        say('A move from this Mac puts the sample file in your Mac’s own Trash.');
      const record = (result: Verdict['result'], note: string) =>
        recordResult(appRoot, {
          item: 'check:' + situation.checks[0],
          result,
          note,
          build,
          at: new Date().toISOString(),
        });
      let left = asked;
      if (situation.watched) {
        say(`Drag ${dragged} from the left window onto the right one. This watches the drop.`);
        const verdict = await watchDrag(stage, situation.watched);
        if (!verdict) return;
        say(`${verdict.result === 'pass' ? 'Pass' : 'Fail'}: ${verdict.detail}`);
        // a passed first drag is not yet the check when more of it is left
        if (verdict.result === 'fail') failed = true;
        if (verdict.result === 'fail' || !situation.thenDo) {
          await record(verdict.result, verdict.detail);
          left = [];
        } else for (const line of situation.thenDo) say(line);
      }
      if (left.length)
        await askResults(
          stage,
          left.map((check) => ({
            item: 'check:' + check.number,
            title: `${check.number}. ${plain(check.title)}`,
          })),
          build,
        );
      else {
        say('That is the whole check, and the result is saved. Quit Viewer when you are done.');
        await app.exited;
      }
    } else if (scene) {
      say(scene.title);
      for (const line of scene.mustBeTrue) say('  · ' + line);
      say();
      await askResults(stage, [{ item: 'scene:' + scene.id, title: scene.title }], build);
    } else {
      say('Viewer is open. Quit it when you are done.');
      await app.exited;
    }
  } catch (error) {
    // an interrupted try fails wherever it was
    if (!ending) {
      failed = true;
      throw error;
    }
  } finally {
    await end();
  }
}

main().catch((error: unknown) => {
  console.error((error as Error).message);
  process.exitCode = 1;
});

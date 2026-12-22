/**
 * The checks of docs/development/server-checks.md that need no person: the packaged app, hidden,
 * against the OpenSSH container of `pnpm try`. Each group has an app, a sample home and a server of
 * its own, so they run side by side. What a step did is read from the server's disk as well as from
 * the screen. Needs Docker, which it does not start:
 *
 *   node --import tsx tests/native/server-checks.ts [group…]
 */
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, realpath, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { createSamples, sampleFiles, transferSamples } from '@tools/review/samples';
import { launchHidden, quit, readTemplate } from '@tools/review/launch';
import { modifiers, ReviewPage } from '@tools/review/page';
import { writeProfile } from '@tools/review/profile';
import type { SceneSetup } from '@tools/review/types';
import { variant } from '@tools/review/variants';
import { temporaryRoot } from '@tools/temporary';
import { finishTestRun, startTestRun } from '@tools/test-cleanup';
import { recordResult } from '@tools/try/results';
import { dockerProblem, startTryServer } from '@tools/try/server';
import type { TryServer } from '@tools/try/server';
import { pageCall } from './runtime/page-function';
import { screenshot } from '@tools/docs/record';

const appRoot = path.resolve(import.meta.dirname, '../..');
const binary =
  process.env.VIEWER_TEST_BINARY ??
  path.join(appRoot, 'out/Viewer-darwin-arm64/Viewer.app/Contents/MacOS/Viewer');
const run = promisify(execFile);
const site = '/srv/site';

interface Session {
  page: ReviewPage;
  server: TryServer;
  /** The folder of this Mac the app opened on. */
  mac: string;
  /** The run's own folder, which holds the app's data. */
  root: string;
  /** Quits the app and starts it again on the same data. */
  restart(): Promise<ReviewPage>;
  /** Runs one numbered check: a failure is recorded with a picture, and the next check starts. */
  check(numbers: string, steps: () => Promise<void>): Promise<void>;
}
type Group = (session: Session) => Promise<void>;

const item = (name: string) => `.server-folder .file-row [data-file-name=${JSON.stringify(name)}]`;
const rowOf = (name: string) =>
  `.sidebar-servers button.location[aria-label^=${JSON.stringify(name + ', ')}]`;
const serverRow = rowOf('Build box');
const operation = '.operations-panel .operation';

/** What the server's disk says, against what it should. */
async function onServer(server: TryServer, line: string, expected: string): Promise<void> {
  const answer = (await server.shell(`(${line}) || true`)).trim();
  if (answer !== expected)
    throw new Error(`On the server, \`${line}\` gave “${answer}”, not “${expected}”.`);
}
async function openSite(page: ReviewPage): Promise<void> {
  await page.clickFirst(serverRow);
  await page.waitFor('.server-folder .file-row', 5, 30_000);
}
/** Undoes the last file operation, and waits until none of its steps are left: a server takes a while. */
async function undo(page: ReviewPage): Promise<void> {
  const left = async () => (await jobs(page)).filter(({ undoable }) => undoable).length;
  const before = await left();
  await page.palette('Undo File Operation');
  await page.until(left, (now) => now < before, 'The operation is undone', 60_000);
}
async function rename(page: ReviewPage, from: string, to: string): Promise<void> {
  await page.click(item(from));
  await page.palette('Rename…');
  await page.waitFor('dialog[open].name-dialog');
  await page.type('dialog[open].name-dialog input', to);
  await page.button('Rename', 'dialog[open].name-dialog');
  await page.gone('dialog[open].name-dialog');
}
async function toTrash(page: ReviewPage, name: string): Promise<void> {
  await page.click(item(name));
  await page.palette('Move to Server Trash…');
  await page.waitFor('dialog[open].trash-confirmation');
  await page.button('Move to Trash', 'dialog[open].trash-confirmation');
  await page.gone(item(name));
}
/** One key as the keyboard sends it: a terminal reads keys, not text put in a field. */
async function press(page: ReviewPage, letter: string, bits = 0): Promise<void> {
  const key = {
    key: letter,
    modifiers: bits,
    // a punctuation mark's code point is another key's number: “.” is Delete's
    ...(/[a-z0-9 ]/i.test(letter)
      ? { windowsVirtualKeyCode: letter.toUpperCase().charCodeAt(0) }
      : {}),
  };
  await page.command('Input.dispatchKeyEvent', {
    type: 'keyDown',
    ...key,
    ...(bits ? {} : { text: letter }),
  });
  await page.command('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
}
const shown = (page: ReviewPage, text: string, ms = 15_000) =>
  page.until(() => page.shows(text), Boolean, `“${text}” is shown`, ms);
const jobs = (page: ReviewPage) => page.evaluate(pageCall(() => window.viewer.jobs()));
const idle = (page: ReviewPage, ms = 120_000) =>
  page.until(
    () => jobs(page),
    (all) => all.every(({ status }) => !['queued', 'running', 'collision'].includes(status)),
    'Every job has ended',
    ms,
  );
async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}
/** Fills `file` on this Mac with bytes that differ everywhere, so a misplaced block shows. */
async function randomFile(file: string, megabytes: number): Promise<void> {
  for (let done = 0; done < megabytes; done += 16)
    await writeFile(file, randomBytes(16 * 1024 * 1024), { flag: 'a' });
}

const changes: Group = async ({ page, server, check }) => {
  await server.shell(
    `cd ${site} && mkdir -p box/deep && echo a > box/deep/a.txt && echo b > b.txt && ` +
      'echo taken > taken.txt && ln -s b.txt pointer && chown -hR al:al box b.txt taken.txt pointer',
  );
  const before = await server.shell(`cd ${site} && find . | sort | sha256sum`);
  await openSite(page);
  await page.waitFor(item('box'));
  await check('23', async () => {
    for (const [from, to] of [
      ['b.txt', 'c.txt'],
      ['pointer', 'pointer two'],
      ['box', 'crate'],
    ] as const) {
      await rename(page, from, to);
      await page.waitFor(item(to));
    }
    await onServer(server, `cat ${site}/crate/deep/a.txt ${site}/c.txt`, 'a\nb');
    for (const name of ['box', 'pointer', 'b.txt']) {
      await undo(page);
      await page.waitFor(item(name));
    }
    await onServer(server, `cd ${site} && find . | sort | sha256sum`, before.trim());
  });
  await check('24', async () => {
    await rename(page, 'b.txt', 'taken.txt');
    await page.waitFor('.operations-panel .collision-actions');
    await page.button('Skip', '.operations-panel .collision-actions');
    await idle(page);
    await onServer(server, `cat ${site}/b.txt ${site}/taken.txt`, 'b\ntaken');
    await rename(page, 'b.txt', 'taken.txt');
    await page.waitFor('.operations-panel .collision-actions');
    await page.button('Replace', '.operations-panel .collision-actions');
    const question = 'dialog[open][aria-label="Replace existing item?" i]';
    await page.button('Replace', question);
    await page.gone(question);
    await idle(page);
    await onServer(server, `cat ${site}/taken.txt; ls ${site}/b.txt 2>/dev/null`, 'b');
    await undo(page);
    await page.waitFor(item('b.txt'));
    await onServer(server, `cat ${site}/b.txt ${site}/taken.txt`, 'b\ntaken');
  });
  await check('25', async () => {
    await page.click(item('box'));
    await page.palette('Duplicate');
    await page.waitFor(item('box copy'));
    await onServer(server, `cat "${site}/box copy/deep/a.txt"`, 'a');
    await undo(page);
    await page.gone(item('box copy'));
    await onServer(server, `ls -d ${site}/box*`, `${site}/box`);
  });
  await check('26, 27', async () => {
    await toTrash(page, 'taken.txt');
    await onServer(server, `ls ${site}/taken.txt 2>/dev/null | wc -l`, '0');
    await undo(page);
    await page.waitFor(item('taken.txt'));
    await toTrash(page, 'box');
    await page.palette('Server Trash…');
    const trash = 'dialog[open].server-trash-dialog';
    await page.waitFor(`${trash} .server-trash-items li`);
    await page.clickFirst(`${trash} .server-trash-items li button`);
    await page.waitFor(item('box'));
    await page.button('Done', trash);
    await onServer(server, `cat ${site}/box/deep/a.txt ${site}/taken.txt`, 'a\ntaken');
  });
  await check('29', async () => {
    await rename(page, 'b.txt', 'later.txt');
    await page.waitFor(item('later.txt'));
    await page.click('.sidebar-servers button[aria-label="Disconnect from Build box"]');
    await shown(page, 'Not connected');
    await undo(page).catch(() => undefined);
    await shown(page, 'Connect to this server first.');
    await onServer(server, `cat ${site}/later.txt`, 'b');
    await openSite(page);
    await undo(page);
    await page.waitFor(item('b.txt'));
  });
  await check('50', () =>
    onServer(server, `cd ${site} && find . | sort | sha256sum`, before.trim()),
  );
};

const browsing: Group = async ({ page, server, check }) => {
  await server.shell(
    `cd ${site} && echo first > live.txt && echo secret > locked.txt && ` +
      'truncate -s 70M large.bin && mkdir .veiled && chown al:al live.txt large.bin .veiled && ' +
      'chown root:root locked.txt && chmod 000 locked.txt',
  );
  await openSite(page);
  const open = async (name: string) => {
    await page.click(item(name));
    await page.key('ArrowDown', 'ArrowDown', 4);
  };
  await check('13', async () => {
    await page.expectNone(item('.veiled'), 'Hidden items stay unlisted');
    await page.palette('Show Hidden Files');
    await page.waitFor(item('.veiled'));
    await page.palette('Hide Hidden Files');
    await page.gone(item('.veiled'));
  });
  await check('14', async () => {
    await server.shell(`echo new > ${site}/arrived.txt`);
    await page.waitFor(item('arrived.txt'), 1, 40_000);
  });
  await check('15, 20', async () => {
    await open('live.txt');
    await page.waitFor('.preview-host');
    await shown(page, 'first');
    await server.shell(`echo second version > ${site}/live.txt`);
    await shown(page, 'second version', 60_000);
  });
  await check('22', async () => {
    await rename(page, 'live.txt', 'moved.txt');
    await page.until(
      () =>
        page.evaluate(
          pageCall(() =>
            [...document.querySelectorAll('.preview-host')].some((host) =>
              host
                .closest('[class*=plane]')
                ?.parentElement?.textContent?.includes('second version'),
            ),
          ),
        ),
      Boolean,
      'The preview goes on under the new name',
    );
    await server.shell(`mv ${site}/moved.txt ${site}/elsewhere.txt`);
    await shown(page, 'no longer on the server', 60_000);
  });
  await check('18', async () => {
    await open('large.bin');
    await shown(page, 'Too large to preview');
  });
  await check('19', async () => {
    await open('locked.txt');
    await shown(page, 'The server does not let this account read it.');
  });
};

const searching: Group = async ({ page, server, check }) => {
  await server.shell(
    `cd ${site} && mkdir -p s/one/two s/.veiled s/shut && ` +
      'touch s/needle1 s/one/needle2 s/one/two/needle3 s/.veiled/needle4 s/shut/needle5 && ' +
      'ln -s . s/loop && chown -hR al:al s && chmod 000 s/shut && ' +
      'mkdir many && cd many && for i in $(seq 1 300); do mkdir d$i; done && ' +
      'for d in d*; do (cd $d && seq -f "f%g" 1 100 | xargs touch); done; chown -R al:al ../many',
  );
  await openSite(page);
  const field = '.server-folder input[aria-label="Find files"]';
  await check('31', async () => {
    await page.palette('Search This Folder…');
    await page.type(field, 'robots');
    await page.waitFor(item('robots.txt'));
    await page.expectNone('.server-folder .file-row:nth-child(3)', 'Other items are filtered out');
  });
  await check('32', async () => {
    await page.button('Subfolders', '.server-folder');
    await page.type(field, 'needle');
    await page.waitFor('.server-folder .file-row [data-file-name^="needle"]', 3, 60_000);
    await shown(page, 'Partial coverage', 60_000);
    await page.expectNone(item('needle4'), 'A hidden folder is not searched');
    await page.expectNone(item('needle5'), 'A closed folder has no matches');
    await page.clickFirst('.server-folder .search-coverage summary');
    await shown(page, '1 folder could not be read.');
  });
  await check('34', async () => {
    await page.type(field, 'f99');
    await page.type(field, 'needle2');
    await page.waitFor(item('needle2'), 1, 60_000);
    await page.expectNone(
      '.server-folder .file-row [data-file-name="f99"]',
      'Old results are gone',
    );
  });
  await check('36', async () => {
    await page.type(field, 'tag:red');
    await shown(page, 'Items on a server have none to search for.');
    await page.type(field, 'f7');
    await page.click('.sidebar-servers button[aria-label="Disconnect from Build box"]');
    await shown(page, 'Not connected');
  });
};

const terminals: Group = async ({ page, server, check }) => {
  await server.shell(`mkdir "${site}/Raport ș 100%" && chown al:al "${site}/Raport ș 100%"`);
  await openSite(page);
  await check('37', async () => {
    await page.click(item('Raport ș 100%'));
    await page.key('ArrowDown', 'ArrowDown', 4);
    await page.gone(item('robots.txt'));
    await page.palette('Open Terminal Plane');
    await page.waitFor('.server-terminal .terminal-plane');
    // a colored prompt is several pieces of text: the row is read whole
    const row = () =>
      page.evaluate(
        pageCall(() => document.querySelector('.server-terminal .xterm-rows')?.textContent ?? ''),
      );
    await page.until(row, (text) => text.includes('Raport ș 100%$'), 'The prompt names it', 30_000);
  });
  await check('39', async () => {
    await page.click('.server-terminal .terminal-plane');
    const write = async (text: string) => {
      for (const letter of text) await press(page, letter);
      await page.key('Enter', 'Enter');
    };
    await write('pwd > where.txt; tput cols > cols.txt');
    await page.until(
      () => server.shell(`cat "${site}/Raport ș 100%/where.txt" 2>/dev/null || true`),
      (text) => text.trim() === `${site}/Raport ș 100%`,
      'The keys reach the shell, in its folder',
    );
    await write('sleep 600');
    const sleeping = () => server.shell('pgrep -u al -x sleep | wc -l');
    await page.until(sleeping, (count) => count.trim() === '1', 'sleep runs');
    await press(page, 'c', modifiers.control);
    await page.until(sleeping, (count) => count.trim() === '0', 'Control-C ends it');
  });
  await check('40, 47', async () => {
    await page.clickFirst('.sidebar-servers button[aria-label="Disconnect from Build box"]');
    await shown(page, 'The connection to Build box ended.');
    await page.button('Connect to Build box', '.server-terminal');
    await page.until(
      () => server.shell('pgrep -u al -x bash | wc -l'),
      (count) => Number(count) >= 1,
      'A new shell runs after connecting',
      30_000,
    );
  });
};

const transfers: Group = async ({ page, server, mac, check }) => {
  const up = path.join(mac, 'large.bin');
  await randomFile(up, 208);
  await server.shell(
    `head -c 104857600 /dev/urandom > ${site}/big.bin && chown al:al ${site}/big.bin`,
  );
  await page.waitFor(page.row(up), 1, 30_000);
  await page.select(path.join(mac, sampleFiles.text));
  await page.palette('View Side by Side');
  await page.clickNth(serverRow, 1);
  await page.waitFor(item('big.bin'), 1, 30_000);
  /** Copies the large file up and acts once bytes move: a step on screen would come after the last. */
  const copyAndStop = async (how: 'pause' | 'cancel' | 'disconnect') => {
    await page.select(up);
    const stopped = page.evaluate(
      pageCall(
        async (how: string, connectionID: string) => {
          for (let turn = 0; turn < 3000; turn++) {
            const job = (await window.viewer.jobs()).find(({ status }) => status === 'running');
            if (job?.bytesDone) {
              if (how === 'pause') await window.viewer.pauseJob(job.id, true);
              else if (how === 'cancel') await window.viewer.cancelJob(job.id);
              else await window.viewer.remote({ type: 'disconnect', id: connectionID });
              return true;
            }
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
          return false;
        },
        how,
        'reviewbuild1',
      ),
    );
    await page.palette('Copy to site');
    if (!(await stopped)) throw new Error('The copy moved no bytes.');
  };
  await check('56', async () => {
    await page.select(up);
    await page.palette('Copy to site');
    await page.waitFor(item('large.bin'), 1, 180_000);
    await idle(page);
    await onServer(server, `sha256sum < ${site}/large.bin | cut -d' ' -f1`, await sha256(up));
    await page.click(item('big.bin'));
    await page.palette(`Copy to ${path.basename(mac)}`);
    const down = path.join(mac, 'big.bin');
    await page.waitFor(page.row(down), 1, 180_000);
    await idle(page);
    await onServer(server, `sha256sum < ${site}/big.bin | cut -d' ' -f1`, await sha256(down));
    const { stdout } = await run('/usr/bin/xattr', ['-p', 'com.apple.quarantine', down]);
    if (!stdout.trim()) throw new Error('The download has no quarantine mark.');
  });
  await check('57, with Pause', async () => {
    await server.shell(`mv ${site}/large.bin ${site}/sent.bin && truncate -s 0 ${site}/sent.bin`);
    await page.gone(item('large.bin'), 60_000);
    await copyAndStop('pause');
    await page.palette('File Operations');
    await page.waitFor(`${operation}-paused`);
    const size = `find ${site} -name '.large.bin.viewer-copy*' -size +0 -exec stat -c %s {} +`;
    await page.settle(1500);
    const held = await server.shell(size);
    await page.settle(2000);
    if ((await server.shell(size)) !== held) throw new Error('Bytes arrived while it was paused.');
    if (!held.trim()) throw new Error('No part of the copy was on the server when it was paused.');
    await onServer(server, `ls ${site}/large.bin 2>/dev/null | wc -l`, '0');
    await page.palette('Resume Copies');
    await page.waitFor(item('large.bin'), 1, 180_000);
    await idle(page);
    await onServer(server, `sha256sum < ${site}/large.bin | cut -d' ' -f1`, await sha256(up));
    // and once more, canceled half way
    await server.shell(`mv ${site}/large.bin ${site}/sent2.bin && truncate -s 0 ${site}/sent2.bin`);
    await page.gone(item('large.bin'), 60_000);
    await copyAndStop('cancel');
    await idle(page);
    await onServer(server, `ls -a ${site} | grep -c large.bin`, '0');
  });
  await check('64', async () => {
    await copyAndStop('disconnect');
    await idle(page);
    await onServer(server, `ls ${site}/large.bin 2>/dev/null | wc -l`, '0');
  });
};

/** Opens `folder` of the server through Connect to Server, as an address does. */
async function openAddress(page: ReviewPage, folder: string): Promise<void> {
  await page.palette('Connect to Server…');
  await page.waitFor('dialog[open].name-dialog');
  await page.type('dialog[open].name-dialog input', 'ssh://build-box' + folder);
  await page.button('Connect', 'dialog[open].name-dialog');
  await page.gone('dialog[open].name-dialog');
}
const openItem = async (page: ReviewPage, name: string) => {
  await page.click(item(name));
  await page.key('ArrowDown', 'ArrowDown', modifiers.command);
};

const folders: Group = async ({ page, server, check }) => {
  await server.shell(
    `cd ${site} && mkdir -p nest/in shut && echo inside > nest/in/a.txt && ` +
      'echo kept > shut/kept.txt && chown -R al:al nest && chmod 555 shut && ' +
      'chown al:al shut/kept.txt && chown root:root shut',
  );
  await openSite(page);
  await check('30', async () => {
    const before = await server.shell(`cd ${site}/nest && find . | sort`);
    await rename(page, 'nest', 'nested');
    await page.waitFor(item('nested'));
    await onServer(server, `cd ${site}/nested && find . | sort`, before.trim());
    await undo(page);
    await page.waitFor(item('nest'));
    await onServer(server, `cat ${site}/nest/in/a.txt`, 'inside');
  });
  await check('79', async () => {
    const make = async (name: string) => {
      await page.palette('New Folder…');
      await page.waitFor('dialog[open].name-dialog');
      await page.type('dialog[open].name-dialog input', name);
      await page.button('Create', 'dialog[open].name-dialog');
    };
    await make('a/b');
    await shown(page, 'Enter a name the server can use');
    await page.key('Escape', 'Escape');
    await page.gone('dialog[open].name-dialog');
    await make('Drafts');
    await page.waitFor(item('Drafts'));
    await make('Drafts');
    await page.waitFor('.operations-panel .collision-actions');
    await page.button('Keep Both', '.operations-panel .collision-actions');
    await idle(page);
    await onServer(server, `ls -d ${site}/Drafts* | wc -l`, '2');
    await undo(page);
    await undo(page);
    await page.gone(item('Drafts'));
    await onServer(server, `ls -d ${site}/Drafts* 2>/dev/null | wc -l`, '0');
  });
  await check('80', async () => {
    await page.click(item('deploy.sh'));
    await page.palette('Get Info…');
    await page.waitFor('dialog[open] .file-information');
    const numbers = (await server.shell(`stat -c '%u %g' ${site}/deploy.sh`)).trim().split(' ');
    for (const number of numbers) await shown(page, number);
    await page.expectNone('dialog[open] .file-information input', 'Nothing in it can be edited');
    await page.key('Escape', 'Escape');
    await page.gone('dialog[open]');
  });
  await check('83', async () => {
    await page.click(item('releases'));
    await page.key(' ', 'Space');
    await page.waitFor('dialog[open] .folder-card-contents');
    await shown(page, ' in all');
    await page.key('Escape', 'Escape');
    await page.gone('dialog[open]');
  });
  await check('28', async () => {
    await openItem(page, 'shut');
    await page.waitFor(item('kept.txt'));
    await page.click(item('kept.txt'));
    await page.palette('Move to Server Trash…');
    await page.waitFor('dialog[open].trash-confirmation');
    await page.button('Move to Trash', 'dialog[open].trash-confirmation');
    await shown(page, 'Nothing was removed.');
    await onServer(server, `cat ${site}/shut/kept.txt`, 'kept');
  });
};

const places: Group = async ({ page, server, check }) => {
  await server.shell(
    'mkdir -p /srv/huge && cd /srv/huge && for i in $(seq 1 120); do mkdir d$i && ' +
      '(cd d$i && seq -f "f%g" 1 1000 | xargs touch); done && chown -R al:al /srv/huge && ' +
      'mkdir -p /home/al/viewer-checks/gone && chown al:al /home/al/viewer-checks/gone',
  );
  await openSite(page);
  const field = '.server-folder input[aria-label="Find files"]';
  await check('33', async () => {
    await toTrash(page, 'robots.txt');
    await openAddress(page, '/home/al');
    await page.waitFor(item('viewer-checks'));
    await page.palette('Show Hidden Files');
    await page.palette('Search This Folder…');
    await page.button('Subfolders', '.server-folder');
    await page.type(field, 'robots');
    await shown(page, 'No matches in the folders searched so far', 60_000);
    await page.clickFirst('.server-folder .search-coverage summary');
    await shown(page, 'The Trash of your account on the server is not searched.');
    await page.palette('Hide Hidden Files');
  });
  await check('35', async () => {
    await openAddress(page, '/srv/huge');
    await page.waitFor(item('d1'));
    await page.palette('Search This Folder…');
    await page.button('Subfolders', '.server-folder');
    const started = Date.now();
    await page.type(field, 'nowhere');
    await shown(page, 'Stopped after 100,000 items.', 90_000);
    console.log(`      120,000 items: ${((Date.now() - started) / 1000).toFixed(1)} s`);
  });
  await check('11', async () => {
    await openAddress(page, '/home/al/viewer-checks');
    await page.waitFor(item('one'));
  });
  await check('38', async () => {
    await openItem(page, 'gone');
    await page.gone(item('one'));
    await server.shell(
      'chown root:root /home/al/viewer-checks/gone && chmod 700 /home/al/viewer-checks/gone',
    );
    await page.palette('Open Terminal Plane');
    await page.until(
      () =>
        page.evaluate(
          pageCall(() => document.querySelector('.server-terminal .xterm-rows')?.textContent ?? ''),
        ),
      (text) => text.replaceAll('\u00a0', ' ').includes('open this folder on the server'),
      'The terminal says the folder could not be opened',
    );
  });
};

const pairs: Group = async ({ page, server, mac, check }) => {
  const notes = path.join(mac, 'memo.txt');
  await writeFile(notes, 'from this Mac\n');
  const linked = path.join(mac, 'linked');
  await mkdir(path.join(linked, 'inner'), { recursive: true });
  await writeFile(path.join(linked, 'inner', 'a.txt'), 'inside\n');
  await symlink('inner/a.txt', path.join(linked, 'to file'));
  await symlink('.', path.join(linked, 'to itself'));
  await symlink('/etc/hosts', path.join(linked, 'to hosts'));
  const long = 'ș'.repeat(130);
  await writeFile(path.join(mac, long), 'long\n');
  await server.shell(
    `cd ${site} && echo from the server > memo.txt && mkdir -p docs tree/sub && ` +
      'echo 1 > docs/README && echo 2 > docs/Readme && echo deep > tree/sub/deep.txt && ' +
      'chown -R al:al memo.txt docs tree',
  );
  await page.select(notes);
  await page.palette('View Side by Side');
  await page.clickNth(serverRow, 1);
  await page.waitFor(item('memo.txt'), 1, 30_000);
  const here = path.basename(mac);
  const answer = async (label: string) => {
    await page.waitFor('.operations-panel .collision-actions');
    await page.button(label, '.operations-panel .collision-actions');
    const question = 'dialog[open][aria-label="Replace existing item?" i]';
    if (label === 'Replace') {
      await page.button('Replace', question);
      await page.gone(question);
    }
    await idle(page);
  };
  const up = async (file: string, command = 'Copy to site') => {
    await page.select(file);
    await page.palette(command);
  };
  await check('58', async () => {
    await up(notes);
    await answer('Skip');
    await onServer(server, `cat ${site}/memo.txt`, 'from the server');
    await up(notes);
    await answer('Keep Both');
    await onServer(server, `cat ${site}/memo*.txt | sort`, 'from the server\nfrom this Mac');
    await undo(page);
    await idle(page);
    await up(notes);
    await answer('Replace');
    await onServer(server, `cat ${site}/memo.txt`, 'from this Mac');
    await undo(page);
    await idle(page);
    await onServer(server, `cat ${site}/memo*.txt`, 'from the server');
  });
  await check('60', async () => {
    await up(linked);
    await page.waitFor(item('linked'), 1, 60_000);
    await idle(page);
    await onServer(
      server,
      `cd ${site}/linked && find . -type l -printf '%f>%l\\n' | sort && cat inner/a.txt`,
      'to file>inner/a.txt\nto hosts>/etc/hosts\nto itself>.\ninside',
    );
  });
  await check('61', async () => {
    await up(path.join(mac, long));
    await idle(page);
    await page.palette('File Operations');
    await shown(page, 'Its name is longer than the server takes (255 bytes).');
    await page.click(item('docs'));
    await page.palette(`Copy to ${here}`);
    await idle(page);
    await shown(page, 'whose names this Mac’s disk does not tell apart.');
    if ((await readdir(mac)).some((name) => name === 'docs')) throw new Error('docs was made.');
    await onServer(server, `ls -A ${site} | grep -c 'ș\\|viewer-copy'`, '0');
  });
  await check('59, from the server', async () => {
    await page.click(item('tree'));
    await page.palette(`Move to ${here}`);
    await page.gone(item('tree'));
    await idle(page);
    const text = await readFile(path.join(mac, 'tree/sub/deep.txt'), 'utf8');
    if (text !== 'deep\n') throw new Error('The folder on this Mac lacks its file.');
    await onServer(server, `ls -d ${site}/tree 2>/dev/null | wc -l`, '0');
  });
  await check('63', async () => {
    const large = path.join(mac, 'large.bin');
    await randomFile(large, 208);
    await page.waitFor(page.row(large), 1, 30_000);
    const beside = path.join(path.dirname(mac), 'Beside');
    await mkdir(beside);
    await writeFile(path.join(beside, 'note.txt'), 'beside\n');
    await up(large);
    await page.evaluate(
      pageCall(
        (source: string) => window.viewer.operate({ kind: 'duplicate', sources: [source] }),
        path.join(beside, 'note.txt'),
      ),
    );
    await page.until(
      async () => (await readdir(beside)).filter((name) => !name.startsWith('.')).length,
      (count) => count === 2,
      'The duplicate is made',
      30_000,
    );
    const sending = (await jobs(page)).find(
      ({ kind, status }) => kind === 'copy' && status === 'running',
    );
    if (!sending) throw new Error('The upload had ended before the duplicate was made.');
    await idle(page);
    await onServer(server, `sha256sum < ${site}/large.bin | cut -d' ' -f1`, await sha256(large));
  });
};

const restarts: Group = async ({ page: first, server, root, restart, check }) => {
  let page = first;
  const copies = path.join(root, 'Profiles', 'checks', 'server-preview-copies');
  const held = async () => (await readdir(copies).catch(() => [])).length;
  const openArchive = async () => {
    await openItem(page, 'releases');
    await page.waitFor(item('2026-11-27'));
    await openItem(page, '2026-11-27.zip');
    await page.waitFor('.archive-row', 4, 60_000);
  };
  // that they go at Disconnect and Quit is a person's to see: these runs forbid every removal
  await openSite(page);
  await check('77', async () => {
    await openArchive();
    if (!(await held())) throw new Error('The archive’s copy is not in its folder.');
    const { stdout } = await run('/bin/ls', ['-la', copies]);
    const [folder, ...files] = stdout
      .split('\n')
      .slice(1)
      .filter((line) => !/ \.\.$/.test(line));
    if (!folder!.startsWith('drwx------')) throw new Error('The folder is open to others.');
    if (files.some((line) => line && !line.startsWith('-rw-------')))
      throw new Error('A copy is open to others.');
  });
  await check('48, 9, 29 after a restart', async () => {
    await openAddress(page, site);
    await page.waitFor(item('robots.txt'));
    await rename(page, 'robots.txt', 'later.txt');
    await page.waitFor(item('later.txt'));
    page = await restart();
    const { stdout } = await run('/bin/ps', ['-Ao', 'pid,command']);
    const ours = stdout.split('\n').filter((line) => line.includes(root) && /\bssh\b/.test(line));
    if (ours.length) throw new Error('ssh outlived Quit: ' + ours.join('; '));
    await page.waitFor('[data-file-path], .server-folder', 1, 30_000);
    await page.settle(2000);
    const sessions = await server.shell('pgrep -u al sshd | wc -l');
    if (sessions.trim() !== '0') throw new Error('Viewer connected without a click.');
    await openSite(page);
    await undo(page);
    await page.waitFor(item('robots.txt'));
    await onServer(server, `ls ${site}/later.txt 2>/dev/null | wc -l`, '0');
  });
};

const connection: Group = async ({ page, server, check }) => {
  await openSite(page);
  await check('7', async () => {
    const session = async () => (await server.shell('pgrep -o -u al sshd || true')).trim();
    const before = await session();
    if (!before) throw new Error('No session of the account to end.');
    await server.shell('pkill -u al sshd');
    await page.until(session, (now) => !!now && now !== before, 'A new session', 60_000);
    await server.shell(`echo back > ${site}/back.txt`);
    await page.waitFor(item('back.txt'), 1, 60_000);
    await page.expectNone('dialog[open]', 'It asks nothing when it reconnects');
  });
  await check('10', async () => {
    await page.click(rowOf('Staging'));
    await page.waitFor('.sidebar-servers button[aria-label="Disconnect from Staging"]', 1, 30_000);
    // the plane still shows the server before until this one's folder is there
    await page.until(
      () =>
        page.evaluate(
          pageCall(
            () => document.querySelector('.sidebar-servers .location.selected')?.textContent ?? '',
          ),
        ),
      (name) => name.includes('Staging'),
      'The plane shows Staging',
      30_000,
    );
    // one session is the jump host's, the other the server's behind it
    await page.waitFor('.server-folder .file-row');
  });
  await check('8', async () => {
    await page.click(rowOf('Archive'));
    await shown(page, 'Can’t reach Archive', 30_000);
    await shown(page, 'Try Again');
  });
  await check('1, 49', async () => {
    await page.settings('Servers');
    const form = 'form[aria-label="New server"]';
    await page.button('Add Server…', '.settings-page');
    await page.type(`${form} input[aria-label="Name"]`, 'Second');
    await page.type(`${form} input[aria-label="Host"]`, 'build-box');
    await page.button('Add Server', '.settings-page');
    await page.waitFor('.settings-page details.settings-recipe', 4);
    await shown(page, 'Not connected');
    await page.clickFirst('.settings-page details.settings-recipe > summary');
    await page.button('Remove Server…', 'details[open].settings-recipe');
    await page.waitFor('dialog[open]');
    await shown(page, 'Nothing on the server changes.');
    await page.button('Remove', 'dialog[open]');
    await page.gone('dialog[open]');
    await page.until(
      () =>
        page.evaluate(
          pageCall(
            () => document.querySelectorAll('.settings-page details.settings-recipe').length,
          ),
        ),
      (count) => count === 3,
      'The server is no longer listed',
    );
    await onServer(server, `cat ${site}/back.txt`, 'back');
  });
};

const groups = {
  changes,
  browsing,
  searching,
  terminals,
  transfers,
  folders,
  places,
  pairs,
  restarts,
  connection,
};
type Name = keyof typeof groups;

/** Keeps the result of each check named in `numbers`, such as “59, from the server”, for the feature page. */
async function record(numbers: string, result: 'pass' | 'fail', message?: string): Promise<void> {
  const note = message ?? numbers.replace(/^[\d, ]+/, '');
  const { mtime } = await stat(binary);
  for (const number of numbers.match(/\d+/g) ?? [])
    await recordResult(appRoot, {
      item: 'check:' + number,
      result,
      ...(note ? { note } : {}),
      build: mtime.toISOString(),
      at: new Date().toISOString(),
      script: true,
    });
}

/** One group, in an app and a server of its own; its failed checks in words. */
async function runGroup(name: Name): Promise<string[]> {
  const root = await realpath(await temporaryRoot(`viewer-server-checks-${name}-`, '/tmp'));
  const home = path.join(root, 'Home');
  await createSamples(home, appRoot);
  const server = await startTryServer(path.join(root, 'server'), {
    signIn: 'key',
    hostKey: 'known',
  });
  const failed: string[] = [];
  try {
    const folder = transferSamples.uploaded;
    const setup: SceneSetup = { folder, view: 'list', sidebar: true, servers: true };
    const look = variant('wide', 'dark');
    const { profile: template } = await readTemplate(root, home, binary);
    const profile = path.join(root, 'Profiles', 'checks');
    await writeProfile(profile, home, setup, look, template);
    const start = async () => {
      const app = await launchHidden(binary, profile, home, {
        VIEWER_TEST_NO_REMOVAL: '1',
        VIEWER_TEST_SSH: server.ssh,
      });
      const main = await app.connect();
      const page = new ReviewPage(app, main, home, look);
      await page.applyViewport();
      return { app, main, page };
    };
    let running = await start();
    try {
      await running.page.waitFor('[data-file-path]', 1, 30_000);
      const check: Session['check'] = async (numbers, steps) => {
        const started = Date.now();
        try {
          await steps();
          await record(numbers, 'pass');
          console.log(`pass  ${numbers} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
        } catch (error) {
          const picture = path.join(root, `failed-${numbers.replace(/\W+/g, '-')}.png`);
          await screenshot(running.page.connection, picture).catch(() => undefined);
          failed.push(numbers);
          await record(numbers, 'fail', (error as Error).message);
          console.log(`FAIL  ${numbers}: ${(error as Error).message}\n      ${picture}`);
          await running.page.key('Escape', 'Escape').catch(() => undefined);
        }
      };
      const restart = async () => {
        await quit(running.app, running.main);
        running = await start();
        return running.page;
      };
      const mac = path.join(home, folder);
      await groups[name]({ page: running.page, server, mac, root, restart, check });
      await idle(running.page, 30_000).catch(() => undefined);
    } finally {
      await quit(running.app, running.main);
    }
  } finally {
    await server.stop();
  }
  return failed;
}

const problem = await dockerProblem();
if (problem) throw new Error(problem);
process.env.VIEWER_TEST_PRESERVE = '1';
const asked = process.argv.slice(2) as Name[];
const unknown = asked.filter((name) => !(name in groups));
if (unknown.length) throw new Error('No such group: ' + unknown.join(', '));
const names = asked.length ? asked : (Object.keys(groups) as Name[]);
await mkdir(path.join(appRoot, 'out'), { recursive: true });
const cleanup = startTestRun();
const results = await Promise.allSettled(names.map(runGroup));
for (const [index, result] of results.entries()) {
  if (result.status === 'fulfilled' && !result.value.length) continue;
  process.exitCode = 1;
  if (result.status === 'rejected')
    console.log(`FAIL  ${names[index]} stopped: ${(result.reason as Error).message}`);
}
console.log(process.exitCode ? 'Some checks failed.' : 'Every check passed.');
await finishTestRun(cleanup, !process.exitCode);

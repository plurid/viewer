/**
 * Spike S6 of ADR 0023: how long a prompt waits for its askpass helper to start. OpenSSH starts
 * the helper for every question. This compares the Swift `viewer-askpass` Viewer builds
 * (tools/askpass.swift, compiled as tools/build-helpers.ts compiles it) with Electron's own binary
 * run as Node (`ELECTRON_RUN_AS_NODE=1`) and a script doing the same relay.
 *
 * Both connect to a private socket this process answers at once, send the question with the
 * attempt's token and print the answer, so "first byte" is one whole relay and "exit" is the
 * helper's end. `/usr/bin/true` shows what starting any process costs here.
 *
 * Cold is the first run of a fresh APFS clone of the binary (for Electron, of its whole bundle): a
 * new file, none of it in the file cache or the code-signature cache. A start after a restart, or
 * after `purge`, which needs root, is not measured. Warm is the same file again, after one run that
 * is not counted. Runs alternate between the helpers. Nothing opens a window.
 *
 *   VIEWER_TEST_PRESERVE=1 VIEWER_TEST_NO_REMOVAL=1 node --import tsx tools/remote-spikes/helper-start.ts [--runs 30]
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, statSync } from 'node:fs';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cloneTree } from '@tools/clone';
import { macOSMinimum } from '@tools/native-build/macos-target';
import { temporaryRoot } from '@tools/temporary';
import { load, machine, median, milliseconds, percentile, table } from './common';

interface Timing {
  first: number;
  exit: number;
}

interface Helper {
  name: string;
  /** The binary for warm runs, and one fresh clone per cold run. */
  warm: string;
  cold: string[];
  args: string[];
  env: NodeJS.ProcessEnv;
  output: string;
}

assert.equal(process.env.VIEWER_TEST_PRESERVE, '1', 'Keep the built helper and the clones.');
assert.equal(process.env.VIEWER_TEST_NO_REMOVAL, '1', 'Run with removal disabled.');
assert.equal(process.platform, 'darwin', 'The askpass helper is built for macOS.');
const { values } = parseArgs({ options: { runs: { type: 'string', default: '30' } } });
const runs = Number(values.runs);
assert.ok(Number.isInteger(runs) && runs >= 5 && runs <= 200, 'Choose 5 to 200 runs.');

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
/** The `electron` package exports the path of its binary. */
const electron = require('electron') as unknown as string;
const electronVersion = (
  JSON.parse(readFileSync(require.resolve('electron/package.json'), 'utf8')) as { version: string }
).version;
const electronBundle = path.resolve(electron, '../../..');
assert.ok(electronBundle.endsWith('.app'), 'Electron’s binary is not inside its bundle.');

const root = await realpath(await temporaryRoot('viewer-helper-start-'));
// macOS allows 104 bytes for a socket path; a long temporary folder gets a short one beside it
const socketFolder =
  root.length + 8 < 100 ? root : await realpath(await temporaryRoot('viewer-s6-', '/private/tmp'));
const socket = path.join(socketFolder, 'a.sock');
const token = randomBytes(32).toString('hex');
const answer = 'spike';
const question = 'Passphrase for key “id_spike”: ';

console.log(`S6 · askpass helper start · ${machine()}`);
console.log(`Run folder ${root}`);

const helper = path.join(root, 'viewer-askpass');
const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
const buildStarted = performance.now();
execFileSync(
  'xcrun',
  [
    'swiftc',
    '-target',
    `${arch}-apple-macosx${macOSMinimum}`,
    '-module-cache-path',
    path.join(root, 'swift-cache'),
    '-O',
    path.join(app, 'tools/askpass.swift'),
    '-o',
    helper,
  ],
  { stdio: 'inherit' },
);
console.log(
  `Built viewer-askpass in ${((performance.now() - buildStarted) / 1000).toFixed(1)} s, ${statSync(helper).size.toLocaleString('en-US')} bytes`,
);

// the same relay in JavaScript: connect, send one JSON line, print the answer
const script = path.join(root, 'askpass-relay.cjs');
await writeFile(
  script,
  [
    "'use strict';",
    "const net = require('node:net');",
    'const socket = net.connect(process.env.VIEWER_ASKPASS_SOCKET);',
    "let reply = '';",
    "socket.setEncoding('utf8');",
    "socket.on('connect', () =>",
    '  socket.write(',
    '    JSON.stringify({ token: process.env.VIEWER_ASKPASS_TOKEN, prompt: process.argv[2] }) +',
    "      '\\n',",
    '  ),',
    ');',
    "socket.on('data', (chunk) => {",
    '  reply += chunk;',
    "  const end = reply.indexOf('\\n');",
    '  if (end === -1) return;',
    "  process.stdout.write(JSON.parse(reply.slice(0, end)).answer + '\\n');",
    '  socket.end();',
    '});',
    "socket.on('error', () => process.exit(1));",
    '',
  ].join('\n'),
  { flag: 'wx' },
);

const cold = path.join(root, 'cold');
await mkdir(cold);
const clonesStarted = performance.now();
const swiftClones: string[] = [];
const electronClones: string[] = [];
for (let run = 0; run < runs; run++) {
  const folder = path.join(cold, String(run).padStart(3, '0'));
  await cloneTree(helper, path.join(folder, 'viewer-askpass'));
  await cloneTree(electronBundle, path.join(folder, path.basename(electronBundle)));
  swiftClones.push(path.join(folder, 'viewer-askpass'));
  electronClones.push(
    path.join(folder, path.basename(electronBundle), path.relative(electronBundle, electron)),
  );
}
console.log(
  `Cloned ${runs} helpers and ${runs} Electron bundles in ${((performance.now() - clonesStarted) / 1000).toFixed(1)} s`,
);

/** The environment ssh's helper gets from Viewer: the allowlist, the socket and the token. */
const base: NodeJS.ProcessEnv = {
  HOME: os.homedir(),
  USER: os.userInfo().username,
  PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  SHELL: os.userInfo().shell ?? '/bin/zsh',
  TMPDIR: os.tmpdir(),
  LANG: 'en_US.UTF-8',
  VIEWER_ASKPASS_SOCKET: socket,
  VIEWER_ASKPASS_TOKEN: token,
};
const helpers: Helper[] = [
  {
    name: 'viewer-askpass (Swift)',
    warm: helper,
    cold: swiftClones,
    args: [question],
    env: base,
    output: answer + '\n',
  },
  {
    name: `Electron ${electronVersion} as Node`,
    warm: electron,
    cold: electronClones,
    args: [script, question],
    env: { ...base, ELECTRON_RUN_AS_NODE: '1' },
    output: answer + '\n',
  },
];

const relay = createServer((connection) => {
  let request = '';
  connection.setEncoding('utf8');
  connection.on('data', (chunk: string) => {
    request += chunk;
    const end = request.indexOf('\n');
    if (end === -1) return;
    const message = JSON.parse(request.slice(0, end)) as { token?: string; prompt?: string };
    connection.end(
      JSON.stringify(
        message.token === token && message.prompt === question ? { answer } : { answer: '' },
      ) + '\n',
    );
  });
  connection.on('error', () => {});
});
relay.listen(socket);
await once(relay, 'listening');

async function start(file: string, args: string[], env: NodeJS.ProcessEnv, output: string) {
  const started = performance.now();
  const child = spawn(file, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let first = Number.NaN;
  let printed = '';
  let errors = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    if (Number.isNaN(first)) first = performance.now() - started;
    printed += chunk;
  });
  child.stderr.on('data', (chunk: string) => (errors += chunk));
  const [code] = (await once(child, 'exit')) as [number | null];
  const exit = performance.now() - started;
  if (!child.stdout.readableEnded) await once(child.stdout, 'end');
  assert.equal(code, 0, `${file} failed: ${errors}`);
  assert.equal(printed, output, `${file} printed something else: ${printed}${errors}`);
  return { first: output ? first : Number.NaN, exit };
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 50));
const results = new Map<string, Timing[]>();
const record = (key: string, timing: Timing) =>
  results.set(key, [...(results.get(key) ?? []), timing]);

const coldLoad = load();
for (let run = 0; run < runs; run++)
  for (const each of helpers) {
    record(each.name + '/cold', await start(each.cold[run]!, each.args, each.env, each.output));
    await pause();
  }
const warmLoad = load();
for (const each of helpers) await start(each.warm, each.args, each.env, each.output);
await start('/usr/bin/true', [], {}, '');
for (let run = 0; run < runs; run++) {
  for (const each of helpers) {
    record(each.name + '/warm', await start(each.warm, each.args, each.env, each.output));
    await pause();
  }
  record('/usr/bin/true/warm', await start('/usr/bin/true', [], {}, ''));
  await pause();
}
relay.close();

const stats = (values: readonly number[]) => {
  const sorted = [...values].sort((left, right) => left - right);
  return [milliseconds(median(sorted)), milliseconds(percentile(sorted, 95))];
};
const rows = [...results.entries()].map(([key, timings]) => {
  const [name, kind] = [key.slice(0, key.lastIndexOf('/')), key.slice(key.lastIndexOf('/') + 1)];
  const firsts = timings.map((timing) => timing.first).filter((value) => !Number.isNaN(value));
  return [
    name,
    kind,
    String(timings.length),
    ...(firsts.length ? stats(firsts) : ['', '']),
    ...stats(timings.map((timing) => timing.exit)),
  ];
});
console.log(
  `\nLoad: before cold runs ${coldLoad} · before warm runs ${warmLoad} · after ${load()}`,
);
console.log(
  table(
    [
      'helper',
      'start',
      'runs',
      'first byte median ms',
      'first byte p95 ms',
      'exit median ms',
      'exit p95 ms',
    ],
    rows,
  ),
);
await writeFile(
  path.join(root, 'results.json'),
  JSON.stringify({ machine: machine(), runs, results: Object.fromEntries(results) }, null, 2) +
    '\n',
  { flag: 'wx' },
);
console.log(`\nResults ${path.join(root, 'results.json')}`);

/**
 * Spike S2 of ADR 0023: READDIR pipelining and reply ordering on OpenSSH's sftp-server.
 *
 * It runs this Mac's own SFTP server as a child over pipes, as the VIEWER_TEST_SFTP_SERVER=1 tests
 * do, read-only and answering only the requests a listing needs, through Viewer's SFTP client:
 *
 * - order: whether several READDIR outstanding on one handle are answered in the order sent, each
 *   entry once; whether requests on different handles are ever answered out of order; and, from
 *   the server's own debug log, whether it handles one request at a time.
 * - folder: one folder of 1,000, 10,000 and 100,000 entries listed with 1, 2, 4, 8 and 16 READDIR
 *   outstanding on its handle.
 * - tree: a tree of 1,000 folders of 20 entries each, walked with 1 to 32 folders listed at once
 *   on one channel, each folder listed as Viewer lists one (`list` in primitives.ts).
 *
 * `--rtt 0,20,100` repeats folder and tree with a relay that holds every chunk for half the round
 * trip in each direction: a model of latency and nothing else. Pipes on one Mac have none.
 *
 * The fixture is made in a folder from tools/temporary.ts and kept; `--fixture <folder>` lists the
 * fixture of an earlier run again. Each run keeps its server logs and results in a new folder.
 *
 *   VIEWER_TEST_PRESERVE=1 VIEWER_TEST_NO_REMOVAL=1 node --import tsx tools/remote-spikes/readdir.ts
 *     [--rtt 0,20,100] [--repeat 5] [--repeat-delayed 1] [--parts order,folder,tree]
 *     [--sizes 1000,10000,100000] [--fixture <folder>]
 */
import assert from 'node:assert/strict';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import type { SFTPClient } from '../../src/desktop/remote/sftp/client';
import type { SFTPRequest } from '../../src/desktop/remote/sftp/codec';
import { decodeListingName } from '../../src/desktop/remote/sftp/codec';
import { temporaryRoot } from '../temporary';
import type { WirePacket } from './common';
import {
  count,
  load,
  machine,
  median,
  milliseconds,
  sftpChannel,
  systemSFTPServer,
  table,
} from './common';

const fixtureVersion = 1;
const flatSizes = [1_000, 10_000, 100_000];
const treeFolders = 1_000;
const treeEntries = 20;
const treeFanOut = 10;
const outstandingCounts = [1, 2, 4, 8, 16];
const foldersAtOnce = [1, 2, 4, 8, 16, 32];
const markerName = 'viewer-readdir-fixture.json';
/** The only requests the server answers, and the only ones this spike sends. */
const allowed = ['opendir', 'readdir', 'close', 'lstat', 'stat', 'realpath', 'limits'];

interface Marker {
  version: number;
  flat: number[];
  treeFolders: number;
  treeEntries: number;
  treeFanOut: number;
}

interface Listing {
  names: string[];
  folders: string[];
  /** NAME replies, and END OF FILE replies. */
  replies: number;
  ends: number;
  /** For each reply in the order it arrived, which READDIR of the handle it answered (from 0). */
  arrival: number[];
  /** The names of each READDIR's reply, by the order it was sent. */
  batches: Map<number, string[]>;
}

assert.equal(process.env.VIEWER_TEST_PRESERVE, '1', 'Keep the fixture and the logs.');
assert.equal(process.env.VIEWER_TEST_NO_REMOVAL, '1', 'Run with removal disabled.');
const { values } = parseArgs({
  options: {
    rtt: { type: 'string', default: '0,20,100' },
    repeat: { type: 'string', default: '5' },
    'repeat-delayed': { type: 'string', default: '1' },
    parts: { type: 'string', default: 'order,folder,tree' },
    sizes: { type: 'string', default: flatSizes.join(',') },
    fixture: { type: 'string' },
  },
});
const numbers = (text: string) => text.split(',').map((value) => Number(value.trim()));
const rtts = numbers(values.rtt);
const sizes = numbers(values.sizes);
const parts = new Set(values.parts.split(',').map((part) => part.trim()));
const repeat = Number(values.repeat);
const repeatDelayed = Number(values['repeat-delayed']);
assert.ok(rtts.every((value) => Number.isInteger(value) && value >= 0 && value <= 1000));
assert.ok(
  sizes.every((size) => flatSizes.includes(size)),
  'Choose sizes from ' + flatSizes,
);
assert.ok(Number.isInteger(repeat) && repeat >= 1 && Number.isInteger(repeatDelayed));
assert.ok([...parts].every((part) => ['order', 'folder', 'tree'].includes(part)));

const entryName = (index: number) => `entry-${String(index).padStart(6, '0')}.txt`;
const parentOf = (index: number) => Math.floor((index - 1) / treeFanOut);
const childrenOf = (index: number) =>
  Array.from({ length: treeFanOut }, (_, offset) => index * treeFanOut + 1 + offset).filter(
    (child) => child < treeFolders,
  );
const isFolder = (permissions: number | undefined) =>
  permissions !== undefined && (permissions & 0xf000) === 0x4000;

function treeFolder(root: string, index: number): string {
  const parts: string[] = [];
  for (let current = index; current > 0; current = parentOf(current))
    parts.unshift(`folder-${current}`);
  return path.join(root, 'tree', ...parts);
}

/** Runs `work` for every index, 64 at a time. */
async function inBatches(total: number, work: (index: number) => Promise<unknown>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: 64 }, async () => {
      while (next < total) await work(next++);
    }),
  );
}

/** Empty files: a listing reads names and attributes, never contents. */
async function makeFixture(root: string): Promise<void> {
  for (const size of flatSizes) {
    const folder = path.join(root, `flat-${size}`);
    await mkdir(folder);
    await inBatches(size, (index) =>
      writeFile(path.join(folder, entryName(index)), '', { flag: 'wx' }),
    );
  }
  // folder i holds folders 10i + 1 to 10i + 10 while they exist, then files up to 20 entries
  for (let index = 0; index < treeFolders; index++) await mkdir(treeFolder(root, index));
  await inBatches(treeFolders, async (index) => {
    const folder = treeFolder(root, index);
    for (let file = childrenOf(index).length; file < treeEntries; file++)
      await writeFile(path.join(folder, `file-${file}.txt`), '', { flag: 'wx' });
  });
  const marker: Marker = {
    version: fixtureVersion,
    flat: flatSizes,
    treeFolders,
    treeEntries,
    treeFanOut,
  };
  await writeFile(path.join(root, markerName), JSON.stringify(marker) + '\n', { flag: 'wx' });
}

async function fixtureRoot(): Promise<string> {
  if (values.fixture) {
    const root = await realpath(values.fixture);
    const marker = JSON.parse(await readFile(path.join(root, markerName), 'utf8')) as Marker;
    assert.deepEqual(
      marker,
      { version: fixtureVersion, flat: flatSizes, treeFolders, treeEntries, treeFanOut },
      'The fixture was made by another version of this spike.',
    );
    return root;
  }
  const root = await realpath(await temporaryRoot('viewer-readdir-fixture-'));
  const started = performance.now();
  await makeFixture(root);
  console.log(
    `Made the fixture in ${((performance.now() - started) / 1000).toFixed(1)} s: ${root}`,
  );
  return root;
}

/** Refuses any request but a listing's, and any path outside the fixture. */
const guard = (root: string) => (request: SFTPRequest) => {
  if (!allowed.includes(request.kind)) throw new Error(`The spike sends no ${request.kind}.`);
  if ('path' in request) {
    const file = request.path.toString();
    if (file !== root && !file.startsWith(root + path.sep))
      throw new Error('A request left the fixture: ' + file);
  }
};

/**
 * Lists a folder with up to `outstanding` READDIR waiting on its one handle; 1 is how Viewer lists
 * one today: OPENDIR, one READDIR at a time until END OF FILE, CLOSE.
 */
async function listFolder(
  client: SFTPClient,
  folder: string,
  outstanding: number,
): Promise<Listing> {
  const handle = await client.opendir(Buffer.from(folder));
  const listing: Listing = {
    names: [],
    folders: [],
    replies: 0,
    ends: 0,
    arrival: [],
    batches: new Map(),
  };
  try {
    await new Promise<void>((resolve, reject) => {
      let sent = 0;
      let waiting = 0;
      let done = false;
      const ask = () => {
        while (!done && waiting < outstanding) {
          const call = sent++;
          waiting++;
          client.readdir(handle).then(
            (names) => {
              waiting--;
              listing.arrival.push(call);
              if (names === undefined) {
                listing.ends++;
                done = true;
              } else {
                listing.replies++;
                const batch: string[] = [];
                for (const name of names) {
                  const entry = decodeListingName(name);
                  if (entry.kind !== 'entry') continue;
                  batch.push(entry.name);
                  listing.names.push(entry.name);
                  if (isFolder(entry.attrs.permissions)) listing.folders.push(entry.name);
                }
                listing.batches.set(call, batch);
              }
              if (!done) ask();
              else if (waiting === 0) resolve();
            },
            (error: unknown) => {
              done = true;
              reject(error);
            },
          );
        }
      };
      ask();
    });
  } finally {
    await client.close(handle);
  }
  return listing;
}

/** Every entry once, and the right ones. */
function checkFlat(listing: Listing, size: number): void {
  assert.equal(listing.names.length, size, 'A listing missed or repeated entries.');
  const distinct = new Set(listing.names);
  assert.equal(distinct.size, size, 'A listing repeated entries.');
  for (let index = 0; index < size; index++)
    assert.ok(distinct.has(entryName(index)), 'A listing missed ' + entryName(index));
}

/** Walks the tree breadth first, `atOnce` folders listed at a time, as a search walks one. */
async function walk(client: SFTPClient, root: string, atOnce: number) {
  const queue = [path.join(root, 'tree')];
  let folders = 0;
  let entries = 0;
  let active = 0;
  await new Promise<void>((resolve, reject) => {
    const next = () => {
      while (active < atOnce && queue.length) {
        const folder = queue.shift()!;
        active++;
        listFolder(client, folder, 1).then((listing) => {
          active--;
          folders++;
          entries += listing.names.length;
          for (const name of listing.folders) queue.push(folder + '/' + name);
          if (!active && !queue.length) resolve();
          else next();
        }, reject);
      }
    };
    next();
  });
  assert.equal(folders, treeFolders, 'The walk missed folders.');
  assert.equal(entries, treeFolders * treeEntries, 'The walk missed entries.');
  return { folders, entries };
}

/** The round trip a request sees on this channel: the median of 20 LSTATs one after another. */
async function roundTrip(client: SFTPClient, root: string): Promise<number> {
  const samples: number[] = [];
  for (let index = 0; index < 20; index++) {
    const started = performance.now();
    await client.lstat(Buffer.from(root));
    samples.push(performance.now() - started);
  }
  return median(samples);
}

/** Replies that arrived after a reply to a request sent later. */
function overtaken(requests: readonly WirePacket[], replies: readonly WirePacket[]): number {
  const sentAt = new Map(requests.map((request, index) => [request.id, index]));
  let latest = -1;
  let late = 0;
  for (const reply of replies) {
    const index = sentAt.get(reply.id)!;
    if (index < latest) late++;
    latest = Math.max(latest, index);
  }
  return late;
}

/**
 * What the server's DEBUG3 log says of the requests it handled: whether each one's lines are
 * together (one request at a time) and whether it took them in the order their IDs were sent.
 */
function serverOrder(log: string) {
  const sequence = [...log.matchAll(/request (\d+): (.*)/g)].map((match) => ({
    id: Number(match[1]),
    text: match[2]!,
  }));
  const finished = new Set<number>();
  const firstSeen: number[] = [];
  let current: number | undefined;
  let interleaved = 0;
  for (const { id } of sequence) {
    if (id === current) continue;
    if (finished.has(id)) interleaved++;
    if (current !== undefined) finished.add(current);
    if (!firstSeen.includes(id)) firstSeen.push(id);
    current = id;
  }
  const names = sequence
    .map(({ text }) => /^sent names count (\d+)/.exec(text))
    .filter((match) => match !== null)
    .map((match) => Number(match[1]));
  return {
    requests: firstSeen.length,
    interleaved,
    inOrder: firstSeen.every((id, index) => index === 0 || id > firstSeen[index - 1]!),
    namesPerReply: names.length ? Math.max(...names) : 0,
  };
}

async function open(root: string, run: string, name: string, oneWayMs: number, observe = false) {
  const log = path.join(run, name + '.log');
  const server = systemSFTPServer({
    start: root,
    allow: allowed,
    log,
    logLevel: observe ? 'DEBUG3' : 'ERROR',
  });
  const channel = await sftpChannel(server.child, { oneWayMs, observe, guard: guard(root) });
  return {
    channel,
    log,
    stop: async () => {
      await channel.stop();
      await server.logged;
    },
  };
}

async function orderPart(root: string, run: string): Promise<object> {
  const size = 10_000;
  const outstanding = 16;
  const folder = path.join(root, `flat-${size}`);
  const one = await open(root, run, 'order-one-handle', 0, true);
  const sequential = await listFolder(one.channel.client, folder, 1);
  const pipelined = await listFolder(one.channel.client, folder, outstanding);
  const wire = overtaken(one.channel.requests, one.channel.replies);
  const readdirs = one.channel.requests.filter((request) => request.kind === 'readdir').length;
  const namesPerReply = one.channel.replies
    .filter((reply) => reply.kind === 'name')
    .map((reply) => reply.names!);
  await one.stop();
  const logged = serverOrder(await readFile(one.log, 'utf8'));
  checkFlat(sequential, size);
  checkFlat(pipelined, size);
  const inCallOrder = pipelined.arrival.every(
    (call, index) => index === 0 || call > pipelined.arrival[index - 1]!,
  );
  const joined = [...pipelined.batches.entries()]
    .sort(([left], [right]) => left - right)
    .flatMap(([, names]) => names);
  const sameOrder = joined.every((name, index) => name === sequential.names[index]);

  // four handles at once, READDIR on each in turn and an LSTAT between rounds
  const many = await open(root, run, 'order-four-handles', 0, true);
  const client = many.channel.client;
  const folders = [
    path.join(root, 'flat-1000'),
    path.join(root, 'flat-10000'),
    path.join(root, 'flat-100000'),
    path.join(root, 'tree'),
  ];
  const handles = await Promise.all(folders.map((file) => client.opendir(Buffer.from(file))));
  const asked: Promise<unknown>[] = [];
  for (let round = 0; round < 30; round++) {
    for (const handle of handles) asked.push(client.readdir(handle));
    asked.push(client.lstat(Buffer.from(root)));
  }
  await Promise.all(asked);
  await Promise.all(handles.map((handle) => client.close(handle)));
  const across = overtaken(many.channel.requests, many.channel.replies);
  const acrossRequests = many.channel.requests.length;
  await many.stop();
  const acrossLogged = serverOrder(await readFile(many.log, 'utf8'));

  console.log(
    `\nReply order, ${count(size)} entries, ${outstanding} READDIR outstanding on one handle`,
  );
  console.log(
    table(
      ['observation', 'result'],
      [
        ['READDIR sent on the channel', count(readdirs)],
        [
          'NAME replies, names in each',
          `${namesPerReply.length} · ${Math.min(...namesPerReply)} to ${Math.max(...namesPerReply)}`,
        ],
        ['END OF FILE replies of the pipelined listing', String(pipelined.ends)],
        ['replies that arrived after a later request’s reply (wire)', String(wire)],
        ['pipelined replies in the order their READDIR was sent', inCallOrder ? 'yes' : 'no'],
        [
          'entries listed, distinct (pipelined)',
          `${count(pipelined.names.length)}, ${count(new Set(pipelined.names).size)}`,
        ],
        ['batches in send order equal a one-at-a-time listing', sameOrder ? 'yes' : 'no'],
        [
          'server log: requests, handled one at a time, in ID order',
          `${logged.requests}, ${logged.interleaved === 0 ? 'yes' : 'no'}, ${logged.inOrder ? 'yes' : 'no'}`,
        ],
        ['server log: most names in one reply', String(logged.namesPerReply)],
      ],
    ),
  );
  console.log(`\nReply order across four handles, READDIR in turn with an LSTAT between rounds`);
  console.log(
    table(
      ['observation', 'result'],
      [
        ['requests sent', count(acrossRequests)],
        ['replies that arrived after a later request’s reply (wire)', String(across)],
        [
          'server log: requests, handled one at a time, in ID order',
          `${acrossLogged.requests}, ${acrossLogged.interleaved === 0 ? 'yes' : 'no'}, ${acrossLogged.inOrder ? 'yes' : 'no'}`,
        ],
      ],
    ),
  );
  return {
    oneHandle: {
      size,
      outstanding,
      readdirs,
      nameReplies: namesPerReply.length,
      namesPerReply: [Math.min(...namesPerReply), Math.max(...namesPerReply)],
      ends: pipelined.ends,
      overtaken: wire,
      inCallOrder,
      sameOrder,
      server: logged,
    },
    acrossHandles: { requests: acrossRequests, overtaken: across, server: acrossLogged },
  };
}

interface Sample {
  rtt: number;
  key: string;
  ms: number;
  requests: number;
}

function summary(samples: readonly Sample[], key: string, base: string) {
  const own = samples.filter((sample) => sample.key === key).map((sample) => sample.ms);
  const first = median(samples.filter((sample) => sample.key === base).map((sample) => sample.ms));
  const middle = median(own);
  return {
    value: middle,
    median: milliseconds(middle),
    range: `${milliseconds(Math.min(...own))} to ${milliseconds(Math.max(...own))}`,
    gain: (first / middle).toFixed(2) + '×',
  };
}

async function folderPart(root: string, run: string, rtt: number): Promise<Sample[]> {
  const opened = await open(root, run, `folder-${rtt}ms`, rtt / 2);
  const client = opened.channel.client;
  const realized = await roundTrip(client, root);
  const before = load();
  // the folders are read once first, so every timed listing finds them in the file cache
  for (const size of sizes) await listFolder(client, path.join(root, `flat-${size}`), 16);
  const samples: Sample[] = [];
  const times = rtt ? repeatDelayed : repeat;
  for (let time = 0; time < times; time++)
    for (const size of sizes)
      for (const outstanding of outstandingCounts) {
        const started = performance.now();
        const listing = await listFolder(client, path.join(root, `flat-${size}`), outstanding);
        const ms = performance.now() - started;
        checkFlat(listing, size);
        samples.push({
          rtt,
          key: `${size}/${outstanding}`,
          ms,
          requests: listing.replies + listing.ends,
        });
      }
  await opened.stop();
  console.log(
    `\nOne folder, one handle · ${rtt ? `modeled round trip ${rtt} ms` : 'pipes'} (measured ${milliseconds(realized)} ms) · ${times} time${times > 1 ? 's' : ''} each · load ${before} → ${load()}`,
  );
  console.log(
    table(
      [
        'entries',
        'READDIR outstanding',
        'median ms',
        'range ms',
        'vs one at a time',
        'READDIR sent',
      ],
      sizes.flatMap((size) =>
        outstandingCounts.map((outstanding) => {
          const key = `${size}/${outstanding}`;
          const result = summary(samples, key, `${size}/1`);
          return [
            count(size),
            String(outstanding),
            result.median,
            result.range,
            result.gain,
            count(samples.find((sample) => sample.key === key)!.requests),
          ];
        }),
      ),
    ),
  );
  return samples;
}

async function treePart(root: string, run: string, rtt: number): Promise<Sample[]> {
  const opened = await open(root, run, `tree-${rtt}ms`, rtt / 2);
  const client = opened.channel.client;
  const realized = await roundTrip(client, root);
  const before = load();
  await walk(client, root, 32);
  const samples: Sample[] = [];
  const times = rtt ? repeatDelayed : repeat;
  for (let time = 0; time < times; time++)
    for (const atOnce of foldersAtOnce) {
      const started = performance.now();
      await walk(client, root, atOnce);
      samples.push({ rtt, key: String(atOnce), ms: performance.now() - started, requests: 0 });
    }
  await opened.stop();
  console.log(
    `\n${count(treeFolders)} folders of ${treeEntries} entries, one channel · ${rtt ? `modeled round trip ${rtt} ms` : 'pipes'} (measured ${milliseconds(realized)} ms) · ${times} time${times > 1 ? 's' : ''} each · load ${before} → ${load()}`,
  );
  console.log(
    table(
      ['folders at once', 'median ms', 'range ms', 'vs one at a time', 'ms per folder'],
      foldersAtOnce.map((atOnce) => {
        const result = summary(samples, String(atOnce), '1');
        return [
          String(atOnce),
          result.median,
          result.range,
          result.gain,
          (result.value / treeFolders).toFixed(2),
        ];
      }),
    ),
  );
  return samples;
}

console.log('S2 · READDIR on this Mac’s sftp-server over pipes · ' + machine());
const root = await fixtureRoot();
const run = await realpath(await temporaryRoot('viewer-readdir-run-'));
console.log(`Fixture ${root}\nRun folder ${run}`);
{
  const probe = await open(root, run, 'limits', 0);
  const limits = probe.channel.client.serverLimits;
  console.log(
    `Server limits: packet ${count(Number(limits.packetLength))} bytes, read ${count(Number(limits.readLength))}, write ${count(Number(limits.writeLength))}, open handles ${count(Number(limits.openHandles))}`,
  );
  await probe.stop();
}
const results: Record<string, unknown> = { machine: machine(), root, run };
if (parts.has('order')) results.order = await orderPart(root, run);
const samples: Sample[] = [];
for (const rtt of rtts) {
  if (parts.has('folder')) samples.push(...(await folderPart(root, run, rtt)));
  if (parts.has('tree')) samples.push(...(await treePart(root, run, rtt)));
}
results.samples = samples;
results.finished = new Date().toISOString();
results.load = load();
await writeFile(path.join(run, 'results.json'), JSON.stringify(results, null, 2) + '\n', {
  flag: 'wx',
});
console.log(`\nDone · load ${load()} · results ${path.join(run, 'results.json')}`);

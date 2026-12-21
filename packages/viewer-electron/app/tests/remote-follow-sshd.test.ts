/**
 * A preview of a server file follows its file, against a real OpenSSH server on 127.0.0.1 (ADR
 * 0023, package 6): a rename of Viewer's runs on the server as a job, the window hears the job as
 * the desktop sends it, its preview plane moves to the new name, and the file there is the one that
 * was read, so the preview reads nothing again. Undo moves it back. A move to the server's Trash, or
 * another program's rename, leaves the plane saying why the file is gone. The React hook that
 * watches the folder is not mounted: the test does what it does, through the desktop's own
 * services. Opt-in, as the other `sshd` tests: VIEWER_TEST_SSHD=1 starts a temporary server.
 */
import { existsSync } from 'node:fs';
import { mkdir, rename, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Operations } from '../src/desktop/operations/operations';
import { RemoteExecutor } from '../src/desktop/operations/remote-executor';
import { RemoteFiles } from '../src/desktop/remote/files';
import { RemoteFolders } from '../src/desktop/remote/folders';
import { ServerTrash } from '../src/desktop/remote/server-trash';
import type { DesktopEvent, FileEntry, OperationJob } from '../src/domain/contracts';
import { renamedTo } from '../src/domain/remote/follow';
import { finishedJobs, serverFileGone } from '../src/renderer/remote/follow';
import { addPane } from '../src/renderer/state/panes';
import {
  activeWorkspace,
  flushState,
  getState,
  initialize,
  receiveJob,
} from '../src/renderer/state/store';
import { temporaryRoot } from '../tools/temporary';
import { connectLoopback, loopbackOwner } from './support/loopback-remote';
import type { LoopbackConnection } from './support/loopback-remote';
import { startLoopbackSSHD } from './support/loopback-sshd';
import type { LoopbackSSHD } from './support/loopback-sshd';
import { buildFakeSSH } from './support/remote-transport';

vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() } }));

const enabled = process.env.VIEWER_TEST_SSHD === '1' && process.platform === 'darwin';
const dated = 1_700_000_000;

let sshd: LoopbackSSHD;
let worker: string;
const cleanups: (() => Promise<void>)[] = [];

/** The desktop services a preview plane relies on, on a real connection, and what they said. */
interface Following extends LoopbackConnection {
  operations: Operations;
  folders: RemoteFolders;
  files: RemoteFiles;
  /** What the window heard: folder events, as the desktop sends them. */
  events: DesktopEvent[];
  /** Hands the window every job change the desktop sent since the last call, in order. */
  tell(): void;
  /** Runs a job of the person's on the server to its end, and lets the window hear it. */
  run(request: Parameters<Operations['startRemote']>[0]): Promise<OperationJob>;
  /** Undoes a job, and lets the window hear it. */
  undo(id: string): Promise<void>;
}

async function following(): Promise<Following> {
  const connection = await connectLoopback(sshd, worker);
  cleanups.push(() => connection.remote.close());
  const { remote } = connection;
  const events: DesktopEvent[] = [];
  const folders = new RemoteFolders({ remote, emit: (event) => events.push(event) });
  cleanups.push(async () => folders.close());
  const files = new RemoteFiles({ remote });
  const sent: OperationJob[] = [];
  const operations = new Operations(
    async () => {
      throw new Error('A job on a server moved something to the Trash of this Mac.');
    },
    (job) => sent.push(job),
    undefined,
    undefined,
    undefined,
    await temporaryRoot('viewer-sshd-operations-'),
  );
  // as the app wires it: a folder Viewer changed is listed again at once
  operations.useRemote(
    new RemoteExecutor({
      remote,
      trash: new ServerTrash({ remote }),
      changed: (changed) => folders.refresh(changed),
    }),
  );
  cleanups.push(() => operations.close());
  const tell = () => {
    for (const job of sent.splice(0)) receiveJob(job);
  };
  return {
    ...connection,
    operations,
    folders,
    files,
    events,
    tell,
    run: async (request) => {
      const id = operations.startRemote(request);
      await operations.drained();
      tell();
      const job = operations.all().find((item) => item.id === id)!;
      expect(job.status, job.errors[0]?.message).toBe('completed');
      return job;
    },
    undo: async (id) => {
      await operations.undo(id);
      await operations.drained();
      tell();
    },
  };
}

/** Writes a file on the server, dated so its version is known. */
async function written(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
  await utimes(file, dated, dated);
}

/** The preview plane, at the place the window's workspace now names. */
const planeAt = (id: string) => activeWorkspace().panes.find((pane) => pane.id === id)?.path;

/** What a preview compares to see whether the file it shows is still the one it read. */
const version = (entry: FileEntry) => ({ size: entry.size, modified: entry.modified });

/** Waits for the window to hear that `folder` changed, at most `ms`. */
async function folderChanged(events: DesktopEvent[], folder: string, ms: number): Promise<void> {
  const until = Date.now() + ms;
  while (!events.some((event) => event.type === 'folder-changed' && event.path === folder)) {
    if (Date.now() > until) throw new Error(`No change of ${folder} was heard.`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

describe.runIf(enabled)('a server file’s preview follows its file, against a loopback sshd', () => {
  beforeAll(async () => {
    ({ worker } = await buildFakeSSH());
    sshd = await startLoopbackSSHD({ tty: false });
  }, 120_000);

  beforeEach(() => {
    vi.stubGlobal('window', {
      dispatchEvent: vi.fn(),
      viewer: { save: vi.fn(async () => {}) },
    });
    initialize({
      home: sshd.home,
      platform: 'darwin',
      state: null,
      locations: [],
      openPaths: [],
      serversAvailable: true,
    });
  });

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    await flushState(false);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await sshd?.stop();
  });

  it('moves the plane to the new name after a rename of Viewer’s, and back on Undo', async () => {
    const folder = path.join(sshd.home, 'follow-rename');
    const notes = path.join(folder, 'notes.txt');
    await written(notes, 'Meeting notes.\n');
    const { at, files, folders, events, run, undo } = await following();
    // the plane reads the file, and watches its folder as the preview does
    const read = await files.read(at(notes));
    const earlier = finishedJobs();
    const plane = addPane(at(notes), 'preview', true);
    folders.watch(at(folder), 'preview-plane', loopbackOwner);

    const job = await run({ type: 'rename', location: at(notes), name: 'plans.md' });
    const plans = path.join(folder, 'plans.md');
    expect(existsSync(plans)).toBe(true);
    expect(planeAt(plane.id)).toBe(at(plans));
    // the folder is listed again at once, and the plane finds there the file it read
    await folderChanged(events, at(folder), 5_000);
    expect(version(await folders.entry(at(plans)))).toEqual(version(read.entry));
    await expect(folders.entry(at(notes))).rejects.toMatchObject({ code: 'ENOENT' });
    // the old name is gone because of the rename, which the plane follows: it says nothing
    expect(serverFileGone(at(notes), earlier)).toBeUndefined();
    expect(renamedTo(getState().jobs, at(notes), at(plans))).toBe(true);

    await undo(job.id);
    expect(existsSync(notes)).toBe(true);
    expect(planeAt(plane.id)).toBe(at(notes));
    expect(version(await folders.entry(at(notes)))).toEqual(version(read.entry));
  }, 120_000);

  it('moves the plane when a folder holding its file is renamed', async () => {
    const folder = path.join(sshd.home, 'follow-folder');
    const photo = path.join(folder, 'album', 'photo.txt');
    await written(photo, 'A photo, described.\n');
    const { at, files, folders, run } = await following();
    const read = await files.read(at(photo));
    const plane = addPane(at(photo), 'preview', true);
    await run({ type: 'rename', location: at(path.join(folder, 'album')), name: 'album 2026' });
    const moved = path.join(folder, 'album 2026', 'photo.txt');
    expect(planeAt(plane.id)).toBe(at(moved));
    expect(version(await folders.entry(at(moved)))).toEqual(version(read.entry));
  }, 120_000);

  it('leaves the plane where it was when the file goes to the server’s Trash, and says so', async () => {
    const folder = path.join(sshd.home, 'follow-trash');
    const draft = path.join(folder, 'draft.txt');
    await written(draft, 'A draft.\n');
    const { at, files, folders, run, undo } = await following();
    await files.read(at(draft));
    const earlier = finishedJobs();
    const plane = addPane(at(draft), 'preview', true);
    const job = await run({ type: 'trash', locations: [at(draft)] });
    expect(existsSync(draft)).toBe(false);
    expect(planeAt(plane.id)).toBe(at(draft));
    await expect(folders.entry(at(draft))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(serverFileGone(at(draft), earlier)).toBe('It was moved to the server’s Trash.');
    // put back by Undo, where the plane still is
    await undo(job.id);
    expect(existsSync(draft)).toBe(true);
    expect(planeAt(plane.id)).toBe(at(draft));
  }, 120_000);

  it('hears another program’s rename on its folder’s next look, as the file going', async () => {
    const folder = path.join(sshd.home, 'follow-elsewhere');
    const report = path.join(folder, 'report.txt');
    await written(report, 'A report.\n');
    const { at, files, folders, events } = await following();
    await files.read(at(report));
    const earlier = finishedJobs();
    const plane = addPane(at(report), 'preview', true);
    folders.watch(at(folder), 'preview-plane', loopbackOwner);
    // the folder's plane, open beside the preview, lists it: the next look compares with that
    await folders.list(at(folder));
    // a server says nothing of a rename: the folder's next look finds it, a few seconds on
    await rename(report, path.join(folder, 'report, final.txt'));
    await folderChanged(events, at(folder), 45_000);
    await expect(folders.entry(at(report))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(serverFileGone(at(report), earlier)).toBe('It is no longer on the server.');
    // no job of Viewer's moved it: the plane stays, and says the file is gone
    expect(planeAt(plane.id)).toBe(at(report));
  }, 120_000);
});

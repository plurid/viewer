/**
 * Copy, paste and drag between this Mac and servers, in the main process (ADR 0023, package 10):
 * what Copy on a server puts on the pasteboard and holds, the one job a paste or a drop starts, the
 * drag's token, and that only the person's file windows reach any of it.
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createRemoteClipboardHandlers } from '../src/desktop/ipc/remote-clipboard-handlers';
import { methodWindows, schemas } from '../src/desktop/ipc/schemas';
import { asAgent } from '../src/desktop/operations/actor';
import type { RemoteCaller } from '../src/desktop/remote/connections';
import { ServerClipboard } from '../src/desktop/remote/server-clipboard';
import type { ServerClipboardPorts } from '../src/desktop/remote/server-clipboard';
import { ServerDrags } from '../src/desktop/remote/server-drags';
import { agentCommandID } from '../src/domain/agents/safety';
import type { ClipboardContent } from '../src/domain/files/clipboard';
import {
  dropTransfer,
  serverClipboardProblems,
  serverDragFrom,
  serverDragFromType,
  serverDragType,
} from '../src/domain/remote/clipboard';
import { remoteLimits } from '../src/domain/remote/limits';
import { at, transferFixture } from './support/transfer-fixture';

const person: RemoteCaller = { owner: 7, role: 'viewer', agentDriven: false };
const token = '0a6f3c1e-8b2d-4e7f-9a10-2b3c4d5e6f70';
/** A folder's names, without the empty staging folder a test run keeps, as it removes nothing. */
const kept = (names: string[]) => names.filter((name) => !name.startsWith('.viewer-transfer-'));
const other = '9d8c7b6a-5f4e-4d3c-8b2a-190807060504';

/** The system pasteboard as the server clipboard sees it: a change count and its text. */
function systemPasteboard(changeCount = true) {
  let version = 1;
  let text = 'what was there';
  const written: string[] = [];
  const ports: ServerClipboardPorts = {
    writeText: async (value) => {
      text = value;
      version++;
      written.push(value);
    },
    version: () => (changeCount ? version : undefined),
    readText: async () => text,
    connection: (id) =>
      id === 'server01'
        ? { host: 'build.example.com', user: 'al' }
        : id === 'server02'
          ? { host: 'mirror.example.com' }
          : undefined,
  };
  return {
    ports,
    written,
    /** Another app, or this Mac's Copy, puts something else there. */
    copiedElsewhere: (value = 'something else') => {
      text = value;
      version++;
    },
  };
}

/** The handlers over real operations, fake servers and a folder of this Mac. */
async function handlers(
  options: {
    caller?: () => RemoteCaller | undefined;
    copied?: ClipboardContent | null;
    servers?: number;
  } = {},
) {
  const fixture = await transferFixture({}, { servers: options.servers });
  const pasteboard = systemPasteboard();
  const clipboard = new ServerClipboard(pasteboard.ports);
  const drags = new ServerDrags();
  const read = vi.fn(async () => options.copied ?? null);
  const routes = createRemoteClipboardHandlers({
    clipboard,
    drags,
    operations: fixture.operations,
    pasteboard: { read },
    caller: options.caller ?? (() => person),
  });
  fixture.server.file('/home/site/notes.txt', Buffer.from('notes'));
  fixture.server.directory('/home/site/www');
  fixture.server.file('/home/site/www/index.html', Buffer.from('<p>'));
  fixture.server.directory('/home/archive');
  return { ...fixture, pasteboard, clipboard, drags, read, routes };
}

describe('Copy on a server plane', () => {
  it('puts the item’s server address on the pasteboard as text and holds the item for a paste', async () => {
    const { routes, pasteboard } = await handlers();
    await routes.remoteClipboard([{ type: 'copy', sources: [at('/home/site/notes.txt')] }], 7);
    expect(pasteboard.written).toEqual(['al@build.example.com:/home/site/notes.txt']);
    expect(await routes.remoteClipboard([{ type: 'read' }], 7)).toEqual({
      sources: [at('/home/site/notes.txt')],
    });
  });

  it('holds nothing once anything else is copied, in Viewer or in another app', async () => {
    const pasteboard = systemPasteboard();
    const clipboard = new ServerClipboard(pasteboard.ports);
    await clipboard.copy([at('/home/site/notes.txt')]);
    expect(await clipboard.current()).toEqual([at('/home/site/notes.txt')]);
    // the same text copied again elsewhere is still another copy
    pasteboard.copiedElsewhere('al@build.example.com:/home/site/notes.txt');
    expect(await clipboard.current()).toBeNull();
  });

  it('compares the pasteboard’s text where the system keeps no change count', async () => {
    const pasteboard = systemPasteboard(false);
    const clipboard = new ServerClipboard(pasteboard.ports);
    await clipboard.copy([at('/home/site/notes.txt'), at('/home/site/www')]);
    expect(pasteboard.written).toEqual([
      'al@build.example.com:/home/site/notes.txt\nal@build.example.com:/home/site/www',
    ]);
    expect(await clipboard.current()).toHaveLength(2);
    pasteboard.copiedElsewhere();
    expect(await clipboard.current()).toBeNull();
  });

  it('refuses items of two servers, and of a server that is no longer saved', async () => {
    const pasteboard = systemPasteboard();
    const clipboard = new ServerClipboard(pasteboard.ports);
    await expect(
      clipboard.copy([at('/home/a.txt'), at('/home/b.txt', 'server02')]),
    ).rejects.toThrow(serverClipboardProblems.servers);
    await expect(clipboard.copy([at('/home/a.txt', 'gone0001')])).rejects.toThrow(
      serverClipboardProblems.unsaved,
    );
    expect(pasteboard.written).toEqual([]);
  });
});

describe('Paste of what was copied on a server', () => {
  it('downloads it into a folder of this Mac as one job', async () => {
    const { routes, operations, ended, local, mac, read } = await handlers();
    await routes.remoteClipboard([{ type: 'copy', sources: [at('/home/site/notes.txt')] }], 7);
    const { job } = await routes.remoteClipboard(
      [{ type: 'paste', destination: mac, move: false }],
      7,
    );
    expect(await ended(job!)).toMatchObject({ kind: 'copy', status: 'completed' });
    expect(kept(await local(mac))).toEqual(['notes.txt']);
    expect(operations.all()).toHaveLength(1);
    // this Mac's pasteboard is not read: the server item is what was copied last
    expect(read).not.toHaveBeenCalled();
  });

  it('copies it into another folder of its server, and moves it with Move Copied Items Here', async () => {
    const { routes, ended, names } = await handlers();
    await routes.remoteClipboard([{ type: 'copy', sources: [at('/home/site/notes.txt')] }], 7);
    const copied = await routes.remoteClipboard(
      [{ type: 'paste', destination: at('/home/archive'), move: false }],
      7,
    );
    expect(await ended(copied.job!)).toMatchObject({ status: 'completed' });
    expect(names('/home/archive')).toEqual(['notes.txt']);
    const moved = await routes.remoteClipboard(
      [{ type: 'paste', destination: at('/home/site/www'), move: true }],
      7,
    );
    expect(await ended(moved.job!)).toMatchObject({ kind: 'move', status: 'completed' });
    expect(names('/home/site/www')).toEqual(['index.html', 'notes.txt']);
    expect(names('/home/site')).not.toContain('notes.txt');
    // the moved item is no longer where it was copied: nothing is held for another paste
    expect(await routes.remoteClipboard([{ type: 'read' }], 7)).toEqual({});
  });

  it('copies it to another server, through this Mac', async () => {
    const { routes, ended, names } = await handlers({ servers: 2 });
    await routes.remoteClipboard([{ type: 'copy', sources: [at('/home/site/notes.txt')] }], 7);
    const { job } = await routes.remoteClipboard(
      [{ type: 'paste', destination: at('/home/site', 'server02'), move: false }],
      7,
    );
    expect(await ended(job!)).toMatchObject({ status: 'completed' });
    expect(names('/home/site', 'server02')).toEqual(['notes.txt']);
  });

  it('leaves a folder of this Mac to its own paste once something else is copied', async () => {
    const { routes, operations, pasteboard, mac, read } = await handlers({
      copied: { paths: ['/Users/al/a.txt'], cut: false },
    });
    expect(
      await routes.remoteClipboard([{ type: 'paste', destination: mac, move: false }], 7),
    ).toEqual({});
    await routes.remoteClipboard([{ type: 'copy', sources: [at('/home/site/notes.txt')] }], 7);
    pasteboard.copiedElsewhere();
    expect(
      await routes.remoteClipboard([{ type: 'paste', destination: mac, move: false }], 7),
    ).toEqual({});
    expect(operations.all()).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('Paste into a server folder of what was copied on this Mac', () => {
  it('uploads the copied files as one job', async () => {
    const copied: ClipboardContent = { paths: [], cut: false };
    const { routes, ended, names, mac } = await handlers({ copied });
    await writeFile(path.join(mac, 'Report.txt'), 'report');
    copied.paths.push(path.join(mac, 'Report.txt'));
    const { job } = await routes.remoteClipboard(
      [{ type: 'paste', destination: at('/home/archive'), move: false }],
      7,
    );
    expect(await ended(job!)).toMatchObject({ kind: 'copy', status: 'completed' });
    expect(names('/home/archive')).toEqual(['Report.txt']);
  });

  it('moves them for a cut, and with Move Copied Items Here', async () => {
    const copied: ClipboardContent = { paths: [], cut: true };
    const { routes, ended, names, mac, macTrashed } = await handlers({ copied });
    await writeFile(path.join(mac, 'Report.txt'), 'report');
    copied.paths.push(path.join(mac, 'Report.txt'));
    const cut = await routes.remoteClipboard(
      [{ type: 'paste', destination: at('/home/archive'), move: false }],
      7,
    );
    expect(await ended(cut.job!)).toMatchObject({ kind: 'move', status: 'completed' });
    expect(names('/home/archive')).toEqual(['Report.txt']);
    expect(await macTrashed()).toEqual(['Report.txt']);
    copied.cut = false;
    await writeFile(path.join(mac, 'Report.txt'), 'again');
    const moved = await routes.remoteClipboard(
      [{ type: 'paste', destination: at('/home/site'), move: true }],
      7,
    );
    expect(await ended(moved.job!)).toMatchObject({ kind: 'move', status: 'completed' });
  });

  it.each<[string, ClipboardContent | null, string]>([
    ['nothing is copied', null, serverClipboardProblems.nothing],
    [
      'a picture is copied',
      { paths: [], cut: false, image: true },
      serverClipboardProblems.picture,
    ],
    [
      'more items are copied than a transfer takes',
      {
        paths: Array.from(
          { length: remoteLimits.transferSources + 1 },
          (_, index) => `/Users/al/${index}.txt`,
        ),
        cut: false,
      },
      serverClipboardProblems.many,
    ],
  ])('says so in plain words before anything starts when %s', async (_case, copied, problem) => {
    const { routes, operations, performed } = await handlers({ copied });
    await expect(
      routes.remoteClipboard([{ type: 'paste', destination: at('/home/site'), move: false }], 7),
    ).rejects.toMatchObject({ message: problem, code: 'VIEWER_REMOTE_TRANSFER_REFUSED' });
    expect(operations.all()).toEqual([]);
    expect(performed.requests).toEqual([]);
  });
});

describe('a drag of server items', () => {
  it('drops into a folder of this Mac as a download, once', async () => {
    const { routes, ended, local, mac } = await handlers();
    await routes.remoteDrag([{ type: 'start', token, sources: [at('/home/site/notes.txt')] }], 7);
    await routes.remoteDrag([{ type: 'end', token }], 7);
    const { job } = await routes.remoteDrag(
      [{ type: 'drop', token, destination: mac, move: false }],
      7,
    );
    expect(await ended(job!)).toMatchObject({ kind: 'copy', status: 'completed' });
    expect(kept(await local(mac))).toEqual(['notes.txt']);
    await expect(
      routes.remoteDrag([{ type: 'drop', token, destination: mac, move: false }], 7),
    ).rejects.toThrow(serverClipboardProblems.dragEnded);
  });

  it('moves within its server, and changes nothing dropped back into its own folder', async () => {
    const { routes, ended, names, operations } = await handlers();
    const start = (id: string) =>
      routes.remoteDrag([{ type: 'start', token: id, sources: [at('/home/site/notes.txt')] }], 7);
    await start(token);
    expect(
      await routes.remoteDrag(
        [{ type: 'drop', token, destination: at('/home/site'), move: true }],
        7,
      ),
    ).toEqual({});
    expect(operations.all()).toEqual([]);
    await start(other);
    const { job } = await routes.remoteDrag(
      [{ type: 'drop', token: other, destination: at('/home/archive'), move: true }],
      7,
    );
    expect(await ended(job!)).toMatchObject({ kind: 'move', status: 'completed' });
    expect(names('/home/archive')).toEqual(['notes.txt']);
  });

  it('refuses a folder dropped into itself', async () => {
    const { routes, operations } = await handlers();
    await routes.remoteDrag([{ type: 'start', token, sources: [at('/home/site/www')] }], 7);
    await expect(
      routes.remoteDrag(
        [{ type: 'drop', token, destination: at('/home/site/www'), move: true }],
        7,
      ),
    ).rejects.toThrow('A folder cannot go inside itself.');
    expect(operations.all()).toEqual([]);
  });

  it('is held a short while after its window says it ended, and replaced by the next drag', () => {
    let now = 1_000_000;
    const drags = new ServerDrags(() => now);
    drags.start(token, [at('/home/site/notes.txt')]);
    now += 30_000;
    drags.end(token);
    now += remoteLimits.dragAfterEndMs - 1;
    expect(drags.take(token)).toEqual([at('/home/site/notes.txt')]);

    drags.start(token, [at('/home/site/notes.txt')]);
    drags.end(token);
    now += remoteLimits.dragAfterEndMs + 1;
    expect(() => drags.take(token)).toThrow(serverClipboardProblems.dragEnded);

    drags.start(token, [at('/home/site/notes.txt')]);
    now += remoteLimits.dragTokenMs + 1;
    expect(() => drags.take(token)).toThrow(serverClipboardProblems.dragEnded);

    drags.start(token, [at('/home/site/notes.txt')]);
    drags.start(other, [at('/home/site/www')]);
    expect(() => drags.take(token)).toThrow(serverClipboardProblems.dragEnded);
    expect(drags.take(other)).toEqual([at('/home/site/www')]);
  });

  it('carries its token and its server in its types, and nothing of the item', () => {
    expect(serverDragType).toBe('application/x-viewer-server-items');
    expect(serverDragFrom(['Files', serverDragType, serverDragFromType('server01')])).toBe(
      'server01',
    );
    expect(serverDragFrom([serverDragType])).toBeUndefined();
    expect(serverDragFrom([serverDragFromType('Not An ID!')])).toBeUndefined();
  });
});

describe('what a drop does with the keys held', () => {
  const none = { altKey: false, metaKey: false };
  it.each([
    ['moves within one server', 'server01', 'server01', none, 'move'],
    ['copies from a server to this Mac', 'server01', 'mac', none, 'copy'],
    ['copies from this Mac to a server', 'mac', 'server01', none, 'copy'],
    ['copies between two servers', 'server01', 'server02', none, 'copy'],
    ['copies a drag that does not say where it is from', undefined, 'server01', none, 'copy'],
    ['moves with ⌘', 'server01', 'mac', { altKey: false, metaKey: true }, 'move'],
    ['copies with ⌥', 'server01', 'server01', { altKey: true, metaKey: false }, 'copy'],
  ] as const)('%s', (_case, from, to, keys, effect) => {
    expect(dropTransfer(from, to, keys)).toBe(effect);
  });
});

describe('who may copy, paste and drag on a server', () => {
  it.each([
    ['an agent', { owner: 7, role: 'agent', agentDriven: false }],
    ['a window an agent drives', { owner: 7, role: 'viewer', agentDriven: true }],
    ['Settings', { owner: 7, role: 'settings', agentDriven: false }],
    ['a window that is gone', undefined],
  ] as const)(
    'is refused for %s before anything is copied, read or started',
    async (_who, caller) => {
      const { routes, operations, pasteboard, read, mac } = await handlers({
        caller: () => caller,
        copied: { paths: ['/Users/al/a.txt'], cut: false },
      });
      const requests = [
        () => routes.remoteClipboard([{ type: 'copy', sources: [at('/home/site/notes.txt')] }], 7),
        () => routes.remoteClipboard([{ type: 'read' }], 7),
        () => routes.remoteClipboard([{ type: 'paste', destination: at('/home'), move: false }], 7),
        () => routes.remoteClipboard([{ type: 'paste', destination: mac, move: true }], 7),
        () =>
          routes.remoteDrag([{ type: 'start', token, sources: [at('/home/site/notes.txt')] }], 7),
        () => routes.remoteDrag([{ type: 'end', token }], 7),
        () => routes.remoteDrag([{ type: 'drop', token, destination: mac, move: false }], 7),
      ];
      for (const request of requests)
        await expect(request()).rejects.toMatchObject({ code: 'VIEWER_REMOTE_AGENT_REFUSED' });
      expect(pasteboard.written).toEqual([]);
      expect(read).not.toHaveBeenCalled();
      expect(operations.all()).toEqual([]);
    },
  );

  it('is refused at an agent’s request, though it comes from the person’s window', async () => {
    const { routes, operations, pasteboard, clipboard, drags, mac } = await handlers();
    await clipboard.copy([at('/home/site/notes.txt')]);
    drags.start(token, [at('/home/site/notes.txt')]);
    const refusal = { code: 'VIEWER_REMOTE_AGENT_REFUSED' };
    await expect(
      asAgent(() => routes.remoteClipboard([{ type: 'read' }], 7)),
    ).rejects.toMatchObject(refusal);
    await expect(
      asAgent(() => routes.remoteClipboard([{ type: 'paste', destination: mac, move: false }], 7)),
    ).rejects.toMatchObject(refusal);
    await expect(
      asAgent(() => routes.remoteDrag([{ type: 'drop', token, destination: mac, move: false }], 7)),
    ).rejects.toMatchObject(refusal);
    await expect(
      asAgent(() => routes.remoteClipboard([{ type: 'copy', sources: [at('/home/site/www')] }], 7)),
    ).rejects.toMatchObject(refusal);
    expect(operations.all()).toEqual([]);
    // what the person copied and dragged is still theirs
    expect(pasteboard.written).toHaveLength(1);
    expect(await clipboard.current()).toEqual([at('/home/site/notes.txt')]);
    expect(drags.take(token)).toEqual([at('/home/site/notes.txt')]);
  });

  it('answers only the person’s file windows, and says so in a build without servers', async () => {
    expect(methodWindows.remoteClipboard).toBe('viewer');
    expect(methodWindows.remoteDrag).toBe('viewer');
    const routes = createRemoteClipboardHandlers({
      pasteboard: { read: async () => null },
      caller: () => person,
    });
    await expect(routes.remoteClipboard([{ type: 'read' }], 7)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISABLED',
    });
    await expect(routes.remoteDrag([{ type: 'end', token }], 7)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISABLED',
    });
  });

  it('is no command an agent may propose', () => {
    for (const id of ['copy', 'paste', 'paste-move'])
      expect(() => agentCommandID(id, []), id).toThrow();
  });
});

describe('what a window may ask', () => {
  const clipboard = (request: unknown) => schemas.remoteClipboard.safeParse([request]).success;
  const drag = (request: unknown) => schemas.remoteDrag.safeParse([request]).success;

  it('is a copy of server items, a read, and a paste into a folder of this Mac or a server', () => {
    expect(clipboard({ type: 'copy', sources: [at('/home/site/notes.txt')] })).toBe(true);
    expect(clipboard({ type: 'read' })).toBe(true);
    expect(clipboard({ type: 'paste', destination: '/Users/al', move: false })).toBe(true);
    expect(clipboard({ type: 'paste', destination: at('/home'), move: true })).toBe(true);
    for (const request of [
      // a copy on this Mac goes through this Mac's own clipboard
      { type: 'copy', sources: ['/Users/al/a.txt'] },
      { type: 'copy', sources: [] },
      {
        type: 'copy',
        sources: Array.from({ length: remoteLimits.transferSources + 1 }, (_, index) =>
          at(`/home/${index}`),
        ),
      },
      { type: 'read', sources: [at('/home')] },
      { type: 'paste', destination: 'Users/al', move: false },
      { type: 'paste', destination: '/Users/al' },
      { type: 'paste', destination: '/Users/al', move: false, sources: [at('/home')] },
    ])
      expect(clipboard(request), JSON.stringify(request).slice(0, 80)).toBe(false);
  });

  it('is a drag under an opaque token, never the items again at its drop', () => {
    expect(drag({ type: 'start', token, sources: [at('/home/site/notes.txt')] })).toBe(true);
    expect(drag({ type: 'end', token })).toBe(true);
    expect(drag({ type: 'drop', token, destination: '/Users/al', move: false })).toBe(true);
    for (const request of [
      { type: 'start', token: 'drag-1', sources: [at('/home/site/notes.txt')] },
      { type: 'start', token, sources: ['/Users/al/a.txt'] },
      { type: 'drop', token, destination: '/Users/al', move: false, sources: [at('/home')] },
      { type: 'drop', destination: '/Users/al', move: false },
    ])
      expect(drag(request), JSON.stringify(request)).toBe(false);
  });
});

/**
 * WebDAV mounts for Connect to Server (ADR 0023, package 13): the service with the NetFS helper
 * replaced, and the helper's process protocol against shell stand-ins. No server, no mount and no
 * network: what NetFS itself does is spike S4's (tests/remote-webdav-netfs.test.ts).
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { helperEnvironment, helperMounter, WebDAVMounts } from '../src/desktop/remote/webdav';
import type { WebDAVHelperReply, WebDAVMounter } from '../src/desktop/remote/webdav';
import { webdavInsecureMessage } from '../src/domain/remote/webdav';
import { temporaryRoot } from '../tools/temporary';
import { answers, fakeWebDAVHelper } from './support/fake-webdav-mount';

const address = 'https://files.example.com/team';

interface Call {
  url: string;
  signal: AbortSignal;
}

/** A mounter that answers `reply`, or waits for its signal when there is none. */
function fakeMounter(reply?: WebDAVHelperReply | Error) {
  const calls: Call[] = [];
  const mounter = vi.fn<WebDAVMounter>(async (url, signal) => {
    calls.push({ url, signal });
    if (reply instanceof Error) throw reply;
    if (reply) return reply;
    return new Promise<WebDAVHelperReply>((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(new DOMException('Ended', 'AbortError'))),
    );
  });
  return { mounter, calls };
}

const services: WebDAVMounts[] = [];
function service(mounter: WebDAVMounter, timeoutMs?: number) {
  const mounts = new WebDAVMounts({ mounter, timeoutMs });
  services.push(mounts);
  return mounts;
}
afterEach(() => {
  for (const mounts of services.splice(0)) mounts.close();
  vi.unstubAllEnvs();
});

describe('a WebDAV mount', () => {
  it('mounts the address through the helper and says where the volume is', async () => {
    const { mounter, calls } = fakeMounter({ mounted: '/Volumes/team' });
    const mounts = service(mounter);
    await expect(mounts.mount(7, '  https://Files.Example.com/team ')).resolves.toEqual({
      path: '/Volumes/team',
      already: false,
    });
    expect(calls.map((call) => call.url)).toEqual([address]);
  });

  it('opens a folder mounted already rather than failing', async () => {
    const mounts = service(fakeMounter({ already: '/Volumes/team' }).mounter);
    await expect(mounts.mount(7, address)).resolves.toEqual({
      path: '/Volumes/team',
      already: true,
    });
  });

  it.each([
    [-128, 'VIEWER_WEBDAV_CANCELED', 'The sign-in was canceled. Nothing was mounted.'],
    [
      80,
      'VIEWER_WEBDAV_REFUSED',
      'files.example.com refused the sign-in. Check the name and password, then connect again.',
    ],
    [
      61,
      'VIEWER_WEBDAV_UNREACHABLE',
      'Can’t reach files.example.com. Check the address, and that this Mac is on the server’s network.',
    ],
    [
      -9813,
      'VIEWER_WEBDAV_CERTIFICATE',
      'files.example.com did not show a certificate this Mac trusts, so nothing was mounted.',
    ],
    [
      2,
      'VIEWER_WEBDAV_NOT_FOUND',
      'files.example.com has no WebDAV folder at that address. Check the folder’s path.',
    ],
    [
      60,
      'VIEWER_WEBDAV_TIMED_OUT',
      'Connecting to files.example.com took longer than 2 minutes, so Viewer stopped. Nothing was mounted.',
    ],
    [
      17,
      'VIEWER_WEBDAV_MOUNTED_ELSEWHERE',
      'files.example.com is already mounted. Open it from Volumes.',
    ],
    [-6602, 'VIEWER_WEBDAV_FAILED', 'macOS could not mount files.example.com (error -6602).'],
  ])('says NetFS status %i plainly', async (status, code, message) => {
    const mounts = service(fakeMounter({ failed: status }).mounter);
    await expect(mounts.mount(7, address)).rejects.toMatchObject({ code, message });
  });

  it('refuses http:// and a password before the helper starts, repeating neither', async () => {
    const { mounter } = fakeMounter({ mounted: '/Volumes/team' });
    const mounts = service(mounter);
    await expect(mounts.mount(7, 'http://files.example.com/team')).rejects.toMatchObject({
      code: 'VIEWER_WEBDAV_INSECURE',
      message: webdavInsecureMessage,
    });
    const refused = await mounts
      .mount(7, 'https://al:hunter2@files.example.com/team')
      .catch((error: Error) => error);
    expect(refused).toBeInstanceOf(Error);
    expect(JSON.stringify({ message: (refused as Error).message })).not.toContain('hunter2');
    expect(mounter).not.toHaveBeenCalled();
  });

  it('gives up after its deadline and ends the helper', async () => {
    const { mounter, calls } = fakeMounter();
    const mounts = service(mounter, 30);
    await expect(mounts.mount(7, address)).rejects.toMatchObject({
      code: 'VIEWER_WEBDAV_TIMED_OUT',
    });
    expect(calls[0]!.signal.aborted).toBe(true);
  });

  it('ends a window’s attempt when it cancels, closes, or tries again, and no one else’s', async () => {
    const { mounter, calls } = fakeMounter();
    const mounts = service(mounter);
    const first = mounts.mount(7, address);
    const other = mounts.mount(8, 'https://other.example.com/');
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    const second = mounts.mount(7, 'https://files.example.com/archive');
    await expect(first).rejects.toMatchObject({ code: 'VIEWER_WEBDAV_CANCELED' });
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    mounts.cancel(7);
    await expect(second).rejects.toMatchObject({
      code: 'VIEWER_WEBDAV_CANCELED',
      message: 'The sign-in was canceled. Nothing was mounted.',
    });
    expect(calls[1]!.signal.aborted).toBe(false);
    mounts.stopOwner(8);
    await expect(other).rejects.toMatchObject({ code: 'VIEWER_WEBDAV_CANCELED' });
    // a cancel with nothing in progress does nothing
    mounts.cancel(7);
  });

  it('ends every attempt at Quit and starts none after', async () => {
    const { mounter, calls } = fakeMounter();
    const mounts = service(mounter);
    const pending = mounts.mount(7, address);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    mounts.close();
    await expect(pending).rejects.toMatchObject({ code: 'VIEWER_WEBDAV_CANCELED' });
    await expect(mounts.mount(7, address)).rejects.toMatchObject({
      code: 'VIEWER_WEBDAV_CANCELED',
    });
    expect(calls).toHaveLength(1);
  });

  it('says when the helper is missing or stopped without an answer', async () => {
    const missing = Object.assign(new Error('spawn ENOENT'), {
      code: 'VIEWER_WEBDAV_HELPER_MISSING',
    });
    await expect(service(fakeMounter(missing).mounter).mount(7, address)).rejects.toMatchObject({
      code: 'VIEWER_WEBDAV_HELPER_MISSING',
      message: 'This copy of Viewer can’t mount WebDAV servers: its mount helper is missing.',
    });
    const failed = Object.assign(new Error('raw: server said 500 Internal Error'), {
      code: 'VIEWER_WEBDAV_HELPER_FAILED',
    });
    await expect(service(fakeMounter(failed).mounter).mount(7, address)).rejects.toMatchObject({
      code: 'VIEWER_WEBDAV_HELPER_FAILED',
      message: 'Viewer’s mount helper stopped before it answered. Nothing was mounted.',
    });
  });

  it('keeps nothing of an address once its attempt ends, and writes nothing', async () => {
    const log = vi.spyOn(console, 'log');
    const warn = vi.spyOn(console, 'warn');
    const error = vi.spyOn(console, 'error');
    const mounts = service(fakeMounter({ mounted: '/Volumes/team' }).mounter);
    await mounts.mount(7, address);
    await service(fakeMounter({ failed: 80 }).mounter)
      .mount(7, address)
      .catch(() => {});
    expect((mounts as unknown as { attempts: Map<number, unknown> }).attempts.size).toBe(0);
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    const source = await readFile(new URL('../src/desktop/remote/webdav.ts', import.meta.url), {
      encoding: 'utf8',
    });
    // no store, no file and no log of its own: the Keychain is the system's
    expect(source).not.toMatch(/writeFile|DocumentStore|appendFile|console\.|diagnos/);
  });
});

describe('the mount helper’s process', () => {
  const secret = 'VIEWER_TEST_UNRELATED_SECRET';

  it('gets the address on standard input, no argument, and only who the person is', async () => {
    vi.stubEnv(secret, 'hunter2');
    vi.stubEnv('HOME', '/Users/al');
    const folder = await temporaryRoot('viewer-webdav-helper-');
    const helper = await fakeWebDAVHelper(folder, answers({ mounted: '/Volumes/team' }));
    const reply = await helperMounter(helper)(address, new AbortController().signal);
    expect(reply).toEqual({ mounted: '/Volumes/team' });
    expect(JSON.parse(await readFile(path.join(folder, 'request.json'), 'utf8'))).toEqual({
      address,
    });
    expect((await readFile(path.join(folder, 'arguments.txt'), 'utf8')).trim()).toBe('0');
    const environment = await readFile(path.join(folder, 'environment.txt'), 'utf8');
    expect(environment).toContain('HOME=/Users/al');
    expect(environment).toContain('PATH=/usr/bin:/bin:/usr/sbin:/sbin');
    expect(environment).not.toContain('hunter2');
    expect(Object.keys(helperEnvironment({ ...process.env, [secret]: 'x' })).sort()).toEqual(
      Object.keys(helperEnvironment()).sort(),
    );
  });

  it.each([
    [{ already: '/Volumes/team' }],
    [{ failed: -128 }],
    [{ mounted: '/Users/al/mnt/team share' }],
  ])('reads its one reply %j', async (reply) => {
    const folder = await temporaryRoot('viewer-webdav-helper-');
    const helper = await fakeWebDAVHelper(folder, answers(reply));
    await expect(helperMounter(helper)(address, new AbortController().signal)).resolves.toEqual(
      reply,
    );
  });

  it.each([
    ['ends without a reply', 'exit 0'],
    ['fails', 'exit 2'],
    ['says too much', `head -c 5000 /dev/zero | tr '\\0' 'a'`],
    ['answers what it never says', answers({ mounted: '/Volumes/team', password: 'hunter2' })],
    ['names a relative mount point', answers({ mounted: 'Volumes/team' })],
    ['names a mount point with dots', answers({ mounted: '/Volumes/../private' })],
    ['names no number', answers({ failed: 'EAUTH' })],
    ['prints words of its own', `echo 'The server said: 401 Unauthorized'`],
  ])('is a failed helper when it %s', async (_what, body) => {
    const folder = await temporaryRoot('viewer-webdav-helper-');
    const helper = await fakeWebDAVHelper(folder, body);
    await expect(
      helperMounter(helper)(address, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'VIEWER_WEBDAV_HELPER_FAILED' });
  });

  it('is a missing helper when it is not there or cannot run', async () => {
    const folder = await temporaryRoot('viewer-webdav-helper-');
    await expect(
      helperMounter(path.join(folder, 'viewer-webdav-mount'))(
        address,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'VIEWER_WEBDAV_HELPER_MISSING' });
    const plain = path.join(folder, 'not-executable');
    await writeFile(plain, '#!/bin/sh\n', { mode: 0o600 });
    await expect(helperMounter(plain)(address, new AbortController().signal)).rejects.toMatchObject(
      { code: 'VIEWER_WEBDAV_HELPER_MISSING' },
    );
  });

  it('is ended with SIGTERM, so it can cancel its request, when the attempt ends', async () => {
    const folder = await temporaryRoot('viewer-webdav-helper-');
    const helper = await fakeWebDAVHelper(
      folder,
      [
        `trap 'echo ended > "$here/ended.txt"; exit 1' TERM`,
        'echo waiting > "$here/waiting.txt"',
        'while :; do sleep 0.05; done',
      ].join('\n'),
    );
    const attempt = new AbortController();
    const pending = helperMounter(helper)(address, attempt.signal);
    await vi.waitFor(() => readFile(path.join(folder, 'waiting.txt')), { timeout: 5000 });
    attempt.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(
      async () => expect(await readFile(path.join(folder, 'ended.txt'), 'utf8')).toBe('ended\n'),
      { timeout: 5000 },
    );
  });
});

describe('where the helper ships', () => {
  const source = (file: string) => readFile(new URL('../' + file, import.meta.url), 'utf8');

  it('is built without the loopback test flag and packaged in the direct build only', async () => {
    const build = await source('tools/build-helpers.ts');
    const step = build.slice(build.indexOf("'tools/webdav-mount.swift'") - 200);
    expect(step.slice(0, step.indexOf("'assets/viewer-webdav-mount'"))).not.toContain('-D');
    expect(build).not.toContain('VIEWER_WEBDAV_LOOPBACK_TEST');
    const forge = await source('forge.config.ts');
    expect(forge).toMatch(
      /process\.platform === 'darwin' && channel === 'direct'\s*\?\s*\['assets\/viewer-webdav-mount'\]/,
    );
    expect(forge.match(/viewer-webdav-mount/g)).toHaveLength(1);
  });

  it('takes https:// only, unless a test compiles its own copy', async () => {
    const helper = await source('tools/webdav-mount.swift');
    expect(helper).toContain('#else\nguard url.scheme?.lowercased() == "https" else { exit(2) }');
    expect(helper).toContain('openOptions[kNAUIOptionKey] = kNAUIOptionAllowUI');
    expect(helper.match(/kNetFSAllowLoopbackKey/g)).toHaveLength(1);
    // no name and no password of its own: the user and password arguments stay empty
    expect(helper).toContain('NetFSMountURLAsync(\n    url as CFURL, nil, nil, nil,');
    expect(helper).not.toMatch(/SecKeychain|FileManager\.default\.create/);
    // a guest only in the test's copy, where no one can sign in; the product asks the person
    const [unattended, product] = helper
      .slice(helper.indexOf('let openOptions'), helper.indexOf('let mountOptions'))
      .split('#else');
    expect(unattended).toContain('openOptions[kNetFSUseGuestKey] = true');
    expect(product).not.toContain('Guest');
    expect(helper.match(/kNetFSUseGuestKey/g)).toHaveLength(1);
  });
});

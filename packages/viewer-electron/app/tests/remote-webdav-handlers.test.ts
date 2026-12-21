/**
 * The window's route to a WebDAV mount: for the person's file windows only, and the one way a
 * mount starts (ADR 0023, package 13). Agents and the windows they drive cannot mount.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRemoteMountHandlers } from '../src/desktop/ipc/webdav-handlers';
import { requestActions } from '../src/desktop/ipc/request-actions';
import { methodWindows, schemas } from '../src/desktop/ipc/schemas';
import type { RemoteCaller } from '../src/desktop/remote/connections';
import { WebDAVMounts } from '../src/desktop/remote/webdav';
import type { WebDAVHelperReply, WebDAVMounter } from '../src/desktop/remote/webdav';
import { remoteLimits } from '../src/domain/remote/limits';

const person: RemoteCaller = { owner: 7, role: 'viewer', agentDriven: false };
const mount = { type: 'mount', address: 'https://files.example.com/team' } as const;
const services: WebDAVMounts[] = [];
afterEach(() => {
  for (const service of services.splice(0)) service.close();
});

function fixture(caller: () => RemoteCaller | undefined = () => person, reply?: WebDAVHelperReply) {
  const mounter = vi.fn<WebDAVMounter>(
    (_url, signal) =>
      new Promise((resolve, reject) => {
        if (reply) resolve(reply);
        signal.addEventListener('abort', () => reject(new DOMException('Ended', 'AbortError')));
      }),
  );
  const mounts = new WebDAVMounts({ mounter });
  services.push(mounts);
  return { mounter, handlers: createRemoteMountHandlers({ mounts, caller }) };
}

describe('a request to mount a WebDAV address', () => {
  it('mounts for the person’s file window and answers where the volume is', async () => {
    const { handlers, mounter } = fixture(() => person, { mounted: '/Volumes/team' });
    await expect(handlers.remoteMount([mount], 7)).resolves.toEqual({
      path: '/Volumes/team',
      already: false,
    });
    expect(mounter).toHaveBeenCalledTimes(1);
  });

  it('cancels that window’s mount in progress', async () => {
    const { handlers, mounter } = fixture();
    const pending = handlers.remoteMount([mount], 7);
    await vi.waitFor(() => expect(mounter).toHaveBeenCalledTimes(1));
    await expect(handlers.remoteMount([{ type: 'cancel' }], 7)).resolves.toBeUndefined();
    await expect(pending).rejects.toMatchObject({ code: 'VIEWER_WEBDAV_CANCELED' });
  });

  it.each([
    ['an agent', { owner: 7, role: 'agent', agentDriven: false }],
    ['a window an agent drives', { owner: 7, role: 'viewer', agentDriven: true }],
    ['Settings', { owner: 7, role: 'settings', agentDriven: false }],
    ['a window that is gone', undefined],
  ] as const)('is refused for %s before the helper starts', async (_who, caller) => {
    const { handlers, mounter } = fixture(() => caller, { mounted: '/Volumes/team' });
    for (const request of [mount, { type: 'cancel' } as const])
      await expect(handlers.remoteMount([request], 7)).rejects.toMatchObject({
        code: 'VIEWER_REMOTE_AGENT_REFUSED',
      });
    expect(mounter).not.toHaveBeenCalled();
  });

  it('says so in a copy of Viewer that connects to no servers, the Store’s included', async () => {
    const handlers = createRemoteMountHandlers({ caller: () => person });
    await expect(handlers.remoteMount([mount], 7)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISABLED',
    });
  });
});

describe('what a window may send', () => {
  const accepts = (request: unknown) => schemas.remoteMount.safeParse([request]).success;

  it('is an address to mount, or a cancel, and nothing else', () => {
    expect(accepts(mount)).toBe(true);
    expect(accepts({ type: 'cancel' })).toBe(true);
    expect(accepts({ ...mount, password: 'hunter2' })).toBe(false);
    expect(accepts({ ...mount, user: 'al' })).toBe(false);
    expect(accepts({ ...mount, mountPoint: '/Volumes/x' })).toBe(false);
    expect(accepts({ type: 'cancel', owner: 8 })).toBe(false);
    expect(accepts({ type: 'unmount', path: '/Volumes/team' })).toBe(false);
    expect(accepts({ type: 'mount', address: '' })).toBe(false);
    expect(
      accepts({ type: 'mount', address: 'x'.repeat(remoteLimits.webdavAddressCharacters + 1) }),
    ).toBe(false);
  });

  it('comes from a workspace window, never Settings', () => {
    expect(methodWindows.remoteMount).toBe('viewer');
    expect(requestActions.remoteMount).toBe('mount the WebDAV server');
  });
});

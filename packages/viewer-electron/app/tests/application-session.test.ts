/** How Viewer serves its own pages: its files only, each with its policy, and the schemes' rights. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { temporaryRoot } from '@tools/temporary';

const electron = vi.hoisted(() => ({
  schemes: [] as { scheme: string; privileges: Record<string, boolean> }[],
  handlers: new Map<string, (request: Request) => Promise<Response>>(),
}));
vi.mock('electron', () => ({
  protocol: {
    registerSchemesAsPrivileged: (schemes: typeof electron.schemes) => {
      electron.schemes = schemes;
    },
    handle: (scheme: string, handler: (request: Request) => Promise<Response>) =>
      electron.handlers.set(scheme, handler),
  },
  session: {
    defaultSession: {
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      webRequest: { onHeadersReceived: vi.fn(), onBeforeRequest: vi.fn() },
    },
  },
}));
const { prepareApplicationSession, registerApplicationSchemes } =
  await import('@/desktop/windows/application-session');

const nothing = () => new Response(null);
let get: (address: string) => Promise<Response>;
beforeEach(async () => {
  const root = await temporaryRoot('viewer-application-session-');
  const rendererRoot = path.join(root, 'main_window');
  await mkdir(rendererRoot);
  await writeFile(path.join(rendererRoot, 'index.html'), '<title>Viewer</title>');
  await writeFile(path.join(root, 'private.txt'), 'outside');
  prepareApplicationSession({
    rendererRoot,
    development: false,
    trusted: () => true,
    resource: nothing,
    html: nothing,
    ownsHtmlURL: () => false,
    microphoneAllowed: () => false,
    microphoneEnumerationAllowed: () => false,
  });
  get = (address) => electron.handlers.get('viewer-app')!(new Request(address));
});

describe('the application’s own pages', () => {
  it('keeps compiled code for the interface alone, never for a previewed page', () => {
    registerApplicationSchemes();
    const kept = electron.schemes.filter((item) => item.privileges.codeCache);
    expect(kept.map((item) => item.scheme)).toEqual(['viewer-app']);
    expect(electron.schemes.map((item) => item.scheme)).toEqual([
      'viewer-app',
      'viewer-resource',
      'viewer-html',
    ]);
  });

  it('serves a built file with its type and content policy', async () => {
    const reply = await get('viewer-app://app/index.html');
    expect(await reply.text()).toBe('<title>Viewer</title>');
    expect(reply.headers.get('Content-Type')).toContain('text/html');
    expect(reply.headers.get('Content-Security-Policy')).toBeTruthy();
    expect(reply.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('refuses a file outside its folder, another host and a broken address', async () => {
    expect((await get('viewer-app://app/..%2fprivate.txt')).status).toBe(403);
    expect((await get('viewer-app://other/index.html')).status).toBe(403);
    expect((await get('viewer-app://app/%ff')).status).toBe(400);
    expect((await get('viewer-app://app/missing.js')).status).toBe(404);
  });
});

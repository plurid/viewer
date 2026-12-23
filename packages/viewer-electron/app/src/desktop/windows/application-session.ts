/**
 * What Viewer's own pages are served from and allowed: their files, the microphone while the person
 * dictates, their content policy, and the requests a page may make.
 */
import { protocol, session } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { lookup } from 'mime-types';
import { speechMediaAllowed, speechMediaCheckAllowed } from '@/desktop/speech/media-policy';
import { applicationCSP } from './application-csp';
import { frameLocationURLs, rendererRequestAllowed } from './web-content-policy';

/** The schemes of Viewer's pages; Electron accepts them only before it is ready. */
export function registerApplicationSchemes(): void {
  const page = { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true };
  protocol.registerSchemesAsPrivileged([
    // Chromium keeps the compiled interface in the profile, by a hash of its source, so a later
    // start need not compile it again. It does this for a private scheme only when asked.
    { scheme: 'viewer-app', privileges: { ...page, codeCache: true } },
    { scheme: 'viewer-resource', privileges: { ...page, stream: true } },
    { scheme: 'viewer-html', privileges: { ...page, stream: true } },
  ]);
}

export interface ApplicationSessionPorts {
  /** The folder of the built interface. */
  rendererRoot: string;
  development: boolean;
  /** Whether an address is one of Viewer's own pages. */
  trusted(url: string): boolean;
  resource(request: Request): Promise<Response> | Response;
  html(request: Request): Promise<Response> | Response;
  ownsHtmlURL(owner: number, url: string): boolean;
  microphoneAllowed(owner: number): boolean;
  microphoneEnumerationAllowed(owner: number): boolean;
}

/** One file of the interface, never one outside its folder. */
async function applicationFile(
  request: Request,
  { rendererRoot, development }: ApplicationSessionPorts,
): Promise<Response> {
  const url = new URL(request.url);
  let relative: string;
  try {
    relative = decodeURIComponent(url.pathname);
  } catch {
    return new Response(null, { status: 400 });
  }
  const file = path.resolve(rendererRoot, '.' + relative);
  if (url.hostname !== 'app' || !file.startsWith(rendererRoot + path.sep))
    return new Response(null, { status: 403 });
  try {
    // The policy travels with the document itself, independent of webRequest hooks.
    return new Response(await readFile(file), {
      headers: {
        'Content-Type': lookup(file) || 'application/octet-stream',
        'Content-Security-Policy': applicationCSP(url.pathname, development),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new Response('Application asset is unavailable.', { status: 404 });
  }
}

/** Set before the first window: a page must never load without them. */
export function prepareApplicationSession(ports: ApplicationSessionPorts): void {
  const { trusted, development } = ports;
  protocol.handle('viewer-resource', (request) => ports.resource(request));
  protocol.handle('viewer-html', (request) => ports.html(request));
  protocol.handle('viewer-app', (request) => applicationFile(request, ports));
  const pages = session.defaultSession;
  pages.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(
      speechMediaAllowed({
        permission,
        mainFrame: details.isMainFrame,
        trusted: trusted(details.requestingUrl),
        active: ports.microphoneAllowed(contents.id),
        media: 'mediaTypes' in details ? (details.mediaTypes ?? []) : [],
      }),
    ),
  );
  pages.setPermissionCheckHandler((contents, permission, _origin, details) =>
    speechMediaCheckAllowed({
      permission,
      mainFrame: details.isMainFrame,
      trusted: !!details.requestingUrl && trusted(details.requestingUrl),
      active: !!contents && ports.microphoneAllowed(contents.id),
      settingsEnumeration: !!contents && ports.microphoneEnumerationAllowed(contents.id),
      media: details.mediaType ? [details.mediaType] : [],
    }),
  );
  pages.webRequest.onHeadersReceived((details, callback) =>
    callback({
      responseHeaders: trusted(details.url)
        ? {
            ...details.responseHeaders,
            'Content-Security-Policy': [applicationCSP(new URL(details.url).pathname, development)],
          }
        : details.responseHeaders,
    }),
  );
  pages.webRequest.onBeforeRequest((details, callback) => {
    const owner = details.webContentsId ?? details.webContents?.id;
    const allowed = rendererRequestAllowed(
      {
        url: details.url,
        frameURLs: frameLocationURLs(details.frame),
        resourceType: details.resourceType,
        initiatorOrigin: details.initiatorOrigin,
        referrer: details.referrer,
      },
      {
        development,
        trustedDocument: trusted,
        ownsHtmlURL: (url) => owner !== undefined && ports.ownsHtmlURL(owner, url),
      },
    );
    callback({ cancel: !allowed });
  });
}

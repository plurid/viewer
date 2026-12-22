import { tr } from '@/domain/language/text';
import { z } from 'zod';
import { plural } from '@/domain/plural';
import { remoteLimits } from './limits';

/**
 * WebDAV mounts (ADR 0023, package 13). Connect to Server hands an https:// address to macOS
 * NetFS, which asks for the name and password in the system's own window and keeps them in the
 * Keychain. Once mounted, the folder is a volume of this Mac like any other, and Viewer keeps
 * nothing of it: no endpoint, no password, no mount to make again at launch.
 */

/** An address NetFS may mount: `url` is https with a host and a folder, `host` names it. */
export interface WebDAVAddress {
  url: string;
  host: string;
}

/** Why a WebDAV address was not mounted. */
export type WebDAVFailure =
  | 'not-found'
  | 'unreachable'
  | 'certificate'
  | 'canceled'
  | 'refused'
  | 'timed-out'
  | 'mounted-elsewhere'
  | 'helper-missing'
  | 'helper-failed'
  | 'failed';

/** What a person's window asks: to `mount` an address, or to `cancel` its own mount in progress. */
export const webdavMountRequest = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('mount'),
      address: z.string().min(1).max(remoteLimits.webdavAddressCharacters),
    })
    .strict(),
  z.object({ type: z.literal('cancel') }).strict(),
]);
export type WebDAVMountRequest = z.infer<typeof webdavMountRequest>;

/** Where the volume is, and whether it was mounted already, in which case it was only found. */
export interface WebDAVMountReply {
  path: string;
  already: boolean;
}

/** Said of an http:// address, which Viewer never mounts. */
export const webdavInsecureMessage =
  'Viewer mounts WebDAV servers only over https://. Over http://, your password and your files would cross the network unencrypted.';

const passwordMessage =
  'Viewer does not keep passwords in addresses. Enter the address without it; macOS asks for the password.';
const userMessage =
  'Enter the address without a user name. macOS asks for the name and password when it connects.';
const exampleMessage =
  'Enter a WebDAV address that starts with https://, such as https://files.example.com/team.';

const invisible = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
/** The longest name DNS has. */
const hostCharacters = 253;

const refusal = (message: string, code = 'VIEWER_WEBDAV_INVALID_ADDRESS') =>
  Object.assign(new Error(message), { code });

/**
 * A typed WebDAV address as NetFS gets it, or a plain sentence saying why not. Only `https://` (or
 * `davs://`, its other name) is mounted; a user name or password inside the address, a query, a
 * fragment and control or invisible characters are refused, and URL escapes must be UTF-8.
 */
export function webdavAddress(input: string): WebDAVAddress {
  if (input.length > remoteLimits.webdavAddressCharacters)
    throw refusal('The server address is too long.');
  const text = input.trim();
  if (invisible.test(text))
    throw refusal('Enter the server address without control or invisible characters.');
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/[^/?#]/.exec(text)?.[1];
  const protocol = scheme?.toLowerCase();
  if (protocol === 'http' || protocol === 'webdav')
    throw refusal(webdavInsecureMessage, 'VIEWER_WEBDAV_INSECURE');
  if (!scheme || (protocol !== 'https' && protocol !== 'davs')) throw refusal(exampleMessage);
  const authority = /^[^:]+:\/\/([^/?#]*)/.exec(text)?.[1] ?? '';
  const at = authority.lastIndexOf('@');
  if (at !== -1)
    throw refusal(authority.slice(0, at).includes(':') ? passwordMessage : userMessage);
  if (/[?#]/.test(text)) throw refusal('Enter the folder’s address without a “?” or a “#”.');
  const port = /^(?:\[[^\]]*\]|[^:\]]*):(\d*)$/.exec(authority)?.[1];
  if (port !== undefined && !(Number(port) >= 1 && Number(port) <= 65535))
    throw refusal('Enter a port from 1 to 65535.');
  let url: URL;
  try {
    url = new URL('https' + text.slice(scheme.length));
  } catch {
    throw refusal(exampleMessage);
  }
  const host = url.hostname;
  if (!host || host === '.' || host.includes('..') || host.length > hostCharacters)
    throw refusal('Enter a server name without empty parts, of at most 253 characters.');
  let folder: string;
  try {
    folder = decodeURIComponent(url.pathname);
  } catch {
    throw refusal('Use valid UTF-8 URL escapes in the folder’s path.');
  }
  if (invisible.test(folder))
    throw refusal('Enter the folder’s path without control or invisible characters.');
  if (new TextEncoder().encode(folder).length > remoteLimits.serverPathBytes)
    throw refusal('The folder’s path is too long.');
  return { url: url.href, host: url.host };
}

// NetFS answers with an errno, an OSStatus or one of its own codes (NetFS.h); the server's own
// words never come back, so nothing of them can reach the window.
const statusFailures: ReadonlyMap<number, WebDAVFailure> = new Map<number, WebDAVFailure>([
  // userCanceledErr: Cancel in the system's sign-in window; ECANCELED
  [-128, 'canceled'],
  [89, 'canceled'],
  // EPERM, EACCES, EAUTH, ENEEDAUTH
  [1, 'refused'],
  [13, 'refused'],
  [80, 'refused'],
  [81, 'refused'],
  // the password must change, the account is restricted, no way to sign in is shared, no guests
  [-5045, 'refused'],
  [-5999, 'refused'],
  [-5997, 'refused'],
  [-6004, 'refused'],
  // ENOENT, ENOTDIR, and nothing to mount there; ENODEV is what NetFS answers when the server
  // has no WebDAV folder at the address (spike S4: a 404 from a real server)
  [2, 'not-found'],
  [19, 'not-found'],
  [20, 'not-found'],
  [-5998, 'not-found'],
  [-6003, 'not-found'],
  // EADDRNOTAVAIL, ENETDOWN, ENETUNREACH, ECONNRESET, ENOTCONN, ECONNREFUSED, EHOSTDOWN, EHOSTUNREACH
  [49, 'unreachable'],
  [50, 'unreachable'],
  [51, 'unreachable'],
  [54, 'unreachable'],
  [57, 'unreachable'],
  [61, 'unreachable'],
  [64, 'unreachable'],
  [65, 'unreachable'],
  // ETIMEDOUT
  [60, 'timed-out'],
  // EEXIST: mounted already, where the helper did not find it
  [17, 'mounted-elsewhere'],
  // the Security framework's: not trusted, expired, not valid yet, a host name that does not match
  [-67843, 'certificate'],
  [-67818, 'certificate'],
  [-67819, 'certificate'],
  [-67602, 'certificate'],
]);

/** What a NetFS status means for the person. Spike S4 checks these against a real server. */
export function webdavStatusFailure(status: number): WebDAVFailure {
  const known = statusFailures.get(status);
  if (known) return known;
  // Secure Transport's errSSL codes, and URL loading's secure-connection and certificate codes
  if ((status <= -9800 && status >= -9899) || (status <= -1200 && status >= -1206))
    return 'certificate';
  return 'failed';
}

/** The one sentence a window shows for a mount that did not happen. */
export function webdavFailureMessage(failure: WebDAVFailure, host: string, status = 0): string {
  switch (failure) {
    case 'not-found':
      return tr('{host} has no WebDAV folder at that address. Check the folder’s path.', { host });
    case 'unreachable':
      return tr(
        'Can’t reach {host}. Check the address, and that this Mac is on the server’s network.',
        { host },
      );
    case 'certificate':
      return tr('{host} did not show a certificate this Mac trusts, so nothing was mounted.', {
        host,
      });
    case 'canceled':
      return 'The sign-in was canceled. Nothing was mounted.';
    case 'refused':
      return tr('{host} refused the sign-in. Check the name and password, then connect again.', {
        host,
      });
    case 'timed-out':
      return tr(
        'Connecting to {host} took longer than {count}, so Viewer stopped. Nothing was mounted.',
        { host, count: plural(remoteLimits.webdavMountTimeoutMs / 60_000, 'minute') },
      );
    case 'mounted-elsewhere':
      return tr('{host} is already mounted. Open it from Volumes.', { host });
    case 'helper-missing':
      return 'This copy of Viewer can’t mount WebDAV servers: its mount helper is missing.';
    case 'helper-failed':
      return 'Viewer’s mount helper stopped before it answered. Nothing was mounted.';
    case 'failed':
      return tr('macOS could not mount {host} (error {status}).', { host, status });
  }
}

/** A mount that did not happen, as an error that crosses to the window: its sentence and code. */
export function webdavError(failure: WebDAVFailure, host: string, status?: number) {
  return Object.assign(new Error(webdavFailureMessage(failure, host, status)), {
    code: 'VIEWER_WEBDAV_' + failure.toUpperCase().replaceAll('-', '_'),
  });
}

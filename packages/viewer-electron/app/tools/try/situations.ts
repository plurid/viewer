/**
 * The checks a person makes, each as a prepared app: which numbered checks of
 * docs/development/server-checks.md or everyday-checks.md it covers, how the throwaway server lets the account in, and
 * what is open when the app is handed over. The steps are not written here: they are the page's.
 */
import type { TryServerOptions } from './server';

/**
 * What is open: the sample folder, with no server; the sample folder with the server saved but not connected; the server's folder; the
 * sample folder and the server's side by side; or a window for each, the second showing a folder of
 * this Mac or the server's `releases`.
 */
export type Opening =
  'files' | 'saved' | 'connected' | 'pair' | 'window-of-this-mac' | 'window-of-the-server';

export interface Situation {
  id: string;
  title: string;
  checks: readonly number[];
  /** The throwaway server it needs; the everyday checks need none. */
  server?: TryServerOptions;
  open: Opening;
  /** Moves items of this Mac to its real Trash, as the check asks: only sample files. */
  macTrash?: boolean;
  /** The drag's result is read from the windows and the folders, not asked. */
  watched?: 'copied-to-this-mac' | 'moved-on-the-server';
  /** What the check asks for after the watched drag. Without it, that drag is the whole check. */
  thenDo?: readonly string[];
}

const usual: TryServerOptions = { signIn: 'key', hostKey: 'known' };

export const situations: readonly Situation[] = [
  {
    id: 'everyday-files',
    title: 'Copy, rename, select and find files',
    checks: [
      101, 102, 103, 104, 107, 108, 109, 110, 111, 112, 113, 121, 122, 123, 124, 125, 126, 127, 128,
      129, 130, 131, 132, 133, 134, 135, 137, 138, 139, 140,
    ],
    open: 'files',
  },
  {
    id: 'everyday-trash',
    title: 'Move to the Trash and put back',
    checks: [105, 106, 136],
    open: 'files',
    macTrash: true,
  },
  {
    id: 'everyday-work',
    title: 'Read, edit, change and arrange',
    checks: [114, 115, 116, 117, 118, 119, 120, 141, 142],
    open: 'files',
  },
  {
    id: 'drag-between-windows',
    title: 'Drag a server file into another window’s folder of this Mac',
    checks: [74],
    server: usual,
    open: 'window-of-this-mac',
    watched: 'copied-to-this-mac',
  },
  {
    id: 'drag-between-server-windows',
    title: 'Drag a server file into another window’s folder of the server',
    checks: [75],
    server: usual,
    open: 'window-of-the-server',
    watched: 'moved-on-the-server',
    thenDo: [
      'Two drags are left:',
      '  1. Hold ⌥ and drag another file from the left window onto the right one. It must show in the',
      '     right window and stay in the left one too.',
      '  2. In the right window, click Staging in the sidebar. Without a key, drag a file from the left',
      '     window onto its folder. It must be copied there, and stay in the left window.',
      'Then type p if both did, or f and what you saw.',
    ],
  },
  {
    id: 'clipboard-between-windows',
    title: 'Copy in one window, paste in another',
    checks: [76],
    server: usual,
    open: 'window-of-this-mac',
  },
  {
    id: 'drag-with-a-server',
    title: 'Drag to, from and within a server',
    checks: [70, 71, 72, 73],
    server: usual,
    open: 'pair',
    macTrash: true,
  },
  {
    id: 'clipboard-with-a-server',
    title: 'Copy and paste to and from a server',
    checks: [67, 68],
    server: usual,
    open: 'pair',
    macTrash: true,
  },
  {
    id: 'host-key-new',
    title: 'Trust a new host key',
    checks: [2],
    server: { signIn: 'key', hostKey: 'new' },
    open: 'saved',
  },
  {
    id: 'host-key-changed',
    title: 'A changed host key',
    checks: [6],
    server: { signIn: 'key', hostKey: 'changed' },
    open: 'saved',
  },
  {
    id: 'sign-in-passphrase',
    title: 'Sign in with a key’s passphrase',
    checks: [3],
    server: { signIn: 'passphrase', hostKey: 'known' },
    open: 'saved',
  },
  {
    id: 'sign-in-password',
    title: 'Sign in with a password, in the window that asked',
    checks: [4, 5],
    server: { signIn: 'password', hostKey: 'known' },
    open: 'saved',
  },
  {
    id: 'addresses',
    title: 'Jump hosts, unreachable servers and typed addresses',
    checks: [8, 10, 11],
    server: usual,
    open: 'saved',
  },
  {
    id: 'connection-lost',
    title: 'A dropped connection, Disconnect and Remove Server',
    checks: [7, 47, 49],
    server: usual,
    open: 'connected',
  },
  {
    id: 'server-browsing',
    title: 'Browse and preview',
    checks: [12, 13, 14, 15, 17, 18, 19, 20, 21, 22, 80, 82, 83],
    server: usual,
    open: 'connected',
  },
  {
    id: 'server-copies',
    title: 'Previews that need a copy',
    checks: [77, 78],
    server: usual,
    open: 'connected',
  },
  {
    id: 'server-changes',
    title: 'New folders, rename, duplicate, Trash and Undo',
    checks: [23, 24, 25, 26, 27, 29, 30, 50, 69, 79, 81],
    server: usual,
    open: 'connected',
  },
  {
    id: 'server-searching',
    title: 'Search a server',
    checks: [31, 32, 33, 34, 36],
    server: usual,
    open: 'connected',
  },
  {
    id: 'server-shell',
    title: 'Terminals on a server',
    checks: [37, 38, 39, 40],
    server: usual,
    open: 'connected',
  },
  {
    id: 'server-transfers',
    title: 'Transfers, cancel, taken names and Undo',
    checks: [56, 57, 58, 59, 60, 61, 62, 63, 64, 65],
    server: usual,
    open: 'pair',
    macTrash: true,
  },
];

/** What a watched drag showed in the window it ended in, and what the folders hold after it. */
export interface DragObservation {
  /** The drag's types over the second window; empty until it came there. */
  types: readonly string[];
  dropped: boolean;
  /** The token the drop carried, or an empty text. */
  token: string;
  /** Whether the file is in the folder it was dropped in, and still where it came from. */
  arrived: boolean;
  kept: boolean;
}

export interface Verdict {
  result: 'pass' | 'fail';
  detail: string;
}

const token = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * What a watched drag proved. Undefined while it is still going on; `late` says the wait after the
 * drop is over.
 */
export function dragVerdict(
  watched: NonNullable<Situation['watched']>,
  seen: DragObservation,
  late: boolean,
): Verdict | undefined {
  if (!seen.types.length && !seen.dropped) return undefined;
  const typed =
    seen.types.includes('application/x-viewer-server-items') &&
    seen.types.some((type) => type.startsWith('application/x-viewer-server-from-'));
  if (!typed)
    return {
      result: 'fail',
      detail: `The drag reached the second window without Viewer’s types. It had: ${seen.types.join(', ') || 'none'}.`,
    };
  if (!seen.dropped) return undefined;
  if (!token.test(seen.token))
    return { result: 'fail', detail: 'The drop reached the second window without its token.' };
  const moves = watched === 'moved-on-the-server';
  if (seen.arrived && seen.kept !== moves)
    return {
      result: 'pass',
      detail: moves
        ? 'The types and the token crossed the windows, and the file moved on the server.'
        : 'The types and the token crossed the windows, and the file was copied; the server keeps its own.',
    };
  if (!late) return undefined;
  if (!seen.arrived)
    return { result: 'fail', detail: 'The drop reached the second window, but no file arrived.' };
  return {
    result: 'fail',
    detail: moves
      ? 'The file arrived but was copied: a drag within one server should move it.'
      : 'The file arrived but left the server: a drag to this Mac should copy it.',
  };
}

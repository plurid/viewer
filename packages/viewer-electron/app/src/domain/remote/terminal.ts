import { tr } from '@/domain/language/text';
import { z } from 'zod';
import { RemoteInvalidLocation, remoteBaseName, remoteLocation, remotePath } from './location';

const planeID = z.string().min(1).max(200);

/**
 * What a person's window asks to start a terminal plane's shell on a server with: the plane, and the
 * server folder it starts in. No program, profile or environment: the desktop builds the one ssh
 * command a server terminal runs.
 */
export const remoteTerminalRequest = z
  .object({
    id: planeID,
    workspaceID: planeID,
    rootID: planeID,
    location: remoteLocation,
    cols: z.number().int().min(2).max(1000),
    rows: z.number().int().min(1).max(500),
  })
  .strict();
export type RemoteTerminalRequest = z.infer<typeof remoteTerminalRequest>;

/**
 * The profile a terminal plane on a server names. Such a plane runs no shell profile of this Mac:
 * it runs the login shell of the account on the server (ADR 0023).
 */
export const serverTerminalProfileID = '@viewer-server';

/** The one line a terminal on a server shows when its plane's folder can not be entered. */
export const serverTerminalMissingFolder =
  'Viewer couldn’t open this folder on the server, so the shell starts in your home folder.';

/**
 * Gives the shell a UTF-8 encoding when it would have none: a small server may lack the locale this
 * Mac's ssh names, or be given none, and its shell then shows ș as “M-HM-”. Only the server knows
 * which it has, so it is asked there. `LANG` is set too: one that names a locale the server lacks
 * makes its C library refuse every other setting. An `LC_ALL` of the server's own still wins, and a
 * server without `locale` is left as it is.
 */
const utf8Encoding =
  'case "$(locale charmap 2>/dev/null)" in UTF-8|"") ;; *) for l in C.UTF-8 en_US.UTF-8; do ' +
  'if [ "$(LC_ALL=$l locale charmap 2>/dev/null)" = UTF-8 ]; then ' +
  'export LANG=$l LC_CTYPE=$l; break; fi; done;; esac; ';

/**
 * What `/bin/sh` runs on the server: it turns its first argument back into the folder's path, enters
 * it, or says so in one line and stays in the home folder, then becomes the account's login shell.
 * Command substitution drops trailing newlines, a name's last character among them, so the path is
 * read with an `x` after it, which is then taken off. The path always starts with `/`, so `cd` never
 * reads it as an option, and printf never reads its format as one.
 *
 * It holds no `'`, `\`, `!`, newline or character outside ASCII, so between single quotes it is the
 * same text to bash, zsh, dash, ksh and fish (whose single quotes also give `\\` and `\'` a meaning)
 * and to csh, whichever of them the server starts it with.
 */
export const serverTerminalScript =
  'd=$(printf "${1}x") && d=${d%x} && cd "$d" 2>/dev/null || { cd 2>/dev/null; printf "$2"; }; ' +
  utf8Encoding +
  'exec "${SHELL:-/bin/sh}" -l';

/** Bytes a printf word keeps as themselves: letters, `/`, `.` and `_`. */
function plainByte(byte: number): boolean {
  return (
    (byte >= 0x41 && byte <= 0x5a) ||
    (byte >= 0x61 && byte <= 0x7a) ||
    byte === 0x2f ||
    byte === 0x2e ||
    byte === 0x5f
  );
}

/**
 * `text` as a printf format between single quotes: its UTF-8 bytes, each one that is not a letter,
 * `/`, `.` or `_` written as a three-digit octal escape (`’` is `\342\200\231`). The word then holds
 * only those characters, backslashes and digits, and a backslash is always followed by three digits,
 * so no shell finds a quote, an expansion or a word break in it, fish's `\\` and `\'` included. A
 * digit is escaped too, so none ever follows an escape that a printf could read as a fourth digit,
 * and so is `%`, which printf would read as a conversion.
 */
export function printfWord(text: string): string {
  let word = '';
  for (const byte of new TextEncoder().encode(text)) {
    word += plainByte(byte) ? String.fromCharCode(byte) : '\\' + byte.toString(8).padStart(3, '0');
  }
  return "'" + word + "'";
}

/**
 * The command a terminal on a server asks ssh to run, which sshd hands to the account's login
 * shell as `-c` text: `exec /bin/sh -c '<script>' sh '<folder>' '<line>'`. The login shell sees two
 * plain words and three single-quoted ones; `/bin/sh` decodes the folder with printf and changes to
 * it. Nothing of the folder's name reaches a parser as code.
 */
export function serverTerminalCommand(folder: string): string {
  const path = remotePath.safeParse(folder);
  if (!path.success) {
    throw new RemoteInvalidLocation();
  }
  return [
    'exec /bin/sh -c',
    "'" + serverTerminalScript + "'",
    'sh',
    printfWord(path.data),
    printfWord(serverTerminalMissingFolder + '\n'),
  ].join(' ');
}

/**
 * What a terminal on a server says when its connection ended under it, on Disconnect or a master
 * gone; its plane then offers to connect again.
 */
export function serverTerminalEnded(server: string): string {
  return tr('The connection to {server} ended.', { server });
}

/** A terminal plane's title on a server: the server, then the folder, as a server folder names it. */
export function serverTerminalTitle(server: string, location: string): string {
  const folder = remoteBaseName(location);
  return tr('Terminal on {server} · {folder}', { server, folder });
}

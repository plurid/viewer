import { writeFile } from 'node:fs/promises';
import path from 'node:path';

/** A word for a shell script, quoted so the shell reads it as written. */
export const shellWord = (text: string) => "'" + text.replaceAll("'", "'\\''") + "'";

/**
 * A stand-in for `viewer-webdav-mount` (tools/webdav-mount.swift) as a shell script in `folder`. It
 * keeps what it was given beside itself, `arguments.txt` (how many), `environment.txt` and
 * `request.json` (its standard input), then runs `body`, which answers as the helper does.
 */
export async function fakeWebDAVHelper(folder: string, body: string): Promise<string> {
  const helper = path.join(folder, 'viewer-webdav-mount');
  await writeFile(
    helper,
    [
      '#!/bin/sh',
      'here=$(dirname "$0")',
      'printf \'%s\\n\' "$#" > "$here/arguments.txt"',
      '/usr/bin/env > "$here/environment.txt"',
      'cat > "$here/request.json"',
      body,
      '',
    ].join('\n'),
    { mode: 0o700, flag: 'wx' },
  );
  return helper;
}

/** A helper body that answers `reply`, one line of JSON, for any address. */
export const answers = (reply: unknown) => `printf '%s\\n' ${shellWord(JSON.stringify(reply))}`;

/**
 * A helper body that answers by the address asked for: the first entry whose text the request
 * holds, otherwise `fallback`. No address is mounted and nothing goes out on the network.
 */
export function answersByAddress(entries: [string, unknown][], fallback: unknown): string {
  return [
    'case "$(cat "$here/request.json")" in',
    ...entries.map(([text, reply]) => `  *${shellWord(text)}*) ${answers(reply)} ;;`),
    `  *) ${answers(fallback)} ;;`,
    'esac',
  ].join('\n');
}

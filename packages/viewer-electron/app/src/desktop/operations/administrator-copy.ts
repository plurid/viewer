import { execFile } from 'node:child_process';
import path from 'node:path';
import { tr } from '@/domain/language/text';

/**
 * Copies an item into a folder only an administrator can change, after macOS's own password prompt.
 * It adds one item under a name nothing has: it never replaces, moves or removes one.
 */
export interface AdministratorCopy {
  available(): boolean;
  copy(source: string, destination: string): Promise<void>;
}

/** Said when the person closes the password prompt. */
export class AdministratorDeclined extends Error {
  constructor() {
    super('The administrator password was not given. Nothing was copied.');
  }
}

/**
 * What runs as administrator: tools of macOS under their full paths and nothing of Viewer's, which
 * another program of this account could change. The copy is made in a private folder beside its
 * destination and only then takes its name, so a copy that breaks off never looks finished.
 * `rmdir` removes that folder only when it is empty; what a failed copy left is kept, and named.
 * `$1` source, `$2` the folder, `$3` the name.
 */
export const administratorScript = [
  'set -eu',
  'PATH=/usr/bin:/bin',
  'stage=$(/usr/bin/mktemp -d "$2/.viewer-copy-XXXXXXXX")',
  'taken() { [ -e "$2/$3" ] || [ -L "$2/$3" ]; }',
  'kept() { echo "The unfinished copy was kept in $stage." >&2; exit 1; }',
  '/bin/cp -RPp -- "$1" "$stage/$3" || kept',
  'if taken "$@"; then echo "Another item took this name." >&2; kept; fi',
  '/bin/mv -n -- "$stage/$3" "$2/$3" || kept',
  '/bin/rmdir -- "$stage" || kept',
].join('\n');

/** Every value reaches the shell quoted by AppleScript itself, never as part of the script. */
const appleScript = `on run argv
  set shellCommand to "/bin/sh -c " & quoted form of (item 1 of argv) & " viewer-copy"
  repeat with index from 3 to count of argv
    set shellCommand to shellCommand & " " & quoted form of (item index of argv)
  end repeat
  do shell script shellCommand with prompt (item 2 of argv) with administrator privileges
end run`;

type Run = (file: string, args: string[]) => Promise<void>;
const runTool: Run = (file, args) =>
  new Promise((resolve, reject) => {
    // no time limit: the prompt waits for the person, and a stopped script would leave a part copy
    execFile(file, args, { maxBuffer: 1024 * 1024 }, (error, _output, errors) => {
      if (error) reject(new Error(errors.trim() || error.message));
      else resolve();
    });
  });

/** `osascript` says -128 when a prompt is canceled. */
function explained(error: Error): Error {
  if (/\(-128\)\s*$/.test(error.message)) return new AdministratorDeclined();
  const said = error.message.replace(/^\d+:\d+: execution error: /, '').replace(/ \(-?\d+\)$/, '');
  return new Error(`macOS could not copy the item as administrator: ${said}`);
}

export function macAdministratorCopy(run: Run = runTool): AdministratorCopy {
  return {
    available: () => true,
    copy: async (source, destination) => {
      const folder = path.dirname(destination);
      const name = path.basename(destination);
      const prompt = tr('Viewer wants to copy “{name}” into {folder}.', { name, folder });
      await run('/usr/bin/osascript', [
        '-e',
        appleScript,
        administratorScript,
        prompt,
        source,
        folder,
        name,
      ]).catch((error: Error) => {
        throw explained(error);
      });
    },
  };
}

/** For hidden test runs: offered as in the app, and declined before macOS could ask anything. */
export const declinedAdministratorCopy: AdministratorCopy = {
  available: () => true,
  copy: async () => {
    throw new AdministratorDeclined();
  },
};

export const unavailableAdministratorCopy: AdministratorCopy = {
  available: () => false,
  copy: async () => {
    throw new Error('This build of Viewer can’t copy as administrator.');
  },
};

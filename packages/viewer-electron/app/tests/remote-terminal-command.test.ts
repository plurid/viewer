import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { remoteConnection } from '../src/domain/remote/connections';
import { remoteLimits } from '../src/domain/remote/limits';
import { sshArguments } from '../src/domain/remote/ssh-arguments';
import {
  printfWord,
  serverTerminalCommand,
  serverTerminalMissingFolder,
  serverTerminalScript,
  serverTerminalTitle,
} from '../src/domain/remote/terminal';
import { temporaryRoot, trashTemporary } from '../tools/temporary';

/** Folder names a server may hold, each chosen to break a quoting that misses its case. */
const names = [
  'plain',
  'with space',
  '  leading and trailing  ',
  'tab\there',
  "it's",
  'say "hi"',
  "'",
  '"',
  '$HOME',
  '${PATH}',
  '$(touch PWNED)',
  '`touch PWNED`',
  'a;touch PWNED',
  'a|touch PWNED',
  'a&&touch PWNED',
  'a>PWNED',
  '<a',
  '(a)',
  '{a,b}',
  'line\nbreak',
  'ends in a newline\n',
  '\n',
  '\n\n',
  '\r',
  '-',
  '--',
  '-rf',
  '-L',
  '~',
  '~root',
  '*',
  '?',
  '[ab]',
  '!',
  '!!',
  '#hash',
  '\\',
  'back\\slash',
  "fish \\'; touch PWNED; echo '",
  'fish \\\\',
  '\\n literal',
  '%s%n%d',
  '100%',
  '\\0101',
  '\\101',
  'x',
  'ends in x',
  'café',
  'cafe\u0301',
  'Ελληνικά',
  '📁 folder',
  'right\u202eleft',
  'escape \u001b[31m',
];

const record = remoteConnection.parse({ id: 'server01', name: 'Build', host: 'build-box' });

/** The bytes a printf word stands for, read as POSIX printf reads its format. */
function decoded(word: string): Buffer {
  const inner = word.slice(1, -1);
  const bytes: number[] = [];
  for (let index = 0; index < inner.length; index++) {
    if (inner[index] === '\\') {
      bytes.push(parseInt(inner.slice(index + 1, index + 4), 8));
      index += 3;
    } else bytes.push(inner.charCodeAt(index));
  }
  return Buffer.from(bytes);
}

const command = /^exec \/bin\/sh -c '([^']*)' sh ('[^']*') ('[^']*')$/;

describe('the command a terminal on a server runs', () => {
  it.each(names)('keeps %j to letters, slashes, dots, underscores and octal escapes', (name) => {
    const folder = '/srv/' + name;
    const parsed = command.exec(serverTerminalCommand(folder));
    expect(parsed).not.toBeNull();
    expect(parsed![1]).toBe(serverTerminalScript);
    for (const word of [parsed![2]!, parsed![3]!]) {
      expect(word).toMatch(/^'(?:[A-Za-z/._]|\\[0-7]{3})*'$/);
    }
    expect(decoded(parsed![2]!)).toEqual(Buffer.from(folder, 'utf8'));
    expect(decoded(parsed![3]!).toString('utf8')).toBe(serverTerminalMissingFolder + '\n');
  });

  it('writes every byte that is not a letter, a slash, a dot or an underscore as three octal digits', () => {
    for (let byte = 1; byte < 128; byte++) {
      const text = String.fromCharCode(byte);
      const word = printfWord(text);
      expect(decoded(word)).toEqual(Buffer.from(text));
      if (!/[A-Za-z/._]/.test(text)) expect(word).toBe(`'\\${byte.toString(8).padStart(3, '0')}'`);
    }
    // a digit after an escape is escaped too, so no printf reads it as a fourth digit
    expect(printfWord('A1')).toBe("'A\\061'");
  });

  it('holds a script with nothing a login shell reads inside single quotes', () => {
    expect(serverTerminalScript).toMatch(/^[\x20-\x7e]+$/);
    expect(serverTerminalScript).not.toMatch(/['\\!]/);
  });

  it('refuses what is not a normalized server path before building anything', () => {
    for (const folder of ['', 'srv', '/srv/../etc', '/srv/./a', '/a\0b', '/' + 'a'.repeat(5000)]) {
      expect(() => serverTerminalCommand(folder), JSON.stringify(folder)).toThrow(
        'Use a valid Viewer server location.',
      );
    }
  });

  it('fits the longest server path a location may name', () => {
    const name = 'é'.repeat(remoteLimits.serverNameBytes / 2);
    const folder = '/' + Array.from({ length: 3 }, () => name).join('/');
    expect(decoded(command.exec(serverTerminalCommand(folder))![2]!)).toEqual(Buffer.from(folder));
  });

  it('names the server, then the folder, in its plane’s title', () => {
    expect(serverTerminalTitle('Build', 'viewer-sftp://server01/srv/site')).toBe(
      'Terminal on Build · site',
    );
    expect(serverTerminalTitle('Build', 'viewer-sftp://server01/')).toBe('Terminal on Build · /');
  });
});

describe('the ssh a terminal on a server runs', () => {
  const controlPath = '/tmp/viewer-test/c1';
  const remote = serverTerminalCommand('/srv/site');

  it('goes through the master with a terminal, and nothing that could sign in', () => {
    const { executable, args } = sshArguments(
      remoteConnection.parse({ ...record, user: 'al', port: 2222, jump: ['hop'] }),
      { kind: 'terminal', controlPath, command: remote },
    );
    expect(executable).toBe('/usr/bin/ssh');
    expect(args).toEqual([
      '-S',
      controlPath,
      '-o',
      'ControlMaster=no',
      '-o',
      'ConnectTimeout=15',
      '-o',
      'ServerAliveInterval=15',
      '-o',
      'ServerAliveCountMax=3',
      '-o',
      'BatchMode=yes',
      '-o',
      'ClearAllForwardings=yes',
      '-o',
      'ForwardAgent=no',
      '-o',
      'ForwardX11=no',
      '-o',
      'PermitLocalCommand=no',
      '-t',
      '-o',
      'LogLevel=ERROR',
      '-o',
      'ProxyCommand=/usr/bin/false',
      '-o',
      'EscapeChar=none',
      '--',
      'build-box',
      remote,
    ]);
  });

  it('refuses a command anywhere but a terminal, and a terminal without one', () => {
    expect(() => sshArguments(record, { kind: 'terminal', controlPath })).toThrow();
    expect(() => sshArguments(record, { kind: 'sftp', controlPath, command: remote })).toThrow();
    expect(() =>
      sshArguments(record, { kind: 'terminal', controlPath, command: 'a\0b' }),
    ).toThrow();
    expect(() =>
      sshArguments(record, { kind: 'terminal', controlPath, command: remote, interactive: true }),
    ).toThrow();
  });

  it.runIf(process.platform === 'darwin')('reads as the system OpenSSH means it', () => {
    const { args } = sshArguments(record, { kind: 'terminal', controlPath, command: remote });
    // `ssh -G` prints the configuration it would use and exits: no network, no ~/.ssh with -F
    const output = execFileSync('/usr/bin/ssh', ['-G', '-F', '/dev/null', ...args], {
      encoding: 'utf8',
      env: { PATH: '/usr/bin:/bin' },
    });
    const value = (key: string) =>
      output
        .split('\n')
        .find((line) => line.startsWith(key + ' '))
        ?.slice(key.length + 1);
    expect(value('requesttty')).toBe('true');
    expect(value('controlmaster')).toBe('false');
    expect(value('controlpath')).toBe(controlPath);
    expect(value('batchmode')).toBe('yes');
    expect(value('proxycommand')).toBe('/usr/bin/false');
    expect(value('escapechar')).toBe('none');
    expect(value('forwardagent')).toBe('no');
    expect(value('forwardx11')).toBe('no');
    expect(value('clearallforwardings')).toBe('yes');
    expect(value('permitlocalcommand')).toBe('no');
    expect(value('proxyjump')).toBeUndefined();
    expect(value('sendenv')).toBeUndefined();
  });
});

/**
 * The command as each login shell runs it: sshd hands it to the account's shell as `-c` text. A
 * stand-in login shell (`SHELL`) writes the folder it started in, so the test sees where the
 * person's shell would be, and a `PWNED` file anywhere means part of a name ran as a command.
 */
const shells = [
  '/bin/bash',
  '/bin/zsh',
  '/bin/dash',
  '/bin/ksh',
  '/bin/sh',
  '/bin/tcsh',
  '/bin/csh',
  // fish is not part of macOS: it is checked where it is installed
  '/opt/homebrew/bin/fish',
  '/usr/local/bin/fish',
  '/usr/bin/fish',
];

// APFS takes two spellings of one accented name for the same folder: one of them is made here
const folders = names.filter((name) => name === name.normalize('NFC'));

describe('the command through real login shells', () => {
  let root: string;
  let home: string;
  let probe: string;
  let out: string;
  beforeAll(async () => {
    root = await realpath(await temporaryRoot('viewer-terminal-quoting-'));
    home = path.join(root, 'home');
    await mkdir(home);
    await mkdir(path.join(root, 'elsewhere'));
    await mkdir(path.join(root, 'folders'));
    out = path.join(root, 'started-in');
    probe = path.join(root, 'login-shell');
    await writeFile(probe, '#!/bin/sh\n/bin/pwd -P > "$PROBE_OUT"\n');
    await chmod(probe, 0o700);
    for (const name of folders) await mkdir(path.join(root, 'folders', name));
    await mkdir(nested());
  });
  afterAll(() => trashTemporary(root));
  // two of the names, one inside the other
  const nested = () => path.join(root, 'folders', '$(touch PWNED)', '`touch PWNED`');

  async function pwned(folder: string): Promise<string[]> {
    const found: string[] = [];
    for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) {
      if (entry.name === 'PWNED') found.push(path.join(entry.parentPath, entry.name));
    }
    return found;
  }

  function run(shell: string, folder: string) {
    const result = spawnSync(shell, ['-c', serverTerminalCommand(folder)], {
      cwd: path.join(root, 'elsewhere'),
      encoding: 'utf8',
      env: { PATH: '/usr/bin:/bin', HOME: home, ZDOTDIR: home, SHELL: probe, PROBE_OUT: out },
      timeout: 10000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    return result;
  }

  async function check(shell: string) {
    for (const name of folders) {
      const folder = path.join(root, 'folders', name);
      const result = run(shell, folder);
      expect(result.stdout, JSON.stringify(name)).toBe('');
      expect(await readFile(out, 'utf8'), JSON.stringify(name)).toBe(
        (await realpath(folder)) + '\n',
      );
    }
    expect(run(shell, nested()).stdout).toBe('');
    expect(await readFile(out, 'utf8')).toBe(nested() + '\n');
    const missing = path.join(root, 'folders', 'gone; touch PWNED');
    const result = run(shell, missing);
    expect(result.stdout).toBe(serverTerminalMissingFolder + '\n');
    expect(await readFile(out, 'utf8')).toBe(home + '\n');
    expect(await pwned(root)).toEqual([]);
  }

  it.each(shells.filter((shell) => existsSync(shell)))(
    'enters each folder and runs no part of its name in %s',
    async (shell) => check(shell),
    60000,
  );
});

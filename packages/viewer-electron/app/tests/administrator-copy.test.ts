import { execFile } from 'node:child_process';
import {
  chmod,
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  realpath,
  symlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OperationJob } from '@/domain/contracts';
import { asAgent } from '@/desktop/operations/actor';
import {
  AdministratorDeclined,
  administratorScript,
  macAdministratorCopy,
  type AdministratorCopy,
} from '@/desktop/operations/administrator-copy';
import { Operations } from '@/desktop/operations/operations';
import { temporaryRoot, trashTemporary } from '@tools/temporary';

const run = promisify(execFile);
/** What stands between the listener and the administrator copy, each at its default. */
const defaults = [
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
] as const;
let root: string;
let source: string;
let locked: string;
beforeEach(async () => {
  root = await realpath(await temporaryRoot('viewer-administrator-'));
  source = path.join(root, 'Sans.ttf');
  locked = path.join(root, 'Locked');
  await writeFile(source, 'font');
  await mkdir(locked);
});
afterEach(async () => {
  await chmod(locked, 0o755);
  await trashTemporary(root);
});

// The script runs here without any special right, in a folder this account may change.
describe.runIf(process.platform === 'darwin')('the script that runs as administrator', () => {
  const script = (from: string, name: string) =>
    run('/bin/sh', ['-c', administratorScript, 'viewer-copy', from, locked, name]);

  it('copies a file, a folder and a link as they are, and leaves no folder of its own', async () => {
    const folder = path.join(root, 'Tools & "more" $HOME');
    await mkdir(folder);
    await writeFile(path.join(folder, 'run'), 'x', { mode: 0o700 });
    await symlink('/nowhere', path.join(root, 'link'));
    await script(source, 'Sans.ttf');
    await script(folder, path.basename(folder));
    await script(path.join(root, 'link'), 'link');
    expect((await readdir(locked)).sort()).toEqual(['Sans.ttf', path.basename(folder), 'link']);
    expect((await lstat(path.join(locked, path.basename(folder), 'run'))).mode & 0o777).toBe(0o700);
    expect(await readlink(path.join(locked, 'link'))).toBe('/nowhere');
    expect(await readFile(source, 'utf8')).toBe('font');
  });

  it('never replaces an item, nor puts one inside a folder of the same name', async () => {
    await writeFile(path.join(locked, 'Sans.ttf'), 'the one in place');
    await expect(script(source, 'Sans.ttf')).rejects.toThrow('Another item took this name');
    expect(await readFile(path.join(locked, 'Sans.ttf'), 'utf8')).toBe('the one in place');
    await mkdir(path.join(locked, 'Folder'));
    await expect(script(source, 'Folder')).rejects.toThrow('was kept in');
    expect(await readdir(path.join(locked, 'Folder'))).toEqual([]);
  });

  it('names the part copy it leaves when it breaks off', async () => {
    await expect(script(path.join(root, 'missing'), 'missing')).rejects.toThrow(
      /unfinished copy was kept in .*\.viewer-copy-/,
    );
  });

  it('runs no tool that removes files with their contents', () => {
    expect(administratorScript).not.toMatch(/\brm\b|-delete|mv (?!-n)|\bditto\b/);
  });
});

describe.runIf(process.platform === 'darwin')('the request to macOS', () => {
  it('hands every name over as text, whatever is in it', async () => {
    const name = `it's "odd" $(touch pwned) \`id\` \\ ; &.txt`;
    const odd = path.join(root, name);
    await writeFile(odd, 'odd');
    const copy = macAdministratorCopy(async (file, args) => {
      expect(file).toBe('/usr/bin/osascript');
      expect(args[1]).toContain('with administrator privileges');
      // the same script without the password prompt
      const plain = args[1]!.replace(/ with prompt .*privileges/, '');
      await run(file, ['-e', plain, ...args.slice(2)], { cwd: root });
    });
    await copy.copy(odd, path.join(locked, name));
    expect(await readdir(locked)).toEqual([name]);
    expect(await readdir(root)).not.toContain('pwned');
  });

  it('tells a canceled prompt from a failure', async () => {
    const fails = (message: string) =>
      macAdministratorCopy(() => Promise.reject(new Error(message))).copy('/a', '/b/c');
    await expect(fails('0:59: execution error: User canceled. (-128)')).rejects.toThrow(
      AdministratorDeclined,
    );
    await expect(fails('0:59: execution error: No space left. (1)')).rejects.toThrow(
      'macOS could not copy the item as administrator: No space left.',
    );
  });
});

describe.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)('a refused copy', () => {
  let operations: Operations;
  const copy = vi.fn<AdministratorCopy['copy']>();
  let available = true;
  beforeEach(() => {
    available = true;
    copy.mockReset().mockImplementation(async (from, to) => {
      await chmod(locked, 0o755);
      await cp(from, to, { errorOnExist: true, force: false });
      await chmod(locked, 0o555);
    });
    operations = new Operations(
      async () => {
        throw new Error('Nothing here goes to the Trash.');
      },
      () => undefined,
      ...defaults,
      { available: () => available, copy },
    );
  });
  afterEach(() => operations.close());
  const settled = async (id: string): Promise<OperationJob> => {
    const job = () => operations.all().find((item) => item.id === id)!;
    await vi.waitFor(() => expect(['completed', 'failed']).toContain(job().status));
    return job();
  };
  const refused = async () => {
    await chmod(locked, 0o555);
    return settled(operations.start({ kind: 'copy', sources: [source], destination: locked }));
  };

  it('says which items an administrator could still copy, and copies them once asked', async () => {
    const job = await refused();
    expect(job).toMatchObject({ status: 'failed', refused: [source] });
    expect(job.errors[0]?.message).toBe('You don’t have permission to add items to this folder.');
    expect(copy).not.toHaveBeenCalled();
    const again = await settled(
      operations.start({ kind: 'admin-copy', sources: job.refused!, destination: locked }),
    );
    expect(again).toMatchObject({ status: 'completed', undoable: false });
    expect(await readdir(locked)).toEqual(['Sans.ttf']);
  });

  it('takes a free name and never asks to replace', async () => {
    await writeFile(path.join(locked, 'Sans.ttf'), 'in place');
    await settled(operations.start({ kind: 'admin-copy', sources: [source], destination: locked }));
    expect((await readdir(locked)).sort()).toEqual(['Sans copy.ttf', 'Sans.ttf']);
    expect(await readFile(path.join(locked, 'Sans.ttf'), 'utf8')).toBe('in place');
  });

  it('is not offered for a move, or where the build has no administrator copy', async () => {
    await chmod(locked, 0o555);
    const move = operations.start({ kind: 'move', sources: [source], destination: locked });
    expect((await settled(move)).refused).toBeUndefined();
    available = false;
    expect((await refused()).refused).toBeUndefined();
  });

  it('does not copy what the person may not read', async () => {
    await chmod(source, 0o000);
    const id = operations.start({ kind: 'admin-copy', sources: [source], destination: locked });
    expect((await settled(id)).status).toBe('failed');
    expect(copy).not.toHaveBeenCalled();
    await chmod(source, 0o644);
  });

  it('is never an agent’s', async () => {
    const request = { kind: 'admin-copy' as const, sources: [source], destination: locked };
    await expect(asAgent(async () => operations.start(request))).rejects.toThrow('Only a person');
    expect(copy).not.toHaveBeenCalled();
  });
});

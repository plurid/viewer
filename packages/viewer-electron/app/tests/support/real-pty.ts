import { constants, existsSync } from 'node:fs';
import { access, copyFile, cp, lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as NativePty from 'node-pty';

const require = createRequire(import.meta.url);

/** The published macOS prebuild can lose its executable bit during installation. Keep
 * the package and any shared package-store inode untouched, including on failure. */
export async function testPtyPath(installed: string, root: string, target: string) {
  const source = path.dirname(path.dirname(installed));
  if (['Release', 'Debug'].some((mode) => existsSync(path.join(source, 'build', mode, 'pty.node'))))
    return installed;
  const binaries = path.join('prebuilds', target);
  const helper = path.join(source, binaries, 'spawn-helper');
  if (!existsSync(helper)) return installed;
  const info = await lstat(helper);
  if (!info.isFile() || info.mode & 0o111) return installed;

  const copy = path.join(root, 'node-pty');
  await mkdir(copy);
  await cp(path.dirname(installed), path.join(copy, 'lib'), {
    recursive: true,
    force: false,
    errorOnExist: true,
  });
  const destination = path.join(copy, binaries);
  await mkdir(destination, { recursive: true });
  await copyFile(
    path.join(source, binaries, 'pty.node'),
    path.join(destination, 'pty.node'),
    constants.COPYFILE_EXCL,
  );
  await writeFile(path.join(destination, 'spawn-helper'), await readFile(helper), {
    flag: 'wx',
    mode: 0o700,
  });
  return path.join(copy, 'lib', path.basename(installed));
}

export async function realPty(
  root: string,
): Promise<{ native: typeof NativePty } | { reason: string }> {
  const requested = process.env.VIEWER_TEST_PTY_MODULE;
  try {
    await access('/bin/zsh', constants.X_OK);
    const module =
      requested ||
      (process.platform === 'darwin'
        ? await testPtyPath(require.resolve('node-pty'), root, 'darwin-' + process.arch)
        : 'node-pty');
    const native = require(module) as typeof NativePty;
    const probe = native.spawn('/bin/zsh', ['-f', '-c', 'exit 0'], {
      cwd: root,
      env: { PATH: '/usr/bin:/bin', TERM: 'xterm-256color', ZDOTDIR: root },
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        probe.kill();
        reject(new Error('PTY probe timed out'));
      }, 2000);
      probe.onExit(({ exitCode, signal }) => {
        clearTimeout(timer);
        if (exitCode || signal) reject(new Error('PTY probe exited with an error'));
        else resolve();
      });
    });
    return { native };
  } catch (error) {
    if (requested) throw error;
    return { reason: 'Real zsh is unavailable. ' + String(error) };
  }
}

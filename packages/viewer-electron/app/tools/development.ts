import { copyFile, mkdir, mkdtemp, symlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDirectory } from './package-build';
import { spawnRelease } from './release-environment';

/** Forge clears its project’s .vite on start. Each launch owns a new project with live sources. */
export async function developmentProject(root: string) {
  const out = path.join(root, 'out');
  await buildDirectory(out);
  await mkdir(out, { recursive: true });
  const dir = await mkdtemp(path.join(out, 'development-'));
  for (const name of ['src', 'tools', 'assets'])
    await symlink(path.join(root, name), path.join(dir, name), 'junction');
  for (const name of [
    'package.json',
    'index.html',
    'forge.config.ts',
    'mac-app-store.json',
    'tsconfig.json',
    'vite.main.config.ts',
    'vite.preload.config.ts',
    'vite.renderer.config.ts',
    'vite.services.config.ts',
  ])
    await copyFile(path.join(root, name), path.join(dir, name), constants.COPYFILE_EXCL);
  return dir;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const dir = await developmentProject(root);
  console.log('Development output retained in ' + dir);
  const require = createRequire(import.meta.url);
  const manifest = require.resolve('@electron-forge/cli/package.json');
  const cli = path.resolve(path.dirname(manifest), require(manifest).bin['electron-forge']);
  const child = spawnRelease(process.execPath, [cli, 'start', dir, ...process.argv.slice(2)], {
    // pnpm reads the workspace's node linker in the app, outside the generated project.
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      VIEWER_ELECTRON_HEADERS_CACHE: path.resolve(
        root,
        process.env.VIEWER_ELECTRON_HEADERS_CACHE ?? 'out/native-cache/electron',
      ),
    },
  });
  child.on('exit', (code) => {
    process.exitCode = code ?? 1;
  });
}

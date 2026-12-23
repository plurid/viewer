import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import { keepSourceMaps, sourceMaps, withoutMapComments } from '@tools/source-maps';
import { temporaryRoot } from '@tools/temporary';

describe('the source maps of a packaged build', () => {
  it('are written, and no script names one', async () => {
    const root = await temporaryRoot('viewer-source-maps-');
    await writeFile(path.join(root, 'library.mjs'), 'work();\n//# sourceMappingURL=lost.map\n');
    await writeFile(
      path.join(root, 'entry.js'),
      "export default new URL('./library.mjs', import.meta.url).href;",
    );
    await build({
      configFile: false,
      logLevel: 'error',
      root,
      plugins: [withoutMapComments()],
      build: {
        outDir: 'built',
        assetsInlineLimit: 0,
        sourcemap: sourceMaps('build'),
        rollupOptions: { input: path.join(root, 'entry.js'), preserveEntrySignatures: 'strict' },
      },
    });
    const files = await readdir(path.join(root, 'built/assets'));
    expect(files.filter((file) => file.endsWith('.js.map'))).toHaveLength(1);
    const scripts = files.filter((file) => /\.m?js$/.test(file));
    expect(scripts).toHaveLength(2);
    for (const script of scripts)
      expect(await readFile(path.join(root, 'built/assets', script), 'utf8')).not.toContain(
        'sourceMappingURL',
      );
  });

  it('are named by the scripts of a run from source, for the debugger', () => {
    expect(sourceMaps('serve')).toBe(true);
  });

  it('are kept beside the app under the paths of their scripts', async () => {
    const root = await temporaryRoot('viewer-kept-maps-');
    const output = path.join(root, '.vite');
    const app = path.join(root, 'out');
    await mkdir(path.join(output, 'build'), { recursive: true });
    await mkdir(path.join(output, 'renderer/main_window/assets'), { recursive: true });
    await expect(keepSourceMaps(output, app)).rejects.toThrow('no source maps');
    await writeFile(path.join(output, 'build/main.cjs'), 'code');
    await writeFile(path.join(output, 'build/main.cjs.map'), 'main map');
    await writeFile(path.join(output, 'renderer/main_window/assets/a.js.map'), 'window map');
    expect(await keepSourceMaps(output, app)).toBe(2);
    const kept = path.join(app, 'source-maps');
    expect(await readFile(path.join(kept, 'build/main.cjs.map'), 'utf8')).toBe('main map');
    expect(await readFile(path.join(kept, 'renderer/main_window/assets/a.js.map'), 'utf8')).toBe(
      'window map',
    );
    expect(await readdir(path.join(kept, 'build'))).toEqual(['main.cjs.map']);
  });
});

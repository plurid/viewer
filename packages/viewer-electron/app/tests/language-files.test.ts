import { cp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import type { InlineConfig, Plugin } from 'vite';
import { beforeAll, describe, expect, it } from 'vitest';
import { interfaceLanguages, loadCatalog } from '@/domain/language/languages';
import type { Catalog } from '@/domain/language/text';
import { builtLanguages, sharedLanguages } from '@tools/language-files';
import { temporaryRoot } from '@tools/temporary';
import mainConfig from '../vite.main.config';
import rendererConfig from '../vite.renderer.config';
import servicesConfig from '../vite.services.config';

const app = path.resolve(import.meta.dirname, '..');
const config = (plugin: Plugin, format: 'es' | 'cjs', outDir: string, file: string) =>
  ({
    configFile: false,
    logLevel: 'error',
    root: app,
    plugins: [plugin],
    build: {
      outDir,
      emptyOutDir: false,
      lib: {
        entry: path.join(app, 'src/domain/language/languages.ts'),
        formats: [format],
        fileName: () => file,
      },
    },
  }) satisfies InlineConfig;

let output: string;
beforeAll(async () => {
  output = path.join(await temporaryRoot('viewer-language-files-'), '.vite');
  const windows = path.join(output, 'renderer/main_window');
  const emitting = sharedLanguages({ from: 'renderer', emit: true });
  const reading = sharedLanguages({ from: 'renderer' });
  await build(config(emitting, 'es', windows, 'assets/window.js'));
  await build(config(reading, 'es', windows, 'assets/some.worker.js'));
  await build(
    config(sharedLanguages({ from: 'desktop' }), 'cjs', path.join(output, 'build'), 'main.cjs'),
  );
}, 60_000);

const languages = interfaceLanguages.filter((language) => language !== 'en');

describe('the language files of a build', () => {
  it('are written once, one for each language but English', async () => {
    const files = await builtLanguages(output);
    expect(files).toHaveLength(languages.length);
    for (const file of files)
      expect(path.dirname(file)).toBe(path.join(output, 'renderer/main_window/languages'));
  });

  it('are what the windows, their workers and the desktop load', async () => {
    const romanian = (await loadCatalog('ro'))!;
    for (const script of [
      'renderer/main_window/assets/window.js',
      'renderer/main_window/assets/some.worker.js',
      'build/main.cjs',
    ]) {
      const file = path.join(output, script);
      expect(await readFile(file, 'utf8')).not.toContain(romanian.texts['Cancel']);
      const built = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as {
        loadCatalog(language: string): Promise<Catalog | undefined>;
      };
      expect(await built.loadCatalog('en')).toBeUndefined();
      for (const language of languages)
        expect((await built.loadCatalog(language))?.language).toBe(language);
      expect(await built.loadCatalog('ro')).toEqual(romanian);
    }
  });

  it('stop the packaging when a script names one that is not there', async () => {
    const incomplete = path.join(await temporaryRoot('viewer-language-missing-'), '.vite');
    await cp(output, incomplete, { recursive: true });
    await writeFile(
      path.join(incomplete, 'build/other.cjs'),
      'import(`../renderer/main_window/languages/klingon.mjs`)',
    );
    await expect(builtLanguages(incomplete)).rejects.toThrow('klingon.mjs');
  });
});

it('the packaged builds share the files, and a run from source does not', () => {
  const environment = (command: 'build' | 'serve') =>
    ({ command, mode: 'test' }) as Parameters<typeof mainConfig>[0];
  const names = (plugins: unknown) =>
    ([plugins].flat(3) as { name?: string }[]).map((plugin) => plugin.name);
  const shared = 'viewer-shared-languages';
  expect(names(rendererConfig.plugins)).toContain(shared);
  expect(names(rendererConfig.worker?.plugins?.())).toContain(shared);
  for (const desktop of [mainConfig, servicesConfig]) {
    expect(names(desktop(environment('build')).plugins)).toContain(shared);
    // from source the windows are served, and there are no files to share
    expect(names(desktop(environment('serve')).plugins)).not.toContain(shared);
  }
});

import { access, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { Plugin } from 'vite';

/** Where the renderer build puts the catalogs, inside its own output folder. */
const folder = 'languages';
/** The import a built script holds for a catalog: its own folder's neighbor, or the renderer's. */
const catalogImport = /["'`](\.\.\/(?:renderer\/main_window\/)?languages\/\w+\.mjs)["'`]/g;

/** The catalog `languages.ts` imports as `source` when a language is used, or undefined. */
function catalogName(source: string, importer: string | undefined): string | undefined {
  if (!importer?.replaceAll(path.sep, '/').endsWith('/domain/language/languages.ts')) return;
  const name = /^\.\/(\w+)$/.exec(source)?.[1];
  return name === 'text' ? undefined : name;
}

/**
 * Each interface language is one file of the app, `languages/<name>.mjs` beside the renderer's
 * assets. Windows, their workers and the desktop are built apart, and each build would otherwise
 * hold its own copy. With this plugin a build leaves `import('./german')` in place, pointed at that
 * file as seen `from` the folder its scripts are in.
 *
 * `emit` is for the one build that also writes the files.
 */
export function sharedLanguages({ from, emit }: { from: 'renderer' | 'desktop'; emit?: boolean }) {
  const root = from === 'renderer' ? '..' : '../renderer/main_window';
  return {
    name: 'viewer-shared-languages',
    apply: 'build',
    enforce: 'pre',
    resolveId(source, importer) {
      const name = catalogName(source, importer);
      if (!name) return;
      if (emit)
        this.emitFile({
          type: 'chunk',
          id: path.join(path.dirname(importer!), name + '.ts'),
          fileName: `${folder}/${name}.mjs`,
          preserveSignature: 'strict',
        });
      return { id: `${root}/${folder}/${name}.mjs`, external: 'absolute' };
    },
  } satisfies Plugin;
}

/** The folders of a build whose scripts import catalogs. */
const scriptFolders = ['build', 'renderer/main_window/assets'];

/**
 * The catalog files that the scripts in `output`, the `.vite` folder, import. Fails when one is
 * missing: the builds are made apart, and Viewer would otherwise stop as it starts in that language.
 */
export async function builtLanguages(output: string): Promise<string[]> {
  const files = new Set<string>();
  for (const name of scriptFolders) {
    const scripts = path.join(output, name);
    for (const script of await readdir(scripts)) {
      if (!/\.c?js$/.test(script)) continue;
      const code = await readFile(path.join(scripts, script), 'utf8');
      for (const [, relative] of code.matchAll(catalogImport))
        files.add(path.join(scripts, relative!));
    }
  }
  if (!files.size) throw new Error('The build imports no interface language.');
  for (const file of files)
    await access(file).catch(() => {
      throw new Error(`The build lacks an interface language: ${file}`);
    });
  return [...files].sort();
}

import { cp, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { nodePtyFileUsed, patchedNodePtySource, pdfFileUsed } from './bundle-trim';
import { pdfRuntimeManifests } from './pdf-runtime';

/**
 * Copies the packages that Viewer loads from `node_modules` into the app, without the files it
 * never reads. Vite bundles every other package. PDF.js stays a module of its own because it finds
 * its canvas from where it is, and node-pty is compiled in the copy.
 */
export async function copyPackagedModules(
  buildPath: string,
  platform: string,
  arch: string,
  require = createRequire(import.meta.url),
): Promise<void> {
  const copyModule = (source: string, name: string, used: (relative: string) => boolean) =>
    cp(source, path.join(buildPath, 'node_modules', name), {
      recursive: true,
      filter: (file) => used(path.relative(source, file)),
    });

  for (const manifest of await pdfRuntimeManifests(platform, arch, require)) {
    const { name } = JSON.parse(await readFile(manifest, 'utf8')) as { name: string };
    await copyModule(path.dirname(manifest), name, (relative) =>
      name === 'pdfjs-dist' ? pdfFileUsed(relative) : true,
    );
  }

  const packageFolder = (name: string) => path.dirname(require.resolve(name + '/package.json'));
  await copyModule(packageFolder('node-pty'), 'node-pty', (relative) =>
    nodePtyFileUsed(relative, platform, arch),
  );
  await copyModule(packageFolder('node-addon-api'), 'node-addon-api', () => true);
  const terminalSource = path.join(buildPath, 'node_modules/node-pty/src/unix/pty.cc');
  await writeFile(terminalSource, await patchedNodePtySource(terminalSource));
}

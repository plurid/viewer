import { copyFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { Plugin } from 'vite';

/** Beside Viewer.app in the package folder, so that a build and its maps stay together. */
export const sourceMapsFolder = 'source-maps';
export const isSourceMap = (file: string): boolean => /\.(?:[cm]?js|css)\.map$/.test(file);

/**
 * A packaged script names no map, because the app has none (`leftOutOfApp`): the map is written
 * beside the script and set aside by `keepSourceMaps`. A script run from source names its own.
 */
export const sourceMaps = (command: 'build' | 'serve'): true | 'hidden' =>
  command === 'build' ? 'hidden' : true;

const mapComment = /\n\/\/# sourceMappingURL=(?!data:)\S+\s*$/;

/** A library's script that is copied as it is, such as PDF.js's worker, still names a map that
 * stayed in the package. */
export function withoutMapComments(): Plugin {
  return {
    name: 'viewer-without-map-comments',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type !== 'asset' || !/\.m?js$/.test(file.fileName)) continue;
        const code =
          typeof file.source === 'string' ? file.source : Buffer.from(file.source).toString('utf8');
        if (mapComment.test(code)) file.source = code.replace(mapComment, '\n');
      }
    },
  };
}

/**
 * Copies the maps of `output`, the `.vite` folder, to `source-maps` in the package folder, under
 * the paths their scripts have in the app. Returns how many there are.
 */
export async function keepSourceMaps(output: string, packageFolder: string): Promise<number> {
  const target = path.join(packageFolder, sourceMapsFolder);
  const maps = (await readdir(output, { recursive: true })).filter(isSourceMap);
  if (!maps.length) throw new Error(`The build wrote no source maps: ${output}`);
  for (const map of maps) {
    await mkdir(path.dirname(path.join(target, map)), { recursive: true });
    await copyFile(path.join(output, map), path.join(target, map));
  }
  return maps.length;
}

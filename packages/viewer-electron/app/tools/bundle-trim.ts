/** What the packaged app leaves out of Electron's template and node-pty: files this platform
 * never loads. Nothing is deleted; packaging copies less, or sets a folder aside. */
import { lstat, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isSourceMap } from './source-maps';

/** The bundle declares the languages of Viewer's own text (`src/domain/language/languages.ts`): the
 * main bundle's language folders decide the language of standard menu items. Chromium's locale.pak folders stay,
 * because they also set the locale web content formats dates and numbers with. */
export const keptLanguage = (name: string) =>
  /^(?:en(?:_GB)?|ar|de|es|fr|hi|it|ja|nb|ro|uk|zh_CN)(?:_(?:FEMININE|MASCULINE|NEUTER))?\.lproj$/.test(
    name,
  );

/** Whether the packager leaves `file` out of the app: everything in the app folder except Vite's
 * output, and of that the source maps, which `keepSourceMaps` puts beside the app instead. `file` is
 * a path inside that folder and starts with "/"; the empty path is the folder itself. Electron Forge's Vite plugin keeps every path that starts with "/.vite", which also packs
 * a neighbour such as ".vitest", so Viewer names the one folder exactly. */
export const leftOutOfApp = (file: string): boolean =>
  isSourceMap(file) || (file !== '' && file !== '/.vite' && !file.startsWith('/.vite/'));

/** Electron's generic purpose strings for what Viewer never asks for. Every session refuses
 * camera and screen-audio capture (main.ts, browser planes, the Office renderer), so macOS never
 * shows them. Bluetooth keeps a Viewer string: a web page can make Chromium start Bluetooth. */
export const unusedPurposeStrings = ['NSCameraUsageDescription', 'NSAudioCaptureUsageDescription'];

/** Whether a node-pty file is loaded on this platform: its own prebuild, never another's, and
 * the Windows ConPTY and winpty files on Windows only. `relative` is inside the package. */
export function nodePtyFileUsed(relative: string, platform: string, arch: string): boolean {
  const [top, name] = relative.split(path.sep);
  const runtime = platform === 'mas' ? 'darwin' : platform;
  if (top === 'prebuilds' && name) return name === `${runtime}-${arch}`;
  if ((top === 'third_party' && name === 'conpty') || (top === 'deps' && name === 'winpty'))
    return runtime === 'win32';
  return true;
}

/** What the desktop reads of PDF.js in the packaged app: the module that `desktop/previews/formats.ts`
 * imports, and the character maps and fonts it gives that module. PDF.js's worker is bundled with
 * Viewer's own, and the windows have their own copy of all this from Vite. */
const pdfFiles = ['package.json', 'LICENSE', 'legacy/build/pdf.mjs', 'cmaps', 'standard_fonts'];

/** Whether a file of `pdfjs-dist`, or a folder that leads to one, is read in the packaged app. */
export function pdfFileUsed(relative: string): boolean {
  const file = relative.split(path.sep).join('/');
  return (
    file === '' ||
    pdfFiles.some(
      (used) => used === file || used.startsWith(file + '/') || file.startsWith(used + '/'),
    )
  );
}

/** Both PTY endpoints share termios and window size. The Store sandbox permits these ioctls
 * on the owned master. Only the packaged source gets the replacements. */
export async function patchedNodePtySource(file: string): Promise<string> {
  let code = await readFile(file, 'utf8');
  for (const [before, after] of [
    ['tcsetattr(slave, TCSANOW, termp)', 'tcsetattr(*master, TCSANOW, termp)'],
    ['ioctl(slave, TIOCSWINSZ, winp)', 'ioctl(*master, TIOCSWINSZ, winp)'],
  ] as const) {
    if (!code.includes(before))
      throw new Error('Review the node-pty sandbox compatibility patch after updating node-pty.');
    code = code.replace(before, after);
  }
  return code;
}

/** An XML property list without the given keys and their string values. */
export function withoutPlistStrings(text: string, keys: readonly string[]): string {
  return keys.reduce(
    (plist, key) =>
      plist.replace(new RegExp(`\\s*<key>${key}</key>\\s*<string>[^<]*</string>`), ''),
    text,
  );
}

/**
 * Trims the extracted Electron template before the packager builds Viewer.app from it. Other
 * languages move to a folder beside the template in the packager's own temporary workspace,
 * which the packager clears when it next runs.
 */
export async function trimElectronTemplate(template: string): Promise<string[]> {
  const contents = path.join(template, 'Electron.app', 'Contents');
  const plist = path.join(contents, 'Info.plist');
  await writeFile(plist, withoutPlistStrings(await readFile(plist, 'utf8'), unusedPurposeStrings));
  const aside = template + '-other-languages';
  const moved: string[] = [];
  const folder = path.join(contents, 'Resources');
  for (const name of (await readdir(folder)).sort()) {
    if (!name.endsWith('.lproj') || keptLanguage(name)) continue;
    const source = path.join(folder, name);
    const info = await lstat(source);
    if (!info.isDirectory() || info.isSymbolicLink())
      throw new Error('Expected an ordinary language folder: ' + source);
    const relative = path.relative(template, source);
    await mkdir(path.dirname(path.join(aside, relative)), { recursive: true });
    await rename(source, path.join(aside, relative));
    moved.push(relative);
  }
  return moved;
}

/** Pinned 7-Zip, a separate program for archives. Every source and build folder is kept. */
import { copyFile, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { download, hash, run } from './processors';
import { compatibleMacOSMinimum } from './native-build/macos-target';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = {
  version: '26.06',
  url: 'https://github.com/ip7z/7zip/releases/download/26.06/7z2606-src.tar.xz',
  sha256: 'a4e374c8f864f51df48c2cfd0e1413ec3b2ea030deae852d6a655402ebb61ac4',
};
const archiveName = '7z2606-src.tar.xz';
const makefiles: Record<string, string> = {
  arm64: '../../cmpl_mac_arm64.mak',
  x64: '../../cmpl_mac_x64.mak',
};

interface Manifest {
  source: typeof source;
  minimum: string;
  arch: string;
  files: Record<string, string>;
}

export async function prepareSevenZip(minimum: string, arch = process.arch) {
  const makefile = makefiles[arch];
  if (process.platform !== 'darwin' || !makefile)
    throw new Error('The archive helper requires macOS arm64 or x64.');
  const output = path.join(appRoot, `assets/viewer-7zip-v1-darwin-${arch}`);
  const descriptor = path.join(output, 'manifest.json');
  const existing = (await readFile(descriptor, 'utf8')
    .then(JSON.parse)
    .catch(() => undefined)) as Manifest | undefined;
  if (existing) {
    if (
      !compatibleMacOSMinimum(existing.minimum, minimum) ||
      existing.arch !== arch ||
      JSON.stringify(existing.source) !== JSON.stringify(source)
    )
      throw new Error(
        'The existing archive helper differs from the requested build. It was preserved.',
      );
    for (const [file, digest] of Object.entries(existing.files))
      if (hash(await readFile(path.join(output, file)), 'sha256', 'hex') !== digest)
        throw new Error(`Archive helper resource changed: ${file}`);
    return;
  }
  const cache = path.join(appRoot, 'out/processor-sources');
  await mkdir(cache, { recursive: true });
  const archive = path.join(cache, archiveName);
  await download(archive, source.url, source.sha256, 'sha256');
  const build = await mkdtemp(path.join(cache, '7zip-build-'));
  const log = path.join(build, 'build.log');
  console.log('Preparing archive helper. Retained build:', build);
  await run('/usr/bin/tar', ['-xJf', archive, '-C', build], build, log);
  const directory = path.join(build, 'CPP/7zip/Bundles/Alone2');
  const target = arch === 'x64' ? 'x86_64' : 'arm64';
  // the makefile's default target only compiles and links: it removes nothing
  const flags = `MY_ARCH=-arch ${target} -mmacosx-version-min=${minimum}`;
  await run('/usr/bin/make', ['-j4', '-f', makefile, flags], directory, log);
  await mkdir(output, { recursive: true });
  const helper = path.join(output, 'viewer-7zip');
  await copyFile(path.join(directory, `b/m_${arch}/7zz`), helper, 1);
  await run('/usr/bin/codesign', ['--force', '--sign', '-', helper], build, log);
  for (const file of ['License.txt', 'unRarLicense.txt', 'copying.txt'])
    await copyFile(path.join(build, 'DOC', file), path.join(output, file), 1);
  await copyFile(archive, path.join(output, archiveName), 1);
  await writeFile(
    path.join(output, 'build.txt'),
    `7-Zip ${source.version}, unmodified\n${source.url}\nSHA256 ${source.sha256}\n` +
      `In CPP/7zip/Bundles/Alone2: make -j4 -f ${makefile} "${flags}"\n` +
      'The program 7zz is renamed viewer-7zip and runs as its own process.\n',
    { flag: 'wx' },
  );
  const files: Record<string, string> = {};
  for (const file of await readdir(output))
    files[file] = hash(await readFile(path.join(output, file)), 'sha256', 'hex');
  const manifest: Manifest = { source, minimum, arch, files };
  await writeFile(descriptor, JSON.stringify(manifest, null, 2), { flag: 'wx' });
}

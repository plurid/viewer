import { createHash } from 'node:crypto';
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isPackedOfficeFile,
  officeRuntimeFiles,
  officeRuntimeName,
  officeEngineFiles,
  officeEngineName,
  officeStoredName,
} from '@/desktop/previews/office-runtime-manifest';
import type { OfficeAssetPin } from '@/desktop/previews/office-runtime-manifest';
import { verifyOfficeRuntime, verifyOfficeEngine } from '@/desktop/previews/office-assets';
import {
  officeFontCache,
  officeFonts,
  officeFontConfiguration,
} from '@/desktop/previews/office-font-manifest';
import { officeFontMetadata, packOfficeAsset } from './office-font-package';
import { hashFile } from './qualification/source';
export { verifyOfficeRuntime } from '@/desktop/previews/office-assets';

/** Build time only. Nothing is fetched by the installed application. Existing
 * outputs are verified, never replaced or removed, including partial downloads. */
async function prepareOfficeEngine(appRoot: string): Promise<string> {
  const directory = path.join(appRoot, 'assets', officeEngineName);
  await assetDirectory(directory);
  for (const [name, size, digest] of officeEngineFiles) {
    const file = path.join(directory, name);
    const present = await lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    if (present) continue; // Final verification refuses stale files and links.
    if (name === 'zeta.js' || name === 'zetaHelper.js') {
      const bytes = await readFile(path.join(appRoot, 'assets/vendor/zetajs-1.2.0', name));
      if (bytes.length !== size || createHash('sha256').update(bytes).digest('hex') !== digest)
        throw new Error('Review the vendored ZetaJS bridge checksum.');
      await copyFile(path.join(appRoot, 'assets/vendor/zetajs-1.2.0', name), file, 1);
      continue;
    }
    await downloadPinned(
      file,
      [name, size, digest],
      `https://cdn.zetaoffice.net/zetaoffice_latest/${name}`,
    );
  }
  await verifyOfficeEngine(directory);
  return directory;
}

async function assetDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink())
    throw new Error('Invalid Office asset folder. Preserve it for inspection.');
}

async function downloadPinned(file: string, pin: OfficeAssetPin, url: string): Promise<void> {
  const [name, size, digest] = pin;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(180000),
    redirect: 'error',
  });
  if (!response.ok || !response.body) throw new Error(`Office download failed: ${name}`);
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > size) throw new Error(`Office download exceeds the pinned size: ${name}`);
    chunks.push(chunk);
  }
  // fetch decodes Content-Encoding. These pins concern the actual WASM/data,
  // never a compressed HTTP transfer saved under a misleading extension.
  const bytes = Buffer.concat(chunks);
  if (length !== size || createHash('sha256').update(bytes).digest('hex') !== digest)
    throw new Error(`Office download differs from the reviewed build: ${name}`);
  await writeFile(file, bytes, { flag: 'wx' });
}

/** Compose a new, pinned filesystem package. Upstream binaries and existing caches
 * remain unchanged; installing a font into the host operating system is unnecessary. */
export async function prepareOfficeRuntime(appRoot: string): Promise<string> {
  const directory = path.join(appRoot, 'assets', officeRuntimeName);
  const present = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (present) {
    await verifyOfficeRuntime(directory);
    return directory;
  }
  const engine = await prepareOfficeEngine(appRoot);
  const fontDirectory = path.join(appRoot, 'assets', officeFontCache);
  await assetDirectory(fontDirectory);
  for (const font of officeFonts) {
    const file = path.join(fontDirectory, font.name);
    const info = await lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    if (!info) await downloadPinned(file, [font.name, font.bytes, font.sha256], font.url);
    const stored = await lstat(file);
    if (
      !stored.isFile() ||
      stored.isSymbolicLink() ||
      stored.size !== font.bytes ||
      (await hashFile(file)) !== font.sha256
    )
      throw new Error('Bundled Office font differs from its reviewed source: ' + font.name);
  }
  const configuration = Buffer.from(officeFontConfiguration.text);
  const configurationFile = path.join(fontDirectory, officeFontConfiguration.name);
  const configurationInfo = await lstat(configurationFile).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (!configurationInfo) await writeFile(configurationFile, configuration, { flag: 'wx' });
  else if (
    !configurationInfo.isFile() ||
    configurationInfo.isSymbolicLink() ||
    configurationInfo.size !== configuration.length ||
    (await hashFile(configurationFile)) !== createHash('sha256').update(configuration).digest('hex')
  )
    throw new Error('Bundled Office font configuration differs from its reviewed package.');
  const metadata = officeFontMetadata(
    JSON.parse(await readFile(path.join(engine, 'soffice.data.js.metadata'), 'utf8')),
    [
      ...officeFonts,
      { virtualPath: officeFontConfiguration.virtualPath, bytes: configuration.length },
    ],
  );
  const metadataPin = officeRuntimeFiles.find(([name]) => name === 'soffice.data.js.metadata')!;
  if (
    metadata.length !== metadataPin[1] ||
    createHash('sha256').update(metadata).digest('hex') !== metadataPin[2]
  )
    throw new Error('The composed Office font metadata differs from its reviewed package.');
  // Compressing takes a minute or so: a build stopped meanwhile leaves a folder of another name.
  const partial = await mkdtemp(directory + '-partial-');
  const added = [
    ...officeFonts.map((font) => path.join(fontDirectory, font.name)),
    configurationFile,
  ];
  await Promise.all(
    officeRuntimeFiles.map(async ([name]) => {
      const source = path.join(engine, name);
      const file = path.join(partial, officeStoredName(name));
      if (isPackedOfficeFile(name))
        await packOfficeAsset(file, name === 'soffice.data' ? [source, ...added] : [source]);
      else if (name === 'soffice.data.js.metadata') await writeFile(file, metadata, { flag: 'wx' });
      else await copyFile(source, file, 1);
    }),
  );
  await verifyOfficeRuntime(partial);
  // a temporary folder is its maker's alone; the app's resources are for every user of the Mac
  await chmod(partial, 0o755);
  await rename(partial, directory);
  return directory;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await prepareOfficeRuntime(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  console.log('Bundled Office runtime verified.');
}

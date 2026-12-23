import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const name = 'ViewerActions';
export const shortcutsExtension = `${name}.appex`;
export const shortcutsExtensionFolder = (arch: string) => `viewer-actions-v1-darwin-${arch}`;

/** The protocols whose constant values Shortcuts reads from the build, as Xcode lists them. */
const readProtocols = [
  'AppIntent',
  'EntityQuery',
  'AppEntity',
  'TransientEntity',
  'AppEnum',
  'AppShortcutProviding',
  'AppShortcutsProvider',
  'AnyResolverProviding',
  'AppIntentsPackage',
  'DynamicOptionsProvider',
];

export function extensionInfo(version: string, build: string, minimum: string) {
  return {
    CFBundleDevelopmentRegion: 'en',
    CFBundleDisplayName: 'Viewer',
    CFBundleExecutable: name,
    CFBundleIdentifier: 'com.plurid.viewer.actions',
    CFBundleInfoDictionaryVersion: '6.0',
    CFBundleName: name,
    CFBundlePackageType: 'XPC!',
    CFBundleShortVersionString: version,
    CFBundleSupportedPlatforms: ['MacOSX'],
    CFBundleVersion: build,
    EXAppExtensionAttributes: { EXExtensionPointIdentifier: 'com.apple.appintents-extension' },
    LSMinimumSystemVersion: minimum,
  };
}

/** Describing the actions takes a tool of the full Xcode; the command-line tools lack it. */
function hasXcode(): boolean {
  try {
    execFileSync('xcrun', ['--find', 'appintentsmetadataprocessor'], { stdio: 'pipe' });
    execFileSync('xcodebuild', ['-version'], { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

/** Builds Viewer's Shortcuts actions, with the description of them that macOS reads. */
export function prepareShortcutsExtension(options: {
  appRoot: string;
  target: string;
  minimum: string;
  arch: string;
  moduleCache: string;
}): void {
  if (!hasXcode()) {
    console.warn('Viewer is built without its Shortcuts actions: they need the full Xcode.');
    return;
  }
  const { appRoot, target, minimum, arch, moduleCache } = options;
  const folder = path.join(appRoot, 'assets', shortcutsExtensionFolder(arch));
  const contents = path.join(folder, shortcutsExtension, 'Contents');
  const resources = path.join(contents, 'Resources');
  const executable = path.join(contents, 'MacOS', name);
  const work = path.join(appRoot, 'out/shortcuts-extension', arch);
  for (const directory of [path.dirname(executable), resources, work])
    mkdirSync(directory, { recursive: true });
  const sources = ['shortcuts-actions.swift', 'shortcuts-results.swift'].map((file) =>
    path.join(appRoot, 'tools', file),
  );
  const constants = path.join(work, 'actions.swiftconstvalues');
  const protocols = path.join(work, 'protocols.json');
  const sourceList = path.join(work, 'sources.txt');
  const constantsList = path.join(work, 'constants.txt');
  writeFileSync(protocols, JSON.stringify(readProtocols));
  writeFileSync(sourceList, sources.join('\n') + '\n');
  writeFileSync(constantsList, constants + '\n');
  const read = (command: string, args: string[]) =>
    execFileSync(command, args, { encoding: 'utf8' }).trim();
  const sdk = read('xcrun', ['--sdk', 'macosx', '--show-sdk-path']);
  execFileSync(
    'xcrun',
    [
      'swiftc',
      '-target',
      target,
      '-sdk',
      sdk,
      '-module-cache-path',
      moduleCache,
      '-O',
      '-wmo',
      '-parse-as-library',
      '-application-extension',
      '-module-name',
      name,
      '-emit-const-values-path',
      constants,
      '-Xfrontend',
      '-const-gather-protocols-file',
      '-Xfrontend',
      protocols,
      ...sources,
      '-o',
      executable,
    ],
    { stdio: 'inherit' },
  );
  const compiler = read('xcrun', ['--find', 'swiftc']);
  const xcode = /Build version (\S+)/.exec(read('xcodebuild', ['-version']))?.[1];
  if (!xcode) throw new Error('Building the Shortcuts actions needs Xcode.');
  execFileSync(
    'xcrun',
    [
      'appintentsmetadataprocessor',
      '--output',
      resources,
      '--toolchain-dir',
      path.resolve(compiler, '../../..'),
      '--module-name',
      name,
      '--sdk-root',
      sdk,
      '--xcode-version',
      xcode,
      '--platform-family',
      'macOS',
      '--deployment-target',
      minimum,
      '--bundle-identifier',
      'com.plurid.viewer.actions',
      '--target-triple',
      target,
      '--binary-file',
      executable,
      '--source-file-list',
      sourceList,
      '--swift-const-vals-list',
      constantsList,
      '--force',
      '--compile-time-extraction',
      '--deployment-aware-processing',
    ],
    // It logs each step to standard error, and fails with a status of its own.
    { stdio: 'pipe' },
  );
  if (!existsSync(path.join(resources, 'Metadata.appintents/extract.actionsdata')))
    throw new Error('The Shortcuts actions were built without their description.');
}

/** Puts the built extension into Viewer.app, before it is signed. A release must have it. */
export function addShortcutsExtension(
  appRoot: string,
  app: string,
  options: { arch: string; version: string; build: string; minimum: string; release: boolean },
): void {
  const built = path.join(appRoot, 'assets', shortcutsExtensionFolder(options.arch));
  if (!existsSync(path.join(built, shortcutsExtension))) {
    if (options.release)
      throw new Error('A release needs the Shortcuts actions, built with Xcode.');
    return;
  }
  const target = path.join(app, 'Contents/Extensions', shortcutsExtension);
  cpSync(path.join(built, shortcutsExtension), target, { recursive: true });
  const info = path.join(target, 'Contents/Info.plist');
  writeFileSync(
    info,
    JSON.stringify(extensionInfo(options.version, options.build, options.minimum)),
  );
  execFileSync('/usr/bin/plutil', ['-convert', 'xml1', info]);
}

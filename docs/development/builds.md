# Build and run Viewer

The current development setup is macOS with Xcode command-line tools, Node **22.22 or later** and
pnpm **12**. `package.json` records the exact package-manager pin. Native helpers and bundled
processors make the first setup larger than a renderer-only web project.

## Run from source

Clone the repository, enter it and run:

```sh
pnpm install
pnpm start
```

The app builds native helpers and starts Electron. No model credential is needed for ordinary
browsing, previews and local tools. Use the [first-five-minutes guide](../guides/getting-started.md)
once it opens.

Each `pnpm start` keeps its own build in `packages/viewer-electron/app/out/development-<id>`. The
source, tools and assets directories link to the checkout so edits stay live. The build uses a copy
of the manifest and Vite and Forge configuration. Restart after changing those files. Starting from
source leaves the last packaged build and earlier development sessions in place.

## Make a local application

```sh
pnpm check
pnpm lint
pnpm format:check
pnpm test
pnpm make
```

On macOS, the app is under
`packages/viewer-electron/app/out/Viewer-darwin-<architecture>/Viewer.app`. The ZIP is under the
app's `out/make/zip/darwin/<architecture>/` directory. Extract the ZIP and drag Viewer.app to
Applications to use that local build.

Local bundles use ad-hoc signing. They are not automatically notarized or Store packages. See
[platform status](../reference/platforms.md) and [release gates](releases.md).

## What the app holds

The app carries only what it reads:

- **Source maps stay outside.** Each package writes them to `source-maps/` beside Viewer.app, in
  `packages/viewer-electron/app/out/Viewer-<platform>-<architecture>/`, under the paths their
  scripts have in the app. They move to the Trash with that app when the next build starts, so copy
  the folder too when you keep an app. Packaged scripts name no map;
  [releases](releases.md#keep-source-maps-for-report-locations) shows how to read a reported
  location. `pnpm start` still serves maps to the developer tools and debuggers.
- **Each interface language is one file**, `.vite/renderer/main_window/languages/<name>.mjs`. The
  windows, their workers and the desktop import that file when the language is used. The windows'
  build writes the files and packaging stops if a script names a missing one
  (`tools/language-files.ts`). From source, each part loads the TypeScript catalog.
- **`node_modules` holds only what is not bundled**: node-pty, and the part of PDF.js that the
  desktop reads with its canvas. `tools/bundle-trim.ts` names the files. When desktop code starts to
  read another file of such a package, add it there and to `tests/pdf-runtime.test.ts`.

## Preserve earlier outputs

Use one concrete architecture per `pnpm package` or `pnpm make` invocation. On macOS these commands
check the direct signing identity's format, prepare the helpers and licenses, and verify the target
PDF canvas package, node-pty patch inputs and Forge CLI script before moving the prior app `.vite`
and the exact current platform/architecture package directory to the Trash. On Windows and Linux,
packaging requires both destinations to be vacant. Other agent-initiated removals require exact-path
approval. [AGENTS.md](../../AGENTS.md)

Before retrying `pnpm make`, preserve the previous `out/make` and `out/make-results` directories
elsewhere. If you already moved their files, the empty `out/make/zip/darwin/<architecture>`
hierarchy can stay. Use `--targets` with a comma-separated list of configured maker names, installed
maker packages or local maker modules. Before moving either build folder, make checks the output
locations and resolves every requested maker. It skips makers for other platforms, requires at least
one for macOS and checks each applicable maker's host support and required tools. Use
`pnpm direct:release` to notarize and retain the submitted archive.

Run one package, make or Store build at a time in a checkout. Each command keeps a numbered record
in `out/package-runs` and marks it `finished` when it exits. If a build was interrupted, wait for
its helpers and Forge process to exit, then preserve the unfinished numbered directory elsewhere
before retrying.

For a local JS rebuild against a retained macOS seed, use the preserving helper from the app
directory:

```sh
node --import tsx tools/build-preserving.ts <seed-Viewer.app> <new-output-Viewer.app>
```

The destination must be new. Use a single-architecture seed matching `VIEWER_BUILD_ARCH` or, when
unset, the Node process architecture. The helper checks the seed executable before preparing the
speech runtime and copies that runtime into the new bundle. The build subprocess excludes the update
and license signing keys and their file references before loading build dependencies. It retains
intermediates, checks source witnesses and signs the resulting local bundle. It does not qualify
changed native dependencies or a distribution release merely by rebuilding JavaScript.

## Dependencies and native resources

Use the lockfile for installs. `pnpm plurid:check` checks installed Plurid distributions against
registry tarballs. `pnpm plurid:update` prepares a coordinated registry update; `pnpm plurid:sync`
is a local-development overlay that release qualification rejects.

Two TypeScript versions are installed. `pnpm check` compiles with TypeScript 7 (`tsc`, from
`@typescript/native`). TypeScript 7 has no compiler API yet, so the `typescript` package is the
TypeScript 6 shim (`@typescript/typescript6`, command `tsc6`): typescript-eslint, the architecture
test and the hotkey-window native check use it. Editors use the workspace's `typescript`, that is 6,
unless the TypeScript 7 editor extension is enabled. Move to one version when typescript-eslint
supports the TypeScript 7 API.

Build helpers prepare pinned Office, media, PDF, RAW and local speech resources. Speech uses a
checksum-pinned whisper.cpp macOS framework and a small owned C++ helper; model weights download
separately through Speech settings. The helper build retains its compiler intermediates. Signing can
change Mach-O bytes: loose resources require matching hashes, while signed package changes require a
valid strict app seal covering both the runtime and manifest. Assets and third-party notices travel
with the package. Some native processors currently have macOS-only build paths; a shared renderer
build is not Windows/Linux acceptance.

## Mac App Store path

`pnpm mas:preflight`, `pnpm mas:dev` and `pnpm mas:package` use the separate Store configuration.
Before building a Store app, preserve any existing app `.vite` and `out/Viewer-mas-<architecture>`
directories elsewhere. Store packaging requires both destinations to be vacant. Supply valid signing
identities/profiles and follow the diagnostics. The Store file-access layer, entitlements, sandbox
workers and signed-runtime acceptance differ from the direct build. [Release gates](releases.md)
lists the evidence required before distributing either edition.

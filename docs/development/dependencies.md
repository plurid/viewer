# Runtime dependencies

Viewer ships the tools its local previews and exports need. An installed app should not ask the user
to install an Office suite, FFmpeg or a package manager to use those features.

| Feature                       | Owner and source of truth                                                                                                                                                                                                             | Runtime constraints                                                                                                                                                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IFC buildings                 | [IFC worker](../../packages/viewer-electron/app/src/renderer/previews/model/ifc.worker.ts) and [property links](../../packages/viewer-electron/app/src/renderer/previews/model/ifc-properties.ts)                                     | The worker loads bundled single-threaded web-ifc WebAssembly on demand. Retain the matching source link and MPL notice in [license inventory](../../packages/viewer-electron/app/tools/licenses.ts).                                      |
| Scientific arrays and JPEG XL | [Numeric readers](../../packages/viewer-electron/app/src/domain/previews/arrays) and [renderer previews](../../packages/viewer-electron/app/src/renderer/previews)                                                                    | Keep HDF5 and JPEG XL runtime and license data aligned with the workspace lockfile. Check packaged workers offline.                                                                                                                       |
| External window observation   | [Window capture](../../packages/viewer-electron/app/tools/window-observation.h) and [control labels](../../packages/viewer-electron/app/tools/window-controls.h)                                                                      | macOS screen recording and accessibility are separate permissions. Test revocation with disposable windows and synthetic content.                                                                                                         |
| Office print layout           | [Runtime pins](../../packages/viewer-electron/app/src/desktop/previews/office-runtime-manifest.ts), [verification and staging](../../packages/viewer-electron/app/tools/office-runtime.ts)                                            | Bundled WebAssembly in an isolated sandbox; macros, document updates, downloads and external requests disabled.                                                                                                                           |
| PDF preview and extraction    | [PDF.js packaging](../../packages/viewer-electron/app/tools/pdf-runtime.ts) and the workspace lockfile                                                                                                                                | Keep the worker, fonts and native canvas dependencies with the matching package.                                                                                                                                                          |
| Images, audio and video       | [Processor pins and build](../../packages/viewer-electron/app/tools/processors.ts)                                                                                                                                                    | Bundled image libraries and FFmpeg; typed arguments, held source descriptors, output limits and cancellation.                                                                                                                             |
| PDF/JPEG optimization         | [Optimizer pins and build](../../packages/viewer-electron/app/tools/pdf-processors.ts)                                                                                                                                                | Bundled qpdf/jpegtran, resolved beside media processors without rewriting installation parents.                                                                                                                                           |
| Camera RAW                    | [LibRaw build](../../packages/viewer-electron/app/tools/libraw.ts)                                                                                                                                                                    | Verified helper/source hashes and architecture; an older macOS minimum can satisfy a newer app minimum.                                                                                                                                   |
| Archives                      | [7-Zip build](../../packages/viewer-electron/app/tools/seven-zip.ts)                                                                                                                                                                  | An unmodified separate program, given one read-only descriptor and no path when it extracts. Keep its complete source and the unRAR restriction notice beside it.                                                                         |
| Terminals                     | [PTY packaging](../../packages/viewer-electron/app/forge.config.ts), [launch policy](../../packages/viewer-electron/app/src/desktop/terminals/terminal-launch.ts)                                                                     | Electron-compatible native PTY; configured external programs have separate confirmation.                                                                                                                                                  |
| File operations               | [Native file adapter](../../packages/viewer-electron/app/src/desktop/native/macos-files.ts) and desktop operation services                                                                                                            | Captured identity/version, guarded publication, native access and exact removal review.                                                                                                                                                   |
| SSH transport                 | macOS `/usr/bin/ssh`; [fixed arguments](../../packages/viewer-electron/app/src/domain/remote/ssh-arguments.ts)                                                                                                                        | System OpenSSH, direct build; no npm dependency, PATH lookup or launch-time connection.                                                                                                                                                   |
| SSH authentication relay      | [Swift source](../../packages/viewer-electron/app/tools/askpass.swift), [helper build](../../packages/viewer-electron/app/tools/build-helpers.ts) and [native secure sheet](../../packages/viewer-electron/app/tools/remote-prompt.h) | Built and signed like `viewer-ocr`, packaged in the direct build only; Foundation and AppKit only. Answers never enter renderer IPC or persistent storage.                                                                                |
| QR codes and barcodes         | [Swift source](../../packages/viewer-electron/app/tools/barcodes.swift), [helper build](../../packages/viewer-electron/app/tools/build-helpers.ts) and [QR encoder](../../packages/viewer-electron/app/src/domain/barcodes/qr.ts)     | macOS Vision in `viewer-barcodes`, built and signed like `viewer-ocr`; the encoder is Viewer's own TypeScript with no npm dependency, held to reference matrices in its tests.                                                            |
| Shortcuts actions             | [Swift source](../../packages/viewer-electron/app/tools/shortcuts-actions.swift) and [extension build](../../packages/viewer-electron/app/tools/shortcuts-extension.ts)                                                               | macOS App Intents, with no library of its own. The extension is signed with a sandbox and reads only the files it is given. Its build needs the full Xcode; without it, a source build leaves the actions out and a signed release stops. |

## Change a dependency

Update the manifest and lockfile together. Check installed versions and run `pnpm audit` for the
complete graph. `pnpm audit --prod` is a useful additional view, but it omits Electron because the
shipped runtime is declared as a development dependency. An audit of npm packages does not cover
every bundled native library. Review the upstream advisory or release notes and verify the patched
bytes. Retain corresponding sources, licenses and notices for bundled processors.

When a patched version cannot be adopted, record the advisory under `auditConfig.ignoreGhsas` in
[pnpm-workspace.yaml](../../pnpm-workspace.yaml), with the date, the path it reaches Viewer by, why
it cannot be exploited there, and what removes the exception. Only build and lint tools qualify: an
advisory in a package the app ships is fixed, never ignored.

Build-time downloads must match their reviewed hashes. Preserve mismatched caches for inspection.
The media processor cache must match the selected architecture and current FFmpeg and npm package
pins. Both executables and the selected package assets must be present. Every retained file must
match the checksum inventory. The speech build checks the recognizer source hash before it reuses a
cached helper. If a cached speech build has no source hash, preserve it in another folder before
rebuilding. The Office build appends the pinned, unmodified Noto CJK font collection to a new
virtual-filesystem package. Upstream engine files and earlier packages stay intact. The resulting
data and metadata have their own pins; the font source, copyright and SIL Open Font License are
supplied with Viewer. The installed application must use its bundled resources rather than
inheriting tools from a developer's PATH. Follow [AGENTS.md](../../AGENTS.md) before replacing or
removing existing folders.

The Office engine's two large files, `soffice.wasm` and `soffice.data`, ship compressed with
Zstandard (87 MB instead of 307). Viewer serves them to the hidden engine window as they are, with
`Content-Encoding: zstd`, and Chromium decompresses them; nothing is unpacked to disk. The pins are
of the unpacked bytes, which `verifyOfficeRuntime` checks once per launch, so another compressor
version needs no new pin. Composing the package takes about two minutes on the first build and is
reused after that.

After a change, run types, lint, affected regressions and the full tests. Package the app and repeat
the relevant real workflow: a source test cannot establish that its native dependency was bundled or
that the exported file renders correctly.

The renderer applies a narrowly guarded build adaptation (`tools/three-renderer.ts`) for Three.js
texture ownership while keeping the installed package files intact. Separately,
`tests/plurid-camera.test.ts` (`tools/plurid-camera.ts`) reads the installed `@plurid/plurid-react`
bundle directly to verify that its camera-selector cache stays bounded and fails if the selector
shape drifts; review both when upgrading Three.js or Plurid.

`fflate` is pinned to 0.8.3. Version 0.8.4 writes a streamed ZIP whose local and central headers
carry different flags, and the bundled 7-Zip refuses it, so Viewer could not extract its own
archives. `tests/archive-jobs.test.ts` and `tests/seven-zip.test.ts` fail with such a version; run
both before raising the pin.

## Validate the package

Check Office asset hashes, processor versions, dynamic-library linkage and third-party notices in
the actual bundle. Verify source manifests as well as binary version banners. Exercise real
documents, cancellation and source-change recovery. Keep the input hashes and generated results in
retained evidence, with private paths excluded from public reports.

[Testing](testing.md) explains isolated native checks. [Release gates](releases.md) covers native
consent, signing, notarization and operator acceptance separately.

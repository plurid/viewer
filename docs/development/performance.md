# Measure performance

Use a named workload and retain its source, binary, settings, input hashes and raw observations. A
small generated file is a useful regression, not a substitute for large documents, network mounts or
long sessions.

## Measure a release

`tools/performance/release.ts` gives each release the same few numbers: the time to the first paint
and to a usable folder, the script the window loaded by then, the memory of each process after it
settles, processor time over an idle minute, and the app's size. Quit other heavy programs, then run
from the app directory:

```sh
VIEWER_TEST_PRESERVE=1 VIEWER_TEST_NO_REMOVAL=1 \
node --import tsx tools/performance/release.ts "<packaged-Viewer-executable>"
```

It runs hidden on a generated folder of 500 files and takes about four minutes. The result goes to
`out/perf/<time>/release.json`, and the comparison with the last one is printed. A change is called
better or worse only past a margin set for each number (`headlineMetrics` in
`tools/performance/measurements.ts`); those margins are first guesses, to be corrected after two
runs of one build.

- Eight starts share one new profile. The first is reported by itself. The next two are left out,
  because Chromium keeps compiled code only after a few starts; the middle of the last five is the
  usual start.
- Memory and idle time come from a start without `VIEWER_PERF`, whose reports are work of their own.
- Memory adds up what `ps` calls resident, which counts shared pages in every process. Compare it
  with an earlier run, not with Activity Monitor.
- The hidden window counts as visible to its page, so the idle minute includes work a covered window
  would pause.
- A run on a busy Mac is saved and says so. Measure again before you draw a conclusion.

## Startup code

The first window loads only what its first screen shows.

- **A part that opens later is a `lazyComponent`** (`renderer/ui/lazy.ts`). It renders nothing until
  its code arrives, then shows at once: `React.lazy` can hold a part back for 300 ms after its
  fallback appeared.
- **What an ordinary first action needs is fetched while the window is idle**, with
  `preloadWhenIdle`. The window's own late parts are in `renderer/app/late-parts.tsx`. The command
  palette keeps what is typed before its code arrives.
- **Workspace code loads beside the start's own code**, not after it (`renderer.tsx`).
- **Chromium may keep the compiled interface** in the profile (`codeCache` in
  `desktop/windows/application-session.ts`), by a hash of its source, so an update is compiled anew.

Work a window repeats goes through `whileVisible` (`renderer/app/while-visible.ts`): no timer runs
while the window is hidden, and the work catches up at once when it is shown.

`tests/startup-imports.test.ts` fails when a reader, editor or terminal library joins the first
screen.

## Responsiveness

`tests/native/responsiveness.ts` measures a packaged build in a hidden window:

- three cold starts;
- plane clicks;
- 50 arrow-key selections;
- typing in the palette;
- opening and scrolling a 10,000-item folder;
- grid thumbnails;
- a 2,000-file copy;
- camera motion.

Run it from the app directory:

```sh
VIEWER_TEST_PRESERVE=1 VIEWER_TEST_NO_REMOVAL=1 \
VIEWER_TEST_BINARY="<packaged-Viewer-executable>" \
node --import tsx tests/native/responsiveness.ts
```

For each workload it records:

- React commits;
- main-process IPC calls and bytes by method and event type;
- main-thread delay;
- frame intervals and long tasks.

Startup marks come from both processes: `main:*` and `bootstrap:*` from the main process (ready,
services made, settings read, window made, page loaded), `viewer:bootstrap` and `viewer:first-rows`
from the renderer. The scenario sets `VIEWER_PERF=1`, which makes the main process print a
`VIEWER_PERF` JSON report four times a second (`src/desktop/diagnostics/performance.ts`). Without
that variable the meter does nothing.

Results go to `out/perf/<time>/responsiveness.json`. Compare runs of the same scenario on the same
machine, and don't poll the app over IPC during a workload: the polling becomes part of the result.

## Camera

`tests/native/camera-profile.ts <planes>` turns, pans and zooms a hidden workspace of that many
folder planes with wheel events. For each movement it prints the time a wheel step costs and the
functions that took it. Run it as the responsiveness scenario above.

## Reopen and lifetime audit

The mixed-workspace scenario opens 20 views: folders, document/data/model/media previews, browser
guests and ordinary shells. It supports 3–50 close/reopen cycles and streamed heap snapshots. Run
from the app directory against a packaged binary:

```sh
VIEWER_TEST_PRESERVE=1 VIEWER_TEST_NO_REMOVAL=1 \
VIEWER_TEST_BINARY="<packaged-Viewer-executable>" \
VIEWER_MIXED_CYCLES=40 VIEWER_MIXED_HEAPS=1 \
node --import tsx tests/native/mixed-workspaces.ts
```

Inspect post-GC heap, DOM/listeners, detached trees, WebGL retaining paths and owned browser/shell
targets. A passing coarse count can still hide a specific retained context. Compare equivalent
reopened groups after warm-up.

The known model regressions are OrbitControls disconnecting after its original DOM root detached,
and shared lighting-texture listeners retaining old renderers. Each orbit control keeps its original
event root even if the plane leaves the document before React unmounts it. Each renderer owns its
lookup texture. Check for detached stages and canvases at cycles 5, 20 and 40, and verify that Undo
restores all tile IDs in order before resizing. Post-GC heap can still grow modestly, so do not
generalize this into a claim that every cache is stable indefinitely.

## Scheduling and input

Measure a real gesture, confirm it changed the intended state, and count commits, engine emissions,
long tasks and frame gaps together. Menu scrolling should not change the camera. Camera rotation
still has subscriber/commit costs worth tracing.

Routine hidden offscreen windows preserve functional GPU/IPC checks without activating Viewer. Their
frame intervals are renderer scheduling observations, not physical display FPS. Foreground profiling
requires an explicitly requested visible session using the harness's foreground mode.

## Memory

Summed process RSS counts shared pages more than once. Heap snapshots themselves can substantially
increase process memory. Distinguish JavaScript heap, decoded media/geometry, browser guests,
renderer resources and native/GPU allocations. Use retaining paths to assign an object to its actual
owner before changing a cache.

## Index and preview work

`tools/search-benchmark.ts` compares real filesystem traversal and content extraction with common
exclusions enabled and disabled. From the app directory, run:

```sh
VIEWER_TEST_PRESERVE=1 VIEWER_TEST_NO_REMOVAL=1 \
node --expose-gc --import tsx tools/search-benchmark.ts 2000
```

The argument is the file count per generated dependency/cache folder, between 100 and 10,000. The
benchmark retains six such trees and a working-document folder. It alternates traversal order,
checks identical useful matches, verifies zero authorization/extraction inside excluded trees and
measures cancellation, event-loop delay and process memory. Spotlight is disabled; content indexing
uses actual file reads with in-memory SQLite. Treat its timings as local synthetic observations, not
application-wide latency or network-volume guarantees. All fixtures and the result remain.

`tools/index-benchmark.ts` measures synthetic SQLite metadata queries independently of filesystem
crawling and content extraction; run it with `VIEWER_TEST_PRESERVE=1` and
`VIEWER_TEST_NO_REMOVAL=1`, as above, so its temporary folder is kept. Keep those costs separate
from mounted-provider latency and first-open parsing.

`tools/copy-benchmark.ts` copies small files through the operation queue alone and adds up the time
in the journal, file coordination and the Undo record. Run it with `VIEWER_TEST_PRESERVE=1` and
`VIEWER_TEST_NO_REMOVAL=1`; the argument is the file count. On 2026-12-22, 1,000 files took 9.7
seconds with one sync per file and 2.6 with a shared one.

`tests/native/preview-latency.ts` times Quick Preview from the Space key to the first frame with
content, in the page itself, for a small EPUB, DOCX, XLSX, PDF, DjVu, JPEG and Markdown file, and
one file for each later reader: ODT, notebook, calendar, subtitles, JAR, Scala, SQLite and a WMV
that needs a compatibility copy. A preview whose text says it could not open fails the run. It runs
once with the index idle and once while it crawls 30,000 files, and it counts empty preview frames
while the selection moves through Columns. From the app directory, run:

```sh
VIEWER_TEST_PRESERVE=1 VIEWER_TEST_NO_REMOVAL=1 VIEWER_TEST_BINARY=<Viewer executable> \
node --import tsx tests/native/preview-latency.ts
```

Results go to `out/perf/<time>/preview-latency.json`. What keeps it fast:

- **Preview documents are read in their own worker** (`desktop/workers/preview-worker.ts`). In the
  index's worker, a book waited for the index to open and for each step of a crawl.
- **The index counts by root.** It purges excluded rows when the exclusions change, so its status
  needs no per-path filter. On 2.5 million rows that filter took a second per crawl flush. Purges
  run only when the folders, text permission or exclusions changed (`meta` table).
- **Module code loads ahead.** Preview module code loads while the window is idle, and for the
  selected file (`renderer/previews/module-loading.ts`). A module that suspends is held back by
  React until 300 ms after its fallback appeared.
- **The shown preview stays until the next has content** (`renderer/previews/HeldPreview.tsx`), and
  progress appears only after 150 ms.
- **SQLite reads in the preview worker too.** `node:sqlite` is synchronous; in the main process a
  long count would stop every window.
- **An Office engine starts ahead of its document.** Selecting a Word or PowerPoint file, or
  finishing a layout, starts the engine for the next one. It is still destroyed after its one
  document, and closes after a minute unused (`desktop/previews/office-renderer.ts`). Quit closes
  every engine at once and starts none: Electron waits for every window, so a hidden engine started
  during Quit would keep it waiting.

Preview qualification should record cold-to-usable-content time and warm cache read time separately.
A derived-resource read excludes PDF parsing and painting. Large CSV/mesh parsing, image decode,
Office conversion and folder-size scans have separate worker/queue limits; cancellation must release
their work.

## Layout export

The layout PDF writer (`desktop/transforms/layout-pdf.ts`) runs in the main process, as the PDF
tools do. qpdf does the PDF work in its own process, and the writer reads back only the pages a
layout uses. On 2026-10-30, a 2-up of a generated 250 MB scanned-style PDF, all 25 pages, took 7.7
s; the longest main-process pause was 169 ms, measured with `monitorEventLoopDelay`. Move the writer
to a utility process if a source within the limits makes that pause noticeably longer.

Keep raw reports in generated output and publish only the measurements whose method and limitations
are clear. [Testing](testing.md) explains evidence classes.

# Product priorities

Viewer should remain easy for everyday work while gaining depth in the tools people already use.
**Now**, **Next** and **Later** give the working order. The sections after them are longer-term
directions, not a release schedule.

## Current scope and next work

The status below describes the working tree for the direct Mac app. It does not establish a signed
release or cross-platform support. Use [the format reference](../reference/formats.md) for
individual readers and [agent runs](../reference/agent-runs.md) for permissions and limits.

### Available now

- **Everyday files.** Use **Preview Compatibility…** to survey a selection or folder. Open a file to
  confirm its contents. **Help** opens the guides inside the app without a network connection,
  folder views show Finder tags, and an encrypted or split archive says what it cannot show. Recent
  readers cover archive members, Outlook messages and stores, saved web pages, unencrypted Kindle
  books, saved iWork previews, XPS pages, TIFF pages, PSD layers, JPEG XL, animation frames and
  time-linked subtitles and lyrics.
- **Professional inspection.** Find and isolate parts in IFC, STEP and IGES or section a 3D model.
  Explore KiCad, Gerber and Excellon drawings, offline maps, columnar tables, bank and invoice
  records, equations, scores, scientific arrays and reference-only scan slices. See
  [current strengths and limits](formats.md#current-strengths-and-limits).
- **Conversation continuity.** **Where Are We?** groups reports and connected local histories by
  project. **Catch Up…** and **Find Project Conversations…** help prepare reviewed excerpts. Opening
  old work never resumes a provider session.
- **Delegation.** **Delegate Work…** prepares bounded assignments, dependencies, reviewers and
  evidence recipients. **Agent Runs…** shows activity, usage, stopping controls and recovery of
  incomplete assignments. Supported clients include Codex, Claude Code and Antigravity on the direct
  Mac build. The managed workers receive approved evidence. They have no project file, terminal or
  shell access.
- **Notifications.** **Settings → Agents → Notifications** tells you when a Viewer run, a reported
  session or a watched Codex or Claude Code conversation finishes or needs you, and can say it
  aloud. See [notifications](../reference/agent-runs.md#notifications).
- **Visual context.** Use **Select Region…** on a preview, or **Inspect Window…** for a bounded
  external watch. Local review, text recognition and approved sharing have separate controls.
  Reopening a workspace never starts a watch or replays work.

### Next work in order

1. **Qualify the complete workflows.** Check each installed client with an explicitly approved,
   low-cost live turn. Codex completed one from the source on 2026-12-20, and its quota reserve
   stopped another before any brief was sent. With Codex that day, from the source: a Stop two
   seconds into a turn ended the client's program; a second assignment received the first one's
   result; and a close during the second request kept the run as interrupted, after which its
   recovery reused the first answer and sent only the second request again. Claude Code and
   Antigravity cannot read their sign-in inside the restricted client, so each needs a way to be
   handed one before its turn can be checked: the maintainer decides how (Claude Code completed a
   turn with a key in its environment, paid by that key, and at a limit of one cent it stopped
   another after a first request that cost 2.3 cents; Antigravity offers a Gemini API key beside its
   Google sign-in). Still to verify: denied permissions and quota exhaustion with every client, and
   cancellation, dependent handoffs and closing the app mid-run with the clients other than Codex
   and in the packaged build. Exercise real window capture with permission revoked, resized windows
   and a document switch inside the same window. Offline handshakes and simulated answers cannot
   cover these cases. In the packaged build, confirm one notification and one spoken line for a real
   Codex turn and a real Claude Code turn, with notifications denied in macOS and with dictation
   recording. Record evidence with the [testing protocol](../development/testing.md).
2. **Measure everyday coverage.** Freeze a representative, permissioned corpus and frequency weights
   for common viewing tasks. Include large, malformed, encrypted, linked and uncommon variants.
   Repeat opens, check navigation and visually compare against a known-good view. Publish results by
   platform and audience. Treat **99%** as the target until these results exist.
3. **Connect professional tasks to their sources.** Use the priorities below. Keep basic preview
   local, make deeper tools optional and preserve references back to the original selection.
4. **Deepen the coordinator.** Mark what is new since you last looked in **Where Are We?**, and
   report a client that waits for permission in the middle of a turn. Add reusable team presets,
   duplicate-work prevention across projects, more verified client adapters and clear provider
   capability differences. Test a request to continue two projects, split review across providers
   and stop after the batch. A provider losing access must pause affected work. Keep removal
   approval in the desktop service. A saved grant cannot authorize removal, shell execution or
   terminal input.
5. **Connect results across planes.** Start with a comparison that can refresh from changed sources
   and flag stale conclusions without replacing reviewed edits. Then add reusable conversion
   recipes, delivery checks, revision navigation and local evidence search across projects. Keep
   remote reads behind their existing feature gate.

### Professional acceptance cases

| Area                                      | First unfinished task                                                               | What a passing result must show                                                                                                                                     |
| ----------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounting                                | Reconcile a statement against a worksheet and trace saved formulas                  | Match dates, signs and currency explicitly. Keep duplicates and ambiguous entries for review. Point to original rows and cells.                                     |
| Law and document review                   | Compare clauses and verify a redacted export                                        | Link changes to both page locations. Inspect extracted text, images and hidden content in the output. Flag anything unverifiable.                                   |
| Medicine                                  | Review scan privacy before sharing                                                  | Treat metadata and identifiers visible in pixels separately. Preserve the reference-only warning. Never infer anonymization from hidden tags.                       |
| Engineering, architecture and electronics | Compare assembly revisions, coordinate related board layers and preserve units      | Match parts by stable IDs where available, flag unmatched objects and distinguish measured geometry from declared values. Record unsupported binary drill variants. |
| Mathematics, science and geography        | Link expressions, data slices and map objects to reproducible comparisons           | Preserve the expression, axes, units, coordinates and missing values. Flag unsupported definitions or projections.                                                  |
| Creative work and education               | Extract audio, generate and correct a long transcript, and export reviewed captions | Retain timing and edits, disclose untranscribed spans and reopen the output against the source.                                                                     |
| Software and data                         | Inspect manifests, API descriptions and build packages                              | Trace dependencies and inspect contents without launching code or contacting remote services.                                                                       |

## Now

[Review findings](../development/findings.md) tracks remaining defects. Follow the
[packaged review](../development/review.md) when changing a screen and verify the affected workflow
on the target platform.

1. **Keep every push green.** The source checks on GitHub run types, lint, formatting and the whole
   suite; a red run is fixed before anything else.
2. **Use the packaged build.** Each build is run through every
   [review scene](../development/review.md) and its changed screens are looked at before it is
   handed over; what the owner meets in daily use goes to the findings page or is fixed at once.
3. **Run the packaged build on macOS 27.** The checks on GitHub run on macOS 26 and the packaged app
   is used on macOS 15.1; no run on macOS 27 is recorded, and its updates change trackpad and touch
   input.
4. **Qualify what only a real run can.** The hidden-window native scenarios and `electron-smoke`,
   and a signed Mac App Store build with dictation (the Store entitlement and sandboxed helper are
   written and unit-tested, not yet run signed) ([Testing](../development/testing.md),
   [Release gates](../development/releases.md)).

## Next

Ship the first public alpha (`0.1.0-0`, then `0.1.0-N`, never `1.x` for the direct build; see
[Alpha versioning](../adr/0019-alpha-versioning.md)) and close the gaps people meet in their first
days:

1. **Owner steps for release 0.1.0-0.** The offline 30-day trial, key verification and post-trial
   reminder are built and stay off until configured ([The paid build](paid-build.md),
   [License reference](../reference/license.md)). Before shipping 0.1.0-0, the owner writes the
   release notes, generates the license key pair, sets up the payment link and seller details, signs
   and notarizes the direct build, updates the website and settles the source license question
   against paid keys ([Release gates](../development/releases.md)).
2. **Run the checks only a person can run.** Use Viewer as the only file manager for two days, run
   VoiceOver and keyboard-only passes through the main flows, test dictation with a real microphone,
   send one live request to each hosted provider and qualify native acceptance on an Intel Mac
   ([Platform status](../reference/platforms.md),
   [Usability protocol](../development/usability.md)). Anthropic answered its requests from the
   source on 2026-12-20: a proposal and an agent assignment on eight Claude models, and one
   assignment run by the coordinator. The packaged app and the other providers are still due.
3. **Make the laser-job check confirm what it finds.** Verify each requirement from the drawing's
   own text at the place the model points to so grading stops depending on how the model words its
   quote, and reduce false-positive reviews
   ([Answer and grading](../reference/fabrication.md#answer-and-grading)).
4. **Finish everyday media tasks and earn trust.** Add direct one-step audio extraction, long-file
   transcription with reviewed subtitles, a first
   [3D video preview](formats.md#stereoscopic-and-immersive-video), published release measurements
   (startup time, memory and idle energy) and a Homebrew tap beside the disk image
   ([Performance audits](../development/performance.md)).

## Later

Planned features and deferred improvements not yet started:

1. **Remote planes, package 14.** Packages 1 to 13 are built behind `VIEWER_REMOTE=1` in the direct
   build: a person can save a server, browse it in the files plane a folder of this Mac has (List,
   Grid, Columns, Gallery, its selection and its keys), open a file of up to 64 MB, a larger video,
   sound or PDF read in ranges, and a file whose reader needs one on this Mac from a private copy,
   make a folder, rename an item (with Replace through the server's Trash), duplicate items or move
   them to the server's Trash as one job with one Undo, search a folder and its subfolders for
   names, open a terminal on the server in a folder, copy or move items between this Mac and a
   server, between two servers and between the folders of one, by command, by copy and paste or by
   drag, and mount an `https://` WebDAV folder through macOS. A job on a server runs beside the jobs
   of this Mac. The SSH transport, a folder's listing, a file read whole, the server Trash, the
   rename, Replace and the copies with their Undo, a copy and a move each way with theirs, search,
   range reads, thumbnails and a terminal pass against a loopback `sshd`; a WebDAV mount passes
   against a loopback server through NetFS. Five of the six spikes have results
   ([Remote planes spikes](remote-spikes.md)), a drag between two windows among them. Left: the
   checks a person makes at the screen ([Server checks](../development/server-checks.md)), among
   them the other drags with the pointer, and the gate's removal ([Remote planes](remote-planes.md),
   [ADR 0023](../adr/0023-remote-planes-over-system-openssh.md)).
2. **Adopt Plurid's wheel fixes.** `@plurid/plurid-react` 0.0.0-45 reads a mouse wheel on macOS by
   its notches, where 0.0.0-44 pans the space 4 px a notch, and gives a pinch to content marked
   `data-plurid-pinch` while its plane has the wheel. Viewer marks its maps, images, drawings and 3D
   models already. Pin 0.0.0-45 once it is published and run `tests/native/model-zoom.ts`
   ([Runtime dependencies](../development/dependencies.md)).
3. **Erasing external disks.** If it adds enough to Finder's own **Erase Disk…**, **Erase…** for an
   external disk in **Volumes…**, chosen by what the disk is for, with a typed-name confirmation,
   refused for internal and backup disks and never reachable by agents, the CLI or workflows
   ([Disks](disks.md)). **New Disk Image from Folder…** is built in the direct build; its Store
   sandbox check, encrypted images and a run on macOS 26 and 27 remain.
4. **QR codes and barcodes, the rest.** **Show Codes** in an image preview and **New QR Code…** are
   built ([reference](../reference/codes.md)). Remaining: codes in PDF pages and video frames,
   **Read Codes…** over a selection as a table, codes from a CSV table into **Lay Out…**, other
   symbologies to make, and a redacted reader for agents ([QR codes and barcodes](qr-codes.md)).
5. **Live audio and video inputs and translation pipes.** Open microphones, app or system audio and
   cameras as controllable planes with explicit session indicators, never auto-started on restore,
   and pipe them through local `whisper.cpp` or permitted providers into live translation, rolling
   captions, folder recordings, camera QR scanning and OCR-first slide translation
   ([Audio and video inputs](media-inputs.md)). Live captions from the microphone exist as a trial
   behind `VIEWER_LIVE_INPUT=1`, run so far with spoken recordings and not yet with a microphone.
6. **Smaller deferred items.** Rotate an image file in place with Undo
   ([Media reference](../reference/media.md)), rotate PDF pages ([PDF tools](../reference/pdf.md))
   and add [review-sheet scenes](../development/review.md) for the dialogs and commands that still
   lack one.

## Make the existing experience dependable

Continue long-session resource audits, real-file qualification, source-change recovery and complete
workflows. Test native permissions, external disks/providers, window restoration and accessibility
in actual platform builds. Keep UI input, document lifetimes and runtime lifetimes distinct.

The current implementation already includes defined and found workspaces, declared commands,
worktrees/tasks, hunk review, parameterized commands, reported agent sessions, Journal and focused
creative tools. Future planning must start from that
[current capability map](../reference/capabilities.md).

## Deepen everyday tools

Complete the common file-processing tasks: direct video-to-audio extraction, broader audio exports,
long-file transcription, reviewed subtitles, optional speaker labeling, consistent image conversion,
offline [QR and barcode reading and generation](qr-codes.md), searchable-document export and broader
archives. Existing Office-to-PDF, media editing, PDF tools and optimization are foundations to
deepen, not features to rebuild from zero. [File-manager gaps](file-manager-gaps.md) lists the
smaller features people expect from any file manager.

Improve search discovery, large-folder handling, metadata and preview fidelity alongside those
tasks. Treat fonts/layout, codecs, animated/multipage images and domain-specific data loss as
concrete qualification work. Measure completed tasks and correct outputs separately from format
counts.

## Build the file-processing suite

Use one capability catalog and existing operation/workflow owners for conversion, extraction,
assembly, optimization, recognition, comparison, repair and delivery. Start with direct contextual
actions and batch tables; linked planes and a visual sequence builder are deeper ways to use the
same contracts.

The [file workflow specification](actions.md) defines purpose-based delivery profiles, typed
file-to-file connections, loss-aware review, reusable tools and portable packages. High-value
additions are source-linked deliverables that can be refreshed without losing edits, semantic
comparison across formats, and a recipient preview that exposes missing dependencies before export.
More speculative restoration and native adapters follow their own feasibility gates.

## Expand file ecosystems

The [format roadmap](formats.md) tracks current readers, projected scale, the per-discipline matrix,
conversion backlog and optimization contracts. Extend existing inspection tools before adding point
clouds, more interchange formats or deeper creative production features. Proprietary versions and
licensed readers remain explicit investigations.

Preview 3D video properly. Side-by-side and over-under films, Apple spatial video and 180° or 360°
clips should open at their true shape, with a choice of one eye, both or anaglyph, and a look-around
view for the wide formats. The format roadmap's
[stereoscopic and immersive video](formats.md#stereoscopic-and-immersive-video) section gives the
first slice and what the bundled FFmpeg already allows.

The 99% everyday preview and 80% common conversion/optimization goals require a representative task
corpus with fixed denominators. Neither a decoder's presence nor a thumbnail proves semantic
support. Report qualified operating systems and professional disciplines separately.

## Connect work through space

Connect sources, selected regions, transformations, editable results and verification in space.
Examples include a recording beside its timed transcript, a
[live audio or camera input](media-inputs.md) piped into a bilingual translation plane, a drawing
beside a measured CAD part, and a dataset beside an interactive figure. Preserve exact source
selections and reviewed edits when creating quote chats or refreshing derived work. Keep ordinary
focused use available. [Spatial development](spatial-development.md) describes where extra space can
improve comprehension.

## Share a useful result

Prioritize a portable local handoff with chosen outputs, companions, a manifest and checks that
survive reopening without the source workspace. Then explore links to local references, immutable
snapshots and later live content. [Sharing](sharing.md) keeps publishing, access and lifetime
separate from making a local package.

## Investigate physical workflows

Build a Viewer-owned calibrated scan-to-vector/CAD workflow: trace and review a flat scan, export
SVG/DXF, independently remeasure it, then deepen into fitted surfaces and reviewed solids. ScanRuler
is a reference and an optional interoperability candidate, not a required dependency. Distinguish
measured geometry, inferred reconstruction and generated visual assets.

Viewer Workshop connects source documents, models, generated tools and verification around a task.
Bounded robot controls, target checks and comparison are implemented in the optional robotics
plugin, not in the app; the mounting-specific geometry, generated fabrication controls and mock
service handoff need integration or qualification. The
[strategy and implementation audit](workshop.md) records those boundaries.
[Job 1042](fabrication-workflow.md) remains a separate fabrication workflow.

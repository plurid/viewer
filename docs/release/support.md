# Viewer support: publication draft

Prepared October 13, 2026. Publish at a stable support URL after owner review. Contact:
**source@plurid.com**. The initial release targets Apple Silicon Macs running macOS 14 or later;
supported-version acceptance is recorded separately from this proposed support text.

## Getting started

Open a folder, then choose List, Grid, Columns, Gallery or Map. Folder view settings are remembered
by path. Use the workspace menu or Command-K to switch workspace. Command-K also searches commands;
right-click exposes grouped file, folder, view and terminal actions.

Settings → Browsing provides separate starting folders for the first plane in an empty workspace and
later planes. Settings → Configuration opens the commented JSONC configuration and displays
validation or edit conflicts. Settings → Space controls plane toolbar buttons. List column headers
and the View menu control visible fields and widths.

## Trial and license key

Configured direct builds offer a quiet 30-day trial and a pay-once key. Open **Viewer → License
Key…** or **Settings → License** to buy or enter the key. The purchase page states the price. Viewer
checks keys offline. All features keep working after the trial; **Hide** dismisses the reminder
until the next launch.

For a key error, copy the complete original from the purchase and try again. Contact support with
the order reference and the error sentence if it is still refused. Do not post the key publicly. The
Store edition and an unconfigured build have no License page. See the
[license guide](../guides/license.md).

## Folder access

When Viewer cannot read a folder, choose **Allow Folder Access…** (or open Settings → Permissions)
to pick the folder in the native macOS panel. Selecting a parent folder authorizes its descendants
in the App Store edition. Canceling the picker leaves the current folder in place. If macOS still
blocks the folder after you choose it, **Open Privacy Settings…** appears beside **Allow Folder
Access…** with the reason and opens **System Settings → Privacy & Security → Files & Folders** or
**Full Disk Access**. A saved location that was moved, removed or became unavailable may need to be
selected again.

The Volumes dialog can list mounted devices without authorizing browsing their contents. Opening a
volume can still require the folder picker. Eject stops Viewer work for that volume before asking
macOS to eject it. Other applications or the system can prevent ejection; the displayed error is
retained for review.

## File operations

Copy/paste supports files and folders. Option-Command-V requests a move after copying. Drag onto a
folder to transfer into it; Option requests copying and Command requests moving. A same-volume
transfer normally moves; a cross-volume transfer normally copies. Collisions require a choice. Use
Operations to see progress, errors, interrupted work and eligible Undo.

Undo refuses removal when a copied or created output changed after the operation. Viewer keeps
original locations for items it moved to the Trash in a private store (`trash-origins-v1.json`) so
**Put Back** stays available after the 100-job history rolls over; this store does not authorize
general browsing of the Trash. Viewer never deletes a file for good unless you choose **Empty
Trash…** yourself in the Trash window and confirm in the system dialog; agents, workflows, custom
actions and the CLI cannot empty it. Interrupted operations keep recovery details and never replay
changes automatically. Keep any reported partial output until you inspect it.

Archives are created and extracted with [visible limits](../reference/file-operations.md#archives).
Links, special files, unsafe paths and conflicting archive names are rejected. Archive viewing and
archive extraction are separate actions.

## Previews

Space opens Quick Preview for a selected file. A preview can also open in a linked plane or an
independent root plane. The status/footer action opens the file in its associated macOS application.

DXF previews include distance, angle and area tools. STEP/STP and IGES/IGS previews convert geometry
locally; STL, 3MF, GLB/glTF, OBJ, PLY and FBX use their registered loaders. Mesh measurements use
tessellated surfaces, not CAD feature snapping. For formats without declared units, choose the
assumed units before interpreting a measurement. Viewing does not change the source file. Some
formats, complex files, codecs or missing companion files can produce a visible unsupported/error
state.

## Models, commands and agents

Optional model actions need your own provider configuration and may incur provider charges. Settings
→ Models shows the endpoint and permitted data. Explicit approval is required before any file data,
including filenames, is sent. Revoke it there to stop future/active requests; contact the provider
about information already transmitted.

Terminal profiles and custom commands are configured in Settings. External terminal selection can
discover Terminal or iTerm; tmux options can use a chosen session and socket. Local agents use a
private connection token and configured roots; review each requested capability before granting it.
These executables and external apps have their own permissions.

## Dictation

Dictation is optional and is included in both the direct and Mac App Store editions (signed
Store-build dictation qualification is pending). Configure **Local Whisper** or a **Hosted
provider** in **Settings → Speech**. Viewer asks macOS for microphone access only when you start
dictation; once granted, **Settings → Speech** lists connected microphones by name. Local models run
offline on your Mac after a one-time download or checksum-verified import. Hosted speech requires
your own provider key and explicit endpoint/model audio consent (**Allow Recordings…**), which you
can withdraw at any time with **Revoke Audio Access**. See the [speech guide](../guides/speech.md)
and [speech reference](../reference/speech.md).

## Reporting a problem

Choose **Help → Copy Report…**, read the report and choose **Copy** (Return). Escape closes it. Copy
puts the report on the clipboard, which other apps can read and macOS may carry to your other
devices through Universal Clipboard. Paste it into **Help → Report an Issue…** if you choose.

By default, the report contains no personal file names or message text. Both editions include
version/build, edition, trial or licensed status, macOS, display count/scales, language/region and
up to 20 recent failures, newest first. Model, chip and memory are optional. Each failure contains
time, kind and a known error class. An allowed code appears only from a recorded error field.
Recorded Viewer stack locations keep the code path, line and column, with no function names. Outside
stack frames are counted without paths. The Mac App Store default needs no identity or volume
lookup.

**Include message text** is off by default. Excerpts can contain file names, addresses and other
private text. Viewer removes what it can recognize; read them before sharing. Recognized paths are
reduced, bundle code names are retained and the data folder keeps only fixed Viewer folder names.
Failed privacy checks are named and excerpts are omitted. Turning the checkbox off restores the
default report. Viewer sends neither version to its developer and adds no settings, file listings,
clipboard contents, environment variables or license buyer details.

In both editions, message excerpts need local account and Home information, a Home realpath check,
`id` for the full name, `scutil` for computer and host names, and mounted names from `/Volumes`. If
the sandbox refuses a check, the report names it and omits excerpts while keeping the default
failure details. Both views use one log snapshot. Oversized reports end at a whole line and say they
were shortened.

Developers read reported code locations against the
[source maps kept for that exact release](../development/releases.md#keep-source-maps-for-report-locations).
The version, build and edition select the maps; a location in a minified bundle needs its matching
map to identify the source. People reporting a problem do not need to find or include these maps.

Include the Viewer version/build, macOS version, Apple Silicon model, direct/App Store edition,
exact steps and expected result. A small generated example is preferable to a confidential file.
Include the visible error and whether the issue survives Quit/relaunch. Redact private paths,
filenames, API keys and agent tokens. Do not send your entire application data directory or Keychain
credentials.

If a file operation fails, keep the original and any reported partial output until inspected.
Describe the operation, source/destination volume types and collision decision. Never delete
unrelated Trash contents to troubleshoot Viewer.

# File and folder removal

The user requires explicit permission for every agent-initiated file or folder removal. Name the
exact paths, explain what will be moved (including folder contents), and wait for approval. General
task authorization, previous approvals, saved execution grants and hidden confirmation preferences
are not permission for a new removal. Never click or simulate approval of your own removal request
on the user's behalf.

Always use the operating system Trash. Never permanently delete files or folders, empty Trash, run
`rm -rf`/forced deletion, or substitute permanent deletion when Trash fails. Preserve the items and
report the failure. Verify scope, identity and unexpected symlinks before moving approved items. Do
not expand a reviewed selection or recursively remove an unreviewed parent.

This applies to coding agents as well as Viewer agents. Preserve generated test folders and build
artifacts until their removal has been approved; do not run cleanup routines that permanently delete
them, apart from the standing exceptions below. Do not rewrite or delete user changes while doing
unrelated work.

Standing exception (approved 2026-10-23): `pnpm package` and `pnpm make` first run
`tools/trash-previous-build.ts`, which moves the previous build output, exactly
`packages/viewer-electron/app/.vite` and
`packages/viewer-electron/app/out/Viewer-<platform>-<arch>`, to the Trash before rebuilding. It
moves nothing else, refuses links and stops the build if the Trash fails.

Standing exception (approved 2026-10-30): Viewer's external terminal launcher, a
`<random ID>.command` script in its private `terminal-launches` data folder, holds the shell
profile's environment and arguments, so it removes itself with `/bin/rm -- <its own path>` as the
terminal app starts it: no `-r`, no `-f`, and only when it runs as that file, a regular file that is
not a link and is the user's and writable, directly in that folder, which is the user's, not a link
and mode 0700 (`launcherScript` in `src/desktop/terminals/terminal-launch.ts`). At its next start
Viewer unlinks launchers that never ran, one regular file at a time, and nothing else there.

Standing exception (approved 2026-12-21): Viewer copies a server file into its private
`server-preview-copies` data folder when the file's preview reader needs a file on this Mac. It
unlinks only regular files it created itself in that folder, which is the user's, not a link and
mode 0700, one at a time: never a folder or a link, and nothing outside it. Each copy has a random
name of the cache's own pattern, and before each unlink Viewer checks again with `lstat` that it is
directly in that folder, a regular file, not a link and the user's, and, for a copy of the running
session, the same device and inode it had when Viewer created it (`unlinkCacheCopy` in
`src/desktop/operations/removal.ts`, called only by `unlinkCopy` in `src/desktop/remote/cache.ts`).
A copy is unlinked when its preview's copying ends unfinished, when a newer copy of the same file
replaces it, when it is evicted to make room, at Disconnect of its server and at Quit; at its next
start Viewer unlinks the copies a session that ended abruptly left, and nothing else there.

Standing exception (approved 2026-12-22): a test run permanently deletes the temporary folders it
made itself, through `tools/test-cleanup.ts` and nothing else. A run that passed deletes its own;
one that failed keeps them, and a later run deletes them after three days. Each folder is recorded
as it is made, and is deleted only while it is directly in the system's temporary folder, named as a
test folder, a real folder and not a link, the user's, the same device, inode and creation time as
recorded, not named in a running program's arguments and without another disk mounted inside. Links
are removed, never followed. Anything in doubt stays and is named. Folders no run recorded, build
output and tools' results are never touched, `VIEWER_TEST_KEEP=1` keeps a run's folders, and none of
this is part of Viewer: the app and its agents keep to the Trash.

Viewer must enforce agent removal approval in the desktop service. Editable JSONC, imported
configuration, custom-action aliases and saved terminal/execution grants must not bypass it. Agent
shell, executable and terminal-input routes must remain unavailable unless they can enforce the same
Trash-only policy.

# Documentation

Follow [CONTRIBUTING.md](CONTRIBUTING.md) when changing documentation or comments. Keep user
instructions, exact reference, research and run-specific evidence separate. Update the canonical
guide rather than appending an implementation diary to the README.

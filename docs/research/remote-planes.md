# Remote planes over OpenSSH and WebDAV

Viewer currently reaches other machines only through macOS network mounts (**Connect to Server…**
for `smb`, `afp`, `nfs`, `ftp` and `cifs`). This page records the remote planes plan from
[ADR 0023](../adr/0023-remote-planes-over-system-openssh.md): native SSH/SFTP browsing, file
operations, previews, remote terminals, bounded search and WebDAV mounts.

Remote planes stay off in shipped builds (`VIEWER_REMOTE=1` required, direct macOS build only) until
every package and its qualification finish.

## What is built (packages 1 to 5 and 7, and the first parts of 6 and 8)

Six packages and the first parts of two more are in the codebase behind `VIEWER_REMOTE=1` in the
direct build. A person can save a server, connect to it, browse its folders, open a file of up to 64
MB in a preview plane, rename an item and undo that, move an item to the Trash of their account on
the server, undo that and put an item of that Trash back. Nothing else on a server can be changed,
and nothing can be searched yet.

1. **Location model and fail-closed hardening (package 1).** Defines the internal
   `viewer-sftp://<connectionID><absolute-path>` location scheme, typed address parsing, saved
   connection schemas, opaque per-connection identities and shared bounds in
   `src/domain/remote/limits.ts`. Shared local services and definition-command entry points reject
   remote locations with `VIEWER_REMOTE_NOT_LOCAL` before touching local disk paths.
2. **SFTP v3 client and fake server (package 2).** Adds an in-repository SFTP v3 client in
   `src/desktop/remote/sftp/` with no new package dependency, bounded codecs, fair multi-stream
   credit scheduling, size-verified server-side copy, strict UTF-8 name decoding and an opt-in
   system-subsystem interop test (`VIEWER_TEST_SFTP_SERVER=1`). The client encodes no removal or
   truncation primitives (`REMOVE`, `RMDIR`, `posix-rename@openssh.com`, `hardlink`, `lsetstat`,
   `TRUNC` and `APPEND` are forbidden and checked by source scans and fake-server assertions).
3. **SSH transport and connections (package 3).** Uses the system's `/usr/bin/ssh` with one explicit
   master per server (`ControlMaster=yes`, `ControlPersist=600`, never `-M`), three lazy SFTP lanes
   (browse, transfer, walk) in a utility worker, `RemoteConnections` in
   `src/desktop/remote/connections.ts` (`remote-connections-v1.json`, mode 0600, person-only IPC),
   the Swift `viewer-askpass` helper relaying prompts to native AppKit sheets, an exit classifier,
   an opt-in `~/.ssh/config` host-suggestion reader and loopback `sshd` tests
   (`VIEWER_TEST_SSHD=1`).
4. **Desktop read path (package 4).** `RemoteFolders` in `src/desktop/remote/folders.ts` owns a
   server folder's listing, a single item and the watch of a shown folder. `list`, `stat` and
   `watch` route a server location to it through `remoteRoute` in
   `src/desktop/ipc/remote-handlers.ts`, which admits only a window of the person's, checked before
   and after the server answers. A listing counts the names that are not readable text, says when it
   was cut at the entry limit and follows at most 2,000 links. A watched folder is listed again
   after 5 s, doubling to 30 s while nothing changes and never sooner than ten times the last
   listing took; the four most recently shown folders of a server are polled. A window hears
   `folder-changed` once per change, when its server comes back, and never while an agent drives it.
   Saved folder planes keep a server location without a saved-state version bump.
   `refresh(locations)` lists a folder again after Viewer changed it: the server Trash calls it, and
   the operations of packages 8 and 9 will.
5. **Renderer browsing (package 5).** A folder plane on a server location shows `ServerFolder`
   (`src/renderer/remote/`): the path from the server's name, one list with Name, Date Modified,
   Kind and Size, and the connection's state in place of the list when the server can not be read
   (not connected, connecting, reconnecting, needs sign-in, offline, unreachable, changed host key
   with no way past it). The sidebar gains a **Servers** group once a server is saved; **Settings →
   Servers** adds, edits and removes servers; **Connect to Server…** opens a saved server from its
   name or from an `ssh://` or `sftp://` address and says where to add one it does not know. A
   server folder's view stays on its plane: it is no recent folder, has no folder settings and does
   not move a paired plane.
6. **Previews, first part (package 6).** A regular file on a server, or a link to one, opens in a
   preview plane beside its folder. `RemoteFiles` in `src/desktop/remote/files.ts` reads it whole:
   it looks at the item before opening it (a folder, pipe, socket or device is refused unread),
   refuses a file over `previewMemoryFileBytes` (64 MB) before reading any of it, reads in parts of
   at most 8 MiB on the transfer lane, stops when the plane closes, and refuses the result when the
   file's size or date changed meanwhile. `Resources.grantRemote` holds the bytes in memory, at most
   128 MiB for all server files together, and serves them as it serves a comparison's bytes; nothing
   of the file is written on this Mac. The `resource` method routes a server location through
   `remoteRoute`, so only a window of the person's gets one, and a saved preview plane keeps its
   server location. In the renderer, `ServerPreview` reads when its plane is in view and its server
   is connected, shows the server's state with its one button otherwise, keeps what it read if the
   server goes away, and lets it go when the plane closes or the server is removed. **Refresh**
   reads the file again; the plane does not follow the file by itself. A preview's own tools work,
   since they act on the bytes it holds; nothing offers to edit the file, or to open it in an app.

7. **Server Trash and Undo (package 7).** `ServerTrash` in `src/desktop/remote/server-trash.ts`
   moves one item of a server folder to the Trash of the account there, by rename and nothing else;
   the rules it follows are in `src/domain/remote/trash.ts`.
   - **Where.** `<home>/.local/share/Trash` when `<home>/.local/share` is there, otherwise
     `<home>/.viewer-trash`, each with a `files` and an `info` folder. A missing folder is made with
     mode 0700. A folder is used only when it is a real folder of the home's account that no group
     or other account can write to, and the Trash's own folder is exactly 0700.
   - **Refusals.** The item stays and the plane says why when it is a system folder, the home, a
     Trash or a folder holding one; when no Trash folder is safe; when `statvfs` does not give the
     same nonzero filesystem ID for the item's folder and the Trash's `files` folder; and when that
     disk is read-only or full. The disks are compared before a Trash folder is made, so a refusal
     leaves nothing behind.
   - **The record.** `info/<name>.trashinfo` is made with exclusive creation and synced before the
     rename, in freedesktop format: the original path, percent-encoded, and the time in UTC, since
     SFTP does not give the server's time zone. A taken name gets `.2`, `.3` and so on, up to 1,000
     tries. When the rename fails the record stays and the message gives its path.
   - **Undo.** A move is a job of the operations service (item 8), and `ServerTrash` keeps no record
     of its own. Where the item is going is synced to the job's `.rjsonl` record before its Trash
     record is written on the server, and the step its Undo needs, with the proof of what was moved,
     once the server has moved it, so Undo is still offered after a restart or while disconnected.
     Undo renames the item back only when it is still in the Trash, what it holds matches what was
     moved (names, kinds, sizes, dates, permissions and link targets; the first 10,000 items of a
     larger folder), its folder still resolves to the folder it was moved from, and its name there
     is free. The Trash record is kept. A `server-trash-v1.jsonl` that an earlier build of this
     package wrote is no longer read; the items it names are still in the server's Trash, where
     **Server Trash…** puts them back.
   - **The list.** **Server Trash…** lists the items of both Trash places that have a record, newest
     first, and reads the records of the newest 200; the rest are counted. It makes nothing on the
     server. Each item shows the folder it came from and when the server dated its record, on this
     Mac's clock. **Put Back** returns an item to the folder its record names, as the server
     resolves it, and nowhere else: not to the home, a system folder or a place inside a Trash. The
     job that moved the item there then offers no Undo. There is no Empty Trash and no permanent
     delete.
   - **In the window.** A server folder's plane has **Move to Server Trash…** (`server-trash`, ⌘⌫,
     asking first unless **Confirm before moving to Trash** is off), **Undo Move of “name” to Server
     Trash** (`server-trash-undo`) and **Server Trash…** (`server-trash-list`). Once the server has
     moved the item the plane says where it went, with **Undo**, until it shows another folder.
     **File Operations** lists the job as **Move to Server Trash** with the same Undo, ⌘Z undoes it
     as it does any file operation, and an item that stays is a failed job there that says why. The
     three commands are a person's: the `remoteOperate` method that starts the move and the
     `remoteTrash` method that lists the Trash and puts an item back answer only a file window of
     the person's, a custom action cannot run them, and an agent is offered none of them.
   - **New in the worker.** `statvfs`, `mkdir`, `rename` (the guarded one, which never replaces),
     `readlink` and a synced write, validated in `src/desktop/remote/primitives.ts` before a channel
     is opened. The client still encodes no removal.

8. **Jobs on a server (package 8, as far as it is built).** A rename in a server folder, a copy of a
   file or a link beside it, and a move to the server's Trash (item 7), is a job of the one
   operations service (`Operations` in `src/desktop/operations/operations.ts`), listed in **File
   Operations** beside the jobs of this Mac and undone from there or with ⌘Z. `RemoteExecutor` in
   `src/desktop/operations/remote-executor.ts` runs its steps on the server.
   - **Who starts one.** `Operations.startRemote`, which only the `remoteOperate` method reaches,
     and that method answers only a file window of the person's. `Operations.start` still refuses
     every server location, so a plan, a paste, an automation and an agent's request cannot name
     one. The request is a rename of one location to one name, a copy of one location beside it, or
     a move of one location to the server's Trash, with no other field.
   - **The rename.** In the folder the server resolves the item's folder to, by the guarded rename
     that never replaces. A link is renamed itself. The item keeps its name, and the job fails
     saying why, when another item has the new name, when the item is the home, a system folder, a
     Trash, an item of one or a folder holding one, when the new name would stand where a Trash
     goes, and when the path would be longer than the server allows. A change of case alone is
     refused on a server whose disk ignores case, since the name reads as taken.
   - **The copy.** **Duplicate** copies a file or a link into the item's own folder, named as a copy
     on this Mac is: `notes copy.txt`, then `notes copy 2.txt`. The server copies a file itself
     where it offers `copy-data`; otherwise the bytes are read and written back through the
     connection. Either way it is one request to the worker (`copy`) on the transfer lane, which
     says how many bytes are there about ten times a second. Each report restarts the request's
     deadline, so a long copy ends only when it stalls. The bytes go to a hidden name in the same
     folder (`.notes copy.txt.viewer-copy-<12 hex digits>`), made by exclusive creation with
     permissions 0600. Once they are all there the file is synced where the server offers that,
     given the original's permissions and times, and renamed to its name by the guarded rename, so a
     name in the folder never holds part of a file. A name taken in the meantime gives the copy the
     next free one. A link is made again with the same target (`symlink`). The job fails saying why,
     with nothing made, when the item is a folder, a pipe, a socket or a device, when it is an item
     of a Trash, and when the server's disk is read-only or has less room than the file's size. A
     file that changed while it was being copied fails the job too.
   - **A copy that did not finish.** When a copy fails or is cancelled, the part already written is
     moved to the server's Trash under its hidden name, and the job says so. When the Trash cannot
     take it, the part stays in the folder: the job names it and keeps its place among the recovery
     paths. Where the copy is written is synced into the job's record before the server makes
     anything, so a copy that Viewer's exit interrupted comes back as a failed job naming that
     place.
   - **The record.** `<job>.rjsonl` in `operation-journal-v2`, beside the `.jsonl` records of this
     Mac's jobs, which a build without this package leaves unread. Where the item is going is synced
     before the server is asked, so a rename that Viewer's exit interrupted comes back as a failed
     job naming both places. A rename refused before the server was asked changed nothing and names
     none. **File Operations** shows the places as a window shows a server's
     (`al@build:/srv/site/notes.txt`), and **Copy Recovery Paths** copies them in that form. A
     record's steps on a server are kept in `remoteUndo`, apart from its steps on this Mac; a
     `.jsonl` record that names a server location is not read as one, and is kept aside like any
     record that cannot be read.
   - **Undo.** Every step is checked before any item is renamed back: the connection answers, the
     item is still what the job left, its folder is still the folder the server resolved then, and
     its earlier name is free. What a server says of an item is its type and permissions, its owner,
     its size and the second it last changed, and that is what is compared; a folder's size and time
     are left out, since they change as items come and go inside it. A refused Undo changes nothing
     and stays offered, also while the server is disconnected. An Undo whose answer was lost with
     the connection finds the item already back and ends. A copy's Undo moves the copy to the
     server's Trash, when it is still the item the job made by the same comparison, and **Server
     Trash…** can put it back. Where it goes in the Trash is recorded before the server is asked, so
     an Undo whose answer was lost finds the copy there and ends. There is no Redo for a job on a
     server.
   - **In the window.** A server folder's plane has **Rename…** (`server-rename`), which asks for
     the name in the dialog a folder on this Mac uses, with the server named in its title. The
     cursor stays on the item once it is renamed. The command is a person's: a custom action cannot
     run it and an agent is offered none. Return still opens the item in a server folder, so the
     command has no key. **Duplicate** (`server-duplicate`, ⌘D) copies the item under the cursor and
     asks nothing; the cursor goes to the copy once it has its name, when the person has not moved
     it to another item meanwhile. A folder under the cursor is refused at once, with no job. Like
     **Rename…**, it is a person's command.
   - **Not in this part.** A folder's copy, which needs a walk with limits of its own; a copy into
     another folder (paste and drag are package 10); Replace; and jobs on a server running beside
     jobs of this Mac: a job on a server takes its turn in the one queue.

Two rules came with package 5 and are recorded in
[ADR 0023](../adr/0023-remote-planes-over-system-openssh.md#commands-and-what-agents-are-told): a
command is offered on a server location only when its definition says it works there, and a plane
showing a server folder is left out of what the window publishes for agents.

Not built in these packages: the **Connect when a plane needs it** choice (`autoConnect` is a saved
field no service reads, so no server connects without a click), `~/.ssh/config` host suggestions in
**Settings → Servers**, and any view of a server folder other than the list.

A server file's preview shows what a reader can make from bytes: text, Markdown, code and data
files, pictures a browser decodes, PDFs, audio and video. A reader that needs a file on this Mac
does not work on one yet and says so in the plane: an archive's listing, a SQLite database, the
rendered forms of HEIC, RAW and PostScript files, and printing. Only a Markdown file was looked at
in the packaged app; the other formats are untested on server files.

## Rechecks still due

Packages 4, 5 and 7 and the first parts of 6 and 8 were built on the fake transport. Two groups of
tests use real servers, and `pnpm test:full` runs both:

- The SFTP client, the server Trash, a rename with its Undo and a 20 MB file's and a link's copy
  with their Undo against the system SFTP subsystem (`VIEWER_TEST_SFTP_SERVER=1`).
- The SSH transport (`src/desktop/remote/`) from package 3 and the services of packages 4, 6, 7 and
  8 against a loopback `sshd` (`VIEWER_TEST_SSHD=1`): one sign-in with a locked key and its master
  reused on every lane and after idle, no sign-in by a channel once the master is gone, a jump host,
  a changed host key, Quit, a folder listed as the file views show it with its links followed, a 20
  MB file read whole, a file, a link and a folder moved to the account's Trash, listed and put back,
  a file, a link and a folder renamed as jobs and undone (at once, after the connection was closed
  and opened again, and after a restart), and a 20 MB file and a link duplicated with the original's
  permissions and time, a copy cancelled part of the way whose part went to the account's Trash, and
  both copies undone.

Both passed on 2026-12-20 with OpenSSH 9.8 on macOS 15.1. Before package 14 qualifies the flow:

- Decide whether a renamed folder needs more proof for its Undo than its type, owner and
  permissions. A server gives a folder no identity, so another folder of the same owner and
  permissions put under the new name would be renamed back in its place. Nothing is lost by that,
  and comparing what the folder holds would refuse an Undo after any change inside it.

- Complete the six S0 spikes listed in
  [ADR 0023](../adr/0023-remote-planes-over-system-openssh.md#spikes-to-run): master reuse with
  `ControlPersist`, the askpass relay and macOS 15 Local Network attribution (S1); OpenSSH `READDIR`
  pipelining and reply ordering (S2); cross-window HTML5 custom drags (S3); NetFS WebDAV in direct
  and Store builds (S4); `statvfs` `fsid` behavior across filesystems (S5); and Swift helper startup
  time against Electron (S6).
- Look at a folder's move and its Undo in the packaged app against a real server: the review scenes
  show a file's. In a review run the stand-in `ssh` keeps one tree for all of a server's lanes
  (`shared` in its mode file), so a copy made on the transfer lane shows in the folder's list; in
  the tests each lane has a tree of its own unless a test asks for the shared one.

## Remaining packages and order (the rest of 6 and of 8, and 9 to 14)

| Package | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                        | Order and milestone                                    |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 6       | **Previews, the rest.** SFTP range reads, so a picture, video, sound or PDF over 64 MB shows without being read whole; the private session-only cache (256 MiB per file, 1 GiB total) for readers that need a file on this Mac; image thumbnails up to 16 MB; a preview that follows its file. The cache removes files, so its rule for doing that needs the maintainer's approval under the repository's removal policy before it is built. | The first part is built. **First usable browse slice** |
| 7       | **Server Trash and Undo.** Freedesktop `~/.local/share/Trash` (or `~/.viewer-trash`) verified on the same filesystem via `statvfs` `fsid`, exclusive `.trashinfo`, restore list and guarded Undo (up to 10,000 entries).                                                                                                                                                                                                                     | Built, ahead of the rest of 6                          |
| 8       | **Same-server operations, the rest.** Rename, the server Trash's moves as jobs, a file's or a link's copy beside it (server-side copy-data or streaming) and the `.rjsonl` records are built. Still to build: a folder's copy, Replace moving old items to server Trash, and concurrent-lane footprint tests amending [ADR 0007](../adr/0007-spatial-workbench-resources.md).                                                                | After 7                                                |
| 9       | **Mac and server transfers.** Mac-to-server, server-to-Mac and server-to-server copies and moves; cross-source moves copy, verify and trash originals on their own side; downloads receive macOS quarantine; disjoint-footprint transfers run beside local jobs.                                                                                                                                                                             | After 8                                                |
| 10      | **Clipboard and drag.** Copy, paste and drag between local and remote planes, including across windows.                                                                                                                                                                                                                                                                                                                                      | After 9, in parallel with 11 and 12                    |
| 11      | **Remote terminals.** `ssh -t` over the shared master opening a login shell in the plane's folder (quoted for bash, zsh, dash, ksh and fish); restored remote terminals return to a Start panel.                                                                                                                                                                                                                                             | After 9, in parallel with 10 and 12                    |
| 12      | **Remote search.** Bounded filename search by walking over SFTP.                                                                                                                                                                                                                                                                                                                                                                             | After 9, in parallel with 10 and 11                    |
| 13      | **WebDAV.** `https://` WebDAV mounts through macOS NetFS, using local-volume rules once mounted.                                                                                                                                                                                                                                                                                                                                             | Independent, after spike S4                            |
| 14      | **Qualification and release.** Real loopback `sshd` tests, packaged-build interactive checks, user documentation, release notes and removal of the `VIEWER_REMOTE=1` gate.                                                                                                                                                                                                                                                                   | Last                                                   |

## What stays off until finished, and out of v1

- **Feature gate.** Everything stays behind `VIEWER_REMOTE=1` in the direct build until package 14
  qualifies the full flow. Without it no Servers group, Settings page or server plane shows, and no
  transfer, terminal, search or WebDAV UI exists yet.
- **No launch connections.** Saved servers never connect on startup. The plan lets a person enable
  **Connect when a plane needs it** for a server; until that is built, every connection starts from
  a click.
- **No permanent delete on servers.** Server removals go only to a verified same-filesystem server
  Trash. When server Trash is unavailable, Viewer refuses and reports why; there is no permanent
  delete fallback and no Empty Trash action for a server.
- **Direct build and person only in v1.** The Mac App Store sandbox cannot run `/usr/bin/ssh` or
  read `~/.ssh`, so SSH planes stay direct-build-only. Connected agents gain no remote browse,
  operation, terminal or connection authority.
- **Out of v1.** Editing files in place on a server, **Open With…**, dragging out to Finder,
  restoring server Trash to a chosen folder, folder sizes, Git, content search, Finder tags,
  compress/extract/convert on servers, server favorites and recents, stored passwords, port
  forwarding, resumable transfers, `sudo` and other protocols (such as S3 or FTP).

**Related:** [ADR 0023](../adr/0023-remote-planes-over-system-openssh.md) ·
[Product priorities](roadmap.md) · [File-manager gaps](file-manager-gaps.md)

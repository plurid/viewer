# Remote planes over OpenSSH and WebDAV

Viewer currently reaches other machines only through macOS network mounts (**Connect to Server…**
for `smb`, `afp`, `nfs`, `ftp` and `cifs`). This page records the remote planes plan from
[ADR 0023](../adr/0023-remote-planes-over-system-openssh.md): native SSH/SFTP browsing, file
operations, previews, remote terminals, bounded search and WebDAV mounts.

Remote planes stay off in shipped builds (`VIEWER_REMOTE=1` required, direct macOS build only) until
every package and its qualification finish.

## What is built (packages 1 to 5, and the first part of 6)

Five packages and the first part of the sixth are in the codebase behind `VIEWER_REMOTE=1` in the
direct build. A person can save a server, connect to it, browse its folders and open a file of up to
64 MB in a preview plane, read only. Nothing on a server can be changed or searched yet.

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
   `refresh(locations)` is there for the operations of packages 7 to 9; nothing calls it yet.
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

Packages 4 and 5 and the first part of 6 were built on the fake transport. Before package 14
qualifies the flow:

- Recheck the SSH transport (`src/desktop/remote/`) from package 3 against a loopback `sshd`
  (`VIEWER_TEST_SSHD=1`). The SFTP client's check against the system SFTP subsystem
  (`VIEWER_TEST_SFTP_SERVER=1`) passes.
- Complete the six S0 spikes listed in
  [ADR 0023](../adr/0023-remote-planes-over-system-openssh.md#spikes-to-run): master reuse with
  `ControlPersist`, the askpass relay and macOS 15 Local Network attribution (S1); OpenSSH `READDIR`
  pipelining and reply ordering (S2); cross-window HTML5 custom drags (S3); NetFS WebDAV in direct
  and Store builds (S4); `statvfs` `fsid` behavior across filesystems (S5); and Swift helper startup
  time against Electron (S6).

## Remaining packages and order (packages 6 to 14)

| Package | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                        | Order and milestone                                    |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 6       | **Previews, the rest.** SFTP range reads, so a picture, video, sound or PDF over 64 MB shows without being read whole; the private session-only cache (256 MiB per file, 1 GiB total) for readers that need a file on this Mac; image thumbnails up to 16 MB; a preview that follows its file. The cache removes files, so its rule for doing that needs the maintainer's approval under the repository's removal policy before it is built. | The first part is built. **First usable browse slice** |
| 7       | **Server Trash and Undo.** Freedesktop `~/.local/share/Trash` (or `~/.viewer-trash`) verified on the same filesystem via `statvfs` `fsid`, exclusive `.trashinfo`, restore list and guarded Undo (up to 10,000 entries).                                                                                                                                                                                                                     | After 6                                                |
| 8       | **Same-server operations.** Rename, server-side copy-data or streaming copy, Replace moving old items to server Trash, `.rjsonl` remote receipts and concurrent-lane footprint tests amending [ADR 0007](../adr/0007-spatial-workbench-resources.md).                                                                                                                                                                                        | After 7                                                |
| 9       | **Mac and server transfers.** Mac-to-server, server-to-Mac and server-to-server copies and moves; cross-source moves copy, verify and trash originals on their own side; downloads receive macOS quarantine; disjoint-footprint transfers run beside local jobs.                                                                                                                                                                             | After 8                                                |
| 10      | **Clipboard and drag.** Copy, paste and drag between local and remote planes, including across windows.                                                                                                                                                                                                                                                                                                                                      | After 9, in parallel with 11 and 12                    |
| 11      | **Remote terminals.** `ssh -t` over the shared master opening a login shell in the plane's folder (quoted for bash, zsh, dash, ksh and fish); restored remote terminals return to a Start panel.                                                                                                                                                                                                                                             | After 9, in parallel with 10 and 12                    |
| 12      | **Remote search.** Bounded filename search by walking over SFTP.                                                                                                                                                                                                                                                                                                                                                                             | After 9, in parallel with 10 and 11                    |
| 13      | **WebDAV.** `https://` WebDAV mounts through macOS NetFS, using local-volume rules once mounted.                                                                                                                                                                                                                                                                                                                                             | Independent, after spike S4                            |
| 14      | **Qualification and release.** Real loopback `sshd` tests, packaged-build interactive checks, user documentation, release notes and removal of the `VIEWER_REMOTE=1` gate.                                                                                                                                                                                                                                                                   | Last                                                   |

## What stays off until finished, and out of v1

- **Feature gate.** Everything stays behind `VIEWER_REMOTE=1` in the direct build until package 14
  qualifies the full flow. Without it no Servers group, Settings page or server plane shows, and no
  preview, transfer, terminal, search or WebDAV UI exists yet.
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

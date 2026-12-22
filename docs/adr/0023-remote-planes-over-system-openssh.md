# 0023: Remote planes over the system's OpenSSH

Status: Proposed.

## Context

Viewer currently browses other machines through local mounts. SSH planes need a distinct location
and authority boundary so a server path can never reach the Mac's filesystem. Remote transfers also
need to preserve local operations, receipts and guarded Undo without introducing another mutation
owner. This proposal covers the direct build and stays behind `VIEWER_REMOTE=1` until qualification.
The location and transport foundations implement this boundary. Browsing and other user flows remain
proposed until their work packages and qualification.

## Decision

### System transport and connection authority

Use `/usr/bin/ssh` and an in-repository SFTP v3 client, with no new package dependency. OpenSSH owns
SSH configuration, keys, agent integration, ProxyJump and host-key verification. Viewer parses
`~/.ssh/config` for host suggestions only after the person accepts an explicit offer. OpenSSH still
reads its own configuration normally. Saved server connections belong in the private
`remote-connections-v1.json`, outside editable JSONC. Imported configuration and agents cannot
create connections or connect.

Connect explicitly creates one master per connection with
`ssh -f -N -S <control-path> -o ControlMaster=yes -o ControlPersist=600`, never with `-M`: a `-M`
after `ControlMaster=yes` turns it into `ask`, which asks before every session (a refused one signs
in directly) and refuses `-O exit`. File channels and terminals reuse that master with
`-S <control-path> -o ControlMaster=no`. Only the master gets the port, user, jump hosts and key. A
file channel gets `ProxyCommand=/usr/bin/false` instead and no `-J` (a command-line ProxyJump would
replace it), so a channel whose master is gone fails rather than signing in by itself. The chosen
key goes in as `-o IdentityFile="…"` with `IdentitiesOnly=yes`: `-i` looks for the path before
expanding `%%`, warns when it finds nothing and then offers the person's default keys. Main also
checks that the key file exists and can be opened, without reading it, before ssh starts. Automatic
reconnects use `BatchMode=yes` and `SSH_ASKPASS=/usr/bin/false`; they never prompt. Up to three SFTP
channels separate browse, transfer and walk work because OpenSSH serializes requests within a
channel. One utility process owns SFTP clients and bulk byte movement; desktop services retain
policy and authority. ssh, its askpass helper and the channels get an allowlisted environment: home,
user, path, shell, temporary folder, language, the agent's socket and Kerberos tickets.

A small Swift `viewer-askpass` helper relays prompts over a private socket with a per-attempt token
to a native sheet on the window that clicked Connect. Secret input uses a native secure text field.
Prompts are attributed and quoted. Passwords, passphrases and second factors never reach the
renderer, logs, diagnostics or persistent storage. Changed host keys block connection with no
override. Fixed argument construction, validated connection fields and `--` before the destination
prevent server addresses from becoming options; no free-form SSH options are accepted.

`RemoteConnections` in main owns saved records, connection states and cancellation. Construction
does not load a record, write a file, inspect SSH configuration or connect. Records use
`DocumentStore`, mode 0600, and unreadable records move aside before another save. Settings alone
may save or remove an endpoint. Window IPC refuses agents and agent-driven windows, including
read-only connection discovery. The Store edition and a disabled feature flag have no service.

`RemoteControl` creates explicit masters in a private 0700 temporary folder with short socket names.
OpenSSH first binds a master at its control path plus a 17-byte temporary suffix, so a control path
may use 86 bytes, not 104: a longer one would fail to bind only after the person has signed in, so
Viewer checks it first. `/tmp` replaces a temporary folder whose path is too long, and the empty
folders are removed at Quit. `ssh -f` also exits 0 when it carried on without a socket, so a sign-in
counts only once `-O check` answers; Viewer keeps the process ID it names. When `-O exit` fails and
the socket still names that same process, Viewer sends it SIGTERM; a recorded ID alone could belong
to another program by then. A check with no answer within five seconds counts as unknown, not gone.
Literal percent signs are escaped in control and identity paths. OpenSSH expands `${VARIABLE}` in
both with no escape, so such paths are refused. The worker owns the three lazy SFTP channels and
schedules foreground browse requests ahead of thumbnails, at most two thumbnails at a time. Its
main-process port exposes bounded list, stat, realpath, read and exclusive-write primitives;
failures keep the SFTP code and the server's sanitized message. Large transfer staging belongs to
the operations work packages. Disconnect uses an extensible `quiesceConnection(id)` and the remote
connection prefix for Operations; it never invokes local root revocation or file coordination. Five
minutes after the last plane, terminal or request releases a connection, its SFTP channels close and
its master stays for ControlPersist. A request in that time checks the master with `-O check` and
reopens channels through it. When ControlPersist has ended the master, the connection becomes not
connected without a new sign-in or retry, and a request says to connect again. Editing a
connection's name, starting folder or preferences keeps it connected; a new host, user, port, jump
host or key disconnects it first. Quit closes all masters concurrently within the two-second
transport budget.

The Swift helper only relays a prompt and its answer. Main attaches an AppKit secure sheet to the
requesting window through `macos-files`, using `NSSecureTextField` with a placeholder naming what
was asked (password, passphrase, PIN or verification code); host-key questions use
`dialog.showMessageBox` with Cancel as the default button. Questions OpenSSH asks on the Mac (a
key's passphrase, a security key's PIN, a password, an unknown host key) are worded as Viewer's own:
"Passphrase for key “id_ed25519”", never "Build box asks:". OpenSSH prefixes a server's
keyboard-interactive questions with `(user@host)`, so a server cannot word one as a Mac question:
those and anything unrecognized are quoted and attributed to the server. OpenSSH's
`SSH_ASKPASS_PROMPT` hint reaches the relay. `none`, such as a request to touch a security key,
shows a notice that closes when OpenSSH ends the helper. `confirm` comes only from
`ControlMaster ask`, which Viewer never uses: it is answered no without a sheet and ends the sign-in
as an error. A helper that ends closes its question without ending the sign-in; choosing Cancel ends
the sign-in. Each clicked attempt has a random token with a 120-second expiry and one prompt at a
time. Disconnect, a closed window or agent ownership cancels it. The token is per attempt, not per
question, because OpenSSH starts every askpass of an attempt with the same environment; Node cannot
tell which process is at the other end of a Unix socket, so the 0700 folder, the 256-bit token and
its expiry stand in for a peer check. Server text is quoted, its line breaks become spaces,
controls, bidi and other invisible characters are removed, and it is capped at 2,000 characters.
Inherited askpass variables and `DISPLAY` are removed. Reconnects receive neither token nor socket.
Relay fields are redacted from diagnostic exports; answers and raw SSH stderr are never logged. The
helper ships only in the direct build.

A failed keepalive check marks a connection offline. So does a lost channel or worker when the
master no longer answers `-O check`; while it answers, the lane's next request opens a new channel
through it, so a server that needs a password is not asked again. Reconnects wait 2, 5, 15, 30 and
then 60 seconds, stopping after ten attempts. A click replaces an automatic attempt. Authentication
and changed-host-key failures stop retries. A jump host that fails leaves standard error empty,
because ControlPersist sends the jump's own messages to /dev/null: exit 255 with nothing to read on
a connection with jump hosts counts as needs sign-in, with no automatic retries. The pure exit
classifier consumes bounded stderr and publishes only `needs-sign-in`, `host-key-changed` or
`unreachable`, plus, for a changed key, the key type and SHA256 fingerprint OpenSSH printed. At
`LogLevel=ERROR` a server's own words reach stderr only in a disconnect message or a channel open
failure; when either is present no fingerprint is shown. A channel's loss is classified once its
process has closed, when all of standard error has arrived. Connection snapshots also carry when
their state began. Fixtures substitute portable endpoints in OpenSSH 9.9
[connection messages](https://github.com/openssh/openssh-portable/blob/V_9_9_P2/sshconnect.c),
[authentication messages](https://github.com/openssh/openssh-portable/blob/V_9_9_P2/sshconnect2.c)
and [resolution messages](https://github.com/openssh/openssh-portable/blob/V_9_9_P2/ssh.c), with the
CRLF line endings and unknown-key wording seen against a loopback sshd. `tests/remote-sshd.test.ts`
runs the transport, folder listings, file reads and the server Trash against a scratch loopback sshd
when `VIEWER_TEST_SSHD=1`.

SSH host suggestions require an explicit yes, remembered with the saved record. The reader stays
inside `~/.ssh`, caps Include depth at four and combined bytes at 1 MiB, and excludes wildcard and
Match hosts. It never runs SSH configuration directives. Saved-record and reader enumeration bounds
also live in `domain/remote/limits.ts`.

`NSLocalNetworkUsageDescription` names SSH servers on the local network alongside model endpoints.
Spike S1 qualifies the purpose text and attribution. Downloads receive the quarantine attribute
before publication.

There is no connection at launch by default. Each connection has a **Connect when a plane needs it**
opt-in, initially off. BatchMode can still cause an SSH agent, hardware key, Kerberos or Local
Network prompt, so it does not justify an automatic connection without that choice. Remote shells
need no additional native execution confirmation, but start only after a click in the current window
session. Restored terminal planes offer Start. Disconnect quiesces the connection's operations,
resources, watches, search, terminals and cache before closing its master. Quit requests master
exit; ControlPersist bounds the lifetime after a crash.

### Locations and routing

A **remote location** is `viewer-sftp://<connectionID><absolute-path>`. Its saved connection ID is
opaque; the absolute path is normalized and raw, with no percent-encoding. Never parse this internal
string with `URL`. A typed `ssh://` or `sftp://` address resolves to a server connection first.
Remote identities are opaque and scoped to that connection, not local inode identities.

Pure location, address, connection-record and identity validation, limits and protected-path rules
belong to `src/domain/remote/`. Its
[`limits.ts`](../../packages/viewer-electron/app/src/domain/remote/limits.ts) is the authoritative
source of bounds. Local access checks require absolute local paths even when native access is
unscoped. Shared local services and definition-command entry points refuse the reserved scheme with
`VIEWER_REMOTE_NOT_LOCAL` before resolving a path. Widen only the schemas needed by remote-capable
methods; all other methods retain local-only schemas. Invalid internal locations in throwing domain
helpers use `VIEWER_REMOTE_INVALID_LOCATION` with a plain message. Typed addresses never retain URL
passwords; macOS asks for share credentials.

Exact saved-name matches are distinct from unknown names. A bare `host:/path` whose host is a known
URL scheme word is refused, avoiding accidental interpretation of `file:/` or `mailto:/` as SSH
endpoints. Use an explicit `user@host:/path` or a complete SSH URL for those host names.

Use thin routes for listing, stat, watches, search, thumbnails and identity in IPC handlers. Ports
inside Operations, Resources, Terminals and Trash retain each owner's shared state. The proposed
`src/desktop/remote/` services own connections, the askpass broker, SFTP worker coordination, server
Trash and remote executors. Poll visible folders with backoff and refresh immediately after Viewer
changes. Preview resources use SFTP range reads or a bounded private session-only cache.

The first preview resources are neither: a file of up to 64 MB is read whole into memory, 128 MiB
for all server files at once, and is served from there. Such a preview writes nothing on this Mac,
so it can not hand its file to a reader that needs a path. Range reads serve the larger videos,
sounds and PDFs, and the session cache serves those readers, with the one rule for removing files
that its copies need. A server file is looked at before it is opened, read through the transfer
lane, and refused when its size or date changed during the read, so a preview never shows two
versions joined.

A video, sound or PDF over 64 MB is read in ranges, with no cache: the preview route answers each
`Range` request of its reader by reading that range from the server as the reader pulls it, nothing
ahead. One server read takes at most `previewRangeReadBytes` and all previews run at most
`previewRangeReads` at once, so what the main process holds of them stays within their product. Each
read carries the size and time the file had when its preview opened it, and the worker compares them
with the open handle's attributes before and after reading; once they differ, or the file is gone,
no more of it is read and only the person's window that holds it is told, so its preview ends rather
than joining two versions. Closing the plane and disconnecting the server stop its reads. A picture
over 64 MB stays refused, since its reader reads at most that much, and the readers that need a path
read a copy from the session cache.

The session cache, `RemoteCache` in `src/desktop/remote/cache.ts`, copies a server file for a reader
that needs a file on this Mac: archives and compressed files, SQLite databases, Office documents up
to the Office reader's 64 MB, the pictures this Mac renders from a file (HEIC, RAW, TIFF),
PostScript, text over 64 MB, and a video's compatibility copy when its player can not play it. It
keeps at most `previewCacheFileBytes` (256 MiB) a file and `previewCacheTotalBytes` (1 GiB) in all,
for the session only, in one private folder of Viewer's data folder, `server-preview-copies`. The
cache makes that folder with mode 0700 and checks it at every use, a folder and not a link, the
user's, mode 0700; otherwise it copies nothing and says how to move the folder to the Trash, and it
never repairs or removes the folder. A copy is created exclusively with mode 0600 under a random
name, with an extension only from a fixed list that the archive reader goes by, never a part of the
server's name, and is quarantined as a download is. It is read on the transfer lane with the size
and time its preview opened, at most `previewCacheCopies` (2) at once, once the disk is seen to keep
`previewCacheSpareBytes` (1 GiB) free besides it; a file that changes while it is copied ends with
“It changed on the server while Viewer read it.” The plane shows the copy's progress with
**Cancel**, and closing the plane, Disconnect and Quit stop it. To make room the cache evicts the
least recently used copies no preview holds, never a held one, and says so when none is left to
evict.

Copies are unlinked one at a time by `unlinkCacheCopy` in `src/desktop/operations/removal.ts`, which
`unlinkCopy` in `cache.ts` alone calls: it checks again with `lstat` that the file is directly in
the checked folder, a regular file and not a link, the user's, and, for a copy of this session, the
same device and inode it had when the cache made it, and it is closed to an agent's operation. A
copy goes when its making ends unfinished, when a newer copy of its file replaces it, on eviction,
at Disconnect of its server and at Quit, within `quitTimeoutMs`; at the next start the cache unlinks
the copies an abrupt end left, files of its own name pattern only, and leaves everything else there.
The rule is a standing exception to the removal policy in `AGENTS.md`. Only a person's own file
window gets a copy, through the same `remoteRoute` check as a ranged resource; an agent or an
agent-driven window gets none, and a copy's path never reaches the renderer, logs, saved state or
diagnostics. A reader that would write beside its file, read the files around it or hand its path to
another program gets no copy: editing a text file, an HTML page with its folder, printing a PDF. A
file over the per-file limit, and a picture or font over its own reader's limit, keeps a message
that names the limit.

A server picture's thumbnail is made from its bytes, never from a file: a picture of up to
`thumbnailImageBytes` is read whole as a thumbnail request on the browse lane, at most two pictures
are held for all servers at once, and the thumbnails owner of this Mac's files has the image
processor make it and keeps it with its own, under a key naming the picture's version. A request
asked under an ID stops when its window lets go of that ID. A server folder's Grid and Gallery show
them.

A files plane is one plane for both sides. The list, tiles, columns, gallery, selection, keys, menus
and drops of a folder belong to `useFileBrowser` and `FileBrowserView` in
`src/renderer/explorer/file-browser.tsx`, which a folder of this Mac (`FolderExplorer`) and a folder
on a server (`ServerFolder`) both use. A change to how a folder is browsed is made there, for both.
What stays apart is what differs: `ServerFolder` holds the connection, the commands that act on a
server and their dialogs, and `FolderExplorer` holds access grants, lenses, Map, insights and what
agents are told. A server's folder has no entry in the folder settings, which are kept by path on
this Mac: its view is the plane's own (`FolderPane.view`), saved with the plane and carried from
folder to folder. Preview columns read a server's file only once the selection rests on it, and ask
before one over `askedPreviewBytes`.

A preview plane of a server file watches its file's folder as a folder plane does, under the same
polling limits, and looks at the file once when that folder changes: another size or time reads it
again, and no file there ends the preview. It follows a rename only when a job of Viewer's made it,
since a server gives no identity that survives a rename; then every preview plane of the window that
showed the file moves to its new place, and back when the rename is undone.

### Commands and what agents are told

A command is for files on this Mac unless its definition says it works on servers (`servers: true`
in a `CommandDefinition`). The command registry asks one gate, `contextFor` in
`src/renderer/commands/registry.ts`, when it lists, labels and runs a command. On a context that
names a server location, a plane's command without the flag is not offered at all, and a command of
the window gets the context with the location, selection and folder removed. A new command therefore
never reaches a server by default; each server command is added on purpose, with its own tests. The
folder commands that read and arrange, such as Open, Select All, views and Group by, are the same
definitions on a server (`onServer` in `src/renderer/commands/on-server.ts`). A command that changes
items on a server, or reads what they hold for the person, has an ID of its own or is `humanOnly`:
an agent may ask for `rename`, `duplicate`, `trash` or `new-folder` on this Mac, and nothing on a
server answers to those.

A plane showing a server folder is left out of what the window publishes to the desktop for agents
and Chat (`useAgentCatalog`): its plane, its root, its owner entry and its commands. With such a
plane active the window is published as with no plane, at the home folder. `agentCatalog` lists no
plane command for a context on a server, and `resolveAgentOrigin` refuses a target that names such a
plane. The desktop refuses a server location in the publication's schema, so a window that published
one would lose its whole command list: the renderer rule is what keeps Git, Chat and custom commands
working beside an open server plane.

### SFTP channel boundary

`desktop/remote/sftp` accepts a Node duplex byte stream without owning SSH or authentication. Call
`connect()` before operations; readiness includes version and advertised-limit negotiation. Offsets
and sizes use unsigned 64-bit bigints. File opens permit reading or exclusive creation. Attribute
changes permit permissions and paired access/modification times. Extension calls check advertised
versions; SYMLINK requires OpenSSH extension evidence for its argument ordering. READLINK is plain
v3. An error status from the advertised limits extension leaves limits unspecified. Wire layouts
follow the [v3 draft](https://www.ietf.org/archive/id/draft-ietf-secsh-filexfer-02.txt) and
[OpenSSH protocol reference](https://github.com/openssh/openssh-portable/blob/master/PROTOCOL).

The codec caps metadata strings at 64 KiB, wire names at 4 KiB, DATA at 256 KiB and extension pairs
at 128. A packet keeps at most 128 extended-attribute pairs to bound Buffer views; it reads and
drops the rest, so a server that attaches a pair to every entry still lists. Identity IDs must fit
in one bounded string. Handle budgets and the queue budget for requests outside streams derive from
the shared channel and resource limits. Only a stream lifetime can name a stream; each stream's
window bounds its blocks, so they skip the queue budget. Each stream is a flow and other requests
form one more; flows take turns for wire credit, least recently served first, and a new flow joins
at the current turn. Any number of streams and a listing share a channel without refusals, and a
listing request waits one turn per stream with queued work when the request was queued. Streams on a
channel split a 16 MiB byte budget evenly, each within its own 8 MiB window; a stream holding
nothing may always take one block, so streams wait for room and are never refused. Advertised limits
can lower packet, read, write and handle budgets; an open waits for a free handle slot. Zero server
limits mean unspecified. OPEN and MKDIR accept only creation permissions, because OpenSSH ignores
other creation attributes; set times with FSETSTAT or SETSTAT afterwards. OpenSSH applies its umask
to both. `pread` and `pwrite` keep caller-owned handles, apply byte backpressure and share a
progress-based stall clock. Their default block is 128 KiB, lowered by server limits, filling the 8
MiB window at 64 requests. The clock runs only while waiting for outstanding wire requests, pausing
for a local consumer, producer or credit wait; sending a block is not progress. Server-side copy
uses positive blocks of at most one stream window with the same stall rules; an explicit zero length
checks the extension and sends nothing. OpenSSH answers copy-data OK when the last 64 KiB of a
request fail or end early, so the client verifies sizes: FSTAT of both handles first, then of the
destination after every block, which must reach the bytes copied so far. Progress counts only
verified blocks. A source that ends before the range, or an END OF FILE answer, fails with
`VIEWER_REMOTE_SHORT_SOURCE`; a short destination with an intact source fails with
`VIEWER_REMOTE_FAILURE`; an unreported size, or a destination already past the copy offset, gives
`ENOTSUP`, and the caller copies by streaming. Queue expiry rejects only its waiter, unless the
channel held credit through a whole metadata timeout without one reply: then the server is hung and
the channel closes. A metadata wire deadline starts when written and restarts while requests written
before it are still being answered. Sent cancellations retain wire credit until a reply arrives; an
undrained cancellation retires the channel after its deadline. A late handle from a canceled open is
closed by the client. Every CLOSE reply releases its tracked generation, including failed closes and
reused server slots. Metadata wire timeouts and malformed replies close the channel. Protocol errors
use `VIEWER_REMOTE_PROTOCOL`, cancellation `ABORT_ERR`. Server error messages are bounded display
text with control, format, line and paragraph separator, and default-ignorable characters stripped.
Raw bytes remain separate; callers must branch on codes. OpenSSH is single-threaded: the listing and
preview owners in packages 4 and 6 must LSTAT before OPEN, because opening a FIFO can block its
channel.

Names remain Buffers through decoding. `decodeListingName` exports a strict UTF-8 boundary with the
domain's 1,024-byte name limit. Invalid names produce inert error entries without a usable child
name. Exact `.` and `..` entries return `skip`; an empty READDIR NAME reply is a protocol error.
REALPATH results must be absolute; REALPATH and READLINK results reject NUL and paths over 4 KiB. A
packet-type allowlist on framing and on each writer's first byte, the desktop/domain source scan and
automatic fake-server assertions enforce the packet policy. The opt-in `VIEWER_TEST_SFTP_SERVER=1`
interop test uses the system SFTP subsystem over stdio, with a deny list and a temporary-root
request guard. SSH transport, authentication and full application qualification remain separate.

This corrects design fact 12: OpenSSH's plain v3 RENAME uses link/unlink only for regular files.
Other sources use a destination STAT, which follows links, then rename. Viewer first LSTATs the
destination and refuses unless it is absent, preserving dangling and looping links. A destination
created after that check can still race a non-regular source's rename, as with folder publication;
plain v3 offers no atomic no-replace guarantee for those sources.

### Operations and concurrency

Keep one Operations owner, one journal and one job model. Remote executors share source pins,
collision decisions, intent checkpoints, receipts, cancellation and validate-all-first Undo with
local operations.

A job on a server starts through the Operations owner's own entry for server jobs, which only a file
window of the person's reaches. The ordinary start refuses every server location, so a plan, a
paste, an automation or an agent's request cannot name one. A receipt that involves a server keeps
its steps on the server apart from its steps on this Mac. One request may name up to 1,000 items of
one server; it is one job with one receipt and one Undo. An item that fails is reported by name and
the rest go on, and an item inside another chosen folder goes with that folder.

This amends the single mutation queue in [ADR 0007](0007-spatial-workbench-resources.md). Transfers
to or from a server may run beside local jobs only when their footprints are disjoint. Compare
footprints per source, including source paths, destination paths and their parents; ancestor overlap
also serializes. Overlapping work retains execution and Undo order for that footprint. Global
exclusive work, quiesce and cancellation must cover every lane. WP8 and WP9 must establish these
invariants with concurrency tests before enabling parallel mutation. Separate lanes do not introduce
another journal or executor authority. WP8 established them for jobs on a server beside jobs of this
Mac and of other servers, with one lane per source compared whole; the rule is recorded in ADR 0007.
WP9 established them for copies and moves between this Mac and a server, which share this Mac's lane
only by footprint (links followed, names compared blind to case and Unicode form), while the jobs of
a server, transfers included, still compare whole; ADR 0007 records that too.

Cross-source moves copy and verify first, then move originals to their own side's Trash. Never
permanently unlink originals after a Mac-to-server or server-to-Mac transfer. Downloads receive the
quarantine attribute. Server Replace stages the new content and preserves the previous item in
server Trash; when server Trash is unavailable, a person's Replace keeps a previous-name copy. The
previous item, unchanged since the person chose, is set aside first and its step synced into the
receipt; only then does the new item take the name by the guarded rename, and when it cannot, the
previous item goes back while its name is free. Undo restores the new item's earlier place before
the previous item. A name that differs from the item's own only in case or Unicode form is never
offered for Replace. Failed partial transfers, and the partial file of a failed copy on one server,
go to server Trash; if that fails, preserve and report their recovery path. A copy on one server is
written under a hidden name in its destination folder, made by exclusive creation with permissions
0600, and takes its name by the guarded rename only once every byte is there, so no name a person
chose or was shown ever holds part of a file. The worker's copy is one request that reports its
bytes; a report restarts that request's deadline and nothing else. A folder's copy on one server is
walked first, within 10,000 items and 64 folders deep, following no link and refusing pipes, sockets
and devices. It is made inside a hidden folder in its destination folder, made with permissions
0700, where each item takes its final name; each folder gets its permissions and times after what it
holds, and the hidden folder takes the copy's name by the guarded rename only once the copy is
whole. Its Undo moves it to server Trash only while a proof of what it held then still matches.

A transfer between this Mac and a server, or between servers, keeps those rules on the server side
and the rules of a copy on this Mac on this Mac's side. When the original's own Trash refuses it, a
move ends as a copy: both items stay, the job fails saying so, and the copy keeps its Undo. Between
servers the bytes pass through this Mac's memory only, never its disk. Every downloaded file is
marked before it is published, and a file that cannot be marked is not kept; a download's
permissions never exceed what this Mac's umask gives a new file and never include setuid, setgid or
sticky. A name either side cannot take, and two names that one disk of this Mac would give one item,
are refused before anything is made. An upload whose item has Finder tags or a resource fork, which
SFTP cannot carry, says so once the copy is there.

A paste or a drop that names a server is one job of that same entry, started from a file window of
the person's. What the person copies on a server is held by the main process for every file window
of theirs; the system pasteboard gets only the items' addresses as text, never a file of this Mac or
a file URL, and once its change count moves, because anything else was copied in Viewer or in
another app, nothing is held, so a paste never takes an older copy for the last one. A drag of
server items carries an opaque token its window makes and the server's saved ID, never a path. The
main process keeps what the token stands for, one drag at a time, for two minutes and for ten
seconds after its window says it ended, and a drop takes it: correctness never rests on a custom
drag type's data reaching another window intact, though it did when tried (spike S3). Neither what
was copied nor a token is answered to an agent, a window an agent drives, Settings or a call made at
an agent's request.

### Server Trash and Undo

The SFTP client has no removal primitives. Do not encode `REMOVE`, `RMDIR`,
`posix-rename@openssh.com`, `hardlink`, `lsetstat`, `TRUNC` or `APPEND`, or size/uid/gid changes in
setstat. File creation uses exclusive creation; publication uses guarded plain rename with the
non-regular-source race documented above. Policy scans and fake-server packet assertions must
enforce the forbidden set.

Resolve the SFTP home with `REALPATH(".")`. Try `<home>/.local/share/Trash/{files,info}`, then
`<home>/.viewer-trash/{files,info}`. Candidate directories must not be links, must belong to the
home's uid and must not be group- or world-writable; the Trash root has mode 0700. Use a candidate
only when its `files` directory is on the item's filesystem, proved through statvfs fsid. Refuse
read-only, cross-filesystem, unsafe, full or otherwise unusable Trash and report the server's
reason. There is no permanent-delete fallback and no Empty Trash action for a server.

Sync the intent before creating `info/<name>.trashinfo` with exclusive creation. The record contains
the original absolute path and deletion time in freedesktop Trash format. Then rename the item into
`files/<name>` without replacing anything. If rename fails, keep the orphan `.trashinfo` and report
its path. Restoration also keeps the info file. Trash receipts retain source, destination, info,
identity, size, mtime, permissions and a bounded proof.

Undo validates every step before moving anything. It checks the ready connection, source version,
proof, free original name and original parent; a name that an earlier step of the same Undo frees
counts as free. The source version of an item on a server is its type and permissions, its owner,
its size and its modification second; a folder's size and time are not compared, since they change
with what the folder holds. A disconnected connection leaves Undo offered with a request to connect.
Remote outputs go to server Trash on Undo; same-filesystem moves rename back. Cross-source Undo
restores originals from their Trash before trashing the copied output. Proofs cover at most 10,000
entries and include relative paths, types, sizes, mtimes, permissions and link targets. SFTP v3's
one-second mtimes mean a same-second change that preserves size can go undetected. The restore list
restores only to original locations in v1.

### Search on a server

A search for names under a server folder walks it over SFTP on the walk lane, breadth first and at
most eight folders at once, and keeps nothing: no index on the server or on this Mac. It matches
names as a folder search on this Mac does (`src/domain/search/query.ts`); a query that names Finder
tags is refused, since an item on a server has none. It reads what each folder's listing says of its
items and asks nothing more but where a link the query could match leads, so that a link to a folder
matches as a folder, as on this Mac. A link is a match like any item and is never walked into. A
hidden item, and all that a hidden folder holds, is looked at only while the plane shows hidden
items. A folder the server does not let the account read, or that is gone, is counted and left out;
any other failure ends the search with the connection's own message. The Trash places of the account
(`<home>/.local/share/Trash` and `<home>/.viewer-trash`, compared by the path the server resolves)
are never entered, and a search started in one searches nothing. The names in the search exclusions
leave items out; the paths there are places on this Mac and are not used.

The walk stops at the first of four bounds in `limits.ts` and says which. 100,000 items looked at, a
fifth of what a folder search on this Mac reads, since every name crosses the connection. 10,000
folders listed, since each folder costs an open, two reads and a close: 40,000 requests for a tree
of small folders, which the items bound alone would let grow to 400,000. 20,000 matches, as on this
Mac. Two minutes, since the walk lane is shared with the server Trash's proofs. It also goes no
deeper than 32 levels below the searched folder, deeper than trees people name their files in and
short of where a looping mount makes a path too long for the server, and says when it left folders
out.

A search starts and stops only through its own route, which answers only a file window of the
person's; its reports go to that window and no other. A plane's new search ends the one before, and
leaving the folder, closing the window, Disconnect (through `quiesceConnection`) and Quit end it. A
running search holds its connection as a request does. It lives in the server folder's plane, in
memory, so nothing saved starts a search or a connection; the search plane's saved path stays a path
on this Mac until a package needs it widened.

### The size of a folder on a server

SFTP gives no total for a folder, so `src/desktop/remote/folder-sizes.ts` adds up what the listings
say, in a walk like a search's: on the walk lane, four folders at once, no link followed, no file
opened and nothing kept. It answers through the same three calls as a folder of this Mac, with the
same `FolderSizeTask`, so the size column, Calculate Size and the card of Quick Preview read both
alike. The route answers only a file window of the person's, and progress goes to that window alone.

It has a search's bounds of 100,000 items, 10,000 folders and 32 levels, and one minute; a
connection runs two at once. One that meets a bound keeps what it counted and sets `more`, and the
size then reads "More than 3.2 GB". A measurement ends with the card or window that asked for it, at
Disconnect and at Quit.

It starts when the person asks: **Calculate Size**, or **Space** on a folder, whose card is a
question about that folder. The top folder of a server waits for the button. A drag still measures
nothing on a server, since the person asked for no size.

### Terminals on a server

A terminal plane on a server runs `/usr/bin/ssh` with the file channels' options, `-t` in place of
`RequestTTY=no` (OpenSSH sets `-t` directly, ahead of any configuration file),
`ProxyCommand=/usr/bin/false`, `EscapeChar=none`, `--`, the host and one command. It gets no
endpoint and no `-M`, runs in BatchMode with `SSH_ASKPASS=/usr/bin/false`, and so ends rather than
signing in when its master is gone. Its environment is the channels' allowlist without `LC_ALL=C`,
with `TERM=xterm-256color`: Viewer adds no `SendEnv`, and no shell profile or other variable of this
Mac goes with it. Agent forwarding stays off.

sshd hands the command to the account's login shell as `-c` text, and that shell may be bash, zsh,
dash, ksh, fish or csh. POSIX single quotes do not cover them all: fish reads `\\` and `\'` inside
single quotes. The command is `exec /bin/sh -c '<script>' sh '<folder>' '<line>'`. `<folder>` and
`<line>` are printf formats holding letters, `/`, `.` and `_`, and a three-digit octal escape for
every other UTF-8 byte, digits and `%` included; `<script>` holds no quote, backslash, `!`, newline
or character outside ASCII. Each of those shells reads the same five words. `/bin/sh` decodes the
folder with printf, reading it with an `x` after it so that a final newline survives command
substitution, enters it or prints the line and stays in the home folder, then runs
`exec "${SHELL:-/bin/sh}" -l`. Before that it asks `locale charmap`: a server without the locale
this Mac names would run its shell in ASCII and show ș as `M-HM-`, so the script then sets `LANG`
and `LC_CTYPE` to `C.UTF-8` or `en_US.UTF-8`, whichever the server has. `LC_CTYPE` alone is not
enough: glibc refuses every setting when `LANG` names a locale it lacks. The folder is always
absolute, so neither `cd` nor printf reads it as an option. Its tests run the command through each
of these shells that the Mac has.

`Terminals` runs that ssh as one of its PTY sessions, so input, size, scrollback and close are a
local terminal's. Such a session keeps no output; `agentRead`, behind every agent route to a
terminal, answers for it as for an absent one; a local root's quiesce never reaches it; and input
sent from inside an agent's dispatch is refused. `RemoteTerminals` holds the connection
(`RemoteConnections.hold`) while the session runs, and wakes an idle master with `-O check`, never
with a sign-in. It is a quiescer of the connection: Disconnect, a lost master and Quit end a
server's terminals, each saying “The connection to <server> ended.”, before its master closes,
inside the two-second Quit budget. ssh's exit 255 makes Viewer ask the master, and only a master
that is gone counts as a lost connection.

Only the person starts one: **Open Terminal Plane** on a server folder (`server-terminal`,
`humanOnly`, `servers`, offered while the server is connected) and the `remoteTerminal` method,
which answers only the person's file window. Agent proposals and a model's command line refuse it. A
plane that a workspace reopens shows a Start panel naming the server and the folder; its one button
connects when it must, since a click is what lets a connection ask for a password. A saved terminal
plane on a server keeps its location and the profile marker `@viewer-server`, and nothing the shell
printed or the person typed.

### WebDAV mounts

An `https://` address in **Connect to Server…** is mounted by macOS, not by Viewer: a short-lived
helper, `viewer-webdav-mount`, calls `NetFSMountURLAsync` with no name and no password and lets the
system show its sign-in window, so the name and password go only to the system's WebDAV file system
and, if the person chooses, the Keychain. Viewer takes `https://` only; over `http://` the password
and the files would cross the network unencrypted, and Viewer says so. The window reads the address
before sending it: a host, an optional port and a path, without a user name, a password, a query, a
fragment or a control character. The address reaches the helper on standard input, never as an
argument, and the helper's environment holds who the person is and nothing else. Viewer saves
nothing about a mount, so nothing mounts at launch.

One route mounts, and it answers only a file window of the person's: agents, the windows they drive
and Settings are refused before the helper starts. Each window has one attempt at a time; Cancel, a
new attempt, closing the window, Quit and a two-minute deadline end it, and the helper cancels its
NetFS request. A folder this account has mounted already is opened, not mounted again. Each failure
is one sentence naming the server at most; nothing the server said is shown.

Once mounted, the volume is a volume of this Mac with the rules of every network volume: the system
Trash, or a refusal where the volume has none; local jobs and their Undo; FSEvents watching, which
does not see what others change on the server; a bounded walk for search. The WebDAV file system has
no exclusive rename, so a job there publishes through Viewer's reservation, an empty file that takes
the new name first. Viewer holds a reservation read-only on every volume: the WebDAV file system
locks a file on its server while it is open for writing, and a rename onto a locked file fails.
**Volumes** offers **Eject** for every volume on a server, since macOS calls a volume ejectable only
when a drive holds it.

### Persistence and edition boundaries

Write any job involving a remote location as `<id>.rjsonl`. New builds load local `.jsonl` and
remote `.rjsonl` receipts; older builds skip `.rjsonl` silently, without treating remote receipts as
damaged local logs. The journal remains a projection, not execution authority.

Widen saved folder, preview, terminal and search plane paths without a saved-state version bump.
When an older build reads that state, its salvage drops entire workspaces containing remote planes,
keeps other valid workspaces and preserves a backup. This downgrade behavior must be documented
before release. Remote planes stay outside portable project exports, definitions, captures,
favorites, recents, collections, baskets and agent roots.

SSH planes are direct-build-only in v1. The Store edition hides Servers and explains that SSH is
available in the direct download. Agents gain no remote browse, operation, terminal or connection
authority. WebDAV is a separate NetFS mount path; after mounting it uses local-volume rules. Its
helper is packaged in the direct build only. Store WebDAV support depends on spike S4 and is not
assumed by this decision: a mount is made by the system's agents, which the App Sandbox may not let
the app reach, and the mounted volume is outside the app's container.

## Spikes to run

S1, S2, S3, S5 and S6 have results, summed up below the table and recorded with their method and
numbers in [Remote planes spikes](../research/remote-spikes.md). S4's direct half has results too,
in [Remote planes](../research/remote-planes.md); its Store half is pending.

| Spike | Question to resolve                                                                                                        |
| ----- | -------------------------------------------------------------------------------------------------------------------------- |
| S1    | Exercise `ssh -f -M` with ControlPersist and the askpass relay; establish Local Network attribution on macOS 15 and later. |
| S2    | Measure `READDIR` pipelining and reply ordering on OpenSSH.                                                                |
| S3    | Verify HTML5 custom-type drag between BrowserWindows.                                                                      |
| S4    | Exercise NetFS WebDAV in direct and Store builds.                                                                          |
| S5    | Check statvfs fsid on ext4, xfs, btrfs subvolumes, zfs, NFS homes and macOS.                                               |
| S6    | Compare Swift helper startup time with the Electron binary.                                                                |

**S1, a status.** The loopback `sshd` tests show the master as Viewer starts it (`ssh -f -N` with
`ControlMaster=yes` and `ControlPersist=600`; `-M` is never passed, as above), one sign-in with a
locked key whose questions OpenSSH puts to the compiled `viewer-askpass` and the relay answers, that
master reused by all three lanes and after the idle close, and no channel signing in once it is
gone. Local Network attribution on macOS 15 cannot be shown on loopback. It stays a check at the
screen with the packaged direct build, whose steps
[the spike record](../research/remote-spikes.md#s1--master-reuse-the-askpass-relay-and-local-network-status)
gives.

**S2.** OpenSSH 9.8p1's `sftp-server` handles one request at a time and answers in the order the
requests came; several `READDIR` outstanding on one handle get successive parts of the folder, at
most 100 names each, every entry once, then END OF FILE. Its manual page promises none of this, and
the client matches replies by ID anyway. Eight folders listed at once is a sound bound for a search:
over pipes it gets nearly all of what 32 get, and over a distant link, modeled as delay only, a walk
costs four round trips per folder, so 1,000 small folders take about 12 s at 20 ms and 52 s at 100
ms. Pipelined `READDIR` is worth building for big folders on such servers: 16 outstanding listed
10,000 entries in 1.0 s instead of 11 s at 100 ms, and saved a fifth over pipes. Other servers,
bandwidth and SSH's channel window are not measured.

**S3.** On macOS 15.1 with Electron 45.1.0, a drag a person made from a server's folder in one
window to a folder of this Mac in another carried its types and its token, and the file was copied.
The rule above stays: nothing depends on it.

**S4, the direct half.** The gated test `tests/remote-webdav-netfs.test.ts` (`VIEWER_TEST_WEBDAV=1`)
mounts a throwaway Apache WebDAV server on loopback through NetFS and passed on macOS 15.1: the
folder mounts in about 0.3 s as `webdav, nodev, noexec, nosuid`, a second mount of it answers that
it is mounted already, a closed port answers 61 and a missing folder 19, FSEvents shows this Mac's
own changes and not the server's, Spotlight does not index the volume, and Viewer's eject unmounts
it. The volume has no exclusive rename, and a file open for writing is locked on the server, which
is why a reservation is held read-only. The system's sign-in and certificate windows, Move to Trash
on the volume and the Store half, which needs a signed, sandboxed build, are still to check.

**S5, the macOS part.** `statvfs@openssh.com` gives each APFS volume its own fsid, two volumes of
one container and the sealed system snapshot beside Data included, and a firmlinked path the volume
it is on; the values stayed the same across four server starts. A Mac's home and its Trash therefore
agree, and an item on another volume is refused, as the rule intends. ext4, xfs, btrfs subvolumes,
zfs and NFS homes are still open: `tools/remote-spikes/fsid.ts <destination>` reads them on a
person's own server.

**S6.** Warm, the compiled helper relays a question in about 6.5 ms and Electron run as Node in
about 54 ms; from a fresh copy, about 0.1 s against 1.6 s. The numbers keep the Swift helper, and
the packaged app's `RunAsNode` fuse is off, so its Electron binary could not be the helper without
turning that fuse on.

## Consequences

System OpenSSH preserves existing authentication and host-key policy without another SSH dependency.
The reserved location boundary keeps local authority explicit. Remote metadata offers weaker change
evidence than local identities, and server Trash can be unavailable. Those cases require refusal or
preserved recovery paths. Concurrent lanes require footprint and cancellation evidence in addition
to transport tests. Native authentication, real-server behavior and interactive flows remain
unqualified until their later packages and spikes provide evidence.

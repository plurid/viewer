# Remote planes over OpenSSH and WebDAV

Viewer currently reaches other machines only through macOS network mounts (**Connect to Server…**
for `smb`, `afp`, `nfs`, `ftp` and `cifs`). This page records the remote planes plan from
[ADR 0023](../adr/0023-remote-planes-over-system-openssh.md): native SSH/SFTP browsing, file
operations, previews, remote terminals, bounded search and WebDAV mounts.

Remote planes stay off in shipped builds (`VIEWER_REMOTE=1` required, direct macOS build only) until
every package and its qualification finish.

## What is built (packages 1 to 13)

Thirteen packages are in the codebase behind `VIEWER_REMOTE=1` in the direct build. A person can
save a server, connect to it, browse its folders as a list or as tiles with their pictures'
thumbnails, open a file of up to 64 MB in a preview plane, a larger video, sound or PDF read in
ranges, and a file whose reader needs one on this Mac from a private copy, rename an item (onto a
taken name too, where Replace puts the item that had it in the server's Trash), duplicate a file, a
link or a folder, move an item to the Trash of their account on the server, undo each of these and
put an item of that Trash back, search a server folder and its subfolders for names, open a terminal
on the server in a folder, and copy or move items between this Mac and a server, between two
servers, and between the folders of one. Nothing else on a server can be changed by Viewer itself. A
person can also mount an `https://` WebDAV folder through macOS and open it as a volume of this Mac.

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
   Kind and Size (in a plane too narrow for the four, as one beside the folder of this Mac it copies
   to or from, Kind goes first, then the date, then the size), and the connection's state in place
   of the list when the server can not be read (not connected, connecting, reconnecting, needs
   sign-in, offline, unreachable, changed host key with no way past it). The sidebar gains a
   **Servers** group once a server is saved; **Settings → Servers** adds, edits and removes servers;
   **Connect to Server…** opens a saved server from its name or from an `ssh://` or `sftp://`
   address and says where to add one it does not know. A server folder's view stays on its plane: it
   is no recent folder, has no folder settings and does not move a paired plane.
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

8. **Jobs on a server (package 8).** A rename in a server folder, a copy of a file, a link or a
   folder beside it, and a move to the server's Trash (item 7), is a job of the one operations
   service (`Operations` in `src/desktop/operations/operations.ts`), listed in **File Operations**
   beside the jobs of this Mac and undone from there or with ⌘Z. `RemoteExecutor` in
   `src/desktop/operations/remote-executor.ts` runs its steps on the server.
   - **Who starts one.** `Operations.startRemote`, which only the `remoteOperate` method reaches,
     and that method answers only a file window of the person's. `Operations.start` still refuses
     every server location, so a plan, a paste, an automation and an agent's request cannot name
     one. The request is a rename of one location to one name, a copy of one location beside it, or
     a move of one location to the server's Trash, with no other field.
   - **The rename.** In the folder the server resolves the item's folder to, by the guarded rename
     that never replaces. A link is renamed itself. The item keeps its name, and the job fails
     saying why, when the item is the home, a system folder, a Trash, an item of one or a folder
     holding one, when the new name would stand where a Trash goes, and when the path would be
     longer than the server allows. When another item has the new name, the job stops at its prompt
     in **File Operations**, as a job of this Mac does, and the person chooses **Skip** (nothing
     changes), **Keep Both** (the item takes the first free name beside the other one,
     `taken copy.txt`) or **Replace**; Cancel ends the job. Another spelling of the item's own name,
     in case or Unicode form alone, is refused instead of asked about: on a disk that does not tell
     them apart it names the item itself, which must never be offered for Replace.
   - **Replace.** The item that has the name is checked first: when it changed on the server after
     the person chose, it is kept and the job fails. It then goes to the server's Trash, with its
     Trash step in the job's record before anything else is asked of the server; only then does the
     renamed item take the name by the guarded rename. When the Trash cannot take it (no safe Trash,
     another disk, a full or read-only disk), it stays beside its name under a previous one,
     `taken (previous).txt`, then `taken (previous 2).txt`, as on a volume of this Mac without a
     Trash, and the finished job says so. When the renamed item cannot take the name, the item that
     had it goes back at once if the name is still free, and the job fails having changed nothing;
     when another item took the name meanwhile, the job fails, says where the replaced item is and
     keeps its Undo. A rename whose answer was lost with the connection is found done. The job's one
     Undo puts the renamed item back first, then the replaced item, out of the Trash or from its
     previous name; every step is checked before either moves, and the name the first step frees
     counts as free for the second. The steps are `RemoteExecutor.replace`, which takes any item a
     server job puts under a taken name, so a later package's transfer or paste can use it. An agent
     can never Replace: only the person answers a prompt (`resolveCollision`).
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
     with nothing made, when the item is a pipe, a socket or a device, when it is an item of a
     Trash, and when the server's disk is read-only or has less room than the file's size. A file
     that changed while it was being copied fails the job too.
   - **A folder's copy.** The folder is walked first, on the walk lane, before anything is made: at
     most 10,000 items with the folder itself and 64 folders deep (`copyFolderItems` and
     `copyFolderDepth` in `src/domain/remote/limits.ts`). Links inside are copied as links and never
     followed. The job fails saying why, with nothing made, when the folder is over either limit,
     holds a pipe, a socket, a device or a name that is not text, holds the account's Trash, or when
     the server's disk is read-only or has less room than its files' sizes together. The copy is
     made in a hidden folder beside the original (`.photos copy.viewer-copy-<12 hex digits>`), made
     with permissions 0700, so no other account can open it while it is incomplete. Inside it every
     item takes its final name at once, in the order of the walk: a folder by `mkdir`, a file by the
     same `copy` request as a file's copy, a link by `symlink`, all on the transfer lane. Then each
     folder, the deepest first, is given its original's permissions and times (`setstat`, which the
     worker sends for a folder only), and the hidden folder last, so the server dates no folder
     after its time was set. The job's progress counts the bytes of every file in the tree. The
     original is walked again once the copy is whole; an item added, gone or changed in the meantime
     fails the job, as does an item copied with fewer or more bytes than the walk found. The copy
     then takes its name by the guarded rename, as a file's does. Cancel stops between two items and
     inside a file's copy. An unfinished copy goes to the server's Trash as one folder, or stays
     under its hidden name and is named among the recovery paths.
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
     an Undo whose answer was lost finds the copy there and ends. A folder's copy records more: a
     proof of every item the copy held once whole (each relative path, kind, permissions, file size,
     time and link target), as a folder on this Mac does for its output. Its Undo walks the copy
     again and moves it to the server's Trash only while that proof matches, so an Undo after a file
     inside was edited, or an item added or taken away, is refused and stays offered. There is no
     Redo for a job on a server.
   - **In the window.** A server folder's plane has **Rename…** (`server-rename`), which asks for
     the name in the dialog a folder on this Mac uses, with the server named in its title. The
     cursor stays on the item once it is renamed. The command is a person's: a custom action cannot
     run it and an agent is offered none. Return still opens the item in a server folder, so the
     command has no key. A rename that stops at its prompt opens **File Operations**, whose prompt
     says that Replace moves the existing item to the Trash of the account on the server first; the
     cursor goes to whichever name the item ends with. **Duplicate** (`server-duplicate`, ⌘D) copies
     the item under the cursor and asks nothing; the cursor goes to the copy once it has its name,
     when the person has not moved it to another item meanwhile. A folder is copied in the same way,
     with all it holds. Like **Rename…**, it is a person's command.
   - **Beside the jobs of this Mac.** The one queue has a lane for this Mac and one for each server
     connection, and a job's lanes are the sources its paths are on. A queued job starts once none
     of its lanes has a job in progress and no job queued before it shares one: the jobs of this Mac
     keep one order, the jobs of each server keep theirs, and a job on a server runs beside the jobs
     of this Mac and of other servers, also while one of them waits at its prompt. Two jobs of one
     source never run together, whatever their paths. Exclusive work, an Undo among it, still waits
     for every lane, or runs beside prompts that every job in progress waits at; quiesce,
     cancellation and close reach every lane, and a record that cannot be saved stops the jobs in
     progress in all of them. `tests/operations-lanes.test.ts` holds the rule, as
     [ADR 0007](../adr/0007-spatial-workbench-resources.md) records it.
   - **Not in this part.** A copy into another folder (paste and drag are package 10), and with it a
     Replace by a copy.

9. **Search on a server (package 12).** `RemoteSearch` in `src/desktop/remote/search.ts` searches
   for names under one server folder; what it says is in `src/domain/remote/search.ts`.
   - **The walk.** Breadth first over SFTP on the walk lane, at most eight folders listed at once
     (`searchFoldersAtOnce`), so a search never delays a folder's listing on the browse lane. It
     reads each folder's names and what the listing says of each item, and asks the server nothing
     more but where a link the query could match leads, for at most 2,000 links: a link to a folder
     then matches and opens as a folder, as on this Mac. It keeps nothing: no index, on the server
     or on this Mac.
   - **Matching.** As a folder search on this Mac: the same query language, case and accents
     ignored, a word anywhere in the name, and the same terms (`ext:`, `kind:`, `size>`,
     `modified<`, `is:`, `OR`, `-`). `path:` reads the path on the server. A query that names Finder
     tags is refused, since an item on a server has none. A hidden item, and all that a hidden
     folder holds, is looked at only while the plane shows hidden items. The names in the search
     exclusions of **Settings → Search** are left out; the paths there are places on this Mac and
     are not used.
   - **What it does not enter.** A link, to a folder or not, is a match like any item and is never
     walked into. The Trash places of the account are never entered nor searched from, known by the
     path the server resolves, so a link to the home that is searched finds them too. A folder the
     server does not let the account read, or that is gone, is counted and left out, and the search
     goes on; any other failure ends it with the connection's own message.
   - **Bounds**, in `src/domain/remote/limits.ts`: 100,000 items looked at (`searchVisited`), 10,000
     folders listed (`searchFolders`), 20,000 matches (`searchResults`), two minutes
     (`searchTimeoutMs`) and 32 levels below the searched folder (`searchDepth`). The first four
     stop the walk; the depth leaves the folders below it out. Each is said in a sentence, such as
     “Stopped after 100,000 items.” or “Folders more than 32 levels below this one were not
     searched.” Why these values were chosen is recorded in
     [ADR 0023](../adr/0023-remote-planes-over-system-openssh.md#search-on-a-server).
   - **Lifetime.** A plane's new search ends the one before. Closing the search row, leaving the
     folder, closing or reloading the window, Disconnect, a lost connection and Quit end it. A
     running search holds its connection as a request does, so the connection does not idle out
     under it. Its reports go to the window that asked and no other.
   - **In the window.** A server folder's plane has **Search This Folder…** (`server-search`, with
     the name of the command for this Mac but not its ID, which an agent may ask for) and the
     header's search button. The search row is a folder's on this Mac: without **Subfolders** it
     filters the listed items and asks the server nothing; with it the rows are the matches, sorted
     as the list is, each followed by its folder below the searched one. The line under the field
     says how many items were checked while the search runs, then what ended it, and opens on what
     was left out. **Cancel search** stops it. A match opens as the plane's items do. The search
     runs only while the server is connected and never connects for it. The command and the
     `remoteSearch` method are the person's: a custom action cannot run the command, an agent is
     offered neither, and the method answers only a file window of the person's.
   - **Not in this part.** A search plane on a server: a saved search plane's folder is still one on
     this Mac, and a server folder's search lives in its plane, in memory, so nothing saved starts a
     search or a connection at launch. Content search stays out of v1.

10. **Terminals on a server (package 11).** A terminal plane runs the login shell of the person's
    account on a server, in a server folder, through the connection's master. `RemoteTerminals` in
    `src/desktop/remote/terminals.ts` holds the connection and builds the one command; `Terminals`
    runs it in its PTY worker and owns the plane's session as it owns a shell of this Mac: input,
    size, scrollback and close.
    - **The ssh.** `/usr/bin/ssh` with the file channels' options and `-t` in place of
      `RequestTTY=no`, through the control socket with `ControlMaster=no`, `BatchMode=yes` and
      `ProxyCommand=/usr/bin/false`, no endpoint and no `-M`, then `EscapeChar=none`, `--`, the host
      and the command. A master that is gone ends the terminal; it never signs in. With no escape
      character every key goes to the server. The environment is the channels' allowlist without
      `LC_ALL=C`, with `TERM=xterm-256color`. Nothing of a shell profile of this Mac goes with it,
      and Viewer adds no `SendEnv`; what the person's ssh configuration sends (macOS's own sends
      `LANG` and `LC_*`) can only come from that allowlist.
    - **The folder.** sshd gives the command to the account's login shell as `-c` text. It is
      `exec /bin/sh -c '<script>' sh '<folder>' '<line>'`: the folder and the line are printf
      formats in which every byte other than a letter, `/`, `.` and `_` is a three-digit octal
      escape, and the script holds no quote, backslash, `!`, newline or character outside ASCII.
      bash, zsh, dash, ksh, fish and csh all read the same five words, and no part of a name reaches
      a parser as code: `/bin/sh` decodes the folder with printf, enters it, and becomes the
      account's shell as a login shell (`exec "$SHELL" -l`). A folder it cannot enter leaves the
      shell in the home folder after one line: “Viewer couldn’t open this folder on the server, so
      the shell starts in your home folder.” `src/domain/remote/terminal.ts` builds the command. Its
      tests run it through bash, zsh, dash, ksh, sh, tcsh and csh on this Mac with 52 folder names
      chosen to break quoting (quotes, `$`, backticks, newlines, a leading `-`, `~`, globs, `%`,
      backslashes, a name that breaks POSIX quoting in fish, non-ASCII); fish is not part of macOS
      and runs where it is installed.
    - **Its connection.** A running terminal holds its connection, so the idle close waits for it as
      it waits for a plane. An idle connection's master is asked with `-O check` before a terminal
      starts, never signed in again. Disconnect, a master found gone and Quit end the server's
      terminals before its master, inside Quit's two-second budget; each one's last line is “The
      connection to Build box ended.”, and under it stands one button, **Connect to Build box**,
      which connects and starts a new shell in the plane. ssh ends with 255 when its master went
      away, and so does a shell that chose 255: Viewer asks the master, and says the connection
      ended only when the master is gone.
    - **In the window.** A server folder's plane has **Open Terminal Plane** (`server-terminal`),
      offered while the server is connected. The plane's title is “Terminal on Build box · site”,
      with the folder as it is typed (`al@build:/srv/site`) in its tooltip, and its shell starts at
      once. A terminal plane on a server that a workspace reopens connects nothing: it shows a Start
      panel naming the server and the folder, with **Start Terminal**, which connects first when it
      must. The saved plane keeps its server location and nothing the shell printed or the person
      typed. **New Terminal Plane** from a server folder opens a shell of this Mac, where new planes
      start when no folder of this Mac is in front.
    - **The person's only.** The command cannot run from a custom action, a model's command line
      refuses it, and an agent is offered none. The `remoteTerminal` method answers only a file
      window of the person's. An agent's `read_terminal`, the folder check before it and its
      terminal input reach `Terminals.agentRead`, which answers for a terminal on a server as for
      one that is not there and keeps none of its output; input sent from inside an agent's command
      is refused the same way. Shell profiles, saved execution grants and workspace commands still
      start shells of this Mac only.

11. **Previews, the rest (package 6).** A large video, sound or PDF on a server shows without being
    read whole, a reader that needs a file on this Mac reads a private copy of it, a server folder's
    Grid shows its pictures' thumbnails, and a preview follows its file.
    - **Range reads.** `RemoteFiles.open` in `src/desktop/remote/files.ts` reads a file of up to 64
      MB whole, as item 6 does. A larger file whose reader works from ranges, a video or sound
      (`media`) or a PDF, is not read there: `Resources` grants it as a ranged resource
      (`Resource.ranged`), and the preview route answers each `Range` request its reader sends by
      reading that range from the server as the reader pulls it (`RemoteRangeFile` in
      `src/desktop/remote/ranges.ts`). A video element asks for its head and then for where it
      plays; the PDF reader goes through a `PDFDataRangeTransport`
      (`src/renderer/previews/pdf/ranged.ts`) that asks for the chunks its pages need, 512 KB at a
      time. One server read takes at most `previewRangeReadBytes` (2 MiB), on the transfer lane with
      its stall rule, and all previews run at most `previewRangeReads` (8) at once, so the main
      process holds at most 16 MiB of them; nothing is read ahead of the reader, and a reader that
      stops cancels the read under way. What a reader keeps of what it read is its own: a video's
      buffer, the pages pdf.js loaded.
    - **One version.** The read primitive takes the size and time the file had when its preview
      opened it, and compares them with the open handle's `fstat` before and after its bytes are
      read. When they differ, or the file is gone, no more of it is read, later ranges are refused
      without asking the server, and the person's window hears `remote-preview-ended`: the plane
      says “It changed on the server while Viewer read it.” or “It is no longer on the server.”,
      with **Try Again**. A range that came back shorter than asked counts as a change.
    - **What stops the reads.** Closing the plane releases the resource and stops its read under
      way, closing the server handle. A disconnect quiesces every ranged file of that connection
      (`RemoteFiles.quiesce`); the plane then shows the server's state, and reads the file again
      when it is back, since unlike a file read whole it cannot be shown without its server. Only a
      file window of the person's gets a ranged resource, through the same `remoteRoute` check as
      item 6, and only that window hears that it ended.
    - **Readers that need a file on this Mac.** They read a copy from the cache, below. A picture
      over 64 MB stays refused, since the picture reader reads at most 64 MB, and so does a font
      over 64 MB (its reader takes at most 32 MB) and an HTML page, whose reader would need the
      files around it; each says “Viewer previews files up to 64 MB from a server.” with the file’s
      size. A PDF on a server is not offered for printing.
    - **The cache.**
      - **What it copies.** `RemoteFiles.open` hands a server file to `RemoteCache` in
        `src/desktop/remote/cache.ts`, whatever its size, when its reader needs a file
        (`serverCopyReaders` in `src/domain/remote/copies.ts`): an archive or a compressed file, a
        SQLite database, an Office document up to the Office reader's 64 MB, a picture this Mac
        renders from a file (HEIC, RAW, TIFF), a PostScript file. A text, code or data file is
        copied only over 64 MB, and its reader shows its first 4 MB as it does a file of this Mac. A
        video is read in ranges and copied only when its player can not play it and it needs its
        compatibility copy (`copyLater`). `Resources` grants the copy as a file of its own
        (`grantCopy` in `src/desktop/previews/resources.ts`), served under the server file's name.
      - **Limits.** At most `previewCacheFileBytes` (256 MiB) a file, refused with “Viewer previews
        files up to 268.4 MB from a server. This one is …”, and `previewCacheTotalBytes` (1 GiB) in
        all; at most `previewCacheCopies` (2) copies are made at once, so a large one does not hold
        up the next and range readers keep room on the transfer lane. A copy starts only when the
        disk keeps `previewCacheSpareBytes` (1 GiB) free besides it, else “This Mac’s disk has too
        little free room to copy this file for its preview. It needs … free.” When the copies would
        pass the total, the least recently used one no preview holds goes first; a held copy is
        never evicted, and when none is left “Previews of large server files hold all 1.1 GB Viewer
        keeps for copies. Close one of them, then try again.”
      - **The folder and its files.** One folder, `server-preview-copies` in Viewer's data folder,
        made with mode 0700 and checked at every use (`CacheFolder.verify`): a folder and not a
        link, the user's, mode 0700. Otherwise nothing is copied, nothing there is changed or
        removed, and the plane says “Viewer’s folder for copies of server files is a link, another
        account’s, or open to others, so the file was not copied.” with how to move it to the Trash.
        A copy is created with `O_EXCL` and `O_NOFOLLOW`, mode 0600, under 32 random hexadecimal
        digits; an extension comes only from `copyExtensions`, the suffixes the archive reader goes
        by (`.tar.gz`, `.7z`, `.zst` and the others), never any other part of the server's name. A
        finished copy is quarantined as a download is (`quarantineAttachment`), so it is never
        opened by another program or run.
      - **One version, progress and Cancel.** The copy is read on the transfer lane,
        `readBytesPerStream` (8 MiB) at a time, each read with the size and time the preview opened;
        a file that changes ends with “It changed on the server while Viewer read it.” and its part
        is unlinked. The plane shows “Copying “name” from server to this Mac for its preview…” with
        a progress bar and **Cancel** (`ServerCopy` in `src/renderer/remote/ServerCopy.tsx`), from
        the `remote-preview-progress` event, which carries the request's ID and byte counts only and
        goes to the person's window that asked. Closing the plane, Cancel, Disconnect (`quiesce`)
        and Quit stop a copy; a second plane of the same file shares it, and it stops when the last
        one lets go.
      - **Unlinking.** `unlinkCacheCopy` in `src/desktop/operations/removal.ts`, called only by
        `unlinkCopy` in `cache.ts`, unlinks one file at a time after checking again with `lstat`: a
        copy's name, directly in the checked folder, a regular file and not a link, the user's, and,
        for a copy of this session, the device and inode it had when it was made. An agent's
        operation can not call it. A copy is unlinked when its making ends unfinished, when a newer
        copy of its file replaces it, on eviction, at Disconnect, and at Quit within
        `quitTimeoutMs`, ready copies first; at the next start a sweep unlinks the copies an abrupt
        end left, files of the name pattern only, and leaves anything else, a link or a folder
        included, as it is. `tests/remote-cache-policy.test.ts` fails when another file under
        `src/desktop/remote/` or `src/renderer/remote/` gains a removal or the function loses a
        check. The rule is a standing exception to the removal policy in `AGENTS.md`, approved on
        2026-12-21.
      - **A person's only.** A copy is made for a file window of the person's, through the same
        `remoteRoute` check as a ranged resource; an agent and an agent-driven window get none. The
        copy's path is not sent to the renderer: the document route gives the server path, an
        archive entry and a PostScript preview are named by it, and an IPC error or diagnostics
        entry has the folder's path replaced by “a copy of a server file”. A copy is never printed,
        edited (the text reader would write beside it) or rendered as an HTML page with its folder.
    - **Thumbnails.** A server folder has a Grid besides its list (**Grid View** and **List View**,
      `view-grid` and `view-list` marked as working on servers, and the plane's View button), as a
      folder on this Mac shows its pictures: tiles, a picture of up to `thumbnailImageBytes` (16 MB)
      in a format the image processor reads from bytes alone (JPEG, PNG, WebP, AVIF, GIF, TIFF) with
      its thumbnail, any other item with its icon. `GridView` in `src/renderer/explorer/views.tsx`,
      the Grid of a folder on this Mac, makes only the rows in view, so only their pictures are
      asked for, and asks under an ID; a tile that scrolls away or whose folder changes lets go of
      that ID, and the request stops (`release`). `RemoteThumbnails` in
      `src/desktop/remote/thumbnails.ts` looks at the item (following a link), reads the picture
      whole as a thumbnail on the browse lane, so the worker runs at most two of a connection's at
      once and a listing goes first, with each read checked against the version it began with, and
      hands the bytes to the thumbnails owner of this Mac's files (`Thumbnails.fromBytes`), which
      has the image processor make a PNG of them, takes a decoder's turn as a file's thumbnail does,
      and keeps the result in the same cache, under a key naming the picture's version. At most two
      pictures are held for all servers at once, 32 MB, and only until their thumbnail is made;
      nothing is written to disk. The `thumbnail` method takes a server location for a file window
      of the person's only. A server picture of more pixels than its preview draws, and of up to 16
      MB, now shows that thumbnail in its preview, as a picture on this Mac does. HEIC, RAW and the
      other formats this Mac decodes from a file, and an animated picture, show their icons.
    - **A preview that follows its file.** A plane showing a server file follows it as a plane of
      this Mac follows its own (`PreviewHost`), with what a server can tell (`useServerFileFollow`
      in `src/renderer/remote/follow.ts`). A rename of Viewer's, a job of the one queue that this
      window saw finish, moves every preview plane of the window that shows the file, or a file in a
      folder it renamed, to the new place (`followServerRenames` in
      `src/renderer/state/server-follow.ts`), and its Undo moves them back: a file read whole goes
      on showing what was read, under its new name, and a file read in ranges is read again there. A
      server gives no identity that survives a rename, so another program's rename looks like the
      file going. The plane watches its file's folder through the folder views' own polling
      (`watch`, shared with a folder plane watching the same folder and counted in
      `pollFoldersPerConnection` like one), and on `folder-changed`, which a job's `changed` also
      sends, looks at the file once (`stat`, on the browse lane). Another size or time reads it
      again. No file there ends the preview with “It was moved to the server’s Trash.” when a job of
      Viewer's moved it or a folder holding it, and “It is no longer on the server.” otherwise; a
      move to the Trash by a job of Viewer's says so as soon as the job is over, with no request,
      and one that was over before the file was read is not taken for its going. A link is followed
      no further than itself, since its own entry is not its file's. No SFTP watch or polling of its
      own is added. One gap is known (2026-12-21): the first look at a folder that no plane has
      listed only sets what later looks compare with, so a preview open with no folder plane on its
      folder does not notice what another program does to its file before that first look, five
      seconds and the listing's time after it opened, until something else changes in the folder.
      Closing it needs the first look to report to that plane; a preview beside its folder's plane
      has no such gap, since the plane's listing is what the looks compare with.
12. **WebDAV mounts (package 13).** With `VIEWER_REMOTE=1`, an `https://` address in **Connect to
    Server…** is mounted by macOS through NetFS, and Viewer opens the volume in the files plane the
    person is in, as a volume chosen in **Volumes** opens. `WebDAVMounts` in
    `src/desktop/remote/webdav.ts` runs the mount; what it accepts and says is in
    `src/domain/remote/webdav.ts`.
    - **The address.** Read in the window before anything is sent: `https://` (or its alias
      `davs://`), a host, an optional port from 1 to 65535 and a path, at most 2,048 characters
      (`webdavAddressCharacters`). No user name or password, no `?` or `#`, no control or invisible
      character, a path of at most 4,096 bytes once decoded. `http://` and `webdav://` are refused
      with “Viewer mounts WebDAV servers only over https://. Over http://, your password and your
      files would cross the network unencrypted.” A name or password in the address is refused
      without being repeated and never leaves the window. A saved server whose name is exactly what
      was typed still comes first.
    - **The helper.** `viewer-webdav-mount` (`tools/webdav-mount.swift`, built by
      `tools/build-helpers.ts` and packaged in the direct build only) takes the address on standard
      input, never as an argument, with an environment of `PATH`, `HOME`, `USER`, `LOGNAME`,
      `TMPDIR`, `LANG` and `__CF_USER_TEXT_ENCODING`. It calls `NetFSMountURLAsync` with no name and
      no password and lets the system show its own sign-in window: the name and password go from
      that window to the system's WebDAV file system and, if the person chooses, the Keychain.
      Viewer never sees, logs, stores or passes one. The helper answers one line: where the volume
      was mounted; where this account already has the same folder mounted (same scheme, host, port
      and path, found in the kernel's mount list before the server is asked); or the NetFS status.
      It refuses anything but `https://`, and leaves NetFS's refusal of this Mac's own addresses in
      place.
    - **Lifetime.** One attempt per window. **Cancel** in the dialog, a new attempt, closing or
      reloading the window and Quit end it: Viewer sends SIGTERM, the helper calls
      `NetFSMountURLCancel`, and the system's sign-in window goes with the request. Viewer gives up
      after two minutes (`webdavMountTimeoutMs`) the same way, and the helper stops by itself after
      150 seconds or when Viewer exits. Viewer saves nothing about a mount: no address and no mount
      point. A files plane left on the volume keeps its path as any plane does, so after a restart
      it shows what a plane on a disk that is not connected shows, and nothing mounts at launch.
    - **Failures.** One sentence each, naming the server at most: a path the server has no WebDAV
      folder at, a server that cannot be reached, a certificate this Mac does not trust, a sign-in
      cancelled or refused, a folder already mounted that the helper could not find (“Open it from
      Volumes.”), two minutes passed, and a missing helper or one that stopped without an answer. A
      status Viewer does not know reads “macOS could not mount files.example.com (error -6602).”
      Nothing the server said is shown. The statuses come from the NetFS, NetAuth, POSIX and Secure
      Transport headers (`webdavStatusFailure`). Spike S4 got two of them from a real server: 61
      from a closed port, and 19 (`ENODEV`) from a path the server has no folder at, which reads as
      the missing folder it is. With no window to ask in, a folder that wants a sign-in came back as
      19 too, and a certificate this Mac does not trust held the request for about a minute; in the
      product the system's own windows ask first.
    - **Who can mount.** The `remoteMount` method answers only a file window of the person's, as
      `remoteSearch` does: an agent, a window an agent drives and Settings are refused before the
      helper starts, and a build without servers (the Store's included) has no service behind it.
      **Connect to Server…** keeps its rule: it opens the dialog only, so an agent or a custom
      action can show the dialog but cannot submit an address.
    - **Once mounted.** The volume is a volume of this Mac on a server, with the rules every network
      volume has. What a person gets; spike S4 recorded the first four against a real mount on
      2026-12-21, all but the Trash, which a run that may remove nothing does not try:
      - **Trash.** Move to Trash asks macOS. Where the volume has no Trash, as for most network
        volumes, the item stays and Viewer says “notes.txt was not moved: this volume has no Trash,
        and Viewer never deletes items.” A Replace there keeps the old version beside the new one.
      - **Undo.** Rename, move and copy on the volume are jobs of this Mac with their Undo. The
        WebDAV file system has no exclusive rename (`ENOTSUP`), so Viewer's reservation stands in
        for it (`renameExclusive`): an empty file takes the new name, and the item is renamed onto
        it. Viewer holds that file read-only. macOS locks a file on the server while it is open for
        writing, and the spike's first run, with the reservation held for writing, failed with
        `EBUSY` and left the empty file and an empty `.viewer-rename-…` folder on the server; held
        read-only, the rename went through. An empty reservation left by a rename that fails for
        another reason goes to the Trash, or, with no Trash, stays and the job says where.
      - **Watching.** A plane watches the folder as on a disk (FSEvents, and the `/Volumes` watch
        for an unmount). Changes made through this Mac show; a change someone else makes on the
        server raised no event in the spike's five seconds, and shows once the folder is read again.
        Viewer does not poll.
      - **Ejecting.** **Volumes** offers **Eject** for every volume on a server, a WebDAV, SMB, AFP
        or NFS mount alike, since macOS calls a volume ejectable only when a drive holds it. Eject
        ends Viewer's own work under the volume first, then asks macOS to unmount it. In the spike
        macOS listed the mounted folder as not ejectable and as not local, and Viewer's eject
        unmounted it.
      - **Search.** A folder search walks the volume over the network with this Mac's bounds
        (500,000 items, 20,000 matches) and no time bound. Spotlight does not index a WebDAV volume
        (`mdutil` said “Indexing disabled” of the spike's), so the walk alone answers. A WebDAV
        folder has no Finder tags, so `tag:` finds nothing there.
      - **Previews.** A file opens and previews as from a disk. A preview or thumbnail reads the
        file through the mount, so a large file takes as long as the server needs to send it; Viewer
        sets no bound of its own for WebDAV.
    - **Editions.** The direct build only. In the Store build `process.mas` leaves the service out,
      the helper is not packaged, and Connect to Server refuses an `https://` address as before.
      What the Store build would need is the open half of spike S4, worked out from its entitlements
      (`tools/mas-configuration.ts`) but not tried: the app has `network.client`, and its helpers
      inherit the app's sandbox, but a mount is made by the system's NetAuth and WebDAV agents,
      reached over Mach services the App Sandbox does not open; a sandboxed `NetFSMountURLAsync` may
      be refused outright, or need `temporary-exception.mach-lookup` entitlements that App Review
      rarely grants. The mounted volume, under `/Volumes`, is outside the app's container, so even
      then each folder would need the person to choose it (`files.user-selected`), as Viewer asks
      today when it opens a volume it has no access to. A signed, sandboxed build calling the helper
      is the test; until it passes, a Store user mounts in Finder (**Go → Connect to Server…**) and
      opens the volume from **Volumes**.
    - **Tests and review.** `tests/remote-webdav-address.test.ts` (the address table and every
      sentence), `tests/remote-webdav.test.ts` (the service with the helper replaced, and the
      helper's process against shell stand-ins: standard input only, its environment, its replies,
      SIGTERM), `tests/remote-webdav-handlers.test.ts` (who may mount),
      `tests/server-webdav-ui.test.tsx` (the dialog and the files plane) and
      `tests/network-volume-eject.test.ts`. The QA runtime takes `VIEWER_TEST_WEBDAV_MOUNT`, the
      absolute path of a stand-in for the helper, as it takes `VIEWER_TEST_SSH`; the review's
      stand-in mounts nothing and answers by address. The **Servers** review area shows the dialog
      with an `https://` address, the `http://` refusal, a server that cannot be reached, and the
      folder opened after a mount, a local folder standing in for the volume: a mounted WebDAV
      volume cannot be shown without a server.
13. **Copies and moves between this Mac and a server (package 9).** A copy or a move from this Mac
    to a server, from a server to this Mac, from one server to another, or from one folder of a
    server to another, is a job of the one operations service, listed in **File Operations** and
    undone from there or with ⌘Z. `RemoteTransfers` in `src/desktop/operations/remote-transfer.ts`
    runs an item's steps; the worker's `upload`, `download` and `relay` requests in
    `src/desktop/remote/transfer-primitives.ts` move its bytes, on the transfer lane. Like a copy's,
    such a request has no deadline of its own: each block it reads or writes has the connection's,
    and a file's sync the stall deadline of a copy (`transferStallTimeoutMs`), so a long transfer
    ends only when it stalls.
    - **Who starts one.** `Operations.startRemote`, through `remoteOperate`, which answers only a
      file window of the person's; `Operations.start` still refuses every server location. The
      request is `{ type: 'copy' | 'move', sources, destination }`: 1 to 1,000 sources
      (`transferSources`), all on this Mac or all on one server, and one destination folder, with no
      other field. Sources of this Mac and of a server together, or a copy with neither end on a
      server, are refused before a job is made.
    - **To a server.** A file is read from this Mac in blocks of 256 KB and written to a hidden name
      in the destination folder (`.notes.txt.viewer-copy-<12 hex digits>`), made by exclusive
      creation with permissions 0600. Once every byte is there the file is synced where the server
      offers that, given the original's permissions (without setuid, setgid or sticky) and its time
      to the second, and renamed to its name by the guarded rename. The original is checked as it is
      opened and once it is read (its device, inode, size and times); a change in the meantime fails
      the item, and its part goes to the server's Trash. A link is made again with the same target.
      A folder is walked on this Mac first, with the limits of a folder's copy on a server (10,000
      items, 64 folders deep), links copied as links and never followed, and built as a folder's
      copy on a server is (item 8), in a hidden folder made with permissions 0700. Then the original
      is walked again, and the copy kept only when both walks and the copy hold the same items.
    - **What a server does not keep.** A file of this Mac's Finder tags and resource fork: when an
      item or anything in a folder has either, the finished job says so, item by item, once the copy
      is there (“notes.txt” has a resource fork, which the server does not keep.). Not kept and not
      said: the other extended attributes (a Finder comment, a quarantine mark), access control
      lists, file flags such as locked or hidden, the creation date, the part of a time below a
      second, the owner and group (the server's account owns the copy) and setuid, setgid and sticky
      bits.
    - **Names a server does not take.** Refused before anything is made, naming the item: a name
      longer than the server's disk takes (`statvfs`'s name length, 255 bytes where it does not
      say), a name inside a folder longer than that, and a path on the server longer than 4,096
      bytes, the hidden name's included. The job also fails before anything is made when the
      server's disk is read-only or has less room than the item's files.
    - **To this Mac.** The item is read from the server: a file, a link or a folder, which is walked
      as a folder's copy on a server walks it; a pipe, a socket or a device is refused. It is made
      in a private folder beside its destination (`.viewer-transfer-XXXXXX`), as a copy on this Mac
      is, by exclusive creation, and published by the same steps. Every file is marked as downloaded
      (`com.apple.quarantine`, with Viewer as the agent) before it gets its permissions; a file that
      cannot be marked is not kept. Its permissions are the server's masked by this Mac's umask and
      never setuid, setgid or sticky, so a download never has more than a new file of this Mac
      would; its time is the server's. A link is made as a link with its target as it is, also one
      that points outside the folder. A folder's own permissions and times are set once what it
      holds is made, the deepest first, and the folder itself once published. The server item is
      checked as it is read (its size and times), and a folder walked again once copied; a change
      fails the item. A move's copy is synced to disk before its original goes.
    - **Names this Mac does not take.** Refused before anything is made: a name longer than 255
      characters (UTF-16 code units, as APFS counts them), a path longer than 1,023 bytes with the
      private folder's name, and two names in a server folder that this Mac's disk would give one
      item: the same name in two Unicode forms always, and in two cases on a disk that does not tell
      case apart, which is every disk Viewer cannot ask.
    - **Between servers.** The bytes pass through this Mac's memory only, one block at a time, from
      the transfer lane of one connection to the transfer lane of the other; nothing of them is
      written on this Mac. Both servers must be connected. Within one server a copy into another
      folder uses the server's own copy where it has one, as **Duplicate** does.
    - **Moves.** A move copies first and checks the copy as above. Only then does the original go to
      the Trash of its own side: this Mac's Trash for an item of this Mac, the server's Trash for an
      item of a server, and only while it is still what was copied. When that Trash refuses it (a
      volume of this Mac without a Trash, a server whose Trash is unsafe or on another disk, an
      original changed since), the item fails with “… The copy is in place, and the original stays
      where it was.”, and the copy keeps its Undo. Nothing is ever deleted. Within one server, a
      move is the guarded rename when both folders are on one disk by the server's `statvfs`;
      otherwise it is a copy, then the original to the server's Trash. The home, a Trash and a
      folder that holds one are not moved.
    - **When the name is taken.** The job stops at its prompt as a copy on this Mac does: **Skip**,
      **Keep Both** (`notes copy.txt`, then `notes copy 2.txt`, on either side) or **Replace**. On a
      server Replace is package 8's: the existing item goes to the server's Trash first, or keeps a
      previous name when that Trash cannot take it. On this Mac the existing item goes to this Mac's
      Trash. A copy into the server folder its item is in takes the next free name and asks nothing,
      as **Duplicate** does. An agent never answers a prompt, so it never replaces.
    - **A transfer that did not finish.** The part a server holds goes to that server's Trash under
      its hidden name, or stays in its folder and is named among the recovery paths. The part on
      this Mac is its private folder, put away by the rules of a copy on this Mac: to this Mac's
      Trash, or kept and named. Where each item is going is synced into the job's record before
      anything is made, so a transfer that Viewer's exit interrupted comes back as a failed job
      naming those places.
    - **Undo.** A copy's Undo moves the copy to the Trash of its side, while it is still what the
      job made (a folder by its proof, as item 8 says). A move's Undo puts the original back first,
      out of this Mac's Trash or the server's, then moves the copy to its Trash. Every step of both
      sides is checked before any is taken, and a refused Undo changes nothing and stays offered.
      Not undone: a copy on a server disk other than the one the account's Trash is on (its Undo is
      refused, as a copy's of item 8 is), and a folder on this Mac too large to prove unchanged,
      which Undo leaves as a copy on this Mac does.
    - **Beside the jobs of this Mac.** A transfer holds the lane of this Mac and of each server it
      names, but shares this Mac's lane only by what it reads and changes there: its items, the
      folders they are in and the folder it writes into, with links followed and names compared
      blind to case and Unicode form. It runs beside a job of this Mac when no path of one is, holds
      or sits inside a path of the other, and otherwise waits in order. The jobs of this Mac keep
      one order among themselves, and the jobs of a server theirs.
      `tests/operations-footprints.test.ts` holds the rule, as
      [ADR 0007](../adr/0007-spatial-workbench-resources.md) records it.
    - **In the window.** A files plane of this Mac paired with a server folder's plane has **Copy to
      `<folder>`** and **Move to `<folder>`** (`copy-to-server-pair`, `move-to-server-pair`) for its
      selection; a server folder's plane has the same two (`server-copy-to-pair`,
      `server-move-to-pair`) for the item under its cursor, to the folder of the other plane, on
      this Mac, on another server or on the same one. They are offered while every server they name
      is connected, and have no key: ⌃⌘C and ⌃⌘X stay the pair's commands for this Mac's folders,
      which an agent may propose. These four are a person's: a custom action cannot run them and an
      agent is offered none. **File Operations** names a transfer's item and the folder it goes to,
      as the window shows them (`al@build:/srv/site/notes.txt`), its items, its bytes sent of all,
      and its recovery paths.
    - **Not in this part.** Paste, drag and the clipboard between this Mac and a server (package
      10), several items from a server plane at once, and a dedicated quarantine type for downloads
      (the mark is the one Mail's attachments get; its own type needs a rebuild of the native
      module). `tests/remote-transfer-interop.test.ts` runs a 20 MB file each way, a folder with
      links and a move each way with their Undo against OpenSSH's own `sftp-server`, and
      `tests/remote-sshd.test.ts` runs a 20 MB file each way and a move each way with their Undo
      through the worker against a loopback `sshd`. The worker reports a transfer's bytes a few
      times a second at most, so a job counts all of an item's bytes once the item is copied: the
      first run against `sshd` showed a finished 20 MB upload at 13.5 MB.
14. **Copy, paste and drag between this Mac and a server (package 10).** ⌘C on a server plane copies
    the item under its cursor, ⌘V (**Paste Here**) pastes what was copied last into the plane's
    folder, and ⌥⌘V (**Move Copied Items Here**) moves it there; ⌘V and ⌥⌘V in a folder of this Mac
    paste an item copied on a server. A server plane's row or tile drags, and a server plane takes a
    drop of server items, of files from a plane of this Mac and of Finder's. Each paste or drop is
    one job of item 13, started through `Operations.startRemote` as `remoteOperate` starts one.
    - **The commands.** A server plane defines `copy`, `paste` and `paste-move` again
      (`serverClipboardCommands` in `src/renderer/remote/clipboard.ts`), with the labels, keys and
      Edit menu items of a folder of this Mac: a key and an Edit menu item name a command by its ID,
      and one definition cannot serve both, as this Mac's **Copy** runs in a custom action. Each is
      `servers: true`, `humanOnly: true` and not remembered; none is offered at an agent's request
      or in a model's line, and a custom action is refused. A server plane has no **Cut**: ⌥⌘V moves
      what **Copy** copied, as in Finder. ⌘D, ⌘⌫ and their File menu items name this Mac's
      `duplicate` and `trash`; for a person on a server plane they run `server-duplicate` and
      `server-trash` (`onServer` in `src/renderer/commands/invoke.ts`), which showed those keys from
      packages 7 and 8 on but were not reached by them until 2026-12-21.
    - **What Copy puts on the pasteboard.** The main process holds the copied items for every window
      of the person's (`ServerClipboard` in `src/desktop/remote/server-clipboard.ts`) and gives the
      system pasteboard their addresses as text, as **Copy Server Path** writes them
      (`al@build:/srv/site/notes.txt`), never a file of this Mac or a file URL. Another app pastes
      the address. Whatever is copied next, in Viewer or in another app, changes the pasteboard's
      change count, and from then on nothing is held: a paste takes what the pasteboard has. A
      window asks what is held when it reads the clipboard, as it does when it comes to the front
      and before a paste, so an item copied in one window pastes in another.
    - **Paste.** An item copied on a server is downloaded into a folder of this Mac, or copied into
      a folder of the same server or of another, by item 13's rules; a move pastes it once and holds
      nothing after. In a server folder, files of this Mac on the pasteboard are uploaded, and moved
      for a cut or with ⌥⌘V. Refused before anything starts, saying why: nothing copied, a copied
      picture (paste it into a folder of this Mac first) and more than 1,000 items. In a folder of
      this Mac with nothing held from a server, ⌘V and ⌥⌘V paste this Mac's clipboard as before.
    - **Drag.** A server row's drag carries an opaque token, a UUID its window makes, as
      `application/x-viewer-server-items`, and the server's saved ID as a second, empty type
      (`application/x-viewer-server-from-<ID>`), which a plane reads while the drag is over it; the
      item stays in the main process (`ServerDrags` in `src/desktop/remote/server-drags.ts`). A drop
      in another window therefore never depends on a path in the drag's data. One drag is held at a
      time, for 2 minutes (`dragTokenMs`), and for 10 seconds once its window says it ended
      (`dragAfterEndMs`); a drop takes it, so a token drops once. A plane of this Mac and a server
      plane take the drop (`useServerDrop` in `src/renderer/remote/server-drag.ts`) on a folder's
      row or tile, highlighted as a drop on this Mac is, or on the plane's folder. As Finder does
      between two disks, a drop within one server moves, a drop between this Mac and a server or
      between two servers copies, ⌥ copies and ⌘ moves (`dropTransfer` in
      `src/domain/remote/clipboard.ts`). A folder dropped into itself is refused; an item moved back
      into its own folder changes nothing. The sidebar, a terminal and other apps take no server
      drag.
    - **From Finder.** Finder's files dropped on a server plane are uploaded, from the paths the
      drop gives, as a plane of this Mac reads them (`fileDropPaths`).
    - **Who.** `remoteClipboard` and `remoteDrag` answer only a file window of the person's, as
      `remoteOperate` does, and refuse a request made at an agent's request. An agent cannot read
      what was copied on a server, paste to or from one, or drop a drag. Without `VIEWER_REMOTE=1` a
      window asks nothing about servers when it reads the clipboard, and a plane of this Mac takes
      no server drag. `tests/remote-clipboard.test.ts` covers the main process against the fake
      server and folders of this Mac, and `tests/server-clipboard-ui.test.tsx` the window. The
      **Servers** review area pastes each way (`server-paste-downloaded`, `server-paste-uploaded`,
      which replace the reviewing Mac's pasteboard) and drops each way and within a server
      (`server-dropped-on-mac`, `server-dropped-from-mac`, `server-dropped-within`) with the page's
      own drag events, as the review cannot drag with the pointer.
    - **Between windows.** A drag with the pointer from a server's folder in one window to a folder
      of this Mac in another carries its types and its token, and the file is copied
      ([spike S3](remote-spikes.md#s3--a-drag-between-two-windows), 2026-12-21). Were the types ever
      lost, the drag would not be taken and would start nothing; were the token lost, the drop says
      the drag has ended. Between two windows, a drag to a folder of the same server moves, with ⌥
      copies, and to another server copies (check 75, 2026-12-21). The other drags with the pointer
      are checks 70 to 73 of [Server checks](../development/server-checks.md); the review sends the
      page's own events.
    - **Not in this part.** Several items from a server plane at once, a drag out of Viewer to
      Finder or another app, and **Cut** on a server plane.

Two rules came with package 5 and are recorded in
[ADR 0023](../adr/0023-remote-planes-over-system-openssh.md#commands-and-what-agents-are-told): a
command is offered on a server location only when its definition says it works there, and a plane
showing a server folder is left out of what the window publishes for agents.

Not built in these packages: the **Connect when a plane needs it** choice (`autoConnect` is a saved
field no service reads, so no server connects without a click), `~/.ssh/config` host suggestions in
**Settings → Servers**, and any view of a server folder other than the list and the Grid.

A server file's preview shows what a reader can make from bytes (text, Markdown, code and data
files, pictures a browser decodes, PDFs, audio and video) and, from the cache's copy (item 11), what
needs a file on this Mac. Printing is not offered. A Markdown file, a PDF over 64 MB read in ranges
and a ZIP read from its copy were looked at in the packaged app against the review's stand-in
server; the other formats are untested on server files.

## Rechecks still due

Packages 4 to 9, 11 and 12 were built on the fake transport. Four groups of tests use real servers,
and `pnpm test:full` runs them all. The three against `sshd` start it the same way
(`startLoopbackSSHD` in `tests/support/loopback-sshd.ts`), each file its own server on 127.0.0.1
with keys made for the run:

- The SFTP client, the server Trash, a rename with its Undo, a 20 MB file's, a link's and a folder's
  copy with their Undo (a folder's with its folders' permissions and times), a Replace of a file and
  of a folder with its Undo, and a search against the system SFTP subsystem
  (`VIEWER_TEST_SFTP_SERVER=1`).
- The SSH transport (`src/desktop/remote/`) from package 3 and the services of packages 4, 6, 7, 8
  and 9 against a loopback `sshd` (`VIEWER_TEST_SSHD=1`): one sign-in with a locked key and its
  master reused on every lane and after idle, no sign-in by a channel once the master is gone, a
  jump host, a changed host key, Quit, a folder listed as the file views show it with its links
  followed, a 20 MB file read whole, a file, a link and a folder moved to the account's Trash,
  listed and put back, a file, a link and a folder renamed as jobs and undone (at once, after the
  connection was closed and opened again, and after a restart), a rename onto a taken name skipped
  at its prompt and then answered with Replace, whose Undo puts both items back, and a 20 MB file, a
  link and a folder duplicated with the original's permissions and time, a copy cancelled part of
  the way whose part went to the account's Trash, and every copy undone; and a 20 MB file copied to
  the server and back to another folder of this Mac, a file moved each way with its original in the
  Trash of its own side, and each of them undone.
- A terminal on a server against a loopback `sshd` that allows a terminal
  (`tests/remote-terminal-sshd.test.ts`, also `VIEWER_TEST_SSHD=1`): the account's login shell on a
  terminal, in a folder whose name holds both quotes, `$`, backticks, `%`, a backslash, braces and a
  character outside ASCII, through the master with one sign-in and nothing asked; a folder that is
  gone; the shell's own exit code; Disconnect; and a master that is killed under it. The shell there
  reads no profile of the account: the server sets its home and zsh's folder to the test's own.
- The services a plane reads through, against a loopback `sshd` of their own
  (`tests/remote-search-sshd.test.ts`, `tests/remote-ranges-sshd.test.ts`,
  `tests/remote-thumbnails-sshd.test.ts` and `tests/remote-follow-sshd.test.ts`, also
  `VIEWER_TEST_SSHD=1`): a search of a tree of 300 folders with links, a loop, a hidden folder, a
  folder the account cannot read and the Trash, its order, a bound, Cancel and Disconnect; a file of
  72 MiB read in ranges, by two readers at once, past its end, after it changed, after it went and
  after Disconnect; a picture's thumbnail, made once and again when the picture changes, and none
  for a picture over 16 MB or a file that is no picture; and a preview that follows its file through
  a rename, a rename of its folder, the server's Trash and another program's rename. The thumbnail
  test decodes the picture itself: the app's image processor is a utility process a test cannot
  start, and the Grid's review scene shows its work.

All four passed on 2026-12-21 with OpenSSH 9.8 on macOS 15.1. Before package 14 qualifies the flow:

- Run the terminal's command through fish. `tests/remote-terminal-command.test.ts` runs it through
  every shell it finds on the Mac, and fish is not part of macOS: until then only the command's text
  is checked against fish's rules for single quotes.

- Decide whether a renamed folder needs more proof for its Undo than its type, owner and
  permissions. A server gives a folder no identity, so another folder of the same owner and
  permissions put under the new name would be renamed back in its place. Nothing is lost by that,
  and comparing what the folder holds would refuse an Undo after any change inside it.

- Finish the S0 spikes of
  [ADR 0023](../adr/0023-remote-planes-over-system-openssh.md#spikes-to-run).
  [Remote planes spikes](remote-spikes.md) records what is done: OpenSSH `READDIR` pipelining and
  reply ordering (S2), Swift helper startup time against Electron (S6), the macOS part of `statvfs`
  `fsid` (S5) and a drag between two windows (S3) were measured on 2026-12-21, and the loopback
  `sshd` tests show master reuse with `ControlPersist` and the askpass relay (S1). Still due: macOS
  15 Local Network attribution in the packaged direct build (S1, a check at the screen whose steps
  that page gives); `statvfs` `fsid` on ext4, xfs, btrfs subvolumes, zfs and NFS homes (S5, by
  running `tools/remote-spikes/fsid.ts` against such servers); the rest of NetFS WebDAV (S4, below);
  and the two choices S2 leaves: pipelined `READDIR` for big folders, and how many folders a search
  lists at once on a distant server.
- Search a large tree on a real server over a slow link. The search was tested against the fake
  server, through the worker and the stand-in `ssh`, against the system SFTP subsystem and against a
  loopback `sshd` (2026-12-21), which has no latency. How long 100,000 items take over a slow link
  decides whether two minutes is the bound to keep. Spike S2 found eight folders at once a sound
  bound: over pipes it gets nearly all of what 32 get, and over a link modeled as a 100 ms delay
  1,000 small folders take about 52 s.
- Finish spike S4. Its direct half passed on 2026-12-21 with macOS 15.1 (12 tests): from
  `packages/viewer-electron/app`,
  `VIEWER_TEST_WEBDAV=1 pnpm exec vitest run tests/remote-webdav-netfs.test.ts`, with
  `VIEWER_TEST_MAC_BINDING` set to the built `viewer-macos-files.node` to add Viewer's own exclusive
  rename, Move to Trash, volume list and Eject. Neither `pnpm test` nor `pnpm test:full` includes
  it. It starts the system's `/usr/sbin/httpd` with `mod_dav` on `127.0.0.1` from a kept folder, and
  mounts through a copy of the helper compiled to take `http://` on this Mac's loopback without any
  window. It lists and reads through the mount point, writes and renames there, finds the same
  folder mounted by the source NetFS recorded, reads a closed port, a missing folder and a folder
  that wants a sign-in, sees that nothing mounts from a server with an untrusted certificate,
  cancels a mount that waits on a silent server, unmounts, and stops the server by its process ID.
  What it records (the mount's line, the statuses, what watching saw, Spotlight's state, what rename
  and Trash did) is written to `s4-findings.json` in the kept folder. Two things are left of it.
  Move to Trash on the volume was not tried: the run had `VIEWER_TEST_NO_REMOVAL=1`, and a run
  without it moves one file the test wrote. And the spike cannot show the product helper's own
  `https://` path with a trusted certificate, the system's sign-in window and its Keychain choice,
  or the Store sandbox. A person checks those in a packaged direct build against an `https://`
  WebDAV server whose certificate this Mac trusts: sign in and choose to remember, a wrong password,
  **Cancel** in the system's window and in Viewer's, a second Connect to the same folder, Eject;
  then the Store half (item 12, **Editions**).
- Look at a folder's move and its Undo in the packaged app against a real server: the review scenes
  show a file's. In a review run the stand-in `ssh` keeps one tree for all of a server's lanes
  (`shared` in its mode file), so a copy made on the transfer lane shows in the folder's list; in
  the tests each lane has a tree of its own unless a test asks for the shared one.

## Remaining packages and order (14)

| Package | Scope                                                                                                                                                                                                                                                                                                                                                                                                                             | Order and milestone                                                                                                                                                                     |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6       | **Previews, the rest.** SFTP range reads, so a picture, video, sound or PDF over 64 MB shows without being read whole; the private session-only cache (256 MiB per file, 1 GiB total) for readers that need a file on this Mac; image thumbnails up to 16 MB; a preview that follows its file. The cache unlinks its own copies under a standing exception to the repository's removal policy (`AGENTS.md`, approved 2026-12-21). | Built. **First usable browse slice**                                                                                                                                                    |
| 7       | **Server Trash and Undo.** Freedesktop `~/.local/share/Trash` (or `~/.viewer-trash`) verified on the same filesystem via `statvfs` `fsid`, exclusive `.trashinfo`, restore list and guarded Undo (up to 10,000 entries).                                                                                                                                                                                                          | Built, ahead of the rest of 6                                                                                                                                                           |
| 8       | **Same-server operations, the rest.** Rename, the server Trash's moves as jobs, a file's, a link's or a folder's copy beside it (server-side copy-data or streaming), Replace through the server's Trash, the `.rjsonl` records, and server jobs running beside the jobs of this Mac in lanes per source (concurrency tests, [ADR 0007](../adr/0007-spatial-workbench-resources.md) amended) are built.                           | Built                                                                                                                                                                                   |
| 9       | **Mac and server transfers.** Mac-to-server, server-to-Mac and server-to-server copies and moves (cross-source moves copy, verify and trash originals on their own side), quarantine on downloads, and transfers beside the jobs of this Mac by footprint are built (item 13).                                                                                                                                                    | After 8                                                                                                                                                                                 |
| 10      | **Clipboard and drag.** ⌘C, ⌘V and ⌥⌘V on a server plane, a server item pasted in a folder of this Mac, and drag and drop between planes of this Mac and of servers, across windows through a token the main process holds (item 14).                                                                                                                                                                                             | Built                                                                                                                                                                                   |
| 11      | **Remote terminals.** `ssh -t` over the shared master opening the account's login shell in the plane's folder (quoted for bash, zsh, dash, ksh, fish and csh); restored remote terminals return to a Start panel.                                                                                                                                                                                                                 | Built, ahead of 9                                                                                                                                                                       |
| 12      | **Remote search.** Bounded filename search by walking over SFTP.                                                                                                                                                                                                                                                                                                                                                                  | Built                                                                                                                                                                                   |
| 13      | **WebDAV.** `https://` WebDAV mounts through macOS NetFS, using local-volume rules once mounted.                                                                                                                                                                                                                                                                                                                                  | Built in the direct build. Spike S4's direct half passed                                                                                                                                |
| 14      | **Qualification and release.** Real loopback `sshd` tests, packaged-build interactive checks, user documentation, release notes and removal of the `VIEWER_REMOTE=1` gate.                                                                                                                                                                                                                                                        | Under way: real-server tests, the guide, the checks for a person and draft release notes written; the checks at the screen, clipboard and drag in them, and the gate's removal are left |

## What stays off until finished, and out of v1

- **Feature gate.** Everything stays behind `VIEWER_REMOTE=1` in the direct build until package 14
  qualifies the full flow. Without it no Servers group, Settings page or server plane shows, Connect
  to Server refuses `https://` addresses as before, and no copy or move with a server is offered.
  The guide, [Work with folders on servers](../guides/servers.md), is written and held out of Help
  (`src/renderer/help/pages.ts`) and of the guides' index until the gate goes;
  [Server checks](../development/server-checks.md) lists what a person checks at the screen first.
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

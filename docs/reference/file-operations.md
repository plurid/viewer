# File operations and recovery

This page states how Viewer copies, moves, creates, saves and removes files, and how collisions,
Undo, the Trash and recovery work.

Choose **File Operations** in **⌘K**, or **File → File Operations**, to toggle the panel. It shows
active jobs and up to 100 recent finished jobs. Jobs on this Mac run one at a time, in order, except
beside a paused copy. A job shows the current path, item count, progress and any errors or recovery
paths. Select **Cancel operation** to stop a pending job or use its **Undo** button when available.
When a job fails while the panel is closed, a notice in the window says why.

A running copy or move gives the bytes so far and its speed over the last five seconds. It gives the
time left when its whole size is known: for one item to or from a server, and for a drop whose items
were all measured as they were dragged. The bar then follows the bytes; otherwise it follows the
items. Times are rounded and start with "about". Before a drop, a time shows only when a copy has
gone the same way, between the same two places, since the window opened.

**Pause operation** holds a copy, a move or a duplicate where it is, and **Resume operation** goes
on from there. **Pause Copies** and **Resume Copies** in **⌘K** do it for all of them. A copy that
waits its turn can be paused too, and then does not begin.

- The bytes copied so far keep their hidden name, so nothing incomplete shows in the folder.
- Other work on this Mac runs beside a paused copy, in the same folders too. Work that would change
  an item being copied, or move the folder it goes to, waits.
- Other apps can save the file meanwhile. The copy then ends with "Source changed while copying",
  and the original stays as it is.
- Later jobs on the same server wait for a paused one there.
- When Quit waits for the operations, paused ones go on. A paused copy does not outlast Viewer: when
  Viewer stops, it is an interrupted operation.

**Clear Finished** hides the finished rows. Their undo steps remain available through **Undo File
Operation**. When the panel opens automatically, it can show just active jobs and failures. Reopen
it from the title bar or **⌘K** to see all undismissed jobs.

The title-bar button appears when work lasts at least one second, when a conflict or unread failure
needs attention, or while the panel is open. Fast successful operations keep the title bar quiet.
**Settings → Space → Title bar icons → File operations** controls this button; the command remains
available when the button is hidden.

## Commands

| Command                                          | Key      | What it does                                                                            |
| ------------------------------------------------ | -------- | --------------------------------------------------------------------------------------- |
| **Copy**, **Cut**                                | ⌘C, ⌘X   | Puts the selection on the clipboard                                                     |
| **Paste Here**                                   | ⌘V       | Copies or moves clipboard files; with a picture and no files, creates a PNG             |
| **Move Copied Items Here**                       | ⌥⌘V      | Moves the clipboard's items here                                                        |
| **Copy To…**, **Move To…**                       |          | Asks for a folder, then copies or moves                                                 |
| **Copy to** _folder_, **Move to** _folder_       | ⌃⌘C, ⌃⌘X | Copies or moves to the other folder of a pair                                           |
| **Duplicate**                                    | ⌘D       | Makes `Name copy.ext` beside each item and selects the copies                           |
| **Make Alias**                                   |          | Makes a Finder alias, such as `Report.pdf alias`, beside each item                      |
| **New Folder…**                                  | ⇧⌘N      | Creates an empty folder; it never replaces an existing item                             |
| **New File…**                                    |          | Creates an empty file; it never replaces an existing item                               |
| **New QR Code…**                                 |          | Makes a QR code file in the folder shown, checked first (macOS)                         |
| **New Folder with Selection…**                   | ⌃⌘N      | Asks for a name, then moves the selection into a new folder                             |
| **Rename…**                                      | Return   | Renames one item; a case-only rename works on a case-blind volume                       |
| **Compress to ZIP**                              |          | Makes `Photos.zip` for one item named `Photos`; `Archive.zip` for several               |
| **Compress As…**                                 |          | Makes a ZIP, 7-Zip or TAR archive, with a password if you want one (direct macOS build) |
| **Extract Here**                                 |          | Extracts a ZIP, 7-Zip, RAR or TAR archive into a new folder beside it                   |
| **New Disk Image from Folder…**                  |          | Makes a `.dmg` of one folder, beside it (macOS, direct build)                           |
| **Move to Trash** (**Move to Trash…**)           | ⌘⌫       | Moves the selection to the system Trash                                                 |
| **Undo File Operation**, **Redo File Operation** | ⌘Z, ⇧⌘Z  | Reverses the latest job, or starts it again                                             |

**Move to Trash…** asks first while **Confirm before moving to Trash** is on
(`settings.browsing.confirmTrash`, on by default).

Clipboard files take priority over pictures, including file icons and previews. With a picture and
no files, **Paste Here** creates `Pasted image.png`, then `Pasted image 2.png`, `Pasted image 3.png`
as needed. Its encoded PNG must be at most 64 MiB. Text-only and empty clipboards create nothing.
Text alongside a picture does not prevent the PNG creation. Pictures waiting to be written share a
128 MiB memory budget; wait for a paste to finish or cancel one when it is full. Picture pastes are
ordinary creation jobs with Undo; their image bytes are not kept in the journal, so they have no
Redo. Agents cannot paste from the clipboard.

**New QR Code…** makes its file the same way, under the name typed or the next free one, with Undo
and no Redo. [QR codes and barcodes](codes.md) has its options and the check it passes first.

## Drag and drop

| Drag             | Result                                             |
| ---------------- | -------------------------------------------------- |
| Plain drag       | Moves on the same volume; copies to another volume |
| **Option** held  | Copies                                             |
| **Command** held | Moves, also to another volume                      |

A drag carries at most 10,000 items. A folder cannot be dropped into itself. A plain or move drag
dropped back onto its own parent folder does nothing; hold **Option** to copy it there and keep
both.

## Collisions

When the destination name is taken, the job waits in **File Operations** with "_Name_ already
exists." If **Put Back** or **Apply Changes** is waiting for that job, you can answer the same
prompt in the open dialog. Each answer applies to one item unless you select **Use for remaining
conflicts**.

| Choice                          | Result                                                                                                                                 |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Skip**                        | Leaves the existing item; the item is done and leaves nothing to recover                                                               |
| **Keep Both**                   | Uses a free name: `Name copy.ext`, then `Name copy 2.ext`; dotted folder names and non-extension dots stay whole (`Project v1.2 copy`) |
| **Replace**                     | After **Replace existing item?**, sends the existing item to the Trash once its replacement is ready                                   |
| **Use for remaining conflicts** | Applies the choice to every later collision in the job                                                                                 |

- Nothing merges: **Replace** replaces the whole existing item.
- **Replace** is not offered when the existing item contains the source, or when a new folder or
  file would replace it.
- Copying an item onto itself, or converting a file to its own format, keeps both.
- If the replacement then fails, Viewer puts the replaced item back when it can; otherwise the error
  says it is in the Trash.
- A file that appears at the destination during the transfer fails the item; retry to choose again.
- Sources are checked again once a collision is decided: a source edited while the prompt was open
  fails its item.

## Copies, moves and durability

| Operation                      | How it is made                                                       | Durability                                                                   |
| ------------------------------ | -------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Copy on one APFS volume        | A clone: each file shares the original's blocks until either changes | Left to macOS to write, as Finder does                                       |
| Copy to another volume         | Bytes streamed into a private folder beside the destination          | Left to macOS to write                                                       |
| Move on one volume             | One rename                                                           | Atomic                                                                       |
| Move to another volume         | A copy, then removal of each verified original                       | Each file synced (`F_FULLFSYNC`), then its folders, before any original goes |
| Text save, extraction, new ZIP | New file, synced                                                     | Written to permanent storage                                                 |

Viewer also records each item before it changes anything, and syncs that record first. Small copies
that replace nothing share one sync every half second: a power failure can leave the last of them
out of the job's record, never out of the original folder.

A pasted picture is written and synced in a private stage, then published exclusively under its
final name, so a failed or canceled write leaves no partial picture there.

- A folder is cloned or copied file by file. A copy keeps the original's dates, permissions, locks,
  ACLs and extended attributes (including read-only `0555`, locked or deny-delete ACL items, with
  Undo proof).
- A file that changes while it is copied fails its item, and the original is left untouched.
- A move that finds a source changed after copying keeps both the copy and the original.
- Links are copied as links. Devices and sockets are refused.
- Partial content is staged in a hidden `.viewer-transfer-` folder. On failure it moves to the Trash
  as `Viewer incomplete transfer` _id_; if the Trash refuses it, it is kept and its path is
  reported.
- After a power failure, a copy made in the seconds before it can be incomplete even when it shows
  as finished; copy it again.

### Copies as administrator

A person's copy that fails because its destination folder is not theirs to change offers **Copy as
Administrator…** in the direct build. A folder macOS keeps private is different: a password does not
open it, so nothing is offered there.

- The authorization prompt is macOS's own. Viewer passes the source, the folder and a free name to
  `cp`, `mv` and `mktemp` from the system, and receives neither the password nor a lasting right.
- The item is copied into a new private folder beside the destination, then renamed without
  replacing. A failure can leave that `.viewer-copy-` folder; its path is in the error.
- The copy keeps the original's owner, dates and permissions. The job has no Undo.
- Agents, workflows and scripts cannot ask for it. A move is not offered.

### Imports from phones and cameras

**Import from Phone or Camera…** reads devices through macOS's ImageCaptureCore, in a helper with no
request to delete, rename or add anything on a device. Each item is saved into a private folder
beside the destination, its size is checked, and it is published under a free name. **Skip items the
folder already has** compares name and size. Canceling keeps the items already whole.

### Volumes without exclusive rename

On macOS, Viewer first attempts an exclusive rename. When the volume reports `ENOTSUP` or
`EOPNOTSUPP`, as exFAT does, Viewer reserves the final name exclusively, verifies that its own
reservation is still empty, then renames the complete item over it. The final name briefly holds an
empty reservation. Names occupied when the reservation is created are refused; a final link is never
followed. Any other native rename error is reported without this fallback.

Viewer compares device and inode as exact unsigned 64-bit values from a single stat call, including
when Node reports an inode as a negative BigInt.

On macOS FSKit, empty files on FAT32 and empty or newly created files on exFAT can receive synthetic
inode numbers that last one mount or less. The shared rule uses only regular files with an unsigned
inode in the top 2^32 values. Real upper-half IDs below that range stay exact, and folders and links
keep their exact identity at every value. Real APFS and HFS+ inode IDs cannot enter the synthetic
range.

Across time, a synthetic file must remain in that range on the same device, keep its regular-file
type and creation time, and satisfy the operation's other evidence. Text saves also compare size,
modification time and the text hash. Replace checks size, modification time and change time. Undo
checks its recorded path, metadata and output proof; proofs include the creation time of each
synthetic descendant. Moves verify copied sources, their dates and their folder children before the
existing source-removal checks. Selections keep the same path or one unambiguous candidate with the
same type, creation time, size and modification time. A captured action, plan, agent proposal or Git
selection uses that same temporal comparison, with all its existing authority checks.

The earlier rounded form still rejected a stable-ID stand-in. Viewer keeps that check and adds
creation time because modification and change time can both be freely set on these drivers. If a
remount assigns a stable ID to a genuine file, Undo refuses and keeps it in place. Immediate
collision and reservation checks always retain exact inodes. Metadata can still match a different
item with identical values; it does not prove ownership of a reservation.

Safe proofs retain the earlier numeric layout with no version field, so an older build accepts those
records on downgrade. Proofs needing large identities use the newer layout; an older strict reader
can set those records aside. Older synthetic records without creation time remain readable but
cannot authorize Undo. A workspace with an older rounded server-pane identity also remains readable;
Viewer discards that untrusted pin and restores the server stopped. The
[decision](../adr/0017-publication-without-exclusive-rename.md) records these compatibility limits.

After a failed rename, Viewer first moves whatever is at the final name into a random hidden
`.viewer-rename-` holding folder beside it. It then checks what was moved. Its own unchanged empty
reservation, and any empty owned holding folder, go through the removal module to the system Trash.
With no Trash or with preservation enabled, they stay and the error names their paths. Viewer
deletes nothing permanently in this recovery path.

The exact native and Node identities agree for empty file reservations on exFAT too. A genuinely
changed recovery entry is kept and reported. Older safe integer identities remain readable; newer
large identities carry an exact-value marker. An older rounded identity cannot authorize Undo:
"Can’t undo: this older record doesn’t say exactly which file it changed."

Someone else's item, including content added to the reservation, is never sent to the Trash. Viewer
puts it back when its original name is free, using the same guarded rename steps. If the name is
occupied or restoration cannot finish, it keeps the item at its private path and reports that path.
If recovery itself cannot proceed, the error reports the final name or holding folder that remains.

An item appearing after the last check can still be overwritten by rename and lose its content: a
file, empty file, link, empty folder for a folder source, or bytes added to a file reservation. A
link's target is not followed. Non-empty folders and file/folder type mismatches are preserved when
rename fails. This short race also applies to restoration and is accepted on these volumes. Volumes
that support exclusive rename keep their atomic no-replacement behavior.

This applies to copies, pastes, moves, renames, Undo from Trash, replacement recovery, stage cleanup
and Put Back from the Trash. Direct and Store builds retain native file coordination and move
notifications. Trash availability is separate: the rules below still apply when a volume has no
Trash. See the [publication decision](../adr/0017-publication-without-exclusive-rename.md).

## Protected folders

These cannot be moved, renamed, replaced or moved to the Trash by anyone, including agents and watch
rules: the disk root, your Home folder, its Applications, Desktop, Documents, Downloads, Library,
Movies, Music, Pictures and Public folders, the root of any mounted volume, and `/Applications`,
`/Library`, `/System`, `/Users`, `/Volumes`, `/bin`, `/etc`, `/opt`, `/private`, `/sbin`, `/tmp`,
`/usr` and `/var`. Matching uses the folder's identity, so another spelling or a link to it is
protected too. Items inside them, and folders under a linked folder on another volume, are not.

## Save text

| Rule              | Value                                                                          |
| ----------------- | ------------------------------------------------------------------------------ |
| Largest text file | 4 MiB; larger files are saved from another app                                 |
| First save        | Moves the version read to the Trash, with **Undo**                             |
| Later saves       | Overwrite the editor's own last save atomically while it is unchanged          |
| Every save        | Checked against the version the editor read; an outside change offers recovery |
| Links             | Refused; save to the file the link points to                                   |

The first save of each editor session trashes again, also after a relaunch. Unsaved drafts stay
private until saved or discarded; a saved or discarded draft goes to the Trash, and if that fails
the draft stays available for a retry. Closing a view does not discard its draft or remove its
document.

## Volumes without a Trash

Many network shares have no Trash. Viewer recognizes one by the error macOS reports for it
(`ENOTSUP`); any other Trash failure is reported as itself.

| Action                   | Result on a volume without a Trash                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| **Move to Trash**        | Fails with a message; the item stays where it is                                                                  |
| Your **Replace** or save | Keeps the previous version beside it as `Name (previous).ext`, then `Name (previous 2).ext`, and the job names it |
| An agent's replacement   | Fails and changes nothing                                                                                         |

Viewer never deletes an item in place of moving it to the Trash.

## Undo and Redo

| Job                                                                       | Undo                                                                   |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Move or rename on one volume                                              | Moves the item back                                                    |
| Move to another volume                                                    | None                                                                   |
| Copy, duplicate, alias, new item, ZIP, extraction, disk image, conversion | Moves the output to the Trash                                          |
| Text save                                                                 | Moves the saved version to the Trash and puts back the one it replaced |
| **Move to Trash**, **Replace**                                            | Puts the item back from the Trash                                      |

- Before anything moves, Undo checks every step: each item must have the identity it had after the
  job, a file its size and modification time, and an output or trashed folder the same contents.
- A trashed folder of more than 10,000 items has no Undo, and the job says so. An output that large
  is kept without an Undo step, and the job names it: "Undo leaves out “Photos”, which holds more
  than 10,000 items. Move it to the Trash to remove it." When nothing else can be undone, it reads
  "Undo is not offered: …" and adds that the originals are unchanged.
- Undo refuses when the original location is taken, so a known conflict never produces a partial
  Undo. If an Undo step fails while running, the completed job stays undoable across restarts.
- Text saves, Undo, **Clear Finished** and unrelated **Put Back** operations can proceed while
  another job waits at a collision prompt.
- **Redo** starts the job again as a new job with every usual check, only in the session that undid
  it. A text save or pasted picture has no Redo.
- **Undo File Operation** also undoes a lens edit when that was the latest change. Arrangement Undo
  is separate, and so are Git actions and changes made by other apps.

## Archives

**Extract Here** writes into a new folder named after the archive, beside it (`Photos.zip` gives
`Photos`). From search results, each archive extracts beside itself. An archive whose entries all
sit in one top-level folder extracts that folder's contents, so `Photos.zip` holding `Photos/` gives
`Photos/`, not `Photos/Photos/`. The `__MACOSX` folder of resource-fork copies is left out. An
existing name asks before replacing. On macOS, files keep their dates and stay runnable if they
were, and files from a downloaded archive are marked as downloaded, so macOS checks them before they
first open.

A split archive extracts from any of its parts, when all of them are in one folder on macOS:
`Photos.7z.001`, `Photos.z01` with `Photos.zip`, `Photos.part1.rar`, or `Photos.rar` with
`Photos.r00`. Selecting several parts extracts once, and a missing part is named. A lone compressed
file (`.gz`, `.xz`, `.bz2`, `.zst`) gives the file it holds, `notes.txt` for `notes.txt.gz`, with
the compressed file's date.

**Add to Selected Archive** (`add-to-archive`, direct macOS build) puts the selected items into the
one ZIP or 7-Zip archive selected with them. An item of the same name in the archive is replaced.
Viewer writes a new archive beside it, checks that nothing was lost, and only then puts it in the
old one's place; the old one goes to the Trash, and **Undo** brings it back. An archive with a
password and a split one are refused. Agents cannot use it.

**Compress to ZIP** makes a ZIP at once. **Compress As…** (direct macOS build) asks for a name, a
format and an optional password.

| Format | File      | Password                                                                         |
| ------ | --------- | -------------------------------------------------------------------------------- |
| ZIP    | `.zip`    | AES-256, of unaccented letters, digits and signs; the files' names stay readable |
| 7-Zip  | `.7z`     | AES-256; the names are encrypted too                                             |
| TAR    | `.tar.gz` | None                                                                             |

An archive that needs a password asks for it when you choose **Extract Here**. Viewer tries the
password on the archive before it starts, and says so when it is wrong. With several locked
archives, the password that opened one is tried on the next. A password stays in memory until its
job starts: it is in no log, setting or command line, and the job has no **Redo**. Agents cannot
give one.

| Limit   | On macOS                                                                          | On other systems                                                          |
| ------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Extract | ZIP, 7-Zip, RAR, TAR (plain, gzip, XZ, Bzip2, Zstandard), `.cpio`, `.iso`, `.cab` | ZIP without a password, TAR, `.tar.gz`, `.tgz`                            |
| Size    | 500,000 entries, and the free space on the disk                                   | 20,000 entries; 32 MB for each, 256 MB in all; 64 MB for a compressed TAR |
| Create  | 500,000 entries; the App Store build has the limits of other systems              | ZIP without a password; 20,000 entries, 2 GB                              |

Extraction refuses unsafe paths, links, special files, and duplicate or conflicting names. The whole
list is checked before anything is written, each file is held to the length and checksum the list
gives, and nothing is left behind when one differs. An archive made here holds regular files and
folders: a link, or a name with `:`, `\` or more than 255 characters, is refused by name.

On macOS both use 7-Zip, bundled with Viewer. To extract, it is given the open archive, or the parts
of a split one to read, and nothing else: it runs without the network, cannot write, and Viewer
writes each file itself. [Archives and compressed files](formats.md#archives-and-compressed-files)
lists the limits of previews.

Previewing an archive never runs its contents. **Calculate Size**, **Find Duplicates…** and
**Compare Locations…** measure only when you choose them.

## Disk images

**New Disk Image from Folder…** makes a `.dmg` whose volume holds the contents of one selected
folder. It is offered for one folder at a time, on macOS, in the direct build. The dialog asks for a
name, the folder's own with `.dmg` at first, and a format. A name typed without `.dmg` gets it. What
is typed stays when the format changes.

| Format                               | Image              | Its files                                                            |
| ------------------------------------ | ------------------ | -------------------------------------------------------------------- |
| **Compressed, read-only** (at first) | `UDZO`, compressed | Cannot be changed; the smaller file, for sending                     |
| **Writable**                         | `UDRW`             | Can be changed; the image has the room they take now and little more |

- The image is written beside the folder, also for a folder chosen in search results. A taken name
  gets a free one, `Photos copy.dmg`, then `Photos copy 2.dmg`. Nothing is replaced and no collision
  prompt opens.
- The volume is named after the image, without `.dmg`.
- The folder is read and never changed. Links inside it stay links; what they point to is not
  copied.
- The job shows progress in **File Operations** and has **Cancel**. macOS's `hdiutil` writes the
  image in a hidden `.viewer-disk-image-` folder beside the destination, and Viewer gives it its
  name once it is complete, so a cancelled or failed job leaves no partial image. A failure shows
  the tool's reason, such as "No space left on device".
- **Undo File Operation** moves the new image to the Trash.
- Only a person makes one: an agent's request is refused with "Only a person can make a disk image."
- The Mac App Store build does not offer the command.

Measured on macOS 15.1: the volume's file system is APFS, and the smallest image takes about 10 MB
before compression. Encrypted images, other file systems and blank images of a chosen size stay with
Disk Utility ([Disks](../research/disks.md)).

## Folder icons

A folder given an icon in Finder shows it in every view on this Mac, on a volume that keeps Finder
information. Viewer only reads the icon; Finder's Get Info window sets and removes it. A folder on a
server shows the usual icon.

## Finder tags

On macOS, each item shows its Finder tags as dots: at the end of its name in List, Columns and
search results, before its size or kind in Grid. The tags are Finder's own. Viewer reads and writes
the attribute Finder uses, so a tag set in either app shows in both.

| Rule                | Value                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------ |
| Dots on an item     | Up to three, in the item's tag order. The tooltip names every tag.                         |
| Tag without a color | A ring                                                                                     |
| Where               | Items on this Mac's disks, in List, Grid, Columns, Gallery, search results and collections |
| No dots             | Server volumes, Map and the Trash                                                          |
| A link              | Its own tags, not its target's                                                             |
| Read limits         | The first 200,000 items of a folder, 20,000 tagged items, 64 tags an item                  |

A file's right-click menu has one row of seven colors under its search field: Red, Orange, Yellow,
Green, Blue, Purple and Gray, the tags Finder starts with. A color adds the tag of that name, in
that color, to every selected item that lacks it. When every selected item has the tag, the color is
ringed, and choosing it removes the tag. Other tags stay as they are, in their order, and the folder
lists again with the new dots.

Each color is also a command, **Add Red Tag** or **Remove Red Tag** (`tag-red`) through `tag-gray`,
in **⌘K** and in the menu's search. The row takes clicks; the keyboard reaches a color through
either search.

- One choice changes up to 500 selected items.
- An item's tags can be changed when the item is yours and its volume is writable. The change stops
  at the first item that is not, and names it. Items before it keep the new tag.
- A tag saved in Finder between Viewer's read and its save is not replaced: the command stops and
  asks for a reload.
- A tag change is not a file operation. **Undo File Operation** does not reverse it: choose the
  color again.
- A custom action cannot run these commands, and an agent cannot propose them.

Tags with other names, a different color for a tag, and comments are edited in **Tags and
Comments…**.

## Trash and Put Back

Choose **Trash** in the sidebar or in the command palette under **Places**. You can also open
`viewer://trash` in **Go to Folder…**, with `:e viewer://trash`, or with `viewer viewer://trash`
from your terminal. Select an item for Quick Preview, its original location when known, **Put Back**
or **Put Back To…**. A folder lists up to 4,000 items.

| Put Back rule           | Value                                              |
| ----------------------- | -------------------------------------------------- |
| Items at once           | Up to 1,000                                        |
| Destination             | Same disk only; an existing name is never replaced |
| Missing original folder | Not recreated; use **Put Back To…**                |
| Changed item or folder  | Refused; refresh the Trash                         |
| Link in the destination | Refused; choose the actual folder                  |

Original locations come from Viewer's private Trash-origins store (`trash-origins-v1.json`, up to
5,000 items and 8 MiB, mode `0600`, moving an unreadable file aside and leaving a newer-version file
untouched) and operation receipts, matched by identity, so **Put Back** stays available after the
100-job history rolls over; an item Finder trashed may need **Put Back To…**. Removable volumes
without POSIX ownership (such as FAT and exFAT) also support Trash listing, **Put Back** and **Empty
Trash…**. **Date added** is the system's directory date, not a deletion time. Reading the macOS
Trash can require Full Disk Access, which is separate from folder access.

Viewer never deletes a file for good unless you choose **Empty Trash…** yourself at the bottom of
the Trash window and confirm **Empty Trash** in the system dialog. **Empty Trash…** is available
when every Trash location is readable and the top-level list fits within 4,000 items (up to 100,000
items or 64 folder levels in all), and stops if the Trash changes before or during erasure. No
**⌘K** command, CLI command, workflow, custom action or agent tool can empty the Trash.

## Agent removals

An agent's removal follows the policy in [AGENTS.md](../../AGENTS.md):

- **Move to Trash** names each selected path. Folder totals count all entries inside, including
  hidden items and symbolic links. Links move on their own and their targets stay in place. The
  folder itself counts toward the limit of 10,000 entries per tree.
- You review each request in Viewer and confirm it in a system dialog. Aliases, imported settings
  and saved execution grants cannot approve it.
- A change to an approved item or a folder's contents invalidates its approval, even while the job
  waits in the queue. If the system Trash is unavailable, the item stays in place.
- An agent's copy or move offers **Keep Both** and **Skip**. **Replace** requires removal of the
  existing item, which needs its own review. For a move between volumes, copy first and review the
  original separately.

## Interrupted work

Restart never replays a job. An interrupted job shows as failed with **Interrupted operation.
Completed items were kept.**, its **Recovery paths** (source, destination and temporary copy) and
**Copy Recovery Paths**. Its Undo and dismissal stay available across restarts for the items it
finished. After a power failure, the last items of a copy can show as interrupted although their
copies are complete; the copies are kept. An orphaned checkpoint folder left behind by a crash
appears in **Content Checkpoints…** as a failed **Incomplete checkpoint**, counts toward the
checkpoint budget and can be removed there. If removal stops partway through, Viewer disables
**Restore to Folder…** for that copy. Choose **Remove** to try again.

If operation receipts cannot be saved, Viewer stops every further file change and fails the queued
jobs with their recovery paths.

All sizes use decimal units, as Finder shows them: 1 KB is 1,000 bytes.

**Related:** [Browse and organize](../guides/files.md) ·
[Get back to your work](../guides/troubleshooting.md) · [Search](search.md) ·
[Configuration](configuration.md) · [Agents](models-and-agents.md#what-an-agent-cannot-do) ·
[Terms](terms.md)

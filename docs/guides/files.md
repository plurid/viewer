# Browse and organize

Use this guide for everyday file work in a
[files plane](../reference/terms.md#planes-and-the-space): picking a view, selecting, copying,
renaming, finding files, measuring folders and getting things back from the Trash.

**Find it:** right-click a file or empty space for the file menu · **⌘F** to find files · **⌘K** for
any command by name · **File** and **Edit** in the menu bar

Each folder remembers its own view, sort order and column widths. A second plane on the same folder
keeps its own selection.

## Go to a folder

1. Press **⌘L** or **⇧⌘G** for **Go to Folder…**. The current path starts selected, ready to copy
   with **⌘C** or extend with **End**. Untouched or empty, the field suggests folders you visit
   often and have used recently.
2. Type part of a folder's name or path to narrow the suggestions. Near-miss spellings match too.
   Matches in the folder's own name come first; frequency and recency break equal matches.
3. Use **↑** and **↓** to choose, then **Return** to open that suggestion. You can also click it.
   For a name fragment, the first suggestion is active and **Return** opens it. If you press
   **Return** before suggestions arrive, Viewer waits and opens the top result when checking ends.
   Without an arrowed choice, a typed path opens; a mistyped path shows an error and stays in the
   field. Paths start with `/`, `~`, `./` or `../`. Names such as `.config` and fragments such as
   `proj/2026` search history. `~` and `~/Documents` start at Home.

You can also type a fragment in **⌘K**. Matching **Frequent folders** arrive below the existing
results. Favorites, recent folders and open planes keep their place. Type `z` and a fragment for up
to ten matches with literal words in order, ending in the folder's name. Already checked folders
appear immediately, including folders checked in the background after launch. Other matches wait
briefly for higher-ranked checks. Later palette results appear below rows already shown. Known
unavailable folders stay hidden until they are available again; disconnecting a disk does not forget
its folders. In the App Store edition, remembered folders whose permission is not in use are listed
unchecked and checked when you open them. The sidebar's **Recent Folders** list keeps its
newest-first order.

Choose **Clear Recent Folders** in **⌘K** or **Go to Folder…**, or **Clear** beside the sidebar's
**Recent Folders** heading, to clear both that list and visit counts across windows. **Undo Clear
Recent Folders** restores them from the offer in the clearing window. The offer lasts eight seconds;
dismissing it, quitting or clearing again in another window ends it. Renamed folders return under
their new paths. This history stays on this Mac and is included with recents in a personal backup.
Trash and archive contents are never learned. See the
[navigation limits](../reference/capabilities.md#open-and-move-around).

Clearing also forgets found workspace entries and probes, except workspaces linked open or holding
remembered planes, regardless of their age, and brings back the workspace cards you hid for found
workspaces; cards hidden for definitions you wrote stay hidden. Undo restores visits for the
background finder and hides those cards again. Unchanged folder paths and explicit definitions give
the same keys when those folders are found again. This found metadata is private and excluded from
backups.

Clearing also forgets declared commands' **Last run** references. Undo does not restore these
references. See [Declared commands](../reference/terminals.md#declared-commands).

## Go back to a file

The files you opened or saved are listed under **Recent Files** in the sidebar, the latest first,
and in **File → Open Recent…**. In **⌘K**, type part of a file's name. **Clear**, or **Clear Recent
Files** in **⌘K**, empties the list; **Undo** in the notice brings it back. The list stays on this
Mac.

## Locks, permissions and checksums

**Get Info…** (**⌘I**) shows whether an item is locked, who may read, write or open it, and its tags
and comments. Change what you need and choose **Save Changes**; **Undo** beside **Saved** puts the
earlier values back while the window is open.

To lock several items or remove their locks, select them, press **⌘K** and choose **Lock** or
**Unlock**. The notice has an **Undo** for the items that changed. Finder shows the same lock.

To check a download against the checksum its site gives, choose **Calculate** beside **SHA-256** in
**Get Info…**, or **Copy SHA-256** in **⌘K**. With several files selected, the command copies one
line for each, as `shasum -a 256` writes them.

## Files in iCloud and other providers

A cloud beside a name marks a file whose contents are not on this Mac: iCloud, Dropbox or another
provider still holds them. Looking through folders never downloads one. Its thumbnail stays an icon,
its preview says that it is not downloaded, and search finds it by name but not by the text inside.

To download it, choose **Download Now** in its preview or its right-click menu. With several files
selected, the command downloads each one that is not here yet. Opening the file in an app, copying
it or calculating its SHA-256 downloads it too, because each needs the contents.

## Choose the app that opens a file

**Open With…** lists the apps that can open the selected files. Choose one and press **Return** to
open them this once. To make it the app for every file of that kind, in Finder too, turn on **Always
open every … with this app** first. macOS asks you to confirm for a few kinds, such as web pages.
**Undo** in the notice puts the earlier app back.

## Open and save in Viewer

File, folder and save dialogs open inside the Viewer window that requested them. Settings uses its
own window. Locations, Favorites and recent folders appear on the left.

1. Choose a location, double-click a folder, or enter a **Folder path** and press **Enter**. **⇧⌘G**
   (**Ctrl+Shift+G** on Windows/Linux) focuses the path. `~` opens Home.
2. Type in **Filter by name…** to narrow the current folder. Press **↓** to move into the list.
   **Show hidden files** includes names starting with a dot and, on macOS with a helper built from
   the current source, items with the hidden flag. **File type** limits eligible files.
3. Select a file and choose **Open**. When multiple selection is available, use **Shift** for a
   range or **⌘** (**Ctrl**) to add an item. **⌘A** (**Ctrl+A**) selects eligible files only.
4. When saving, enter **File name** and press **Enter** or choose **Save**. **New Folder** creates a
   destination without leaving the dialog. Exports that require a new file refuse existing names;
   editor **Save As** asks before replacing a file and preserves its previous version.

**Escape** or **Cancel** leaves the selection unchanged. **System dialog…** opens the operating
system picker when needed. macOS sandbox access grants and protected agent approvals continue to use
system dialogs. Editor save warnings and ordinary app notices use Viewer's dialog style.

## Pick a view

| View        | Key    | Best for                                             |
| ----------- | ------ | ---------------------------------------------------- |
| **List**    | **⌘1** | Sorting by name, date, kind or size                  |
| **Grid**    | **⌘2** | Thumbnails                                           |
| **Columns** | **⌘3** | Following a folder trail, with a preview beside it   |
| **Gallery** | **⌘4** | One large file at a time while you move through them |
| **Map**     | **⌘5** | Arranging items in space without moving the files    |
| **Sizes**   | **⌘6** | Finding what takes the space                         |

The **View mode** button in the folder's header switches views too. **Sort by Kind** orders items by
their displayed kind label. To group items, right-click empty space and choose **View → Group by**,
then **Group by Kind** or **Group by Date Modified**. **⇧⌘.** shows or hides hidden files. Links
have kind **Alias**, including links to folders, and **Group by Kind** places them in **Aliases**
before **Folders**. They still open their targets; ordinary name, date and size sorting keep their
existing order.

On macOS, a helper built from the current source also hides items carrying the hidden flag, such as
files a Windows PC marked hidden on an SMB share. This includes system folders hidden in Finder:
`~/Library`, `/bin`, `/sbin`, `/usr`, `/tmp`, `/var` and `/Volumes`. They still complete when you
type a path. Viewer uses the flag and dot-prefixed names, never a filename pattern. An older or
missing helper, or an unreadable flag, falls back to the dot-name rule without blocking the listing.

**Sizes** lists what is in the folder with the largest first: a bar, the size on disk and the part
of the folder it takes. Press **→** to go into the folder under the cursor and **←** to go back up.
One measurement answers for every folder under the one it began at, so going down does not wait. A
whole disk, your home folder and your Library are measured when you choose **Measure Sizes**, as
that can take minutes; **Stop measuring** keeps what was found. The line above the items says when
the folder was measured, what its hidden items take and what was left out: items macOS did not let
Viewer read, items whose contents are only in iCloud, which measuring never downloads, and other
disks. A file with several names (hard links) counts once in the total, and copies that share their
contents (APFS clones) count in full each. Sizes only shows: what you select there moves to the
Trash as in every other view. The plane keeps Sizes as you go from folder to folder, and each folder
keeps its own view for when you leave it. Folders on a server have no Sizes view.

**Columns** shows the path from the filesystem root to the current folder and scrolls that folder
into view. Scroll left to reach its ancestors, or use the left and right arrow keys to follow the
folder trail.

Drag a column's right divider to resize it. The preview fills the space after the list columns and
has its own right divider. The plane keeps its width in every folder it shows, and two planes keep
their own. A narrow plane scrolls horizontally while the preview keeps at least 320 px.

Sizes use decimal units, as Finder shows them: 1 KB is 1,000 bytes and 1 MB is 1,000,000 bytes.

## Arrange the sidebar

Drag a location or favorite to reorder it. A line above or below a row marks where it will be
inserted. Dragging to Favorites adds a shortcut. These gestures change the sidebar only.

On macOS, the default Locations order is **Desktop**, **Documents**, **Downloads**, **Pictures**,
**Movies**, **Music**, **Applications**, **Home**, **Volumes**, **Trash**. Windows and Linux use
**Videos**, their applications location and **Computer**. Saved custom order takes precedence; Trash
stays at the end.

## Select

- Click to select. **Shift**-click selects a range; **⌘**-click adds or removes one item.
- **⌘A** selects everything. Click empty space, or press **Escape**, to clear the selection.
- Type the first letters of a name to jump to it, or one letter again and again to go through the
  names that start with it.
- **⌃⌘=** (**Select by Pattern…**) selects names such as `*.jpg`; **⌃⌘-** (**Deselect by Pattern…**)
  deselects them.

## Copy, move and rename

| To                       | Do                                                                          |
| ------------------------ | --------------------------------------------------------------------------- |
| Copy and paste           | **⌘C**, then **⌘V** in the destination                                      |
| Move                     | **⌘C**, then **⌥⌘V** (**Move Copied Items Here**) in the destination        |
| Move by dragging         | Drag onto a folder: it moves on the same disk and copies to another         |
| Choose copy or move      | Hold **Option** while you drop to copy, **⌘** to move                       |
| Rename                   | Select, press **Return**, type, press **Return**                            |
| Duplicate                | **⌘D**                                                                      |
| Make a folder            | **⇧⌘N**; **⌃⌘N** (**New Folder with Selection…**) puts the selection in it  |
| Copy a file's full path  | **⌥⌘C** (**Copy Path**)                                                     |
| Copy a path in a dialog  | Click the path to select all of it, or click the copy button beside it      |
| See size, dates and tags | **⌘I** (**Get Info…**)                                                      |
| Tag with a color         | Right-click, then click a color above the list; click it again to remove it |

A file's Finder tags show as dots beside its name in List, Columns and Grid. The
[reference](../reference/file-operations.md#finder-tags) lists where they show and what a color
changes.

With a picture and no copied files on the clipboard, **Paste Here** (**⌘V**) saves and selects
`Pasted image.png`, using a unique name when needed. **Undo File Operation** moves it to the Trash.

A copy on the same disk is instant: on APFS, Viewer clones the file, so the copy shares the
original's storage until either one changes. Copies to another disk read and write every byte.
Copying an item into its own folder keeps both; a plain or move drag dropped back onto the same
folder does nothing, while holding **Option** copies it there.

As you drag files, the card under the pointer names one, or gives the number and size of several.
Over a folder that takes them, a line beside the pointer says what a drop does, such as "Move to
Archive". Hold **Option** to copy or **Command** to move: the line changes at once. Over a folder
that does not take them it says why: "Already in Archive", or "A folder cannot go inside itself".
The new items glow once where they arrive.

When a name already exists at the destination, Viewer asks whether to **Skip**, **Keep Both** or
**Replace**. The **File operations** button in the title bar shows each operation as a
[job](../reference/terms.md#changes-and-recovery), with its progress and failures. Choose **Clear
Finished** in that panel to dismiss finished operations, including failures. Running and queued
operations stay visible. Undo and recovery receipts remain available.

**⌘Z** undoes the last file operation, and **⇧⌘Z** redoes it. An operation offers **Undo** for the
items it finished, even when another item failed. Undo first checks that the files are still as the
operation left them.

### Copy into a folder that needs an administrator

When a copy fails because the folder belongs to an administrator, such as `/Library/Fonts`, the
failed job in **File operations** offers **Copy as Administrator…**. macOS asks for the password;
Viewer never sees it. The copy never replaces an item: if the name is taken, it gets a free one. It
has no **Undo**, because removing it needs the administrator again.

## Import from a phone or camera

1. Connect an iPhone, an iPad or a camera with its cable, and enter the phone's code. It may ask
   whether to trust this computer.
2. Choose **Import from Phone or Camera…** in **⌘K**. The newest photos and videos come first.
3. Click the ones you want, hold **Shift** for a range, or choose **Select All**.
4. Check the folder under **Import into**, then choose **Import**.

Each item keeps the date it was taken. An item the folder already has is skipped, and nothing there
is replaced. Viewer only copies: it never deletes from the device. Android phones do not share their
photos with a Mac this way.

## Let Viewer suggest

Right-click a shortcut in **Favorites** for **Suggested → Remove from Favorites**. This removes the
saved shortcut; the folder and its contents stay in place.

Right-click a file. Under **Suggested**, Viewer offers up to three actions that fit it, each with
its reason:

![A file menu suggesting Extract here for a zip archive](../media/suggested.png)

| Selection                             | Suggested                                                               |
| ------------------------------------- | ----------------------------------------------------------------------- |
| A zip, 7z, rar or tar archive         | **Extract Here**                                                        |
| A PDF over 10 MB                      | **Optimize…**                                                           |
| A JPEG or PNG photo over 3 MB         | **Images for web…**                                                     |
| A HEIC photo                          | **Convert Copy to JPEG**                                                |
| Several photos                        | **Lay Out…**, **Create PDF from Images**                                |
| Three or more photos                  | **Batch rename…**                                                       |
| DXF drawings                          | **Nest for Cutting…**                                                   |
| A video or audio file                 | **Edit Media…**; **Extract audio…** for a video                         |
| An Office or OpenDocument file        | **Save PDF Copy**                                                       |
| A text or code file                   | **Edit Text**                                                           |
| A folder                              | **Calculate Size**; **Git Changes** in a repository, with Git status on |
| Several items                         | **Compress to ZIP**                                                     |
| A name ending in " copy" or "(2)"     | **Find Duplicates…**                                                    |
| An installer in Downloads, a week old | **Move to Trash…**                                                      |

What you choose for a kind of file rises for that kind next time: if you always rename PDFs, PDFs
suggest it. The same suggestions appear in **⌘K** before you type, and the best one appears as a
button in Quick Preview. Turn them off with **Settings → Browsing → Suggestions → Suggest actions in
file menus**; **⌘K** → **Forget Learned Suggestions** clears what Viewer learned. A folder can also
point out what needs attention, and a model can add its own picks: see
[Explore a folder](explore.md).

**Extract Here** puts an archive's contents in a folder named after it, beside the archive. When the
archive holds one folder with everything inside, that folder's contents are the result, so you never
get a folder inside a folder of the same name. An archive with a password asks for it.

**Compress to ZIP** makes a ZIP at once. **Compress As…** in **⌘K** lets you choose ZIP, 7-Zip or
TAR and lock the archive with a password. Nobody can open it without that password, Viewer included.

## Send a folder as a disk image

A disk image is one `.dmg` file that opens on any Mac as a disk holding the folder's contents. This
is in the direct build of Viewer on macOS, not the Mac App Store build.

1. Select the folder, press **⌘K** and choose **New Disk Image from Folder…**, or right-click the
   folder and find it under **More file actions**.
2. Keep the folder's name or type another.
3. Choose **Compressed, read-only** to send it, or **Writable** when its files should be changeable
   after it is opened.
4. Choose **Create**.

The image appears beside the folder when it is complete. The folder itself is not changed. **File
operations** shows the progress and can cancel it; **⌘Z** moves the new image to the Trash.
[Disk images](../reference/file-operations.md#disk-images) has the formats and limits.

## Make a QR code

A QR code file holds a link, a line of text or a Wi-Fi network's sign-in, for a poster, a label or a
card on the guest room desk. This is on macOS.

1. Open the folder the file should go in, press **⌘K** and choose **New QR Code…**.
2. Type the text or link. For a network, choose **Wi-Fi network** and enter its name and password.
3. Keep **SVG** for print and for other apps to place, or choose **PDF** or **PNG**.
4. Choose **Create**.

The code is drawn beside the fields as you type. Before the file is written, macOS reads the
finished code back, so a code that would not scan is never saved. **⌘Z** moves the new file to the
Trash. [QR codes and barcodes](../reference/codes.md#make-a-qr-code) has the sizes, formats and what
a code can hold.

## Rename many files at once

1. Select the files, press **⌘K** and choose **Batch rename…**.
2. Say what changes: a **Filename template** such as `Trip {number}{extension}`, a **Prefix** or
   **Suffix**, or **Find text** and **Replace with**. Choose **Prepare Changes**.
3. Review the old and new names. Untick any file that should keep its name, then choose **Apply 12
   Changes**; the button counts the files that change.

**Rename as book…** names PDFs and EPUBs from their own publication details: year, authors, title
and publisher.

## Find files

1. Press **⌘F** and type part of a name. Matches appear as you type; choose one to open it.
2. To search below the folder, choose **This Folder** beside the results and change it to
   **Subfolders**. **Indexed Locations** searches every location Viewer has indexed.
3. Add filters: `ext:pdf`, `kind:folder`, `size>10mb`, `modified<7d`. Combine them with spaces.
4. For words inside documents, turn on **Document text**. First turn on **Contents** for the
   location in **Settings → Search**; **Add Location…** adds another. To find receipts, screenshots
   and scanned letters by their words, turn on **Scans and photos** there too.
5. **Open Results** keeps the matches in a search plane. **Save Search…** keeps the query.

To filter the folder you are in as you type, choose **Search this folder** (the magnifier) in the
plane's header. **Subfolders** includes names in nested folders. For document text, use the search
panel's **Document text** option.

A content result opens its passage in the document. [Search](../reference/search.md) lists every
filter and how to save a search.

## See what takes space

- Press **Space** on a folder for its size, how many items it holds and what is inside.
- Choose **Calculate Size** to measure folders and keep the list in view. Folders are not measured
  until you ask, so a large disk stays fast to browse.
- **Find Duplicates…** lists identical files in the selected folders.
- **Compare Locations…** shows what differs between two folders. Tick the items to copy from left to
  right, then choose **Review Copy to Right…**. When a file in either folder changes, one line says
  that the results can be out of date. **Refresh** compares again and keeps your ticks. Rows that
  are new or different say **Changed since you looked**, and new items are not ticked for you. When
  a folder's access is turned off or its disk is ejected, the line names the folder Viewer no longer
  follows.

## Trash and Put Back

**⌘⌫** (**Move to Trash…**) moves the selection to the operating system's Trash. Viewer never
deletes a file for good unless you choose **Empty Trash…** yourself in the Trash window, after a
confirmation. Closing a plane only closes its view; it never deletes files.

To get a file back, choose **Trash** in the sidebar, select the item and choose **Put Back**. Viewer
keeps original locations for items it moved to the Trash in a private store
(`trash-origins-v1.json`) so **Put Back** stays available even after older operation history rolls
over. Choose **Put Back To…** when Viewer does not know where the file came from, which is the case
for files trashed by other apps. Browsing the Trash needs Full Disk Access for Viewer in **System
Settings → Privacy & Security**.

To erase what the Trash holds, choose **Empty Trash…** at the bottom of the Trash window. macOS asks
first, with the number of items; after **Empty Trash** they cannot be recovered. Agents, commands,
workflows, custom actions and the CLI cannot do this.

## Share a folder with a Windows PC

1. Select one folder. Right-click and choose **Share on the Network…**, or find it with **⌘K**. An
   already shared folder offers **Network Sharing…**.
2. Copy the folder path if needed. Choose **Open File Sharing Settings**. In System Settings, open
   **General → Sharing**, turn **File Sharing** on, and open its information button.
3. Under **Shared Folders**, click **+** and choose the folder. Choose the users and their read or
   write permissions. On macOS 13 to 15, in File Sharing's details, Control-click the folder under
   **Shared Folders**, choose **Advanced Options**, and clear **Allow guest users** unless you mean
   to share with everyone on the network. The location may differ on other macOS versions.
4. Return to Viewer. The window refreshes and shows whether the folder is shared. Choose **Copy**
   beside a Windows address, then paste it into File Explorer's address bar on the PC. Keep spaces
   in a Windows address as shown. On another Mac, use Finder's **Go → Connect to Server…** with the
   Mac address. Wi-Fi and Ethernet addresses are labeled; VPN and virtual interfaces are omitted.
   With IPv6 only, use the local host name address. Both computers must be on the same local
   network. If neither Wi-Fi nor Ethernet has a local network address, Viewer says that this Mac is
   not on a network beside the addresses. VPN and virtual interfaces do not dismiss that hint.
   Windows addresses are omitted for names Windows cannot use, including names ending in a dot or
   space.

Shared folders and the folders inside them have a **Shared** mark in file views and the sidebar.
Inside a share, the details say **Inside the shared folder** and its name. **Get Info…** (**⌘I**)
shows the share name, registered or guest access, read-only status, the File Sharing service and
copyable addresses under **Network sharing**. If File Sharing is off, the share still exists but
nobody can connect. **Refresh Sharing** reads its state again. Viewer also refreshes when a folder
view opens and when you return to the app. Navigation reuses sharing state for at least five
seconds. A listed share whose folder is missing is checked again during navigation, at most once a
second, without rereading the share list. Opening **Get Info…** or **Network Sharing…** and choosing
**Refresh** checks that folder without waiting for other rows. Returning to the app also requests a
fresh read. While checking, the window says so. If Viewer cannot read the state, it says **Viewer
couldn't check whether this folder is shared.** It does not say that the folder is not shared. When
an unreadable share's real path is known, only its possible contents become unknown. If its path
cannot be resolved, sharing state is unknown for all folders because an alias could lead elsewhere.
Folders on a network volume are not shared by this Mac and do not acquire a **Shared** mark here.

The warning **Anyone on the same network can open this folder without a password.** means guest
access is on. When File Sharing is off, the warning says that nobody can connect now and describes
what guests will be able to do if it is turned on. An explicit global guest restriction, when macOS
lets Viewer read it, takes precedence over the share's guest setting.

When the share allows writes and the folder's permissions or access list grant guests a modifying
right, Viewer adds **Guests can also modify this folder or its contents.** This refers to the folder
whose details are open. If an alias resolves to a different path, the warning identifies that path.
A subfolder uses its own permissions. Access list order and deny entries apply; an entry marked only
for inheritance does not grant access to the folder itself. If an access list cannot be checked, the
warning says guests may be able to modify the folder and explains why. Unresolved group membership
keeps that cautious warning. A guest who owns the folder can change its permissions, even with no
write bit set. Older helpers still recognize world-write mode bits; other uncertain access lists say
that this build could not check them. These warnings stay visible. Choose **Network Sharing…** and
clear **Allow guest users** in **Advanced Options**, as described above, if that is not what you
intended.

To stop, choose **Network Sharing… → Open File Sharing Settings**, select the folder under **Shared
Folders**, then click the remove button. Return to Viewer to see the result. Viewer reads sharing
state and opens Settings; it never changes share points or asks for an administrator password.
**Share…** remains the macOS share sheet for AirDrop and other destinations.

Network sharing marks, details and commands are available in the direct macOS edition only. Agents,
custom actions, the terminal CLI and MCP cannot open this flow, enumerate the share points or open
Sharing settings. See [platform differences](../reference/platforms.md).

## On a network share without a Trash

Many network shares have no Trash, and Viewer never deletes a file instead.

- **Move to Trash** refuses there and leaves the item where it is. Move it to a disk with a Trash
  first, or delete it from another app.
- Saving over a file, or choosing **Replace**, keeps the previous version beside it, such as
  `Notes (previous).md`. **File operations** names the file it kept. Remove it yourself when you no
  longer need it.

[File operations](../reference/file-operations.md) covers name collisions, archives and recovery
after an interrupted copy.

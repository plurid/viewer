# File-manager gaps

Everyday file-manager features that Viewer lacks. The list comes from comparing Viewer with
[Dux Files](https://duxlabs.dev/docs/dfiles) 2.1, a keyboard-first file manager for Linux desktops.
Each row was checked against Viewer's source, not only its guides. These are proposals; current
behavior is in the [capability reference](../reference/capabilities.md).

## Small additions

Each is about a day of work, and each is something a person meets in the first hour.

| Feature              | Viewer today                                                                          | Proposal                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Timed lyrics editing | Audio and video can use matching LRC sidecars with a searchable, seekable transcript. | Add reviewed edits and timing export. Check repeated timestamps, offsets and Unicode lyrics against the saved file. |

## Larger additions

| Feature                    | Viewer today                                                                                                                                                                                                                                                                                                                                                                                                                | Proposal                                                                                                                                                                                                      |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| More archive operations    | **Extract Here** opens ZIP, TAR and gzip-compressed TAR. **Compress to ZIP** creates ZIP files. [Additional archive readers](../reference/formats.md#archives-and-compressed-files) can inspect 7z, RAR, cpio and compressed TAR variants. An encrypted file, an archive with an encrypted list and a part of a split archive each say what they are.                                                                       | Extend reviewed extraction and creation to more formats. Validate entry names, links, sizes and compression methods before writing. Passwords and joining split parts stay out until each has its own review. |
| Tags you can see           | List, Grid and Columns show an item's Finder tags as dots, and a file's menu has a row of seven colors that add or remove a tag ([reference](../reference/file-operations.md#finder-tags)). **Tags and Comments…** edits any tag; **Find Files with Tag…** and `tag:` in search find tagged files. Search results, collections, Gallery and server volumes show no dots.                                                    | Show dots in search results and collections. Custom folder icons can follow.                                                                                                                                  |
| WebDAV and SFTP shares     | **Connect to Server…** accepts `smb`, `afp`, `nfs`, `ftp` and `cifs` addresses and hands them to macOS. In the direct build behind `VIEWER_REMOTE=1`, off by default, a person can also save an SSH server and work in its folders as in this Mac's: views, previews, new folders, rename, duplicate, copy, move, a Trash with Undo, name search and a terminal; and mount a WebDAV folder over `https` (packages 1 to 13). | The checks at the screen and the gate's removal, package 14 of [Remote planes](remote-planes.md).                                                                                                             |
| Reveal from other apps     | **Show in Finder** in another app opens Finder.                                                                                                                                                                                                                                                                                                                                                                             | An opt-in setting that makes Viewer the file viewer for apps that honor the `NSFileViewer` default, as ForkLift and Path Finder do. macOS has no supported setting for this, so investigate first.            |
| Retry as administrator     | A refused copy or move reports the error and stops.                                                                                                                                                                                                                                                                                                                                                                         | Offer one retry through the macOS authorization prompt, in the direct build only. Agents never get this route.                                                                                                |
| What fills a disk          | A folder is measured one at a time, on request.                                                                                                                                                                                                                                                                                                                                                                             | A view of a disk or folder by size, to go down into. It shows; removal stays the ordinary move to the Trash.                                                                                                  |
| Fill and mark a PDF        | **PDF Tools…** arranges pages. Highlights in **Research** stay in Viewer.                                                                                                                                                                                                                                                                                                                                                   | Fill forms, add text, marks and a drawn signature, saved as a copy.                                                                                                                                           |
| Text in scans and photos   | **Inspect File…** reads text from one picture. Search does not know it.                                                                                                                                                                                                                                                                                                                                                     | Read it on this Mac, for the locations a person turns it on for, with a limit and a pause.                                                                                                                    |
| Subtitles from a recording | A matching subtitle file shows as a transcript. Viewer does not make one.                                                                                                                                                                                                                                                                                                                                                   | Transcribe a long file in parts on this Mac, correct it and save SRT or VTT.                                                                                                                                  |
| Other apps and automation  | Viewer has a command line tool. It is not in the Services menu or the Shortcuts app.                                                                                                                                                                                                                                                                                                                                        | A Services item first, then a few Shortcuts actions. None can remove a file.                                                                                                                                  |

## Reach

These decide who can use Viewer at all, and each is weeks of work.

| Feature            | Viewer today                                                                                                                                | Proposal                                                                                                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Translations       | Every label is English, and there is no translation layer.                                                                                  | Move interface text into a catalog, add the languages people ask for, and mirror the layout for right-to-left scripts. The wording rules in `pnpm docs:check` need an answer for each language first. |
| A gallery of tools | The **Tool Library** manages the tools saved on this Mac, and a tool travels as an exported folder. There is no place to find or share one. | Document the tool format so a person can write one by hand, then add a gallery with first-party and reviewed marks. An installed tool keeps today's sandbox.                                          |
| Phones and cameras | A connected phone or camera is not a place in Viewer.                                                                                       | Show cameras and iPhones as read-only places and import from them, through ImageCaptureCore in the native helper. Android needs MTP, which macOS does not provide.                                    |

## Already covered

The same comparison suggested these, and Viewer has them. Do not add a second version.

- Redo for file jobs: **Redo File Operation**, ⇧⌘Z.
- Help inside the app: **Help → Viewer Help** opens the guides and the reference in a plane, from
  the copy that ships with Viewer, so it needs no network. A key that shows the shortcuts for the
  plane in front is not built; **Help → What Can I Do Here?** lists them.
- Near-miss matching of file names, in ⌘K and **Find File…**.
- A modal key layer: [prefix keys](../reference/shortcuts.md#prefix-keys) with modes, in place of a
  fixed vim mode.
- Renaming many files: **Batch rename…**.
- Tabs and split view: planes, paired folders that can follow each other, and workspaces.
- **New Folder with Selection…**, **Duplicate**, **Make Alias** and **Put Back** from the Trash.
- Emptying the Trash: Viewer never deletes a file for good unless you choose **Empty Trash…**
  yourself in the Trash window, after a confirmation; agents cannot reach it.

## Not planned

- **Replacing the open and save panels of other apps.** macOS does not let an app take them over.
- **A system monitor, wallpaper theming, a login screen, quick settings and calendar sync.** They
  belong to a desktop shell, not to a file app.

**Related:** [Product priorities](roadmap.md) · [Format coverage](formats.md) ·
[Desktop quality](desktop-quality.md) · [Disks](disks.md)

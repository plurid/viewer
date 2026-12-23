# File-manager gaps

Everyday file-manager features that Viewer lacks. The list comes from comparing Viewer with
[Dux Files](https://duxlabs.dev/docs/dfiles) 2.1, a keyboard-first file manager for Linux desktops.
Each row was checked against Viewer's source, not only its guides. These are proposals; current
behavior is in the [capability reference](../reference/capabilities.md).

## Larger additions

| Feature                | Viewer today                                                                                                        | Proposal                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Telling speakers apart | Subtitles are corrected, moved, searched and replaced in one editor, and a person can name who speaks in each line. | Recognize the voices, so the names have to be typed once. It needs a second local model. |

## Reach

These decide who can use Viewer at all, and each is weeks of work.

| Feature        | Viewer today                                                                                                                                                        | Proposal                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| More languages | The interface is in English and Romanian, from one catalog per language ([ADR 0039](../adr/0039-interface-texts-are-english-in-the-source.md)). Help is in English. | Add the languages people ask for, translate Help, and mirror the layout for right-to-left scripts. |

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
- **Show in Finder** from other apps, **Copy as Administrator…** after a refused copy, Shortcuts
  actions that give a file's text or a search's results, and **Import from Phone or Camera…**. An
  Android phone needs MTP, which macOS does not provide.
- A gallery of tools: **Tool Library → Gallery** adds tools that ship with Viewer, and a person can
  write one by hand ([tool format](../reference/canvases.md#write-a-tool-by-hand)). Tools other
  people write join by a reviewed change to Viewer's source. A shop that downloads them is not
  planned.
- Emptying the Trash: Viewer never deletes a file for good unless you choose **Empty Trash…**
  yourself in the Trash window, after a confirmation; agents cannot reach it.

## Not planned

- **Replacing the open and save panels of other apps.** macOS does not let an app take them over.
- **A system monitor, wallpaper theming, a login screen, quick settings and calendar sync.** They
  belong to a desktop shell, not to a file app.

**Related:** [Product priorities](roadmap.md) · [Format coverage](formats.md) ·
[Desktop quality](desktop-quality.md) · [Disks](disks.md)

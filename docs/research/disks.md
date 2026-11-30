# Disks: disk images and erasing external disks

Two proposals for work that people now take to Disk Utility: making a disk image from a folder, and
erasing a USB stick, card or external drive. Neither is built. Today **Volumes…** lists the mounted
disks and ejects a removable one, closing the files open from it first
([capability reference](../reference/capabilities.md)).

Build the disk image first. It deletes nothing, so it needs no new safety rules.

## Why

- Finder makes no image of a folder, so people open Disk Utility or a separate app for it.
- Finder does erase disks: on macOS 15.1 its **Erase Disk…** offers APFS, ExFAT and MS-DOS (FAT),
  with encryption. Viewer's version would add choosing by purpose, the list of what will be lost and
  a copy first. Without those it repeats Finder, so check that they are worth the risk before
  building it.
- The everyday jobs are few: a stick for a Windows PC or a TV, a card for a camera, a car stereo or
  a 3D printer, a drive for Macs only, a folder sent as a `.dmg`.
- Disk Utility is a front end to `diskutil` and `hdiutil`. In macOS 27.2 its **Blank Image** sheet
  drops a typed size when the format changes and then ignores the trackpad
  ([Disk Utility needs loving care and attention](https://eclecticlight.co/2026/11/28/disk-utility-needs-loving-care-and-attention/),
  The Eclectic Light Company). Viewer can cover the common jobs with dialogs that keep what a person
  types.

Partitions, RAID, APFS volume management, First Aid and snapshots stay with Disk Utility.

## Make a disk image from a folder

1. **New Disk Image from Folder…** on a selected folder, in its context menu and in ⌘K.
2. The dialog asks for a name, the folder's own name by default, and a format: **Compressed,
   read-only** for sending (the default) or **Writable**. A value typed in one field stays when
   another changes.
3. The image is written beside the folder under a free name, never over an existing file. It runs as
   a job with progress and **Cancel**; it is written under a temporary name and renamed when
   complete, so a cancelled or failed job leaves no partial image.
4. Undo moves the new image to the Trash.

Questions to settle:

- `hdiutil create -srcfolder` is on every supported macOS. macOS 26 is reported to add the ASIF
  sparse format and image commands to `diskutil`, not yet checked; decide which tool to call on
  macOS 26 and 27.
- Whether the Mac App Store sandbox lets `hdiutil` create an image. If it does not, the feature is
  in the direct build only.
- An encrypted image can follow: the password goes to `hdiutil` on standard input and is never
  stored, logged or kept in history.
- Agents do not get this in the first version.

## Erase an external disk

Erasing cannot go through the Trash and cannot be undone. Viewer has one such action today, **Empty
Trash…**, which only a person can choose behind a native confirmation
([ADR 0024](../adr/0024-empty-trash-is-person-only.md)). Erasing follows that rule and adds its own
limits.

### What a person sees

1. In **Volumes…**, an external, ejectable disk shows **Erase…** beside **Eject**.
2. The dialog asks what the disk is for. Each choice states its limit in plain words:

   | Choice                         | Format         | Scheme             | Shown limit                                          |
   | ------------------------------ | -------------- | ------------------ | ---------------------------------------------------- |
   | **Mac only**                   | APFS           | GUID               | Windows, TVs and cars cannot read it                 |
   | **Mac and Windows**            | exFAT          | Master Boot Record | Some older TVs and cars cannot read exFAT            |
   | **Cameras, cars and printers** | MS-DOS (FAT32) | Master Boot Record | Files up to 4 GB each; a name of 11 capitals at most |

   For a camera card, the dialog says that the camera's own **Format** is the better choice.

3. The name field keeps what was typed when the choice changes. A name that FAT32 cannot hold is
   pointed out, never cut or changed without saying so.
4. The confirmation names the device (model and size) and lists every volume on it with the space
   used and the number of items, including what is in the disk's own Trash. **Erase** stays off
   until the disk's name is typed. **Copy Files Off First…** copies everything to a chosen folder
   before the erase.
5. The dialog says plainly that this cannot be undone.

### What Viewer does

- Before erasing, the same steps as Eject: block new access, close the files open from the disk and
  stop indexing it. When a volume will not unmount, name the app that holds it open instead of a
  general failure.
- Erase with `diskutil eraseDisk`, then refresh the volume list and the index.
- The device facts (model, internal or external, whole disk, all its volumes) are not known today:
  the native files helper reads each volume's name, sizes and removable, ejectable and read-only
  flags, and ejects through `NSWorkspace`. Disk Arbitration would be added to it.

### What it refuses

- The startup disk and every internal disk.
- A disk that holds the home folder or Viewer's own data.
- A disk Time Machine uses as a backup destination.
- Every route other than a person in **Volumes…**: agents, the `viewer` shell command, actions,
  workflows and saved grants never reach it.
- The Mac App Store build. The sandbox is expected not to allow it; check before deciding.

### Questions to settle

- Whether macOS asks for an administrator password to erase an external disk, and how Viewer shows
  that prompt.
- Real-disk tests: a USB stick, an SD card in a reader, a USB SSD, a disk with two volumes, a locked
  encrypted APFS volume, and a disk pulled out during the erase.

## Order and size

1. **Disk image from a folder:** a day or two.
2. **Erase an external disk:** a few days, most of it testing on real disks.

Both come after the first public release.

**Related:** [Product priorities](roadmap.md) · [File-manager gaps](file-manager-gaps.md)

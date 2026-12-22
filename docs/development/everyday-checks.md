# Try everyday work at the screen

The checks a person makes of what everyone does with files, on a packaged build. `pnpm try 101`
opens Viewer over sample files, prints the steps and keeps the answer; see
[Try a feature](features.md). The numbers start at 101 so that they never meet those of
[the server checks](server-checks.md). `pnpm features` shows each check at the features its
**About** line names, with its last result.

Your own files are never part of a check. Checks 105 and 106 move sample files to your Mac's own
Trash.

## Files

101. **Copy and paste.**
     - Steps: select a file, **⌘C**, open another folder, **⌘V**; paste again; paste a folder.
     - Must see: the copy glows where it lands; the second paste asks **Skip**, **Keep Both** or
       **Replace**; the original stays.
     - About: `copy`, `paste`
102. **Move by drag and by key.**
     - Steps: drag a file onto a folder; drag another holding **Option**; copy a third and press
       **⌥⌘V** in another folder.
     - Must see: the line beside the pointer says what a drop does; the first and third moved, the
       second was copied.
     - About: `paste-move`
103. **Rename.**
     - Steps: press **Return** on a file, type a name, **Return**; rename another to a name that is
       taken; select three and choose **Batch rename…**.
     - Must see: only the name is selected, not its extension; the taken name is refused with a
       reason; the batch shows every new name before it changes one.
     - About: `rename`, `recipe.batch-rename`
104. **Undo and redo.**
     - Steps: after a copy, a move and a rename, press **⌘Z** three times, then **⇧⌘Z** three times.
     - Must see: each step goes back and comes again in order; nothing else changes.
     - About: `undo-file`

## Trash

105. **Move to the Trash.**
     - Steps: press **⌘⌫** on two files and confirm; press **⌘Z**; do it again and leave them there.
     - Must see: the question names what moves; both come back in their place; the second time both
       are in the Trash.
     - About: `trash`
106. **Put back.**
     - Steps: open **Trash** in the sidebar, find the two files and choose **Put Back**.
     - Must see: both are back in the folder they came from and are gone from the Trash.
     - About: `trash`

## More with files

107. **Make things.**
     - Steps: **⇧⌘N**; **⌃⌘N** with two files selected; **⌘D** on one; **New File…**.
     - Must see: each new item is selected, with its name ready to type where it asks for one.
     - About: `new-folder`, `duplicate`, `new-folder-with-selection`
108. **Select.**
     - Steps: **⌘**-click, **⇧**-click, **⌘A**, a box from empty space, and letters typed twice.
     - Must see: the count and size below the list follow; letters go to the next match and round
       again.
     - About: `select-all`
109. **The five views.**
     - Steps: **⌘1** to **⌘5** in a folder of pictures; the arrow keys in each; **Group by Kind**;
       quit and open Viewer again.
     - Must see: the selection stays from view to view; the folder keeps its view after the restart.
     - About: `view-list`, `group.kind`
110. **Quick Preview.**
     - Steps: **Space** on a picture, **↓** through a PDF, a video and a folder, **Space** again.
     - Must see: each opens at once and fits; the folder shows its size and path; focus is back in
       the list.
     - About: `quick-preview`
111. **Find a file.**
     - Steps: **⌘F**, part of a name from a subfolder, **Subfolders**; then `ext:pdf`; save the
       search and run it from **⌘K**.
     - Must see: the first results come while you type; the saved search gives the same files.
     - About: `find-file`
112. **Zip and unzip.**
     - Steps: **Compress to ZIP** on a folder; move the archive elsewhere and choose **Extract
       Here**.
     - Must see: one archive; the same files with their dates; a second extraction does not replace
       the first.
     - About: `compress`, `extract`
113. **Tags and information.**
     - Steps: add a color from the right-click row; **⌘I**; look at the same file in Finder.
     - Must see: the dot shows in the list; Finder shows the same tag; the sizes agree with
       Finder’s.
     - About: `tag-red`, `info`

## Reading and changing

114. **Read a PDF.**
     - Steps: open it in a linked plane; go to a page, search for a word, zoom, close it and open it
       again.
     - Must see: the match is on screen; the plane opens again at the same page.
     - About: `linked`, `preview.pdf-search`
115. **Edit a text file.**
     - Steps: **⌘E**, type, quit without saving, open Viewer again, save; change the file in another
       app.
     - Must see: the unsaved text survived; the plane shows the other app’s text, or asks when yours
       is unsaved.
     - About: `edit-file`, `save-file`
116. **Change a picture.**
     - Steps: turn it with **⌘R**, save the rotated copy; **Image Tools…**, crop and save as JPEG.
     - Must see: the original is unchanged; each copy opens as it was previewed.
     - About: `preview.image-rotate-right`, `image-tools`
117. **Change a PDF.**
     - Steps: **PDF Tools…**, turn one page, remove another, save.
     - Must see: the new file has the pages as arranged and opens in Preview too.
     - About: `pdf-tools`

## The space

118. **Arrange planes.**
     - Steps: open three files in linked planes; **⌘0**; **⌘Return** on one and again; drag one by
       its header; **⌥⌘Z**.
     - Must see: every plane is in view; one fills the window and goes back; the drag is undone.
     - About: `frame-all`, `dock`, `undo-arrangement`
119. **Workspaces.**
     - Steps: make a workspace, open a folder in it, switch back and forth, quit and open Viewer
       again.
     - Must see: each has its own planes and folder, also after the restart.
     - About: `change-workspace`, `new-workspace`
120. **Keys only.**
     - Steps: without the pointer: open a folder, rename a file, move it, find it, preview it and
       undo the move.
     - Must see: the selection is always visible, and each dialog gives the focus back when it
       closes.
     - About: `palette`

## Going back to files

121. **Recent files.**
     - Steps: open two files, edit and save a third; look at **Recent Files** in the sidebar; press
       **⌘K** and type part of one's name; choose **File → Open Recent…**; choose **Clear**, then
       **Undo**.
     - Must see: the latest is first and each opens again; **Clear** empties the list and **Undo**
       brings it back.
     - About: `recent-files`, `clear-recent-files`
122. **Always open with.**
     - Steps: select a sample text file, **Open With…**, choose another app, turn on **Always open
       every … with this app**, **Open**; look at the file in Finder; choose **Undo** in Viewer.
     - Must see: the app opens the file and Finder names it as the default; after **Undo** the
       earlier app is the default again. This changes your Mac's own setting until you undo it.
     - About: `open-with`

## What a file is

123. **Lock, permissions and SHA-256.**
     - Steps: select a sample file, press **⌘I**, turn on **Locked** and **Save Changes**, choose
       **Undo**; choose **Calculate** beside **SHA-256** and copy it; close; in **⌘K** choose
       **Lock**, look at the file in Finder, then choose **Undo** in the notice.
     - Must see: Finder shows the lock and loses it after **Undo**; the SHA-256 is the one
       `shasum -a 256` prints in Terminal.
     - About: `info`, `lock`, `unlock`, `copy-sha256`
124. **A file in iCloud.**
     - Setup: iCloud Drive is on.
     - Steps: in Finder, right-click a file in iCloud Drive and choose **Remove Download**; open its
       folder in Viewer; press **Space** on the file; choose **Download Now**.
     - Must see: a cloud beside its name; the preview offers **Download Now** and the file stays in
       iCloud until you choose it; then the preview opens and the cloud goes.
     - About: `download-now`
125. **Search in a repository.**
     - Steps: open a Git repository that has build output; search it, with **Subfolders**, for a
       name that is also in the output; open the output folder and search there; turn on **Settings
       → Search → Find files Git ignores** and search the repository again.
     - Must see: the first search leaves the output out, the second finds it, and so does the third.
     - About: `find-file`
126. **Pause a copy.**
     - Setup: a second disk, such as a USB drive.
     - Steps: copy a file of a few gigabytes to the other disk; in **File Operations** choose
       **Pause operation**; look at the folder it goes to in Finder; rename another file beside the
       original; choose **Resume operation**.
     - Must see: the bar stops and the job says **Paused**; Finder shows no part of the file; the
       rename happens at once; the copy goes on from where it stopped and opens when it is done.
     - About: `pause-operations`

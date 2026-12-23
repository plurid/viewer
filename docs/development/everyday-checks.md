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
127. **What fills this Mac.**
     - Steps: open your home folder and press **⌘6**; choose **Measure Sizes**; go into the largest
       folder with **→** and back with **←**; move a file you do not need to the Trash.
     - Must see: the sizes appear while it measures and the largest is first; going down does not
       measure again; the line says that the folder changed; Finder's **Get Info** gives about the
       same size on disk for one of the folders.
     - About: `view-sizes`
128. **Fill in and sign a form.**
     - Setup: a PDF form of your own. The sample home has `Forms/Workshop registration.pdf`.
     - Steps: open it as a plane; choose **Fill and Sign**; fill in a few fields; choose
       **Signature…**, sign with the trackpad and place it; choose **Highlight** and drag over some
       words; press **⌘Z** once; press **⌘Q** and keep Viewer open; choose **Save Copy**; open the
       copy in Preview.
     - Must see: **⌘Z** takes back only the highlight; Quit says the copy is not saved; Preview
       shows the answers and the signature where you put them, and its fields can still be changed.
     - About: `preview.pdf-fill`
129. **Find a receipt by its words.**
     - Setup: a folder with a few photos of receipts or letters and a scanned PDF of your own.
     - Steps: in **Settings → Search**, choose **Add Location…** and that folder; turn on
       **Contents** and **Scans and photos**; wait until none are left to read; press **⌘F**, choose
       **Indexed Locations** and **Document text**, type words from a receipt and choose **Open
       Results**; select the match and choose **Show in Picture**; turn **Scans and photos** off and
       search again.
     - Must see: the photo is found by its words and opens with the right line outlined; the Mac
       stays quiet while it reads; after the box is off, the same search finds nothing.
     - About: `setting.settings.search.scanPaused`
130. **Lock a folder in an archive.**
     - Steps: select a folder and choose **Compress As…** in **⌘K**; choose **7-Zip** and type a
       password twice; rename the folder; select the archive and choose **Extract Here**; type a
       wrong password, then the right one; open the archive as a plane.
     - Must see: the wrong password is said under the field and nothing is written; the right one
       gives the folder back with its files and their dates; the plane says the list of files is
       encrypted and offers **Extract Here…**.
     - About: `compress-as`
131. **Make subtitles for a recording of your own.**
     - Setup: a local speech model chosen in **Settings → Speech**, and a recording of a few minutes
       with speech, such as a voice memo.
     - Steps: open the recording as a plane; choose **Make Subtitles** in **⌘K**; choose **Stop**
       after some lines, then **Continue**; select the time of a line and listen; correct a word;
       press **Return** in the middle of a line, then **⌘Z**; press **⌘Q** and keep Viewer open;
       choose **Save…**; open **Transcript**.
     - Must see: the lines go on where they stopped, with none missing or twice; each line is heard
       at its time; Quit says the subtitles are not saved; the saved file is chosen in **Subtitles**
       and its lines are your corrected ones.
     - About: `preview.media-subtitles`
132. **Open files and a text from the Services menu.**
     - Setup: the packaged Viewer, opened once.
     - Steps: in Finder, right-click a folder and choose **Services → Open in Viewer**; do the same
       with two files; select a sentence with accents in Safari or Notes and choose **Services → New
       Text in Viewer** from the app's menu; quit Viewer and use one of them again.
     - Must see: each file and folder opens in a plane; the text is in a new unsaved plane, accents
       intact; with Viewer closed, it starts and then opens what you chose; the clipboard still
       holds what it held before.
     - About: `new-scratch-plane`
133. **Open files and a text from a shortcut.**
     - Setup: the packaged Viewer, opened once.
     - Steps: open **Shortcuts**, Apple's app for chaining actions, from Spotlight (**⌘Space**).
       Click **+**, search for `Select File` and double-click it, search for `Viewer` and
       double-click **Open in Viewer**, then press **▶** and choose a file. Click **+** again and do
       the same with **Ask for Text** and **New Text in Viewer**. Quit Viewer and run each once
       more.
     - Must see: both actions are found by searching for Viewer; the file and the text open in
       planes; with Viewer closed, it starts first; macOS asks for nothing beyond running the
       shortcut.
     - About: `new-scratch-plane`
134. **Use Viewer in another language.**
     - Setup: the packaged Viewer.
     - Steps: choose a language you read in **Settings → Browsing → Language**; quit Viewer and open
       it; open a folder, a preview, the command palette and Settings; move a file to the Trash and
       undo it; set the language back.
     - Must see: menus, buttons, dialogs and messages in that language, reading naturally; file
       names and dates as they were; the palette finds a command by its translated and its English
       name. In Arabic the sidebar is on the right, and paths and code still read from the left.
     - About: `setting.settings.language`
135. **Time the lyrics of a song.**
     - Setup: a song, and beside it a text file with a few of its lines, one under the other, each
       starting with `[00:00.00]`, named as the song with `.lrc` at the end.
     - Steps: open the song as a plane; choose **Edit Lyrics** in **⌘K**; select the first line,
       play, and press **⌥Return** as each line begins; choose **Adjust…**, type `-0.2` and choose
       **Move**; press **⌘Z** once; choose **Save…** and replace the file; play the song again.
     - Must see: each press times one line and goes to the next; one **⌘Z** takes back the whole
       move; the lines follow the song after saving; the old file is in the Trash.
     - About: `preview.media-edit-subtitles`
136. **Add a file to an archive and take it back.**
     - Steps: choose **Compress to ZIP** for a folder; select the archive and another file; choose
       **Add to Selected Archive** in **⌘K**; open the archive as a plane; press **⌘Z** in the
       folder; open the archive again.
     - Must see: the archive lists the added file beside what it had; after **⌘Z** it is as before,
       and the added file is still in the folder.
     - About: `add-to-archive`
137. **Show a file from another app in Viewer.**
     - Setup: the packaged Viewer in the Applications folder, opened once.
     - Steps: turn on **Settings → Navigation → Show in Finder opens Viewer**; quit your browser and
       open it; download a small file and choose **Show in Finder** beside it; double-click a
       picture in Finder that opens with Viewer; quit Viewer and choose **Show in Finder** in the
       browser again; turn the setting off and choose it once more.
     - Must see: the download is selected in its folder in Viewer, also when Viewer was closed; the
       picture opens as a preview; with the setting off, Finder shows the file.
     - About: `show-in-finder-here`
138. **Get a file's text in a shortcut.**
     - Setup: the packaged Viewer, opened once.
     - Steps: in Apple's **Shortcuts** app click **+**; add **Select File**, **Get Text with
       Viewer** and **Show Result**, then press **▶** and choose a PDF; do it again with a photo of
       a printed page; make another shortcut with **Find Files with Viewer**, a folder of yours and
       part of a file name.
     - Must see: the text of the PDF and of the photo; the files whose names have your words; no
       file changed.
     - About: `new-scratch-plane`
139. **Copy a font as administrator.**
     - Setup: an account that is an administrator, and a font or any small file.
     - Steps: copy the file into `/Library/Fonts`; choose **Copy as Administrator…** in **File
       operations** and press **Cancel** in the password window; choose it again and type the
       password; do it all once more with the same file.
     - Must see: the first try says you do not have permission; Cancel copies nothing; the password
       copies it; the second copy has a new name and the first is untouched. Remove both copies in
       Finder when done.
     - About: `recent-operations`
140. **Import photos from an iPhone.**
     - Setup: an iPhone or a camera with its cable, and an empty folder.
     - Steps: open the folder; choose **Import from Phone or Camera…** in **⌘K** with the phone
       locked; connect it, unlock it and trust the computer; choose three photos and a video and
       **Import**; choose the same ones and **Import** again; choose many, **Import**, and pull the
       cable partway.
     - Must see: Viewer says when the phone is locked; the photos open and keep their dates; the
       second import says they are already there; after the cable is out, the finished items are
       whole and the rest are named; everything is still on the phone.
     - About: `import-from-camera`
141. **Use a tool from the gallery.**
     - Setup: a CSV file of your own, such as a bank or sensor export.
     - Steps: choose **Tool Library** in **⌘K**, then **Gallery**; add **Chart a Table** and drop
       the file on it; change what runs across and how it is drawn; choose **Save Summary…** and
       save; close the plane and open the tool again from **Tool Library**.
     - Must see: the chart has the file's columns and its sums are right; the saved CSV opens; the
       tool comes back with the choices you made.
     - About: `tool-library`
142. **Read the codes of many files.**
     - Setup: a folder with a few photos or scans of your own with QR codes or barcodes, a PDF with
       a code on its second page or later, and a picture without one.
     - Steps: open the folder with nothing selected; choose **Read Codes…** in **⌘K**; double-click
       the PDF's row; press **Save as CSV** twice; open a CSV in Numbers or Excel.
     - Must see: rows appear while files are read; the picture without a code is counted under the
       table; the PDF opens at the code's page; the second CSV has a name of its own; the
       spreadsheet shows every content as text; no web page opened by itself.
     - About: `read-codes`
143. **See what is new since you last looked, and hear of a question.**
     - Setup: notifications and **Watch Claude Code conversations** on in **Settings → Agents**, and
       a project with a few Claude Code conversations.
     - Steps: choose **Where Are We?** in **⌘K**, connect Claude Code under **Local History**, look
       at the list and close it; in a terminal, ask Claude Code to ask you a question with choices
       before it goes on; wait, answer it and let the turn end; quit Viewer and open it again;
       choose **Where Are We?** and connect Claude Code; close the list and open it once more.
     - Must see: one **Claude Code needs you** while the question waits, and one **finished** after
       the turn; a dot and **New since** on that conversation only, and the count beside its
       project; no mark the last time.
     - About: `where-are-we`
144. **Keep a comparison open while its files change.**
     - Setup: a folder with two text files of your own that are nearly the same, and a copy of that
       folder.
     - Steps: select both files and choose **Compare Files**; scroll down and choose a change; edit
       and save the left file in another app; type a word on the right, then save the left file in
       the other app again; choose **Refresh**; rename the left file in Finder and name it back;
       choose **Compare Locations…** on the folder and its copy, untick a row, change a file in the
       folder and choose **Refresh**.
     - Must see: the first change shows by itself and your place stays; the second waits for
       **Refresh**, which keeps the word you typed; the renamed file is named as missing and the
       line goes once it is back; the refreshed list keeps your ticks and marks the changed row.
     - About: `refresh-comparison`, `compare-files`, `compare-locations`

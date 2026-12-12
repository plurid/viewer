# Read and inspect files

Use this guide to look inside a file without leaving its folder: each kind of file's controls,
saving email attachments, reading any file's bytes, and picking up where you left off.

**Find it:** select a file and press **Space**, or choose **File → Quick Preview** · **Open Linked
Plane** keeps it open · **⌘K** → **Show as Hex** for its bytes

## Look, then keep it open

1. Select a file and press **Space**. [Quick Preview](../reference/terms.md#looking-at-files) opens
   over the folder.
2. Press an arrow key to move the folder's selection as its view does, **↑** and **↓** to the next
   or previous item; Quick Preview shows it, and names a folder. With several files selected, **←**
   and **→** step through them. A text, drawing or model you clicked keeps its arrow keys. **Space**
   or **Escape** closes the preview.
3. To keep the file open beside its folder, choose **Open Linked Plane**. It becomes a
   [linked plane](../reference/terms.md#planes-and-the-space) you can read while you go on browsing.

The footer also opens the file in its own app, offers **Edit** (**⌘E**) for a text file, and shows
the [Suggested](../reference/terms.md#suggestions) next step for the file, such as **Optimize…** for
a large PDF.

## Preview files together

1. Select two to four files. Right-click and choose **Preview Together**, or use **⌘K**. You can
   also choose **Preview Together** while stepping through a selection in Quick Preview.
2. Read each file independently. With matching previews, turn on **Sync views** to follow PDF page
   numbers, image zoom and pan, or the direction of a 3D view in the same rotation mode. A shorter
   PDF stops at its last page.
3. Press **Escape** or choose **Done** to return to the folder with the same selection. **Keep in
   Space** keeps the files as linked planes. Viewer reuses matching previews in that branch. **⌥⌘Z**
   undoes the arrangement in one step.

To inspect differences between two files, choose **Compare Files**.

## Each kind of file has its own controls

A file's plane shows its main controls in the header. The rest are in the plane's **…** menu and
**⌘K**:

- A PDF shows **PDF Tools…**, the page buttons, zoom, find and **Dark pages**. **Show PDF Pages**,
  **Show PDF Outline** and **Print PDF…** are in **…**. **Optimize…** is under **Suggested** for a
  large PDF, otherwise under **More file actions**.
- An image shows **Image Tools…**, **Fit image**, zoom, **Rotate left** and **Rotate right**. Its
  zoom says how large it shows against its own pixels; **Actual Size** in **⌘K** shows one pixel a
  point. Its dimensions are in the footer. **Save Rotated Copy**, once it is turned, and
  **Optimize…** are in **…**.

To show every control in the header, open **Settings → Space → Plane toolbar** and turn on **Every
format tool**, or choose **Buttons → Full**. Quick Preview always shows every control.

At narrow widths, labeled tools can become icons, then move into **…** as space runs out. Hover an
icon for its action name. The footer keeps one line, shortening long filenames in the middle while
keeping their extensions. Hover the filename for the full name and file details.

| File                                      | What you can do                                                                                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PDF                                       | Move through pages (click the plane to turn pages with arrow keys, **Page Up**, **Page Down** and **Space**), show thumbnails and the outline, search the text |
| EPUB, FictionBook                         | Move through chapters, **Find in Book**, follow footnotes and go **Back**                                                                                      |
| Word, PowerPoint, OpenDocument, Publisher | Read the paginated **Layout**; Word also has a **Reading** view                                                                                                |
| Excel and OpenDocument spreadsheets       | Switch sheets in **Print Layout**; XLSX also has a **Sheet** grid of saved values                                                                              |
| JSON, YAML, XML, property lists, map data | Search the tree, **Expand All**, **Collapse All**, or switch to **Source**                                                                                     |
| SQLite database                           | Pick a table, page through its rows, read its definition                                                                                                       |
| Notebook                                  | Read cells and their saved outputs                                                                                                                             |
| Calendar, contacts                        | Read events by date, or contact cards                                                                                                                          |
| Email and mailboxes                       | Read a message, save its attachments; pick a message from a mailbox                                                                                            |
| Safari web archive                        | Read the saved page; **Reload** it from the archive                                                                                                            |
| Subtitles                                 | Search the cues and see their times                                                                                                                            |
| Font                                      | Type your own sample text, choose its size, read its details and characters                                                                                    |
| 3D models and drawings                    | Orbit, zoom, show dimensions and measure                                                                                                                       |
| Audio and video                           | Play, pause and seek; choose a subtitle file named like it, or **Subtitles off**                                                                               |
| iWork, Krita, OpenRaster, Sketch, XPS     | Zoom the preview image the document saved                                                                                                                      |
| Certificates and keys                     | Read each certificate and its chain; a private key shows only its type and size                                                                                |
| Internet shortcuts                        | See the address and its host; **Open in Browser** or **Open in Mail App**                                                                                      |
| Torrent                                   | Read its files, trackers and info-hash                                                                                                                         |
| Provisioning profile                      | Read its app ID, team, expiry, devices and entitlements                                                                                                        |
| Any other file                            | Read its bytes in hex; **Go to offset** jumps to a byte                                                                                                        |

Video and audio Chromium cannot play, such as WMV, AVI or WMA, play from a copy Viewer makes on your
Mac; the original is only read. A `.ts` or `.mts` file plays as video when it is a camera or TV
recording, and opens as code when it is TypeScript. A compressed text file such as `notes.txt.gz`
shows the text inside it.

A Pages, Numbers or Keynote document, a Krita, OpenRaster or Sketch file and an XPS document show
the picture they saved of themselves, not a live rendering. A Pages, Numbers or Keynote package is a
folder on disk, but Viewer treats it as the document it is: select it and press **Space**, or choose
**Open Linked Plane** to show it in a plane. Its footer shows the package's total size. Double-click
opens the document in its own app, and **Show Package Contents** goes inside.

A Collada, 3DS, USDZ, X3D, VRML or OFF model shows only what its file holds. Textures and other
files it links to are listed below the model and not opened.

A shortcut, a torrent and a provisioning profile are only read: Viewer loads no address, contacts no
tracker and checks no signature. Double-click shows the preview; open the file in its own app to
import, follow or download it.

[Supported formats](../reference/formats.md) lists every format and what its preview shows.

## Read a bibliography

1. Select the file and press **Space**, or choose **Open Linked Plane**.
2. In **References**, search for a title, author, year, publication, keyword, citation key or DOI.
   Choose **File order** to change how the list is sorted. Use **↓** and **↑** to browse the
   results.
3. Select a reference to read its details and abstract. **Check** shows records with missing or
   repeated information and possible duplicates.
4. Choose **Copy As** and pick a citation style or file format. For all results, use the button with
   the count, such as **Copy 5 As**. Paste the result into your manuscript or a new file.
5. Choose **Copy Key**, **Copy DOI** or **Copy Suggested Key** for just that value. A suggestion
   leaves the original key alone.
6. Choose **Show in Source** on a BibTeX or tagged record to jump to its first line. In a linked
   plane, choose **Edit** when available to make corrections. Choose **References** to return to the
   list.

## Browse your local Zotero library

1. Open Zotero on this computer. In Zotero's **Settings → Advanced**, enable **Allow other
   applications on this computer to communicate with Zotero**. This gives other local applications
   read access too.
   [Zotero explains local access](https://www.zotero.org/support/dev/web_api/v3/local_api).
2. In Viewer, press **⌘K** and choose **Open Zotero Library**. From a bibliography plane, you can
   also choose **Folder Libraries**, **Collections…**, then **Open Zotero Library**.
3. Choose **Connect to Zotero** to list your personal collections. Keep **My Library** or select one
   collection. Choose **Read References**.
4. Search the loaded references with a query such as `author:Lin year:2020..2025`. Use **Check** to
   review missing fields and duplicates. Choose **Copy As** to copy a citation or export a
   reference. The button with the count copies the filtered results.
5. Choose **Refresh** to read the selection again. Choose **Disconnect** to clear the records.
   Reconnect to see new or renamed collections.

The plane reopens disconnected. Viewer leaves Zotero unchanged. See
[limits and supported fields](../reference/formats.md#bibliographies).

## Look up publication metadata

1. Select a reference in a bibliography or a research collection. For a PDF, open its plane and
   choose **Research**.
2. Choose **Look Up Metadata…**. Select a detected identifier or paste one DOI, PMID, arXiv ID or
   ISBN. Check the identifier and the service that will receive it.
3. Choose **Look Up** to send that identifier. Choose **Cancel** to stay offline. Opening a file,
   searching a collection and checking citations work locally.
4. Compare **In file** with the returned record. Choose **Copy BibTeX** or **Copy CSL JSON** to
   paste the result into your library. Check the names and citation key before replacing an entry.
   Viewer leaves the file unchanged.

[Lookup services and limits](../reference/formats.md#bibliographies) lists the providers and the
identifiers Viewer accepts.

## Search nearby bibliographies

1. Open a bibliography in a linked plane. Choose **Folder Libraries** to include other libraries in
   the same folder. Choose **Subfolders** to include folders inside it. Use **Add Folder…** for
   libraries elsewhere. To drop an added folder from the selection, choose the × beside its name.
2. Enter `author:Patel year:2020..2025 -has:doi` to find work by Patel from those years without a
   DOI. Use quotes for a phrase, such as `title:"field guide"`. Add `file:archive` to narrow the
   results by file name. For two libraries with the same name, try `file:Studies/Sources.bib`.
3. Choose a result. For a record from another file, choose **Open Reference** to open its library at
   that record. Follow a title under **Linked references** to read a related work.
4. Choose **Find Citations** to see where manuscripts in the selected folders use the key. Choose a
   line to read it in the manuscript. After saving changes, choose **Refresh** to check again.

## Save and reopen a research collection

1. Open a bibliography in a linked plane and choose **Folder Libraries**. Choose the folders to
   search. To save a filter too, enter it in **Search references**, for example `author:Patel`.
2. Choose **Collections…**, review the folders and enter a collection name. Choose **Save Search**
   to include the filter or **Save Collection** when the search field is empty.
3. To open the collection on its own, choose **Open Plane** beside its name in **Collections…**. You
   can also run **Collections and Basket…** from the command palette. Review the locations and
   choose **Search Folders** to read the current files.
4. To reuse a search in another bibliography, choose **Folder Libraries**, **Collections…**, then
   **Use**. The open bibliography stays in the results alongside the selected folders.
5. In a manuscript, choose **Citations**, **Collections…**, then **Use Folders**. Viewer checks
   every eligible reference in those folders, even if the saved search has a filter.

To keep a revised search, save it under a new name. **Remove** in **Collections and Basket…**
forgets the collection and closes its planes. The files stay in place.

## Explore a citation graph

1. Open a bibliography in a linked plane, select a reference and choose **Citation Graph**. Use
   **Subfolders** or **Add Folder…** to bring more libraries, manuscripts and PDFs into view.
2. Choose a related title to center it. Choose a contributor to see works with the same name. Check
   the source files before assuming two authors are the same person.
3. Choose a manuscript line to read the citation in context, or a PDF to open a possible match.
   **Ambiguous citation** means several records share that key.
4. Drag the background to pan. Use the zoom buttons to adjust the view. Choose **Next links** for
   more connections, **Back** to retrace your steps or **Reference List** to return to the list.

## Check a manuscript

1. Open a saved TeX or Markdown manuscript in a linked plane and choose **Citations**, or run
   **Check Citations** from the command palette. Viewer starts with the manuscript’s folder. Choose
   **Subfolders** or **Add Folder…** if the bibliographies are elsewhere.
2. Open **Folder libraries** to check one file or choose **Zotero Library**. For Zotero,
   [enable local access](#browse-your-local-zotero-library), then choose **Connect to Zotero**. Keep
   **My Library** or select a collection and choose **Check Citations**. Viewer checks that
   selection separately from your bibliography files. The manuscript stays in Viewer.
3. **Cited** groups the lines by key. Choose **Missing** for keys with no match or **Ambiguous** for
   keys with several matches. Choose **Uncited** to see records whose keys never appear.
4. Choose a reference title to expand a Zotero record or open a bibliography record in a linked
   plane. Choose a line number to return to the citation in the source.
5. After changing a library, choose **Refresh**. If the check shows **Unverified**, try a smaller
   Zotero collection. See [citation and library limits](../reference/formats.md#bibliographies).

## Export cited references

1. [Check a manuscript](#check-a-manuscript) against bibliography files or a Zotero collection.
2. Open **Ambiguous** to compare records that share a key. Choose **Use for Export** beside the
   intended record. In **Resolved**, choose another record or **Clear Choice** to undo the
   selection. Choices apply to this check only. Refreshing, switching libraries or closing the check
   clears them. Viewer leaves the manuscript and libraries unchanged.
3. Choose **Export Cited…** beside the filters, then **BibTeX**, **CSL JSON** or **RIS**. The export
   covers the whole check, even when a filter or page shows only some keys.
4. Review the filename, reference count, exclusions and preview. Viewer includes each matched or
   resolved key once, in the order you first cited it. For a missing key, check spelling and
   capitalization.
5. Choose **Save As…** to select a destination, or **Copy** to put the bibliography on the
   clipboard. See [export limits and key handling](../reference/formats.md#bibliographies).

## Read and annotate a paper

1. Keep the PDF beside the bibliography or include its folder in **Folder Libraries**. For example,
   name it `river2025.pdf` for the key `river2025`.
2. Open the bibliography in a linked plane and select the reference. Check the suggested file name
   and choose **Open PDF**. If several papers match, choose one from **Matching PDFs**. If the names
   differ, choose **Find PDF by Metadata** to check nearby papers.
3. In the PDF plane, choose **Research** or use **Show PDF Research** in the command palette. Select
   a passage on one page. Type a note if you want one.
4. Leave **Link to** checked to connect the highlight to the bibliography. Choose **Save
   Highlight**. Viewer stores the quote and note locally and leaves the PDF intact.
5. Reopen **Research** to see saved highlights and any paper details Viewer found. Choose the page
   number to return to the passage, **Edit Note** to revise it or the citation key to return to the
   linked reference.

A scan needs selectable text for highlighting. For a changed PDF, Viewer keeps the earlier quotes
and labels them **Earlier version**. See [supported formats and limits](../reference/formats.md).

## Turn a picture

1. Click the picture, then press **⌘R** to turn it right or **⌘L** to turn it left, or choose
   **Rotate right** or **Rotate left** in its toolbar. Change the keys in **Settings → Shortcuts**:
   **Rotate Picture Left** and **Rotate Picture Right**.
2. On a trackpad, turn two fingers over the picture. It settles on the nearest quarter turn when you
   lift them.
3. The turn is for viewing only: the file stays as it is, and Viewer remembers the turn for it. To
   keep a turned file, choose **Save Rotated Copy**. The copy is saved beside the picture as
   `<name> rotated`, as the **Rotated Copy** quick actions save one; see
   [rotated copies](../reference/media.md#quick-actions) for formats.

## Read PostScript, EPS and Illustrator files

1. Select a `.ps`, `.eps`, `.epsf`, `.epsi` or `.ai` file and press **Space**. The preview shows the
   kind and its **Document comments**: title, creator, creation date, pages, size and language
   level. A missing comment reads **Unknown**.
2. Choose **Source** to read the program as text. For a binary EPS, this is only its PostScript
   part. An **Embedded Preview** is the picture saved in the EPS, not a rendering of its pages.
3. To render pages, choose **Render Pages**. The button appears when Viewer finds Ghostscript as an
   executable in one of its three fixed installation locations. Viewer checks its identity and
   version after the click, then reads the program through standard input and shows the resulting
   PDF with its version label. An EPS page is cropped to its drawing when its stated box can be
   used. Otherwise Viewer explains that rendering uses the full page.
4. Choose **Cancel Rendering** to stop. A failure leaves the document details, source and embedded
   picture available. **Source**, **Embedded Preview** and **Pages** switch between the available
   views. Without Ghostscript, the preview says to install it with `brew install ghostscript`.

With the default **Automatic** opening policy, double-click opens these files in their own app, such
as Illustrator. **Space** and **Open Linked Plane** look inside them in Viewer. A `.ps` file
beginning with `%!`, a comment, Ctrl-D or a UTF-8 byte order mark is described as PostScript.
Opening its preview never runs Ghostscript. Without it, you can still read the comments, source and
embedded picture. An Illustrator file with a PDF inside opens directly in the PDF preview. In the
Store edition the render button is absent.

Normal rendering writes no document copy and leaves no scratch. An interrupted render can leave
Ghostscript scratch, which Viewer moves to Trash under that name; if moving that scratch to the
Trash fails, Viewer reports the failure even after **Cancel Rendering**. The original stays in
place.

[Supported formats](../reference/formats.md) gives inspection and rendering limits.

## Read PDFs and Office documents at night

1. In a PDF, or an Office document's **Layout**, choose **Dark pages** (the moon) in its toolbar, or
   press **⌘K** and choose **Dark Pages**. Pages turn dark with light text, the thumbnails too, and
   photographs keep their colors.
2. Choose it again, or **Light Pages** in **⌘K**, to go back. The choice holds for every PDF and
   Office page from then on.
3. To have pages switch by themselves, open **Settings → Previews** and choose **Dark pages**:
   - **At night** turns pages dark from 20:00 until 07:00. Change **From** and **Until** beneath it;
     the line under them says whether pages are dark now.
   - **With macOS dark mode** follows macOS. With **Auto** in **System Settings → Appearance**,
     macOS turns dark at sunset.

Pressing **Dark pages** while **At night** or **With macOS dark mode** is chosen keeps the pages as
you set them, and a note says how to choose the automatic mode again. A scanned page turns dark with
the rest. Printing, **Optimize…**, **PDF Tools…** and **Save PDF Copy** keep the document's own
colors.

## Read an email and save its attachments

An email's HTML shows without scripts or remote images, and **Remote images are blocked.** says when
it has any. Choose **Plain text** to read its other form, and **HTML** to go back. In a mailbox,
choose a message, or press the arrow keys to move through the list.

Attachments are listed with their type and size, and never opened. To keep one:

1. Choose **Save** beside it to save it next to the message, or **Save To…** to pick a folder.
2. With several attachments, **Save All** saves every one next to the message, and **Save All To…**
   asks for a folder.
3. **⌘Z** undoes a save.

A Safari web archive shows only what Safari saved: nothing loads from the network.

## Read a file's bytes

A file no preview reads shows its bytes, under what its first bytes say it is. To see any other
file's bytes, choose **Show as Hex** in Quick Preview, in the plane's **…** menu or in **⌘K**.
Choose **Show Preview** to go back.

- Click a byte, or use the arrow keys, **Page Up** and **Page Down**, **Home** and **End**, to move.
  **⌘↑** and **⌘↓** go to the first and last byte.
- Type an offset beside **Go to offset** and press **Return**: `0x1F0` or `1F0h` is hexadecimal,
  `496` decimal.

The hex view pages through a file of any size. A file that holds a private key is never shown as
hex. [Explore a folder](explore.md#identify-a-file-viewer-cannot-show) shows how to identify a file
by its bytes.

## Bookmark a place in a book

1. In an EPUB or FictionBook, choose **Bookmarks**.
2. Type a name, or leave it empty to use the chapter title, and choose **Add Bookmark**.
3. Choose the bookmark later to return to that place.

Bookmarks are kept with the workspace, not written into the book.

## Read a spreadsheet

An XLSX opens on its **Sheet** grid. In the grid:

- Arrow keys move between cells and show each cell's saved value and formula.
- Type an address such as `D42` in **Cell address** and choose **Go** to jump to it.
- Drag, **⇧**-click or **⇧**-arrow to select a range, then press **⌘C**, or choose **Copy**, to copy
  it as tab-separated text.
- **More → Show Stored Values** shows and copies the raw values instead of formatted ones; **More →
  Show Formatted Values** switches back.
- **⌃Page Up** and **⌃Page Down** switch sheets.

[Worksheet controls](../reference/office.md#reading-and-saved-cells) lists the rest. Office layout
comes from a bundled engine; fonts you do not have are substituted, so pages can differ slightly
from Microsoft Office.

## Pick up where you left off

Viewer remembers the page, scroll position, playback time, subtitle choice and model camera for each
file. Reopen the file and you are back where you were. If the file has changed since, it opens at
the start; book bookmarks stay.

## When a file moves or disappears

The preview keeps showing what it last loaded and offers three ways back:

- **Try Again** after you reconnect a disk or share.
- **Locate File…** to point Viewer at the file's new place.
- **Find Renamed File** when it was renamed in the same folder.

## Edit it or open it elsewhere

Press **⌘E** to edit a text file in a plane; **⌘S** saves, **⇧⌘S** (**Save As…**) keeps your unsaved
edits even from a save-refusal or open-failure view, and **Done** ends editing. For anything Viewer
does not edit, choose **Open With…** and pick another app. To share an Office or OpenDocument file
with someone who has neither app, right-click it and choose **Save PDF Copy**: the PDF holds every
page, and every sheet of a workbook. [Make a quick change](create.md) covers the edits Viewer can
make itself.

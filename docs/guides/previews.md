# Read and inspect files

Use this guide to look inside a file without leaving its folder: each kind of file's controls,
saving email attachments, reading any file's bytes, and picking up where you left off.

**Find it:** select a file or folder and press **Space**, or choose **File → Quick Preview** ·
**Open Linked Plane** keeps it open · **⌘K** → **Show as Hex** for its bytes

## Look, then keep it open

1. Select a file and press **Space**. [Quick Preview](../reference/terms.md#looking-at-files) opens
   over the folder.
2. Press an arrow key to move the folder's selection as its view does, **↑** and **↓** to the next
   or previous item; Quick Preview shows it. With several items selected, **←** and **→** step
   through them. A text, drawing or model you clicked keeps its arrow keys. **Space** or **Escape**
   closes the preview.
3. To keep the file open beside its folder, choose **Open Linked Plane**. It becomes a
   [linked plane](../reference/terms.md#planes-and-the-space) you can read while you go on browsing.

The title bar has the format's main tools, such as **Rotate left** and **Rotate right** for a
picture, and **…** with the rest of them and the tools for the file, such as **Optimize…**. The
footer opens the file in its own app and offers **Edit** (**⌘E**) for a text file.

**⌘K** works on the file you are looking at. Its own commands come first, under **This preview**:
type "rotate" to turn a picture, "fit" or "zoom" to size it. The preview stays open. A command that
opens something else, such as **Optimize…** or **Rename…**, closes it first.

## See what a folder holds

Select a folder and press **Space**. Its card gives:

- its size, everything inside included, and how many items it holds;
- where it is, with a button that copies the path;
- when it was changed and created;
- what is inside: up to 100 names, folders first, with the size of each file.

**Open** goes into the folder in the same plane, and **Open Linked Plane** opens it beside. The size
is calculated as the card opens, again when something in the folder changes, and no longer once you
close it. For a whole disk, your home folder and its Library, choose **Calculate Size** on the card:
they can take minutes. An application or another package shows its size, not the files it is made
of.

## Check a folder for preview support

1. Open a folder, or select the files and folders you want to check. Press **⌘K** and choose
   **Preview Compatibility…**. The report starts with file names, types and sizes.
2. Choose **Include subfolders** to look deeper. Search by name or extension and choose a **Preview
   type**. Start with **Check contents** or **Limited preview** to find uncertain cases.
3. Choose **Preview** beside a file to see how it opens. **Back to Report** returns to the list. If
   a file changed, refresh the report or select the file again.
4. Choose **Copy Summary** for counts without file names. See
   [compatibility estimates](../reference/formats.md#compatibility-estimates) for the limits.

## Preview files together

1. Select two to four files. Right-click and choose **Preview Together**, or use **⌘K**. You can
   also choose **Preview Together** while stepping through a selection in Quick Preview.
2. Read each file independently. With matching previews, turn on **Sync views** to follow PDF page
   numbers, image zoom and pan, or the direction of a 3D view in the same rotation mode. A shorter
   PDF stops at its last page.
3. Press **Escape** or choose **Done** to return to the folder with the same selection. **Keep in
   Space** keeps the files as linked planes. Viewer reuses matching previews in that branch. **⌥⌘Z**
   undoes the arrangement in one step.

## Compare two files

1. Select two text files or two pictures. Right-click and choose **More file actions → Compare
   Files**, or use **⌘K**. To compare a file with its last commit, choose **Compare with HEAD**.
2. Choose **Side by side** or **Unified** for text. For pictures, choose **Slider**, **Onion skin**,
   **Side by side** or **Difference**.
3. **Previous Change** and **Next Change** step through the text. Type on the right side to edit
   that file, then choose **Save**.

A comparison follows its files on this Mac. When one changes, the comparison shows the new version,
keeps your place, and says at the end of its toolbar which file changed and when.

Unsaved edits are never replaced:

- When the left file changes, one line says so and the comparison stays as it is. **Refresh** shows
  the new version beside your edits, and keeps them. The toolbar then says that your edits are older
  than the left file, until you save.
- When the file you are editing changes, the editor asks what to do. **Reload** replaces your edits
  with the file on disk. **Save Over It** moves the file on disk to the Trash and saves your edits.

A file that was moved, renamed or deleted is named, and the comparison keeps showing the last
version Viewer read. **Refresh Comparison** in **⌘K** checks the files at any time.

**Compare with HEAD** follows the working file. Its other side stays at the commit it names. After a
new commit, choose **Compare with HEAD** again.

## Each kind of file has its own controls

A preview shows its main controls: in a plane's header, in Quick Preview's title bar, or above the
file in Columns and Gallery. The rest are in **…** beside them and in **⌘K**:

- A PDF shows the page buttons, zoom and find. **Dark Pages**, **Show PDF Pages**, **Show PDF
  Outline** and **Print PDF…** are in **…**, with **PDF Tools…** and **Optimize…**.
- An image shows **Rotate left** and **Rotate right**. Scroll, pinch, or press **⌘+** and **⌘-** to
  zoom. **Fit Image**, **Actual Size**, which shows one pixel a point, **Image Tools…**,
  **Optimize…** and, once the picture is turned, **Save Rotated Copy** are in **…**. Its dimensions
  are in the footer.

To show every control, open **Settings → Space → Plane toolbar** and turn on **Every format tool**,
or choose **Buttons → Full**. An image then also shows its zoom, how large it is against its own
pixels.

At narrow widths, labeled tools can become icons, then move into **…** as space runs out. Hover an
icon for its action name. The footer keeps one line, shortening long filenames in the middle while
keeping their extensions. Hover the filename for the full name and file details.

| File                                      | What you can do                                                                                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PDF                                       | Move through pages (click the plane to turn pages with arrow keys, **Page Up**, **Page Down** and **Space**), show thumbnails and the outline, search the text |
| EPUB, FictionBook, Mobipocket and Kindle  | Move through chapters, **Find in Book**, follow footnotes and go **Back**                                                                                      |
| Word, PowerPoint, OpenDocument, Publisher | Read the paginated **Layout**; Word also has a **Reading** view                                                                                                |
| Excel and OpenDocument spreadsheets       | Switch sheets in **Print Layout**; XLSX also has a **Sheet** grid of saved values                                                                              |
| JSON, YAML, XML, property lists, map data | Search the tree, **Expand All**, **Collapse All**, or switch to **Source**                                                                                     |
| SQLite database                           | Pick a table, page through its rows, read its definition                                                                                                       |
| Notebook                                  | Read cells and their saved outputs                                                                                                                             |
| Calendar, contacts                        | Read events by date, or contact cards                                                                                                                          |
| Email and mailboxes                       | Read a message, save its attachments; pick a message from a mailbox                                                                                            |
| Saved web pages                           | Read a page offline and **Reload** it from the archive                                                                                                         |
| Subtitles                                 | Search the cues and see their times                                                                                                                            |
| Font                                      | Type your own sample text, choose its size, read its details and characters                                                                                    |
| 3D models and drawings                    | Orbit, zoom, show dimensions and measure                                                                                                                       |
| Musical scores                            | Choose a part, step between notes and play a synthesized preview                                                                                               |
| Audio and video                           | Play, pause and seek. Choose a matching subtitle or lyric file. Open **Transcript** to jump to a line, or choose **Make Subtitles**.                           |
| Pages, Numbers, Keynote                   | Read and search the saved PDF or zoom the saved picture                                                                                                        |
| Krita, OpenRaster, Sketch                 | Zoom the picture the document saved                                                                                                                            |
| XPS, OpenXPS                              | Turn pages, select text and zoom in on drawings                                                                                                                |
| Certificates and keys                     | Read each certificate and its chain; a private key shows only its type and size                                                                                |
| Internet shortcuts                        | See the address and its host; **Open in Browser** or **Open in Mail App**                                                                                      |
| Torrent                                   | Read its files, trackers and info-hash                                                                                                                         |
| Provisioning profile                      | Read its app ID, team, expiry, devices and entitlements                                                                                                        |
| Any other file                            | Read its bytes in hex; **Go to offset** jumps to a byte                                                                                                        |

Video and audio Chromium cannot play, such as WMV, AVI or WMA, play from a copy Viewer makes on your
Mac; the original is only read. A `.ts` or `.mts` file plays as video when it is a camera or TV
recording, and opens as code when it is TypeScript. A compressed text file such as `notes.txt.gz`
shows the text inside it.

For Pages, Numbers and Keynote, **Saved PDF preview** means you can turn pages and find text. If the
document includes only a cover picture, you can zoom in on it. Select a package folder and press
**Space** or choose **Open Linked Plane** to see it as one document. Its footer shows the package's
total size. Double-click to open the document in its own app. Choose **Show Package Contents** to go
inside.

In an XPS or OpenXPS document, use the page number or the arrows to turn pages. The fonts can differ
from the original. If Viewer flags missing objects, open the original in its own app to check the
layout. You can still go to the next page when a page fails to open.

To see inside a 3D model, choose **Inspect**, select a section axis and drag the slider. **Flip**
reveals the other side. In STEP, IGES or IFC you can click a part or find it by name and choose
**Isolate**. In a [building model](../reference/models.md#building-models), try a material or storey
name. Choose **Reset view filters** to see the whole model again.

A Collada, 3DS, USDZ, X3D, VRML or OFF model shows only what its file holds. Textures and other
files it links to are listed below the model and not opened.

A shortcut, a torrent and a provisioning profile are only read: Viewer loads no address, contacts no
tracker and checks no signature. Double-click shows the preview; open the file in its own app to
import, follow or download it.

[Supported formats](../reference/formats.md) lists every format and what its preview shows.

## Inspect a circuit

Open a KiCad board, footprint, schematic, Gerber layer or text drill file. Use **Show drawing
details** to check the file's units and limitations. When available, **Find component or net**
highlights the matching shapes. Clear the selection with **All geometry**. Switch individual layers
on or off to see what lies underneath.

Click a pad, hole or track to see its details. Choose **Distance**, **Angle** or **Area** to measure
the drawing. **Ask About Selection…** prepares the selected details in a reviewable brief. See
[circuit drawings](../reference/models.md#circuit-drawings) for the formats and approximations.

## Inspect an image

- For a multipage TIFF, use **Previous page** and **Next page** to check each scan.
- For a Photoshop document, open **Layer** and choose a layer by name. Viewer shows the saved pixels
  in isolation. Blending, effects and adjustment layers can change how those pixels look in the
  finished image. Use **Show Composite** to return to the saved result.
- When **Inspect Frames** appears under an animation, choose it and drag the slider to a frame. Use
  **Show Animation** to play the original again.
- In a local folder, a still photo can have a matching RAW file or a short movie beside it. Choose a
  suggested filename to open that file alongside the photo. Viewer matches names in the same folder,
  so check that the files belong together.

## Read the codes in a picture

A screenshot of a ticket, a photo of a shelf label or a scan of an invoice can hold QR codes and
barcodes. On macOS, open the picture, press **⌘K** and choose **Show Codes**.

- Each code is outlined and numbered on the picture, and listed beside it with what it holds: an
  address, a Wi-Fi network, a contact, a payment slip, a product number or plain text.
- A Wi-Fi password or a two-factor secret stays as dots until you choose **Show**.
- Nothing opens by being read. **Open in Browser** is there for a web address when you want it, and
  the full address is shown first.

To read many pictures and PDFs at once, select them, or open their folder, and choose **Read
Codes…** in **⌘K**: every code comes in one table, which **Save as CSV** keeps.

[QR codes and barcodes](../reference/codes.md) lists the kinds of code and content Viewer reads.

## Find a spoken line or lyric

Keep the timed text beside the audio or video. For example, put `Interview.en.vtt` beside
`Interview.mp4`, or `Song.lrc` beside `Song.mp3`. Open the media file and choose a track in
**Subtitles**. Viewer starts with the closest name and remembers the choice, including **Subtitles
off**.

Open **Transcript** or use **Show Transcript** from **⌘K**. Search for text, a speaker or a time.
Select a line to move playback there. A paused player stays paused. Choose **Follow** to return to
the current line. To review a passage, use **Mark Range Start**, move to the end of the passage and
choose **Ask About Selection…**. Check the lines and times before sharing.

## Make subtitles from a recording

Viewer can write down what is said in an audio or video file, on this Mac, and save it as subtitles.
It needs a local speech model: choose one in **Settings → Speech** ([how](speech.md)).

1. Open the recording as a plane and choose **Make Subtitles** in **…** or **⌘K**.
2. Wait while the lines arrive. **Stop** keeps what was heard so far, and **Continue** goes on from
   there. You can work in other planes meanwhile.
3. Correct the lines. Select a time to hear its line. **Return** cuts a line in two at the cursor,
   **Delete** at the start of a line joins it to the one before, and the cross at its end removes
   it. **⌘Z** takes back each change.
4. For a mistake in many lines, choose **Adjust…** ([below](#correct-subtitles-and-lyrics)).
5. Choose **SRT**, **VTT** or **LRC**, then **Save…**. Saved beside the recording, the file is
   chosen in **Subtitles** at once.

Most players and editors read SRT; VTT is for video on a web page; LRC is for lyrics in music
players. Names, numbers and quiet or overlapping voices are where to look for mistakes. The lines
are kept in memory until you save them, and Viewer asks before you close them unsaved.

## Correct subtitles and lyrics

Open the recording that has the subtitle or lyric file beside it, choose the file in **Subtitles**,
then choose **Edit Subtitles** or **Edit Lyrics** in **…** or **⌘K**. SRT, WebVTT and LRC files open
this way. Correct the lines as above.

- **A line starts too early or too late.** Play the recording, and press **⌥Return** as the line
  begins. The line starts there and the next one is ready, so a whole song can be timed in one
  listening. The clock at the end of a line does the same for that line.
- **Every line is off by the same time.** Choose **Adjust…**, type the seconds, below zero for
  earlier, and choose **Move**.
- **A name is wrong in many lines.** In **Adjust…**, type both spellings and choose **Replace All**.
- **Say who speaks.** In **Adjust…**, turn on **Name the speakers** and type a name where the
  speaker changes. The lines after it follow until the next name.

**⌘Z** takes back each of these as one step. **Save…** suggests the file's own name and asks before
it replaces the file, whose old version goes to the Trash.

## Listen to a score

Open a MIDI or MusicXML file to see its piano roll. Choose **All parts** or a single instrument.
Select a point in the roll or use **Previous note** and **Next note** to inspect the pitches at that
time. For a longer piece, **Full score** switches between the whole piece and a twelve-second
window.

Press **Play** to hear a synthesized preview. Leaving the plane stops playback. Use **Ask About
Selection…** to review the sounding notes and their times before sharing them.

## Inspect a dataset, map or equation

- For a bank statement, open **Transactions**. Check the currency and total before filtering the
  rows. For an invoice, open **Invoice**. Choose **Source** to check the original records.
- In JSON Lines or a network recording, use **Table** to filter rows. In Parquet or Arrow, choose
  **Schema** to inspect the field types, then return to **Data** to read the values.
- In an array, choose **Dataset** when there are several. Choose **Next**, **Previous** or drag the
  slider to change slices. Click a value and use the arrow keys to move. The scale shows the range
  of this slice. Coordinates start at zero. For HDF5 and MATLAB, look for a real numeric dataset.
  External links, complex arrays and structures can be absent from the list.
- Medical scans are for reference only. A scan can contain personal details in the image.
- In a map, choose a place or route from the menu. Use **+**, **−** and **Fit** to inspect the area.
  **Copy Details** includes the selected feature's coordinates and properties. **Tree** and
  **Source** show the original data.
- In a TeX file, choose an expression in **Equations**. Choose its line number to go to the source.
  When **Plot** is available, choose a domain and move the slider to sample the curve. **Copy
  LaTeX** copies the expression.

To keep the selected values with a question, use
[Ask About Selection…](automate.md#ask-about-a-selection-or-watch-a-window). You can copy a brief
without sending it to a model.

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

1. In a PDF, or an Office document's **Layout**, choose **Dark Pages** in **…** or in **⌘K**. Pages
   turn dark with light text, the thumbnails too, and photographs keep their colors.
2. Choose **Light Pages** there to go back. The choice holds for every PDF and Office page from then
   on.
3. To have pages switch by themselves, open **Settings → Previews** and choose **Dark pages**:
   - **At night** turns pages dark from 20:00 until 07:00. Change **From** and **Until** beneath it;
     the line under them says whether pages are dark now.
   - **With macOS dark mode** follows macOS. With **Auto** in **System Settings → Appearance**,
     macOS turns dark at sunset.

Choosing **Dark Pages** or **Light Pages** while **At night** or **With macOS dark mode** is on
keeps the pages as you set them, and a note says how to choose the automatic mode again. A scanned
page turns dark with the rest. Printing, **Optimize…**, **PDF Tools…** and **Save PDF Copy** keep
the document's own colors.

## Read an email and save its attachments

Open a message saved by Outlook (`.msg`), Apple Mail (`.emlx`) or another mail app (`.eml`). Viewer
blocks scripts and remote images. A notice appears when an image was blocked. Choose **Plain text**
to read its other form, and **HTML** to go back. In a mailbox, choose a message, or press the arrow
keys to move through the list. In a short plane, choose **Details** to see all recipients and
**Less** to leave more room for the message.

Use **Filter messages** to find a sender, subject or folder in a mailbox. Outlook stores (`.pst` and
`.ost`) also have a **Mailbox folder** menu. **All folders** searches the items listed from the
local file. **Clear filters** returns to the full list. An offline copy may contain only the header
of a message. Attachments in these stores show details only.

When an Outlook message includes another email, choose **Attached message** and its subject to read
it. Choose **Back to original message** to return. You can save the listed files separately.

1. Choose **Save** beside it to save it next to the message, or **Save To…** to pick a folder.
2. With several attachments, **Save All** saves every one next to the message, and **Save All To…**
   asks for a folder.
3. **⌘Z** undoes a save.

## Read a saved web page

Open a Safari web archive (`.webarchive`) or a browser archive (`.mhtml` or `.mht`) to see the page
and its saved images and styles. Missing images stay blank. **Reload** reads the file again. The
page stays offline.

## Read a file's bytes

A file no preview reads shows its bytes, under what its first bytes say it is. To see any other
file's bytes, choose **Show as Hex** in **…** or in **⌘K**. Choose **Show Preview** to go back.

- Click a byte, or use the arrow keys, **Page Up** and **Page Down**, **Home** and **End**, to move.
  **⌘↑** and **⌘↓** go to the first and last byte.
- Type an offset beside **Go to offset** and press **Return**: `0x1F0` or `1F0h` is hexadecimal,
  `496` decimal.

The hex view pages through a file of any size. A file that holds a private key is never shown as
hex. [Explore a folder](explore.md#identify-a-file-viewer-cannot-show) shows how to identify a file
by its bytes.

## Bookmark a place in a book

1. In an EPUB, FictionBook or unprotected Mobipocket or Kindle book, choose **Bookmarks**.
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

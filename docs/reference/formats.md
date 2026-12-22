# Supported preview formats

This page lists every file format Viewer previews, by extension, with each reader's limits.

Select a file and press **Space**, or open it in a linked plane. A rendered bitmap or a saved
picture is not the same as reading the document's contents; each row says which one you get. Codec
and platform limits still apply.

## Current document, image, media and model previews

| Family                  | Extensions                                                                                                                                                             | Current experience                                                                                                                                                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Images                  | `.png`, `.apng`, `.jpg`, `.jpeg`, `.jpe`, `.jfif`, `.gif`, `.webp`, `.avif`, `.bmp`, `.ico`, `.svg`                                                                    | Image preview with zoom and rotation. Frame controls appear for animations the local decoder can step through.                                                                                                                   |
| JPEG XL                 | `.jxl`                                                                                                                                                                 | Still image up to 24 megapixels. The display copy has a maximum edge of 4,096 pixels.                                                                                                                                            |
| Extended images         | `.tif`, `.tiff`, `.heic`, `.heif`, `.psd`, `.jp2`, `.exr`, `.tga`, `.icns`, `.pbm`, `.pgm`, `.ppm`, `.pnm`, `.ktx`, `.astc`, `.svgz`                                   | System-rendered bitmap. TIFF has page controls. Photoshop shows the saved composite and can isolate saved 8-bit RGB and grayscale pixel layers. A compressed SVG is expanded up to 8 MB before drawing.                          |
| Camera RAW              | `.dng`, `.cr2`, `.cr3`, `.nef`, `.arw`, `.raf`, `.orf`, `.rw2`, `.nrw`, `.srw`, `.pef`, `.rwl`, `.3fr`, `.iiq`, `.erf`, `.mrw`, `.kdc`, `.dcr`, `.srf`, `.sr2`, `.mos` | Independent LibRaw camera image or half-size RAW rendition, up to 4096px. Exact camera/encoding coverage still requires qualification.                                                                                           |
| PDF                     | `.pdf`                                                                                                                                                                 | Pages, search, thumbnails, outline navigation, paper details and local highlights with notes.                                                                                                                                    |
| Books                   | `.epub`, `.fb2`, `.mobi`, `.prc`, `.azw`, `.azw3`                                                                                                                      | Chapters, local illustrations, internal links, search and bookmarks. Mobipocket and Kindle files require an unprotected book in a supported compression format.                                                                  |
| DjVu                    | `.djvu`, `.djv`                                                                                                                                                        | Page rendering and text-layer search.                                                                                                                                                                                            |
| PostScript and EPS      | `.ps`, `.eps`, `.epsf`, `.epsi`                                                                                                                                        | Document comments and bounded source text; labeled TIFF or EPSI embedded pictures. Pages render only on request through an installed Ghostscript, outside the Store edition.                                                     |
| Illustrator             | `.ai`                                                                                                                                                                  | A file beginning with `%PDF` opens in the PDF preview and is labeled as Illustrator; older PostScript files use the PostScript preview.                                                                                          |
| Word                    | `.doc`, `.docx`, `.docm`, `.dot`, `.dotx`, `.dotm`, `.rtf`                                                                                                             | Local paginated layout; the OOXML forms also have bounded Reading view. Macros never run.                                                                                                                                        |
| Excel                   | `.xls`, `.xlsx`, `.xlsm`, `.xlt`, `.xltx`, `.xltm`                                                                                                                     | Local print layout with worksheet navigation; the OOXML forms also have stored-value cell inspection.                                                                                                                            |
| PowerPoint              | `.ppt`, `.pptx`, `.pptm`, `.pps`, `.ppsx`, `.pot`, `.potx`, `.potm`                                                                                                    | Local slide layout, including supported charts, pictures and backgrounds.                                                                                                                                                        |
| OpenDocument            | `.odt`, `.ods`, `.odp`, `.odg`, the templates `.ott`, `.ots`, `.otp`, and the flat `.fodt`, `.fods`, `.fodp`, `.fodg`                                                  | Local layout through the same engine; spreadsheets have worksheet navigation. A packaged file shows the picture of its first page it carries while the layout renders.                                                           |
| Publisher and metafiles | `.pub`, `.emf`, `.wmf`                                                                                                                                                 | Local layout through the same engine, as drawing pages. A `.pub` file written as text, such as a public key, keeps the preview it had.                                                                                           |
| Saved previews          | `.pages`, `.numbers`, `.key`, `.kra`, `.ora`, `.sketch`                                                                                                                | Pages, Numbers and Keynote open the PDF or picture stored in the document or package. Other formats show their saved picture with the canvas size or page count.                                                                 |
| Fixed documents         | `.xps`, `.oxps`                                                                                                                                                        | Page navigation, zoom, selectable Unicode text, vector paths and local PNG and JPEG pictures. Fonts and some drawing effects differ from the original.                                                                           |
| Markdown                | `.md`, `.markdown`, `.mdx`                                                                                                                                             | Rendered Markdown and source; MDX components do not execute.                                                                                                                                                                     |
| Bibliographies          | `.bib`, `.bibtex`, `.biblatex`, `.ris`, `.enw`, `.nbib`, `.csl.json`                                                                                                   | Saved research collections, reference search, citation graphs and checks, optional metadata lookup, conversion, local PDF matches and editable source.                                                                           |
| Notebooks               | `.ipynb`                                                                                                                                                               | Markdown and code cells with their saved outputs; nothing runs.                                                                                                                                                                  |
| Web documents           | `.html`, `.htm`, `.xhtml`                                                                                                                                              | Sandboxed rendered preview and editable source.                                                                                                                                                                                  |
| Saved web pages         | `.webarchive`, `.mhtml`, `.mht`                                                                                                                                        | Offline page with saved stylesheets, images and fonts. Scripts are disabled.                                                                                                                                                     |
| Structured data         | `.json`, `.jsonc`, `.json5`, `.yaml`, `.yml`, `.xml`, `.plist`                                                                                                         | Searchable expandable tree and source, with bounded parsing and copy controls. Binary property lists are decoded read-only, up to 8 MB, 200,000 visited objects and 64 levels of nesting.                                        |
| Music                   | `.mid`, `.midi`, `.musicxml`, `.mxl`                                                                                                                                   | Piano roll, part selection, note timing, tempo and synthesized playback.                                                                                                                                                         |
| Map data                | `.geojson`, `.topojson`, `.gpx`, `.kml`                                                                                                                                | An offline map, feature details, the tree and source.                                                                                                                                                                            |
| Records                 | `.jsonl`, `.ndjson`, `.jsonlines`, `.har`, `.dbf`                                                                                                                      | Filter JSON Lines, HTTP requests or dBASE records.                                                                                                                                                                               |
| Accounting              | `.ofx`, `.qfx`, `.qbo`, `.qif`, `.ubl`                                                                                                                                 | Transaction and invoice tables. Recognized UBL invoices also open from `.xml`.                                                                                                                                                   |
| Columnar data           | `.parquet`, `.pq`, `.arrow`, `.arrows`, `.feather`                                                                                                                     | Data and field types for supported Parquet, Arrow IPC and Feather v2 files.                                                                                                                                                      |
| Equations               | `.tex`, `.ltx`, `.latex`, `.mml`, `.mathml`                                                                                                                            | Equations, source and plots of supported functions.                                                                                                                                                                              |
| Arrays                  | `.npy`, `.npz`, `.fits`, `.fts`, `.nc`, `.netcdf`, `.nc4`, `.h5`, `.hdf5`, `.mat`                                                                                      | Numeric slices of NumPy arrays, FITS images, classic and 64-bit offset NetCDF, NetCDF-4, HDF5 and real MATLAB matrices. HDF5 and MAT files have a 64 MiB limit. MAT support includes IEEE Level 4, Level 5 and HDF5-based files. |
| Scans                   | `.dcm`, `.dicom`, `.nii`, `.nii.gz`                                                                                                                                    | Stored grayscale DICOM frames or NIfTI slices for reference only.                                                                                                                                                                |
| Delimited data          | `.csv`, `.tsv`                                                                                                                                                         | Table preview with filtering.                                                                                                                                                                                                    |
| SQLite                  | `.sqlite`, `.sqlite3`, `.db3`, `.db`                                                                                                                                   | Tables, columns and paged rows, read-only.                                                                                                                                                                                       |
| Calendar and contacts   | `.ics`, `.ical`, `.vcf`, `.vcard`                                                                                                                                      | Events by start time, or contact cards; a genomic VCF shows as text.                                                                                                                                                             |
| Email                   | `.eml`, `.emlx`, `.msg`, `.mbox`, `.pst`, `.ost`                                                                                                                       | The message's sender, recipients, date and subject, its HTML or plain text body and a list of attachments. HTML shows without scripts or remote images. A mailbox lists its messages; each opens in the same view.               |
| Subtitles and lyrics    | `.srt`, `.vtt`, `.ass`, `.ssa`, `.lrc`, `.ttml`, `.dfxp`, `.itt`                                                                                                       | Search cues and check their times. A matching local track adds a searchable transcript to its audio or video.                                                                                                                    |
| Fonts                   | `.ttf`, `.otf`, `.woff`, `.woff2`                                                                                                                                      | Sample text at chosen sizes, names and the characters the face covers.                                                                                                                                                           |
| Certificates and keys   | `.pem`, `.crt`, `.cer`, `.der`, and PEM or OpenPGP armor in `.key`, `.pub`, `.asc`                                                                                     | Each certificate's subject, issuer, validity, key, names and fingerprints, and the chain a file holds. A private key shows its type and size only.                                                                               |
| Internet shortcuts      | `.url`, `.webloc`                                                                                                                                                      | The address and its host, with **Open** for a web or email address. Viewer never loads the address.                                                                                                                              |
| Torrents                | `.torrent`                                                                                                                                                             | Name, size, pieces, files, trackers, creation date and info-hash. Viewer contacts no tracker.                                                                                                                                    |
| Provisioning profiles   | `.mobileprovision`, `.provisionprofile`                                                                                                                                | App ID, team, expiry, devices, entitlements and developer certificates. The signature is not checked.                                                                                                                            |
| Archives                | `.zip`, `.tar`, `.tar.gz`, `.tgz`                                                                                                                                      | Browse supported archive entries and open previewable contents.                                                                                                                                                                  |
| Other archives          | `.7z`, `.rar`, `.cpio`, `.xar`, `.ar`, `.iso`, `.pkg`, `.deb`, `.cab`, `.cbr`, `.cb7`                                                                                  | Read supported archive entries on macOS. Packages and disk images stay uninstalled and unmounted.                                                                                                                                |
| Compressed TAR          | `.tar.xz`, `.txz`, `.tar.bz2`, `.tbz`, `.tbz2`, `.tar.zst`, `.tar.zstd`, `.tzst`                                                                                       | Browse the expanded TAR and open supported entries.                                                                                                                                                                              |
| ZIP packages            | `.jar`, `.war`, `.ear`, `.apk`, `.aab`, `.ipa`, `.whl`, `.nupkg`, `.vsix`, `.xpi`, `.kmz`, `.cbz`                                                                      | Listed and opened as the ZIP archives they are.                                                                                                                                                                                  |
| Compressed files        | `.gz`, `.xz`, `.bz2`, `.zst`, `.zstd`                                                                                                                                  | Read supported single-file contents, including text, source, logs, subtitles and notebooks.                                                                                                                                      |
| 3D meshes/scenes        | `.glb`, `.gltf`, `.obj`, `.stl`, `.fbx`, `.3mf`, `.ply`, `.dae`, `.3ds`, `.usdz`, `.x3d`, `.wrl`, `.off`                                                               | Interactive 3D viewing, dimensions, appearance controls and surface-point distance measurement. Collada, 3DS, USDZ, X3D, VRML and OFF show only what the file holds; files they name are listed, never loaded.                   |
| Building models         | `.ifc`, `.ifczip`                                                                                                                                                      | [Building models](models.md#building-models) with solid geometry, element search, spatial hierarchy, properties and sections.                                                                                                    |
| CAD exchange            | `.step`, `.stp`, `.iges`, `.igs`                                                                                                                                       | Locally converted geometry, part selection, isolation, section cuts and dimensions in millimeters.                                                                                                                               |
| Circuit drawings        | KiCad board, footprint and schematic, Gerber and Excellon text files                                                                                                   | Inspect layers, components, pads, nets and drill holes. See [circuit drawings](models.md#circuit-drawings) for extensions and limits.                                                                                            |
| 2D drawings             | ASCII `.dxf`                                                                                                                                                           | Supported model-space entities, layers, inspection, snapping and measurements.                                                                                                                                                   |
| Video                   | `.mp4`, `.webm`, `.mov`, `.m4v`, `.ogv`, `.f4v`                                                                                                                        | Chromium playback with an automatic bounded local compatibility copy for unsupported video. See [media tools](media.md).                                                                                                         |
| Converted video         | `.avi`, `.mkv`, `.mpg`, `.mpeg`, `.m2ts`, `.wmv`, `.asf`, `.flv`, `.3gp`, `.3g2`, `.vob`, `.mxf`, `.m2v`, and recorded `.ts` and `.mts`                                | A complete local H.264 copy, at most 1280 × 720 and 64 MB, made by the bundled FFmpeg within two minutes when Chromium cannot play the original.                                                                                 |
| Audio                   | `.mp3`, `.wav`, `.ogg`, `.flac`, `.m4a`, `.aac`, `.opus`, `.oga`                                                                                                       | Playback through Chromium's media decoder, subject to codec compatibility.                                                                                                                                                       |
| Converted audio         | `.aif`, `.aiff`, `.caf`, `.wma`, `.mka`, `.ac3`, `.wv`, `.amr`, `.ape`, `.au`, `.snd`, `.mp2`, `.mpa`                                                                  | A complete local AAC copy of at most 64 MB, checked through its last frame.                                                                                                                                                      |
| Other files             | Any file no preview reads                                                                                                                                              | The file's bytes in a hex view, under what its first bytes say it is. **Hex** shows any file this way.                                                                                                                           |

Media detection also accepts other audio/video MIME types. These may reach the player without being
listed above; Viewer tries to play the file, with no guarantee that it decodes.

`.ts` and `.mts` name TypeScript as well as MPEG transport streams. When Viewer opens such a file it
reads its first 1.5 KB: a stream's packets repeating there make it a video, played through a copy.
Text, a short file or anything unclear opens as code. Quick Preview, Columns and a double-clicked
plane all show what those bytes say.

Detailed coverage: [Office](office.md), [models, CAD and DXF](models.md),
[HTML and local servers](web.md), and [preview modules](../development/previews.md).

## Compatibility estimates

**Preview Compatibility…** checks the selection or the current folder using file names, types and
sizes. It skips links, ordinary subfolders unless requested and hidden entries unless selected. It
stops after 10,000 entries or 250 folders. The summary gives counts without file names. **Reader
available** means Viewer has a matching reader. **Saved picture**, **Limited preview** and **Text or
code** describe narrower views. **Check contents** means opening the file can identify a reader by
its bytes. **Unavailable** indicates an access or size problem. These categories are estimates.
**Preview** opens the selected item and checks its version.

## Archives and compressed files

Viewer reads the additional archive formats through an isolated system reader on macOS. These
additional readers provide previews only; [Extract Here](file-operations.md#archives) takes most of
the same formats, without the limits below. No RAR program is required.

An archive lists every entry by name. A file opens when it is a regular file of at most 32,000,000
bytes that its reader can expand. Any other file stays closed, and its row says why in place of its
size:

| Row says                    | The entry                                                         |
| --------------------------- | ----------------------------------------------------------------- |
| **Encrypted**               | Needs a password. **Extract Here** asks for it.                   |
| **Unsupported compression** | Is a ZIP entry packed with a method other than stored or deflate. |
| **Over 32 MB**              | Is larger than 32,000,000 bytes.                                  |
| **Not a regular file**      | Is a link, a device or another special file.                      |

A line above the list counts the encrypted files. A 7-Zip or RAR archive whose list of files is
encrypted says so in place of a list. **Extract Here…** beside either asks for the password.

Viewer does not join the parts of a split archive. A part says it is one, with its number when its
name carries one: numbered parts such as `.zip.001` and `.7z.001`, the `.z01` parts and the last
`.zip` of a split ZIP, and RAR volumes such as `.part1.rar` and `.r00`, which Viewer knows by their
first bytes. Open a split archive in an archive app, from its first part, with all the parts in one
folder.

The XZ, Bzip2 and Zstandard TAR readers accept up to 64,000,000 compressed bytes and 128 MiB
expanded. Single-file compression accepts up to 16 MiB compressed and 8,000,000 bytes expanded. The
inner name determines the available reader. An unsupported inner format can still show its name and
size.

## Maps, records and equations

- **Map** reads longitude and latitude in degrees. It draws supported points, paths and polygons
  over an offline Natural Earth outline. Distances are approximate. No online tiles or linked
  resources load. The reader allows 4,000,000 characters, 3,000 features, 16,000 paths and a
  processing budget of 80,000 coordinates.
- JSON Lines and dBASE previews stop at 50,000 rows or 300,000 cells. The dBASE reader skips deleted
  rows and leaves separate memo and index files closed. A HAR table summarizes requests. **Source**
  can still contain private headers, URLs and responses.
- Statement previews read up to 30,000 transactions. Check currency, omitted records and charges
  against the original. The UBL reader accepts up to 30,000 invoice lines.
- A columnar preview shows up to 5,000 rows, 100 columns and 100,000 cells. **Schema** shows field
  types and counts missing values in the preview. Reader limits include a 48 MiB decoding budget.
  Nested types, large row groups and some encodings may require another export.
- **Equations** looks for up to 400 expressions in the first 800,000 characters of TeX. It also
  reads presentation MathML and supported saved notebook equations. It does not run a TeX engine,
  follow file includes or execute notebook cells. **Plot** samples supported single-variable
  expressions. Inspect the expression for discontinuities and clipped extremes.

## Image pages, layers and frames

The TIFF reader can browse up to 10,000 pages. The Photoshop reader can list up to 1,024 layers from
a 24-megapixel document with up to 4 MiB of layer records. Individual pixel layers use their saved
channels, including supported transparency and masks. The saved composite remains available when a
layer has no separate pixels.

For GIF, animated PNG, WebP and AVIF, **Inspect Frames** depends on the local decoder. The file
limit is 32 MiB, with up to 10,000 frames and 24 megapixels per frame. **Show Animation** returns to
the original image. Viewer remembers the selected page, layer or frame for that version.

A local photo can show up to six possible companions. Viewer pairs JPEG or HEIC/HEIF with a movie
(`.mov`) or camera RAW file using the same name before the extension. It skips hidden files and
links. A shared name does not establish that the camera recorded the files together.

## Musical scores

Viewer reads standard MIDI formats 0 and 1, partwise or timewise MusicXML and the first score
declared in a compressed MusicXML container. It follows tempo changes and shows concert pitch.
Playback uses a local synthesizer with up to 24 voices. It follows the written measures once.
Printed notation, instrument sounds, percussion mapping, performance effects and repeats can differ
from the original. No external instruments, MIDI devices or linked resources are used.

The reader accepts 16 MiB per file, 4,000,000 bytes of score XML, 256 parts, 100,000 notes, 16,000
tempo changes and 24 hours of music. Independent MIDI sequences need separate exports.

## Numeric arrays and scans

Viewer reads numeric NumPy arrays, FITS image data, NetCDF variables, HDF5 datasets and real MATLAB
matrices. A slice can have at most 4,194,304 samples, with each side up to 16,384 samples. NumPy
archives are limited to 32 MiB compressed and 64 MiB expanded.

- NetCDF support includes classic, 64-bit offset and NetCDF-4 files. The reader uses scale, offset,
  units and missing values where available. In NetCDF-4 it prefers fields with more dimensions over
  coordinate vectors.
- The HDF5 reader inspects up to 8,192 entries. It skips soft and external links, virtual datasets,
  unsupported filters and compound types. At most 1,024 numeric datasets appear in the menu.
- MATLAB support includes Level 4 with IEEE byte order, Level 5 with optional compression and
  HDF5-based MAT files. The preview keeps MATLAB row and column order. It skips complex and sparse
  matrices in Level 4 and Level 5 files.
- HDF5, NetCDF-4 and MAT files have a 64 MiB input limit. Compressed Level 5 matrices have a
  combined 64 MiB expansion limit.

The scan reader accepts supported uncompressed grayscale DICOM files and single-file NIfTI-1 or
NIfTI-2 data. Compressed NIfTI volumes are limited to 48 MiB compressed and 128 MiB expanded. The
view uses stored pixel order and automatic contrast. It is unsuitable for diagnosis. Viewer omits
identifying DICOM fields from this view. The file, its name and the pixels can still contain
identifiers. This reader does not de-identify a study.

## EPUB reading limits

The reader builds a safe document tree, without source scripts, styles, embedded applications or
network resources. Internal links resolve inside the publication, including supported footnote
chapters outside the main reading order. A missing target stays in the book with an explanation.
External links remain text. Supported local PNG, JPEG, GIF and WebP illustrations load through the
book's authorized resource, at most 8 MB and 64 million pixels each. Unsupported images retain their
alternative text.

Extraction is bounded to 32 MB of expanded text files, 300 chapters and 400,000 characters per
chapter. Each rendered chapter is bounded to 20,000 nodes and 100 levels. Find in Book searches the
available sanitized chapters, including text split by inline formatting. It shows up to 200 matches
and identifies partial coverage. Loading illustrations releases their resources when the chapter or
preview closes. Chapter, text size and supported scroll position remain in versioned preview
history.

Named bookmarks store a chapter path and horizontal/vertical scroll coordinates in the file's
preview state within the workspace. Names are limited to 80 characters; a blank name uses the
current chapter title. Up to 32 bookmarks share a 4096-byte saved marker budget, so long names and
chapter paths can fill it sooner. The sidebar supports opening, renaming and removing markers.

Bookmarks survive preview closure, reopen, app restart and changed source revisions. Transient
reader coordinates still reset after a source change. A marker whose chapter path is unavailable
stays visible and disabled with **This chapter isn't in the book now**; Viewer never opens a guessed
chapter. Saved coordinates are positions, not text anchors, so edited chapter content can move the
passage. Adding or removing bookmarks does not change the original EPUB. See
[saving a book position](../guides/previews.md#bookmark-a-place-in-a-book) for the controls.

## Email, FictionBook and saved web pages

**Email.** A message file is read up to 64 MB. Viewer reads MIME multipart messages,
quoted-printable and base64 parts, encoded words and RFC 2231 file names in the header, and the
charset each part names. A part that names none reads as UTF-8, or as Windows-1252 when it is not
UTF-8. An `.emlx` file is Apple Mail's: the message after its length line. Mail's flags after the
message are not read.

Outlook `.msg` files use the same mail view. Viewer reads the message headers, plain text, HTML,
inline images and stored file attachments in Unicode or older Windows encodings. It reads up to
eight directly attached emails as text, up to 100,000 characters each. **Back to original message**
returns to the files available to save. Deeper messages, files inside an attached email, bodies
stored only as compressed rich text and linked or embedded objects are omitted. The preview reports
those limits. Viewer never follows a linked attachment.

- Up to 1,000 parts nested 16 levels deep, 500 attachments and 1,000,000 characters of plain text
  are read. A message past these limits says so.
- Of an alternative's forms, the HTML one shows and **Plain text** shows the other. Plain text
  written as `format=flowed` is joined where its writer wrapped it.
- The HTML body, up to 4 MB, shows in the same isolated frame as an HTML file, and none of its
  scripts run. Pictures it names by Content-ID come from the message, up to 8 MB each and 32 MB
  together. Remote images, stylesheets, fonts, frames and forms are removed and never load; **Remote
  images are blocked.** says when the message named any. A link keeps its address as a tooltip and
  goes nowhere.
- File attachments show their name, kind and size. Viewer never runs an attachment.
- **Save** writes an attachment beside its message, **Save To…** in a folder you choose, and **Save
  All** every attachment of the message. Each save is a file operation: a name in use keeps both
  (`Invoice copy.pdf`), and **Undo** moves the saved file to the Trash. The message is read again
  for the save, and nothing is saved when it changed after it was shown. A message inside an archive
  has no **Save**.
- A saved name keeps the attachment's name, with path separators as hyphens, without control
  characters, marks that reorder text, leading dots or trailing dots and spaces, and cut to 240
  bytes. A name Windows reserves, such as `CON`, gains an underscore.
- A saved attachment is marked as downloaded, as Mail marks one, so macOS checks it before it first
  opens.

**Mailboxes.** A `.mbox` file lists its messages by date, sender and subject, up to 10,000 messages
from its first 2 GB. The list keeps only the start of each message's header; a message is read on
its own when you choose it, up to 64 MB. A message starts at a `From ` line at the start of the
file, after a blank line, or with an envelope date. A body line quoted as `>From ` reads as `From `.
A `.mbox` folder, as Mail exports one, opens as a folder.

**Outlook mailboxes.** Viewer reads local `.pst` and `.ost` stores in versions 14, 23 and 36. It
accepts plain and permuted blocks. Strongly encrypted or incomplete stores may refuse to open. The
folder and message filters search the current list. It covers up to 2,000 items and 512 folders
through 32 levels. Each request can read up to 64 MB across 100,000 reads. If a limit interrupts a
list, the preview identifies it as partial. Only bodies present as text or HTML in the offline copy
are readable. Stored attachments show details only, up to 100 and 32 MB together. Viewer makes no
connection to Outlook or Exchange.

**PostScript, EPS and Illustrator.** These extensions show document comments and readable source. A
`%!` header, an initial comment, a leading Ctrl-D or UTF-8 byte order mark is accepted. `%PDF`
identifies the PDF inside an `.ai`. For otherwise unrecognized files, the text signature must be
`%!PS` or `%!` followed by whitespace or a line ending. A `%!TEX` comment is not PostScript.
Detection never replaces another known file kind. The comments supply title, creator, creation date,
page count, page or bounding-box dimensions in points and millimeters, and language level. Missing
or invalid comments stay **Unknown**. Source is capped at 4,000,000 bytes. One comment scan inspects
at most 65,536 lines, with a 4096-byte line limit and 1024-character values; comments in nested
documents or after binary/data blocks are excluded. Comments beyond the limits stay unknown. A
binary EPS shows only its checked PostScript section as source. Sections must fit inside the file
and be disjoint; absent optional pictures have zero offset and length. Invalid source or binary
header ranges show bytes and a plain explanation.

TIFF embedded pictures pass at most 32 MiB of section bytes to the existing isolated image pipeline,
with no disk copy, up to 100 million decoded pixels and a 4096-pixel longest output edge. EPSI
supports 1, 2, 4 and 8-bit grayscale, up to 16 million pixels and 4,000,000 packed bytes within the
inspection limits. An unreadable or oversized picture leaves the description and source available
with an explanation. Pictures are labeled **Embedded Preview**. WMF pictures are named and not
drawn. Selecting a binary EPS creates no preview files or Trash items.

**Render Pages** runs Ghostscript only after a click. Discovery checks only `/opt/homebrew/bin/gs`,
`/usr/local/bin/gs` and `/opt/local/bin/gs`; there is no custom executable setting or `PATH` search.
The click first checks Ghostscript's identity and version. Rendering uses the shared versioned
preview cache, resource authority and cancellation. The PostScript section goes to standard input;
the original is only read and no document copy is written. EPS pages are cropped to the drawing with
`-dEPSCrop` only when their non-deferred bounding-box comments state dimensions from 1 to 14,400
points on both axes. Missing, deferred, empty, inverted, oversized or sub-point boxes render a full
page instead, with an explanation in the preview. HiRes boxes obey the same limits. An unexpected
discovery failure is recorded in diagnostics and shown as **Viewer couldn't check for
Ghostscript.**; only an absent program gets the installation message. Safe mode, batch/no-prompt
flags and a minimal environment are fixed. The process group runs at background priority and is
stopped together on cancellation or a limit. An exited wrapper or a descendant holding a pipe cannot
retain the render slot.

Input is capped at 256 MiB. **32 MiB bounds the PDF result on standard output**, not scratch space.
The private scratch stage is monitored every 50 ms with a 64 MiB total-size limit; a burst can
overshoot between checks. Monitoring also bounds directory traversal to 4096 entries and eight
levels, without following links. `-K131072` sets Ghostscript's allocation budget to 128 MiB; process
RSS also includes executable code and shared libraries. Rendering has a 60-second limit; identity
probing has a separate 3-second limit. Neither child inherits `GS_OPTIONS`.

A normal render leaves an empty stage, disposed through Viewer's existing rule for its own empty
stage directories. The resulting PDF stays in the preview cache. Stopped or failed rendering can
leave Ghostscript scratch; only that leftover is moved to Trash, named **Viewer Ghostscript
scratch** with a unique suffix. A failed Trash operation keeps the scratch and reports failure, even
after you choose **Cancel Rendering**. If Viewer crashes during a render, the detached interpreter
can continue until it finishes or the person stops it; the time and scratch monitor no longer runs,
and its stage can remain. The Store edition and agent routes cannot start this conversion. Viewer
bundles no Ghostscript.

**FictionBook.** An `.fb2` book, up to 32 MB, is read as XML without a DTD or entity declarations; a
book that has one does not open. The encoding its declaration names, such as Windows-1251, is used.
The book opens on a title page with its cover, title, authors, series and annotation, then a chapter
for each top-level section and one for its notes. Note links go to the note. Up to 300 chapters of
400,000 characters each are read. PNG, JPEG, GIF and WebP pictures from the book show, checked by
their bytes, at most 8 MB and 64 million pixels each and 16 MB together. **Find in Book** and
bookmarks work as in an EPUB.

**Mobipocket and Kindle.** Viewer reads unprotected `BOOKMOBI` books with uncompressed or PalmDOC
text, including KF8 books with a supported section index. Other Palm databases, encrypted
publications and Huffman compression are unsupported. The limits are 64 MB per file, 24 MB of
decoded text and 32,768 records. The reader shows up to 300 chapters of 400,000 characters each.
**Find in Book** and bookmarks work as in an EPUB. Chapter links can land at the start of the target
chapter. Local PNG, JPEG, GIF and WebP pictures have the same size and pixel limits as in
FictionBook.

**Saved web pages.** Viewer reads Safari property lists (`.webarchive`) and MIME web archives
(`.mhtml`, `.mht`) up to 64 MB. A MIME archive opens on the root part selected by its `start`
parameter, or the first part when that parameter is absent. Saved images, stylesheets and fonts
resolve by content ID or location, including relative paths in a stylesheet. The reader allows up to
4 MB of HTML, 8 MB per asset and 32 MB of assets altogether. Scripts, frames, video, audio and
network requests are blocked. Links are inert.

## Databases, fonts and other readers

**SQLite.** The file opens read-only and immutable, so no journal or side files appear and a live
writer's uncommitted changes are not shown. Views are listed with their columns and definition but
never run. Row counts stop at 100,000; pages hold at most 200 rows and long text is cut. Databases
up to 2 GB open; encrypted or damaged files say so. A `.db` file that is not SQLite shows as text.

**Fonts.** The font loads only into the preview. Names, glyph count and coverage are read from the
font's own tables, up to 32 MB. WOFF2 shows sample text without those details, because its tables
use Brotli compression.

### Bibliographies

Viewer reads BibTeX and BibLaTeX, RIS, EndNote tagged text, PubMed records and CSL JSON. A regular
`.json` file also offers **References** when its first item has a CSL identifier, type and citation
fields in the JSON tree. **Tree** and **Source** remain available. A `.csl` citation style is
separate from the reference data.

Viewer shows up to 25,000 references. Named bibliography formats open up to 16 MB. Files above 4 MB
are read-only. Larger files show a 4 MB source excerpt. Ordinary `.json` files keep the text and
tree limits.

The BibTeX reader handles nested braces, quoted values, concatenation, earlier string definitions
and common TeX accents. It never runs TeX. It reads shared publication fields from `crossref` and
`xdata`, following up to 16 levels. Expanded fields and inherited values each have a 16,000,000
character budget per file. A damaged record can be skipped. **Source** keeps the original spelling
and extra fields.

**Check** flags a missing title, author or editor, or date. It also flags repeated citation keys,
DOIs, PubMed identifiers and BibTeX fields, and unresolved parent references. DOI comparisons ignore
case and common resolver prefixes. A matching title, author list and year can suggest a duplicate.
Records stay separate.

**Reference search.** All terms must match. Text search ignores case and accents. Double quotes
group a phrase and a leading `-` excludes a term. The search accepts up to 1,024 characters. Field
filters are `author:`, `title:`, `type:`, `key:`, `doi:`, `pmid:`, `arxiv:`, `isbn:`, `journal:`
(also `publication:`), `file:`, `keyword:` and `abstract:`. Use `year:2024` or an inclusive range
such as `year:2020..2024`. The `has:` filter accepts `issues`, `key`, `doi`, `pmid`, `arxiv`,
`isbn`, `abstract` or `url`.

**Folder Libraries** starts with the open bibliography’s folder. **Subfolders** includes visible
subfolders under every selected folder. **Add Folder…** accepts up to seven more folders. The index
stays in memory during the preview. Viewer reads saved files locally. With a slash in the query,
`file:` matches the path. Otherwise it matches the file name. Ordinary JSON files are excluded
unless named `.csl.json`. **Check** also flags keys, DOIs and PubMed identifiers repeated across
libraries. **Linked references** follows BibTeX `crossref` and `related` keys in both directions. A
match in the same file takes precedence.

**Research collections** belong to a workspace. Each stores a name of up to 100 characters, one to
eight folders, the **Subfolders** setting and an optional reference query of up to 1,024 characters.
They count toward the workspace limit of 200 collections. Saving a project includes these
definitions with portable folder references. The index, file contents and folder permissions stay
out of the collection. Opening or restoring a collection plane shows the saved locations. **Search
Folders** starts a fresh local scan. Unavailable folders produce a warning and Viewer checks the
other locations. Changes to a running search leave its saved definition intact.

**Citation Graph** connects a reference to its authors or editors, linked records, matching PDF
names and manuscript lines that use its key. A contributor groups works by name, including a
reversed surname and given name separated by a comma. This does not establish identity. A PDF name
match is a suggestion. The graph shows up to eight connections per page and remembers up to 40
steps. Reference search filters the list of starting records. Connections can lead to records
outside the filter.

**Check Citations** reads literal keys in TeX (`.tex`, `.ltx`, `.latex`) and Markdown (`.md`,
`.markdown`, `.mdx`, `.qmd`, `.rmd`). It recognizes common commands such as `\cite{a,b}`,
`\citep[see]{a}`, `\parencites{a}{b}` and `\nocite{a}`, and Pandoc forms such as `@a` and
`[@a, p. 2; -@b]`. It skips common code blocks and comments. It never expands macros, follows
includes or runs the document. Keys match the original spelling, including case. Suggested keys are
excluded. `\nocite{*}` and a Markdown header with `nocite: '@*'` include the entire library.

**Zotero citation checks** use the original citation keys in the selected personal library or
collection. Viewer compares them locally. It sends no manuscript text, paths or keys to Zotero. If
no records have keys, citations stay **Unchecked**. At the 5,000-item limit, a partial check labels
single matches **Found** and keys without a match **Unverified**. **Ambiguous** means at least two
records share the key. **Uncited** covers only the loaded records. Changing sources or closing the
check discards the Zotero results.

**Folder scan limits.** Each check considers visible regular files in name order within each folder.
Viewer checks the selected folders first, then their subfolders by depth. It skips symbolic links
and checks up to 64 folders, 20,000 items and 1,000 PDF names. It considers the first 12 eligible
files per category, or 48 with subfolders or added folders. Libraries are limited to 16 MB each, 32
MB and 25,000 additional records in total. Manuscripts are limited to 4 MB each, 8 MB and 10,000
citations in total. Viewer skips keys over 256 characters. An incomplete manuscript scan hides
unused records. The manuscript view lists 40 distinct keys or unused records per page. Reference
details show the first 40 linked records and first 40 matching citations. Use **Refresh** to repeat
the scan.

**Export Cited…** generates BibTeX (`.bib`), CSL JSON (`.csl.json`) or RIS (`.ris`) from the current
citation check. It includes one record per matched or resolved key in first-citation order. An
include-all directive adds the remaining keys in library order. **Use for Export** selects one
record for every occurrence of that key in the current check, including keys added by the directive.
Viewer skips missing keys, unresolved duplicates and records without keys. A partial check only
covers the loaded data.

Export preserves the original keys. BibTeX export accepts keys of up to 256 characters containing
letters, digits or `._:+/-`. RIS skips multiline keys. CSL JSON preserves those identifiers. The
preview shows up to 16,384 characters. **Save As…** accepts up to 4 MiB of UTF-8 text. **Copy**
accepts up to 16,777,216 characters. Both actions use the full output.

**Copy As** copies plain text in APA, MLA, Chicago author-date, IEEE or Vancouver style. The bundled
CSL styles run locally. Conversion supports BibTeX, RIS, CSL JSON, EndNote tagged text and PubMed
tagged text. PubMed output requires a PMID for every record. Suggested keys are assigned in file
order. When several libraries use the same key, **Copy As** adds a numbered suffix to later copies.
Conversion uses the fields Viewer reads. Check names, dates, types and fields specific to the source
before using the result. The clipboard accepts up to 16,777,216 characters.

**Zotero Library** uses the
[Zotero local API](https://www.zotero.org/support/dev/web_api/v3/local_api) on `127.0.0.1:23119`.
**Connect to Zotero** lists up to 1,000 personal collections. **Read References** and **Check
Citations** read up to 5,000 top-level items in **My Library** or directly in one collection.
Selecting a collection excludes its subcollections. Viewer skips group libraries, attachments,
annotations, notes and trashed items. Zotero must be running. No cloud account, API key or database
file is required.

Viewer requests 100 items per page. A page may contain up to 4 MB. A read may take up to 30 seconds
and return up to 32 MB. A warning marks a partial list. Search, checks and copying use the loaded
references. Zotero tags become keywords. Viewer reads the citation key from the record or a
`Citation Key:` line in **Extra**. When the key is absent, Viewer suggests one. Zotero's internal
item key stays separate. Only the plane and its entry in **Collections and Basket** persist in a
workspace or saved project. The references, selected collection and search stay in memory.

**Look Up Metadata…** accepts one identifier of up to 512 characters. Viewer recognizes common DOI
resolver links, PubMed links and arXiv abstract and PDF links. It reads arXiv identifiers from
BibTeX `eprint` fields unless the record names a different archive.

| Identifier                                           | Online service                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------------ |
| DOI                                                  | [Crossref](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) |
| PMID of up to nine digits                            | [PubMed](https://pmc.ncbi.nlm.nih.gov/tools/get-metadata/)                     |
| Current or legacy arXiv ID, with an optional version | [arXiv](https://info.arxiv.org/help/api/user-manual.html)                      |
| ISBN-10 or ISBN-13 with a valid check digit          | [Open Library](https://openlibrary.org/dev/docs/api/books)                     |

Only **Look Up** contacts a service. Viewer sends the displayed identifier over HTTPS. The service
can see the request and your IP address. Viewer sends no file, path, notes or cookies. Agents cannot
start lookups. Each service handles one lookup at a time. Requests start at least one second apart
per service, or three seconds for arXiv. Viewer stops after 12 seconds or 2 MB. It does not follow
redirects or try another service. A valid identifier may be missing from the selected service.

The comparison lasts until you change the identifier or close the dialog. **Copy BibTeX** and **Copy
CSL JSON** use the provider’s fields. If the identifier matches one in the selected reference,
Viewer keeps its citation key or suggested key. Otherwise it generates a key for the result.

**Local PDFs.** In a plane, Viewer checks visible regular PDFs in the selected folders against the
citation key, title and attachment file name. It never follows paths in the bibliography. **Find PDF
by Metadata** checks up to 12 of these PDFs, each up to 32 MB, for an identifier or matching title.
This reads the metadata and first page locally. Protected and unreadable files may be skipped. Only
a file you choose opens in a plane.

**Research** in a PDF plane shows available title, author, DOI, PMID, arXiv ID, ISBN and abstract
information. Identification from first-page text is approximate. A highlight stores up to 2,000
characters from a single page and an optional note up to 4,000 characters. These count toward the
2,000 relationship notes in the Viewer profile. Highlights display only when the file version and
quote match. The original PDF and bibliography stay unchanged.

### Notebooks, calendars, subtitles and saved previews

**Notebooks.** Images in outputs show up to 2 MB each. HTML outputs are never rendered; their source
is available. Up to 1,000 cells are read.

**Calendar and contacts.** Times in a named zone are converted; a zone name the system does not know
is shown as written. Photos show only when they are embedded image data.

**Subtitles and lyrics** support cue search by time or text. The standalone preview reads up to 4 MB
and 100,000 cues. ASS and SSA style tags are removed from the cue text. LRC supports repeated lines
and fractional seconds. A positive offset moves lines earlier. Each line ends at the next timestamp.
Without a stated duration, the last line lasts five seconds. Word timing is shown as a single line.

TTML, DFXP and iTunes Timed Text use paragraph timing. Supported times include clock values, frame
counts, ticks, offsets and sequential groups. The preview omits images, layout and styling. It skips
wall-clock and drop-frame timing.

A local media preview can use up to eight matching files beside the audio or video. Each must be 2
MB or smaller. The player reads up to 20,000 cues per file. A matching name such as `Film.srt` comes
before a language variant such as `Film.en.srt`. Hidden files and links are excluded.

**Fixed documents.** Viewer follows the page order in an XPS or OpenXPS file. It reads up to 16
documents, 10,000 pages in the index and 4 MB of markup for the page on screen. It draws common
paths, solid colors, linear gradients and up to 24 different local PNG or JPEG files per page,
within a combined 32 MB and 64 million pixels. It uses substitute fonts for Unicode text. Glyph
indices without text, external resources and some brushes and effects are omitted. If no page can be
located, Viewer looks for the saved thumbnail in `docProps`.

**Saved previews.** Each format has its own set of permitted parts.

- Pages, Numbers and Keynote open `QuickLook/Preview.pdf` up to 32 MB for read-only navigation and
  search. If there is no usable PDF header and trailer, Viewer tries the largest available
  `preview.jpg`, `preview-web.jpg`, `preview-micro.jpg` or `QuickLook/Thumbnail.jpg`. The native
  document body and formulas are outside this preview. A package folder opens as one document and
  its footer shows the total size. Viewer reads the same named parts without following links. **Show
  Package Contents** opens the folder.
- Krita shows `mergedimage.png` or `preview.png` with the canvas size from `maindoc.xml`.
- OpenRaster shows `mergedimage.png` or `Thumbnails/thumbnail.png` with the canvas size from
  `stack.xml`.
- Sketch shows `previews/preview.png` with the page count from `meta.json`.

A picture is at most 32 MB and 64 million pixels, and must be the PNG or JPEG its name says. A part
read for a size or count is at most 1 MB. Double-click opens the document in its own app. A `.key`
file holding a private key (PEM or DER) keeps the key preview and never offers **Show as Hex**, and
double-click opens it in Viewer: Viewer reads its first bytes and sends only a confirmed Keynote ZIP
archive to Keynote (which keeps **Show as Hex**).

## Certificates, keys, shortcuts, torrents and profiles

Viewer's desktop service reads these files in its preview worker. Double-click shows the preview:
the file's own app would import a certificate or profile, follow a link or start a download.

**Certificates and keys.** Up to 4 MB and 256 blocks are read, with the system's certificate and key
readers. Each certificate shows its subject, issuer, serial number, validity, key type and size,
alternative names, extended key usage, SHA-256 and SHA-1 fingerprints, and whether it is a
certificate authority. **Expired** or **Not yet valid** says when today falls outside its validity.
When one certificate in the file issued another and its key verifies the signature, the chain shows
from the first certificate to its root.

- A private key in PEM, DER, OpenSSH or OpenPGP form shows its type and size, and whether a
  passphrase protects it. Its bytes never reach the preview or search, and a file holding one offers
  neither **Source** nor **Show as Hex**.
- An OpenPGP public key shows its user IDs, keys, creation and expiry dates and fingerprints; a
  signature shows its signer, and an encrypted message the keys it is for.
- A block Viewer does not read, such as a certificate request, shows as text.
- A `.key`, `.pub` or `.asc` file without PEM or armor keeps the preview it had: an OpenSSH public
  key shows as text, and a Publisher `.pub` file as its layout.
- OpenSSH's private key files without an extension, such as `id_ed25519`, are read the same way.

**Internet shortcuts.** Viewer reads a Windows `.url` file's `URL` entry, or `BASEURL` without one,
and a `.webloc` property list's `URL`, up to 64 KB. **Open in Browser** or **Open in Mail App**
hands the address to the app macOS opens it with. The desktop service accepts only `http`, `https`
and `mailto` addresses without a user name or password. A host in another script shows as the
browser addresses it, beginning `xn--`. A `.webloc` that keeps its address in a resource fork says
so.

**Torrents.** Up to 16 MB, 32 levels of nesting and 1,000,000 values are read. The list holds the
first 100,000 files, without padding files. The info-hash is SHA-1 of the info dictionary, and a
version 2 torrent also shows its SHA-256.

**Provisioning profiles.** The property list is found inside the signed envelope of a file of at
most 4 MB: it must start in the first 64 KB and be at most 2 MB. Up to 100 developer certificates
are read. The signature is not checked, and the preview says so.

## Files whose name does not say

When no preview reads a file, Viewer reads its first 4 KiB and names the format from a table of
signatures: databases, archives and compressed files, documents, images, audio and video, fonts,
executables and libraries, and installer packages. For a Word, Excel or PowerPoint 97 to 2003 file
it also reads the directory that names the file's streams. Text is shown as text and is never named
this way.

Below what the bytes say, the preview shows them in a hex view: offset, hexadecimal and printable
characters, 16 bytes to a row. A Mach-O file names its CPU type, and a universal binary each slice;
a PE file its machine, format, subsystem and .NET runtime; an ELF file its class, byte order and
machine. WebAssembly modules and Java class files name their version. The view reads 64 KiB pages as
the rows on screen need them and keeps 16, so a file of any size opens without being read whole.
**Show as Hex** in a preview's **…** or in **⌘K** shows any other file this way, except one that
holds a private key.

These formats show in place with **Show as**, whatever the file is called: SQLite; ZIP, JAR, APK,
tar and compressed tar archives; PDF and DjVu; PNG, JPEG, GIF, WebP, BMP, ICO, AVIF, HEIC, TIFF,
PSD, JPEG XL, JPEG 2000, ICNS and OpenEXR images, HDF5 and recognized MAT files, MP4, MOV, WebM,
M4A, MP3, AAC, FLAC, Ogg, Opus and WAV, TrueType, OpenType, WOFF and WOFF2 fonts; binary property
lists.

- Images show as a rendered still of at most 4096 pixels on the long side, so an animated GIF or
  WebP shows its first frame.
- A PDF shown this way, or opened inside an archive, hides **Print PDF…** until it is a `.pdf` file
  on disk. An unrecognized file opened inside an archive also hides **Quick Look in macOS**, **Open
  in Default App** and **Ask**.
- A gzip file shows as an archive only when its name says `.tar`.

EPUB books, saved web pages, Word, Excel and PowerPoint (docx, xlsx, pptx, and their macro and
template files); Word, Excel and PowerPoint 97 to 2003 (doc, xls, ppt); OpenDocument (odt, ods, odp,
odg); Krita and OpenRaster images and XPS documents (kra, ora, xps); camera raw photos from Canon
(CR2, CR3), Fujifilm (RAF), Olympus and OM System (ORF) and Panasonic (RW2); and the video and audio
Viewer plays through a copy (MKV, MKA, AVI, FLV, WMV, WMA, ASF, MPG, VOB, 3GP, 3G2, AIFF, CAF) also
show with **Show as**. Viewer's desktop service reads the file's own first bytes again, with a 97 to
2003 file's directory, before it reads the file as that format. When they disagree it says "The
contents of this file do not match", and when the file changes afterwards it asks you to reopen the
preview.

- A macro or template Office file shows its layout; its Reading view needs the file's own extension.
- A DNG, NEF or ARW photo is also a TIFF image and shows as one. Rename it to its own extension for
  the camera preview and **Render RAW**.
- Ogg video is named but not shown. The message names the extension that makes it preview.
- A torrent is named, and shows with **Show as**, when its first 4 KiB hold piece hashes. One whose
  first 4 KiB are names alone shows as text.

**Ask** sends the prompt model the file's name, its size and its first 64 bytes, as hexadecimal and
as printable characters, with the name of any signature Viewer matched. It needs the excerpts
permission. The answer is a proposal: what the file is, its usual extension and up to four apps that
open it.

## Current text, code and configuration previews

The following extensions are recognized by the registry and shared language catalog. Syntax
highlighting depends on the language; entries such as `.env` and `.gitignore` also have text
coverage without a dedicated document/data renderer. Text written as UTF-16 with a byte-order mark,
as Windows tools and macOS `.strings` files often are, reads as text. A text preview can offer
editing in a workspace plane; Quick Preview remains a reading surface.

| Family                       | Extensions                                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| Plain text/logs              | `.txt`, `.text`, `.log`, `.org`                                                                       |
| JavaScript/JSX               | `.js`, `.mjs`, `.cjs`, `.jsx`                                                                         |
| TypeScript/TSX               | `.ts`, `.mts`, `.cts`, `.tsx`                                                                         |
| JSON and related text        | `.json`, `.jsonc`, `.json5`, `.jsonl`, `.webmanifest`, `.geojson`, `.topojson`                        |
| HTML/component source        | `.html`, `.htm`, `.xhtml`, `.vue`, `.svelte`                                                          |
| XML                          | `.xml`, `.svg`, `.plist`, `.xsl`, `.xsd`, `.gpx`, `.kml`                                              |
| Stylesheets                  | `.css`, `.scss`, `.less`                                                                              |
| Markdown and other markup    | `.md`, `.markdown`, `.mdx`, `.qmd`, `.rmd`, `.rst`, `.adoc`, `.asciidoc`                              |
| LaTeX                        | `.tex`, `.sty`, `.cls`, `.ltx`, `.latex`                                                              |
| Python                       | `.py`, `.pyw`, `.pyi`                                                                                 |
| Shell and Windows scripts    | `.sh`, `.bash`, `.zsh`, `.ksh`, `.ps1`, `.psm1`, `.psd1`, `.bat`, `.cmd`                              |
| C/C++/Objective-C            | `.c`, `.h`, `.cpp`, `.cc`, `.cxx`, `.hpp`, `.hh`, `.hxx`, `.m`, `.mm`                                 |
| C#/F#/Visual Basic           | `.cs`, `.csx`, `.fs`, `.fsi`, `.fsx`, `.vb`                                                           |
| Go/Rust/Zig                  | `.go`, `.rs`, `.zig`                                                                                  |
| Java, Kotlin, Scala, Groovy  | `.java`, `.kt`, `.kts`, `.scala`, `.sc`, `.groovy`, `.gradle`                                         |
| Swift/Dart                   | `.swift`, `.dart`                                                                                     |
| Ruby                         | `.rb`, `.rake`, `.gemspec`                                                                            |
| PHP                          | `.php`, `.phtml`                                                                                      |
| Functional languages         | `.hs`, `.lhs`, `.ml`, `.mli`, `.ex`, `.exs`, `.erl`, `.hrl`, `.clj`, `.cljs`, `.cljc`, `.edn`, `.elm` |
| Julia/R/Lua/Perl             | `.jl`, `.r`, `.lua`, `.pl`, `.pm`                                                                     |
| SQL/GraphQL/Protocol Buffers | `.sql`, `.graphql`, `.gql`, `.proto`                                                                  |
| Solidity/Assembly            | `.sol`, `.asm`, `.nasm`                                                                               |
| YAML/TOML/INI/properties     | `.yaml`, `.yml`, `.toml`, `.ini`, `.cfg`, `.conf`, `.properties`                                      |
| Build/configuration text     | `.dockerfile`, `.mk`, `.mak`, `.cmake`, `.nix`, `.tf`, `.tfvars`, `.hcl`, `.env`, `.gitignore`        |
| Diffs                        | `.diff`, `.patch`                                                                                     |
| Other explicit text formats  | `.csv`, `.tsv`                                                                                        |

Recognized conventional filenames include:

- `README`, `LICENSE`, `Dockerfile`, `Containerfile`, `Makefile`, `GNUmakefile`, `makefile`,
  `Gemfile`, `Rakefile`, `CMakeLists.txt`, `Jenkinsfile` and `nginx.conf`.
- `.env` and `.env.*`, `.gitignore`, `.gitconfig` and `.editorconfig`.
- `.bashrc`, `.bash_profile`, `.zshrc`, `.zprofile`, `.zshenv` and `.profile`.

Vue/Svelte files are source previews, not running components. JSON, JSONC, JSON5, YAML, YML, XML,
property lists and map data offer a shared searchable tree with Expand All, Collapse All, copy
path/value and retained expansion state. Alias references remain explicit; bounded parsing prevents
recursive expansion. Invalid or oversized structures retain Source with a visible explanation, and
truncated structured files hide the **Tree** / **Source** switch. Read-only preview commands are
disabled while editing text. JSON Lines has a records view and source. Other readable files may use
the bounded generic text fallback.

XML Tree preserves qualified element/attribute names, repeated children and mixed text order. UTF-8
and BOM-marked UTF-16 sources are supported. DTDs, custom entity declarations and external
resolution are rejected; source remains available. Tree inspection is bounded to 1 million decoded
characters and 50,000 nodes. It does not render domain-specific documents such as invoices.

Reading text uses its own preview settings: **Text size** (`settings.previews.textFontSize`, 8 to
32, default 16), **Text line height** (`settings.previews.textLineHeight`, 12 to 64, default 20) and
**Wrap preview text**, with local zoom and reset controls. They do not change editor settings. CSS
selectors and property names use theme syntax roles.

**Related:** [Read and inspect files](../guides/previews.md) · [Office documents](office.md) ·
[PDF tools](pdf.md) · [Media](media.md) · [Models and drawings](models.md) ·
[Platform status](platforms.md) · [Proposed format expansion](../research/formats.md)

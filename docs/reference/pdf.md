# PDF tools

This page lists what **PDF Tools…**, **Fill and Sign** and **Optimize…** do to PDFs, their controls
and their limits.

Select up to 16 PDFs and choose **PDF Tools…** in **⌘K**, or in the **…** of a PDF preview. The page
list is the output plan; the preview shows the selected source page.

## Assemble pages

| Task    | Control                                                                                                    |
| ------- | ---------------------------------------------------------------------------------------------------------- |
| Extract | Choose the **Source PDF**, type a range in **Pages to include**, such as `1-3, 8, 5`, then **Apply Range** |
| Merge   | Select several PDFs, or use **Add PDFs…**, then arrange their pages                                        |
| Reorder | Drag a page, press **⌥↑** or **⌥↓** on its row, or choose **Move page up** or **Move page down**           |
| Rotate  | Select a page, then **Rotate page clockwise** (90° each press)                                             |
| Include | Tick each page, or use **Include All** and **Exclude All**                                                 |
| Split   | Tick **Save each included page separately**, then **Split Pages**                                          |

- A range keeps the order you type; `5-1` runs backwards. A page named twice is included once.
- **Save PDF** writes one file under the name and folder you choose. **Split Pages** writes
  `Name 001.pdf`, `Name 002.pdf` and so on.
- Page text, vectors and page geometry are kept. A new document does not keep document bookmarks,
  interactive forms or accessibility tags.
- Signed and encrypted PDFs are refused; use an unsigned, unlocked copy.
- **Cancel Export** stops further work; outputs already completed stay.

| Limit               | Value                |
| ------------------- | -------------------- |
| Source PDFs         | 16                   |
| Pages per output    | 1,000                |
| Pages in all inputs | 1,000                |
| One source          | 256 MB               |
| All sources         | 512 MB               |
| Split run           | 100 output files     |
| Time                | 3 minutes per output |

## Fill and Sign

**Fill and Sign** is in the header of a PDF's own plane, for a file on this Mac. Quick Look does not
have it.

| Tool           | What it does                                                                             |
| -------------- | ---------------------------------------------------------------------------------------- |
| **Select**     | Fills in fields. Moves a text, drawing or signature by dragging or with the arrows       |
| **Text**       | Writes where you click, in any script. **⌘Return**, **Esc** or a click elsewhere ends it |
| **Draw**       | Draws a line, in three colors and three widths                                           |
| **Highlight**  | Marks the words you drag over                                                            |
| **Signature…** | Opens a pad to sign on. The last signature is offered again until you quit               |

- The arrows move the selected mark by 1 pixel, or by 10 with **⇧**. **Delete** removes it.
  Double-click a text to change it.
- **Save Copy** and **⌘S** write `Name filled.pdf` beside the PDF, with Undo in **File Operations**.
  The copy is still a form, so it can be filled in again.
- What you fill in stays in memory. It is not in Viewer's records or backups, and a crash loses it.
  Closing the plane or the window and **Quit** ask first.
- Marks are ordinary PDF annotations, so other apps can move or remove them. They carry no name.
- The signature is a drawing. Viewer does not make certificate signatures.
- Signed and encrypted PDFs are refused before you start, and so are forms that work only in Adobe
  Acrobat (XFA). A form's own scripts, such as sums, do not run.
- Agents cannot fill in, mark or sign a PDF.

| Limit            | Value           |
| ---------------- | --------------- |
| One PDF          | 256 MB          |
| Fields and marks | 5,000 and 2,000 |
| Time             | 3 minutes       |

## Optimize

Choose **Optimize…** for smaller copies. The originals stay as they were; each copy is named
`Name optimized.pdf`. [Media](media.md#optimize) describes the shared window, comparison and size
limits.

| Compression  | Effect on a PDF                                            |
| ------------ | ---------------------------------------------------------- |
| **Lossless** | Compresses the structure and streams; images are unchanged |
| **Balanced** | Also re-encodes eligible images as JPEG at quality 85      |
| **Smaller**  | Also re-encodes eligible images as JPEG at quality 65      |

**Scanned pages** (Balanced and Smaller only) re-encodes compatible 8-bit RGB and grayscale JPEG
images, existing JPEG scans included, at the compression's quality and at most this many pixels on
their longest side: 3,200, 2,400, 1,600, or **Other…**, from 256 to 8,192. Unusual color spaces,
masks and other encodings stay as they are. Text and vectors are kept; pages are never flattened to
pictures.

- A copy is saved only when it is smaller; otherwise the file says **Already as small as it gets**.
- Signed and encrypted PDFs are refused.
- There is no OCR, and no size limit is guaranteed.

| Limit                   | Value             |
| ----------------------- | ----------------- |
| One PDF                 | 256 MB            |
| Scanned images replaced | 500 per PDF       |
| Replacement image data  | 48 MB             |
| Time                    | 3 minutes per PDF |

**PDF for email…** starts with **Smaller**, scan recompression and a 1,600 px maximum edge. Review
those choices before exporting.

## How the output is made

Bundled qpdf assembles pages and writes object updates; macOS draws the text of a filled copy; the
bundled image processor re-encodes images. Each output comes from a checked plan with fixed
arguments, and source versions are checked again before the output is published. Outputs are new
files with Undo, reported in **File Operations**.

**Related:** [Make a quick change](../guides/create.md#rearrange-a-pdf) ·
[Lay out photos and PDFs](../guides/layout.md) · [Media and Optimize](media.md) ·
[Layout output](layout.md) · [File operations](file-operations.md)

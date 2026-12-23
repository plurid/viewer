# QR codes and barcodes: extract, parse and generate

Proposals for reading, understanding and creating QR codes and common 1D/2D barcodes inside Viewer,
without sending files or links to a website. Three parts are built and described in the
[codes reference](../reference/codes.md): **Show Codes** in an image preview, with the payload
parser, **Read Codes…** over images, PDFs or a folder as a table, and **New QR Code…** for text,
links and Wi-Fi cards, checked by a read-back before saving.
[What is built and what remains](#what-is-built-and-what-remains) lists the rest. The decision
behind both is [ADR 0034](../adr/0034-codes-are-for-a-person-and-read-back-before-saving.md).

## Why

- QR codes and barcodes already sit inside files people open in Viewer: screenshots of tickets and
  two-factor setup screens, PDF invoices, shipping labels, Wi-Fi cards, photos of part bins and book
  covers.
- macOS Live Text in Preview and Quick Look can open a single web link when hovered, and Shortcuts
  has a basic raster QR action. Finder has no command to list every code across an image, a
  multi-page PDF or a folder of scans, does not unpack structured payloads such as Wi-Fi
  credentials, vCards, calendar events or European payment slips into inspectable fields, and makes
  no clean vector QR code beside a file.
- Web QR generators and online decoders often upload private documents, log scanned payloads or wrap
  plain links in paid tracking redirects that stop working later. Viewer can do all three jobs
  offline on the Mac.

## Where Viewer stands

Several pieces already exist in the codebase and should be reused instead of duplicated:

- [tools/ocr.swift](../../packages/viewer-electron/app/tools/ocr.swift) (`assets/viewer-ocr`)
  already links macOS `Vision` and `PDFKit` for bounded PDF text recognition, accepting bytes on
  standard input in the Store sandbox so the helper needs no path grant. It does not run
  `VNDetectBarcodesRequest` yet.
- [domain/previews/data/cards.ts](../../packages/viewer-electron/app/src/domain/previews/data/cards.ts)
  (`readCards`) already parses vCard (2.1, 3.0 and 4.0) and iCalendar (`VEVENT` and `VTODO`) text.
- [domain/previews/data/shortcuts.ts](../../packages/viewer-electron/app/src/domain/previews/data/shortcuts.ts)
  (`shortcutFacts`, `linkAddress`) already checks addresses before handing them to external apps:
  only `http:`, `https:` and `mailto:` may open, and addresses holding a user name or password are
  refused.
- **Lay Out…** ([layout reference](../reference/layout.md)) already places images and sharp vector
  PDFs onto cards, step-and-repeat label sheets and multi-up pages, and **File Operations** owns
  staged writes, collision-safe naming and Undo to the Trash.

Keep the three responsibilities distinct: **extract** locates and decodes symbols from pixels or
pages, **parse** turns decoded text or bytes into typed fields and safe actions, and **generate**
builds verified vector or raster codes as new files.

## Extract codes from files and previews

### What a person sees

1. In an image preview or PDF preview, **Show Codes** (`toggle-codes`, or **Read Codes** in **⌘K**
   and the preview's actions menu) outlines each detected code on the image or current page with a
   numbered badge (`1`, `2` and so on) and opens an inspection list beside it.
2. In a video preview, **Read Codes in Current Frame** inspects the paused frame without scanning
   the whole recording.
3. On selected images, PDFs or folders, **Read Codes…** (`read-codes`) scans the selection as a
   bounded job with progress and **Cancel**, then opens a table of every code found: source file,
   page number, symbology, parsed kind, summary and actions (**Copy**, **Save…**, **Export
   CSV/JSON…** or **Open Source at Code**).
4. Once [live camera inputs](media-inputs.md) exist, **Scan Code from Camera…** reads a paper label
   or phone screen, freezes on the first valid match and closes the camera session as soon as the
   code is accepted or dismissed.

### Symbologies and decoder boundary

On macOS 14 and later, `Vision` (`VNDetectBarcodesRequest`) decodes both 2D and 1D symbols locally
with no third-party native dependency:

- **2D codes:** QR, Micro QR, Aztec, Data Matrix, PDF417 and Micro PDF417.
- **1D barcodes:** EAN-13, EAN-8, UPC-E, Code 128, Code 39, Code 93, ITF-14, Codabar and GS1
  DataBar.

Run extraction in a disposable helper mode (extending `viewer-ocr` or a dedicated `viewer-barcodes`
binary) under the same rules as
[tools/image-preview.swift](../../packages/viewer-electron/app/tools/image-preview.swift) and
`viewer-ocr`:

- Pass authorized bytes over a file descriptor or standard input, never a raw pathname, with CPU and
  memory limits (`RLIMIT_CPU`, at most 256 MB and 100 megapixels per image, and a bounded page range
  per PDF).
- Return normalized bounding quads, symbology, error-correction level where exposed, raw payload
  bytes (Base64) and Vision's decoded string when valid UTF-8. Some QR codes store ISO-8859-1,
  Shift-JIS or binary byte segments; keeping raw bytes prevents silent corruption.
- Order multiple codes on one page deterministically (top to bottom, then left to right) so badge
  numbers stay stable across reopens.
- Never guess when Reed-Solomon or a check digit fails. A cropped or blurry symbol that does not
  decode reports nothing or a plain failure on single-file inspection, never invented characters.
- For Windows and Linux qualification later, keep the desktop extraction contract runtime-agnostic
  so a sandboxed WASM decoder in `preview-worker.ts` can satisfy the same schema.

## Parse payloads without executing them

Decoding a symbol yields untrusted text or bytes. A pure parser in `domain/barcodes/` should turn
known formats into inspectable fields and explicit person-initiated actions, without making network
requests or opening external apps on sight.

| Payload kind          | Recognized form                          | Fields shown in Viewer                                                                 | Person-initiated actions                                                                                   |
| --------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Web or email link     | `https://`, `http://`, `mailto:`         | Scheme, host (Unicode and Punycode `xn--` when different), path and query table        | **Copy Address**, **Open in Browser** / **Open in Mail App** (`linkAddress`), **Browser Plane**, `.webloc` |
| Phone, SMS or map URI | `tel:`, `sms:`, `smsto:`, `geo:`         | Number, message body or latitude/longitude                                             | **Copy**, **Save Text…**; external `tel:`/`sms:` schemes stay refused by default under `linkAddress`       |
| Custom app URI        | Any other `<scheme>:`                    | Scheme and raw target, labeled as an app-specific link                                 | **Copy Raw Link** only; Viewer never launches arbitrary URL schemes                                        |
| Wi-Fi network         | `WIFI:T:WPA;S:…;P:…;H:…;;`               | Network name (SSID), security (`WPA`, `WEP`, `nopass`), hidden flag, masked password   | **Show Password**, **Copy Network Name**, **Copy Password**; never joins or alters macOS Wi-Fi silently    |
| Contact card          | `BEGIN:VCARD` or `MECARD:…`              | Name, organization, phones, emails and addresses via `readCards` plus a `MECARD` map   | **Save `.vcf` Copy…** beside the source (with Undo), **Copy Fields**                                       |
| Calendar event        | `BEGIN:VCALENDAR` or bare `BEGIN:VEVENT` | Summary, start/end time, time zone, location and notes via `readCards`                 | **Save `.ics` Copy…** beside the source (with Undo), **Copy Fields**                                       |
| Two-factor setup      | `otpauth://totp/…`, `otpauth://hotp/…`   | Issuer, account, algorithm, digits and period; `secret` masked as **Sensitive secret** | **Show Secret**, **Copy Secret** (person only; redacted for agents and diagnostic reports)                 |
| Payment slip          | EU EPC (`BCD\n002…`), Swiss QR (`SPC`)   | Beneficiary, IBAN, BIC, currency, amount and reference                                 | **Copy IBAN**, **Copy Reference**, **Export JSON/CSV…**; labeled as parsed text, not bank verification     |
| Product or logistics  | EAN-13, ISBN-13, UPC, GS1 AIs `(01)…`    | Prefix/ISBN check-digit check, GTIN, batch `(10)`, expiry `(17)` and serial `(21)`     | **Copy Code**, **Export Table…** across a batch; no automatic online product lookup                        |
| Plain text or bytes   | UTF-8 text, JSON or raw bytes            | Character and byte counts, encoding, structured tree for JSON, or hex preview          | **Copy Text**, **Open in Scratch Plane**, **Save Copy…**                                                   |

Important boundaries:

- **Never unshorten links in the background.** Fetching a shortened URL to preview its destination
  notifies the remote server that the code was scanned and can trigger one-time action links.
- **Show Punycode mismatches.** If a URL host uses mixed scripts or `xn--` labels, show both forms
  plainly before **Open in Browser**.
- **Treat secrets like private keys.** `otpauth://` shared secrets and `WIFI:` passwords stay masked
  until the person clicks **Show**, never enter logs or **Help → Copy Report…**, and are replaced
  with a redaction marker if an agent reader (`read_codes`) inspects the file, matching how
  `readArchiveEntryText` refuses private keys.

## Generate QR codes and barcodes

### Everyday creation

1. Choose **New QR Code…** (`new-qr-code`) in **⌘K** or **File → New**, or right-click a `.webloc`,
   `.url`, `.vcf` or `.ics` file and choose **Create QR Code…** (prefilled from that file's checked
   contents; **Create QR Code Copy** writes the default SVG beside it in one step).
2. Pick what to encode:
   - **Link or text** (live byte count and QR version/capacity indicator, up to Version 40: 2,953
     binary bytes at Low error correction).
   - **Wi-Fi card** (SSID, security, password and hidden network, with `;`, `\`, `,` and `:` escaped
     per the `WIFI:` specification).
   - **Contact (vCard)** or **Calendar event (iCalendar)**, serialized cleanly as UTF-8 RFC 6350 or
     RFC 5545 text.
   - **Email, phone or coordinates** (`mailto:`, `tel:`, `geo:`).
   - **1D / 2D label barcode** (Code 128, EAN-13 with computed check digit, Data Matrix, Aztec or
     PDF417) for workshop bins, parts and books.
3. Choose the output format and options (sensible defaults first, **Appearance and error
   correction** in a disclosure):

   | Option               | Values                                                                                             |
   | -------------------- | -------------------------------------------------------------------------------------------------- |
   | **Format**           | **SVG** (crisp single-path vector, default), **PDF** (vector rectangles) or **PNG** (exact pixels) |
   | **Error correction** | **Low (7%)**, **Medium (15%, default)**, **Quartile (25%)** or **High (30%)**                      |
   | **Quiet zone**       | **4 modules** by default (2 for Micro QR / Aztec where specified); warns if reduced                |
   | **Size**             | Physical width in mm for PDF/SVG, or integer pixels-per-module (4 to 64 px) for PNG                |
   | **Colors**           | Dark foreground on light background (`#000000` on `#ffffff` by default), with contrast check       |
   | **Caption**          | Optional human-readable label below the quiet zone (never drawn across data modules without check) |

4. Save as a new file in the destination folder through **File Operations**, never overwriting an
   existing file, with Undo to the Trash.

### Verify every generated code before saving

Custom colors, inverted palettes, small quiet zones or center badges often produce QR codes that
look fine on screen and fail on a phone camera. Before **Save** writes the file (and live in the
dialog preview when options change), Viewer runs its own **extractor** on a rendered raster of the
candidate:

- Confirm that the rendered image decodes back to the **exact** input bytes and expected symbology.
- Flag low contrast, light-on-dark inversion (which many hardware scanners reject) or reduced quiet
  zones in plain words.
- If the rendered candidate fails round-trip decoding, disable **Save** (or explain the exact option
  that broke scanning) so Viewer never writes an unreadable code.

### Batch generation and label sheets

- **Generate Codes from Table…** on a selected `.csv` or `.tsv` file maps one column (or template of
  columns) to the payload, one column to the output filename and an optional column to the printed
  caption. Each row is validated before running; invalid EAN-13 lengths or oversized rows are listed
  individually without hiding valid rows, following the
  [batch workbench](actions.md#batch-workbench) rules.
- **Open in Lay Out…** sends generated vector PDFs or SVGs straight into **Lay Out…**
  (step-and-repeat or N-up grid) so a person can print a sheet of asset tags, event badges, Wi-Fi
  tent cards or laser-job part travelers with sharp vector edges and cut marks.

### Implementation ownership

- Build QR and Code 128 matrix generation as pure deterministic TypeScript in `domain/barcodes/` so
  SVG and vector PDF output need no native process, carry zero network risk and produce identical
  matrices across platforms. `CoreImage` (`CIQRCodeGenerator`, `CIAztecCodeGenerator`,
  `CIPDF417BarcodeGenerator`, `CICode128BarcodeGenerator`) or a small encoder library can cover
  Aztec, PDF417 and Data Matrix where needed, still verified by the round-trip check.
- Route single and batch file creation through `desktop/transforms/` and `desktop/operations/` so
  every saved code gets staged publication, conflict handling, a receipt in **File Operations** and
  guarded Undo.
- Agents may propose **Create QR Code…** through reviewed file operations and may call a read-only
  `read_codes` inspection tool on permitted folders (with `otpauth://` and `WIFI:` secrets
  redacted).

## What is built and what remains

Built, on macOS:

- `domain/barcodes/`: the payload parser (`readCodeContent`), a QR encoder for versions 1 to 40 in
  numeric, alphanumeric and byte mode (`encodeQR`), and SVG, PDF and PNG drawing. The encoder's
  modules equal those of Project Nayuki's `qrcodegen` 1.8.0 for 24 reference cases, mask choice
  included, and every version and level reads back through a reader written for the tests from the
  standard's tables.
- `tools/barcodes.swift` (`viewer-barcodes`): `VNDetectBarcodesRequest` on PNG bytes from standard
  input, with CPU, size and reply limits. `desktop/barcodes/` owns its use.
- **Show Codes** in the image preview and **New QR Code…**, as the reference describes.
- **Read Codes…** over selected images and PDFs or one folder: a table with **Save as CSV**. PDF
  pages are drawn by PDF.js in the window, as the fabrication check draws them, so the helper still
  reads PNG bytes only. Secrets are left out of the table, the copies and the CSV.

Measured with the helper on macOS 15.1:

- Vision returned the exact text, version, error correction level and corners of generated QR codes
  of every third version from 1 to 40, at a module size of 3 to 6 pixels.
- `payloadStringValue` is set for UTF-8, Latin-1, digit and alphanumeric content and absent for
  binary content. `payloadData` is the QR code's data codewords, mode and count bits included, so
  content bytes are read from them by version.
- An EAN-13 barcode and a QR code on one sheet were both found, each with its own corners.

Not built:

- **Show Codes** in a PDF preview, and codes in a video frame or one frame of a multipage picture.
- For **Read Codes…**: the folders inside a folder, a JSON export and parsed fields as columns.
- **Scan Code from Camera…**, which waits for [camera inputs](media-inputs.md).
- Making contacts, events, 1D barcodes, Aztec, Data Matrix and PDF417 codes; colors and captions;
  **Create QR Code…** from a `.webloc`, `.vcf` or `.ics` file.
- **Generate Codes from Table…** and the **Lay Out…** handoff.
- Saving a read contact or event as a `.vcf` or `.ics` copy, and exporting read fields.
- An agent reader: no agent route reads or makes a code today.
- A run in the Mac App Store sandbox, and on macOS 26 and 27.

## Questions to settle

- Whether `read_codes` belongs inside the existing `inspect` workflow step (`codes: true` beside
  `ocr: true`) or as its own typed extraction step once
  [typed workflow results](actions.md#typed-results-and-connections) land.
- Which cross-platform decoder (`zxing-wasm` vs a narrower pure-JS QR reader) is worth its bundle
  size and license once Windows and Linux qualification begins; on macOS, `Vision` already ships in
  the OS.
- How dense PDF sheets (for example, a 100-label shipping manifest with 200 barcodes on one page)
  behave at `2048 × 2048` vs `4096 × 4096` page rasterization in Vision, and what per-page cap keeps
  memory bounded.

## Qualification cases

Keep a reproducible local fixture folder (generated in `tools/playground`, with zero real personal
credentials):

- Single QR codes for each parsed payload kind: HTTPS URL, Punycode IDN URL, `WIFI:` with `;` and
  `:` in the password, vCard 3.0 and 4.0 with non-ASCII names, `VEVENT` with `TZID`, synthetic
  `otpauth://totp/…` secret (verifying redaction in agent output), EU EPC payment QR and binary
  bytes.
- Multi-code pages: a photo holding three QR codes at an angle, a two-page PDF invoice with both a
  payment QR and a Code 128 tracking barcode, and an EAN-13 book barcode.
- Failure and edge cases: a truncated QR missing one finder pattern, an inverted white-on-black
  code, a low-contrast pastel candidate that the generator's round-trip check must catch, and a
  4,000-byte input that exceeds QR capacity and reports the byte limit cleanly.

## Order and size

1. **Pure payload parser and verified SVG/PDF/PNG QR generator (`New QR Code…`):** two to three
   days.
2. **Vision extractor (`Read Codes` overlay in image/PDF previews and `Read Codes…` batch table):**
   two to three days, reusing the `viewer-ocr` helper pattern.
3. **Table-to-codes batch action and `Lay Out…` label-sheet handoff:** two days.
4. **Camera scan (`Scan Code from Camera…`):** one day after [camera input](media-inputs.md) lands.

**Related:** [Product priorities](roadmap.md) · [Audio and video inputs](media-inputs.md) ·
[Format coverage](formats.md) · [File workflows](actions.md) ·
[Layout output](../reference/layout.md)

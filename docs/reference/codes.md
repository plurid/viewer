# QR codes and barcodes

Viewer reads the QR codes and barcodes in a picture and makes QR code files, on the Mac, without
sending anything to a website. Both are for a person: no agent reads or makes a code. What is
planned beyond this page is in [research](../research/qr-codes.md).

## Read the codes in a picture

**Show Codes** (`preview.image-codes`) is in **⌘K** and in an image preview's toolbar, on macOS. It
reads the picture once, outlines each code with a number at its first corner, and lists the codes
beside the picture under the same numbers. **Hide Codes** closes the list and cancels a read still
running. Nothing is read until the command runs.

| Limit                | Value                                                                              |
| -------------------- | ---------------------------------------------------------------------------------- |
| What is read         | The whole picture, as the preview shows it; not one frame, layer or page of it     |
| Picture size         | At most 4096 pixels on its longer side; a larger picture is read as a smaller copy |
| Codes listed         | 64; a note says when the picture holds more                                        |
| Time                 | 20 seconds, then the read ends with a message                                      |
| Order of the numbers | Top to bottom, then left to right                                                  |

macOS Vision does the reading in a helper process that gets the picture's bytes and nothing else. It
reads QR, Micro QR, Aztec, Data Matrix and PDF417 codes, and the EAN, UPC-E, Code 39, Code 93, Code
128, ITF-14, Codabar and GS1 DataBar barcodes. A code that does not decode is not listed: Viewer
never guesses characters. Small codes in a very large picture can be missed in the smaller copy;
crop the picture first.

### What the list shows

Each entry has the kind of content, the kind of code, one line that names it, and its fields.

| Kind                 | Read from                                            | Shown                                                                     |
| -------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------- |
| **Web link**         | `http://`, `https://`                                | Address, host, path and query; a host in other letters also as it is sent |
| **Email address**    | `mailto:`                                            | Recipient, subject and message                                            |
| **Phone number**     | `tel:`                                               | The number                                                                |
| **Text message**     | `sms:`, `smsto:`                                     | Number and message                                                        |
| **Place**            | `geo:`                                               | Latitude, longitude and, where given, altitude and label                  |
| **App link**         | Any other `scheme:`                                  | The scheme and the link                                                   |
| **Wi-Fi network**    | `WIFI:T:…;S:…;P:…;;`                                 | Network name, security, whether it is hidden, the password masked         |
| **Contact**          | `BEGIN:VCARD`, `MECARD:`                             | Name, organization, phones, emails and addresses                          |
| **Calendar event**   | `BEGIN:VCALENDAR`, `BEGIN:VEVENT`                    | Summary, start, end, location, notes and how it repeats                   |
| **Two-factor setup** | `otpauth://totp/`, `otpauth://hotp/`                 | Issuer, account, algorithm, digits and period, the secret masked          |
| **Payment slip**     | European `BCD` and Swiss `SPC` payment codes         | Beneficiary, IBAN, BIC, amount and reference                              |
| **Product code**     | EAN-13, EAN-8, UPC-E, ISBN, GS1 `(01)…` element text | The number, its kind, and batch, expiry and serial where given            |
| **Text**             | Anything else                                        | The text and its length; bytes that are not text as hexadecimal           |

- A password or shared secret shows as dots until **Show**. **Copy** on the entry copies its fields
  without the secret. The secret has a **Copy** of its own.
- **Open in Browser** and **Open in Mail App** are offered for web and email addresses only, and
  open nothing until pressed. An address that holds a user name or password is shown and not opened.
  Phone numbers, text messages, places and app links are never opened.
- Viewer fetches nothing to read a code: a shortened link is not followed to see where it leads.
- Notes under an entry say what to check first: a host that mixes alphabets, a check digit or IBAN
  that does not add up, a Wi-Fi network with no password or with WEP, and that a payment slip's
  fields are read from the code and confirmed by no bank.
- Text longer than 8,192 characters is shown as text and not read for fields.

## Make a QR code

**New QR Code…** (`new-qr-code`) is in **⌘K** and under **Folder** on a right-click, where a folder
is shown, on macOS. The file is written into that folder.

| Field                | Values                                                                                              |
| -------------------- | --------------------------------------------------------------------------------------------------- |
| What the code holds  | **Text or link**, or **Wi-Fi network**: name, security, password and **Hidden network**             |
| **Name**             | `QR code.svg` at first; the extension follows the format                                            |
| **Format**           | **SVG** (at first), **PDF** or **PNG**                                                              |
| **Width**            | For SVG and PDF: 10 to 500 mm, 40 at first, the light margin included                               |
| **Pixels a module**  | For PNG: 4 to 64, 16 at first; the picture is at most 4096 pixels on a side                         |
| **Error correction** | **Low**, **Medium** (at first), **Quartile** or **High**: reads with 7, 15, 25 or 30% of it damaged |

The dialog draws the code as it will be saved while you type, and says its size in modules and how
much of it the content takes. What is typed in one field stays when another changes.

- The code is black on white with a light margin of four modules on every side, which scanners need.
  SVG and PDF are vector drawings, sharp at any size; the PNG is exact pixels.
- Text is stored as UTF-8. Digits alone, and capital letters with digits, spaces and `$%*+-./:`,
  pack more tightly. The smallest code that holds the content is used, up to 177 × 177 modules.
- A Wi-Fi card is the text phones read to join a network, `WIFI:T:WPA;S:name;P:password;;`. A **WPA
  or WPA2** password has 8 to 63 characters.

| Most a code holds, by error correction | Low   | Medium | Quartile | High  |
| -------------------------------------- | ----- | ------ | -------- | ----- |
| Digits                                 | 7,089 | 5,596  | 3,993    | 3,057 |
| Capital letters and digits             | 4,296 | 3,391  | 2,420    | 1,852 |
| Bytes of any text                      | 2,953 | 2,331  | 1,663    | 1,273 |

Content that does not fit says so with the two numbers, and **Create** waits.

### Checked before it is saved

**Create** draws the code and has macOS read the drawing back. The file is written only when that
reading finds one QR code with the same content, byte for byte and as text. Otherwise nothing is
written and the dialog says why, for example "The code was not saved: it did not read back as one QR
code. Try a higher error correction or less content."

The file is an ordinary creation job in **File Operations**. A taken name gets a free one,
`QR code 2.svg`; nothing is replaced. **Undo File Operation** moves the new file to the Trash. There
is no Redo, as for a pasted picture.

**Related:** [File operations](file-operations.md) · [Images and media](media.md) ·
[Features and where to find them](capabilities.md)

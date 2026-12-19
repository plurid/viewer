# Codes are for a person, and a made code is read back before it is saved

Status: accepted. Date: 2026-12-18.

## Context

Viewer reads the QR codes and barcodes in a picture and makes QR code files
([reference](../reference/codes.md)). Three facts shape who may do that and how.

- What a code holds can be a secret: a Wi-Fi password, or the shared secret of a two-factor setup. A
  picture that looks like a pattern is a credential.
- What a code holds is untrusted text. A link in it can carry a name and password, a host in
  look-alike letters or an app's own scheme, and reading a code must not act on any of it.
- A code can look right and not scan. A person finds that out at the printer or at the door, after
  the file has been sent.

## Decision

`Codes` (`src/desktop/barcodes/codes.ts`) owns reading and making. The renderer holds no decoder and
writes no code file.

**Reading.** A window asks for the codes of a picture it already holds a preview of, through
`Resources.documentRead`, so the read has the preview's access check, cancellation and lifetime. The
desktop reads the picture the preview shows, at most 4096 pixels on a side, and hands its bytes on
standard input to `viewer-barcodes`, a short-lived helper around macOS Vision with CPU, size and
reply limits. The reply is checked against a schema. `domain/barcodes/content.ts` turns text into
fields with no network request and no launch; an address opens only when the person asks, through
the existing `openAddress` check, and never when it holds a user name or password.

**Making.** The encoder is Viewer's own TypeScript in `domain/barcodes/qr.ts`, held to another
encoder's modules by fixtures. Before a file is written the desktop draws the code as a picture and
reads it back through the same helper. The file is written only when that reading finds one QR code
whose content bytes and text equal what was asked for. Then File Operations creates the file, under
a free name, with Undo.

**A person only.** `imageCodes` and `createCode` refuse an agent-driven window, and no agent tool
reads or makes a code. A reader for agents, when one is added, returns fields with secrets replaced
(`withoutSecrets`) and goes through this service.

## Consequences

- **New QR Code…** and **Show Codes** are offered on macOS only, where the helper is. Another
  platform needs a decoder behind the same `CodeDetector` port before either is offered there.
- What Viewer can make is bounded by what the reader reads back. That is intended: a code the Mac
  cannot read is not one to print.
- The check proves the modules, as drawn at whole pixels. It does not prove a printer, a paper or a
  screen.
- Making a code costs one helper run, well under a second for the sizes tried.
- While the list is open, the secrets of the codes shown are in that window's memory, as a text
  file's contents are. They are masked on screen until **Show**, left out of **Copy** on the entry,
  and never logged.

## Alternatives considered

- **An npm QR library.** It would add a dependency to audit for what the standard defines in a few
  hundred lines, and it would still need the read-back check.
- **Checking a made code with Viewer's own reader.** A reader written beside the encoder shares its
  mistakes. Vision is independent of it and is the reader of the phones most codes are scanned with.
- **Letting agents read codes now, with secrets replaced.** Deferred until there is a need: the
  redaction exists in the domain, the route does not.

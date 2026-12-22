# A filled PDF is kept in memory until its copy is saved

Status: accepted. Date: 2026-12-22.

## Context

**Fill and Sign** takes a form's answers, marks and a drawn signature. Viewer keeps unsaved text in
recovery files and records each file operation with its whole plan, so that both survive a crash. A
form holds names, addresses and account numbers, and a signature can be copied. Neither belongs in a
file the person did not ask for.

PDF.js can write annotations, but only with letters of the WinAnsi set: "ș" and "ț" get no picture.
PDFKit rewrites the whole document, left form fields outside the form in a trial, and signs marks
with the Mac's user name.

## Decision

1. **What is filled in stays in memory.** The window holds the draft with its undo, and the desktop
   holds it from **Save Copy** on. The operation's record names a draft by a random ID and counts
   its fields and marks. Closing the plane or the window and **Quit** ask about a draft that is not
   saved.
2. **The last signature stays in the window's memory** until Viewer quits. It is not a setting and
   is not exported.
3. **The PDF never changes.** The operations queue writes "<name> filled.pdf" beside it, with Undo
   and the usual source version check.
4. **qpdf adds what changed to the document as it is**, and macOS draws the letters with their fonts
   (`tools/pdf-letters.h`). The copy is still a form. Marks are ordinary PDF annotations without an
   author.
5. **It is a person's.** An agent can neither fill in a PDF nor propose a filled copy.
6. A signed PDF is refused before anything is typed, because a changed copy would break its
   signature. An encrypted PDF is refused too. A signature field that nobody has signed is no
   signature.

## Consequences

- A crash loses a form that was not saved.
- After Viewer restarts, a filled copy has no Redo: its answers are gone.
- Certificate signatures are not made. The drawn one is a picture.
- `tests/pdf-fill.test.ts` checks the copies with qpdf and PDF.js, and
  `tests/pdf-fill-preview.test.tsx` checks the page.

## Alternatives considered

- **Recovery files, as text has.** They would keep the answers on disk after the person had moved
  on.
- **PDF.js or PDFKit for the whole copy.** Each loses something a person would notice only later:
  the letters, the form, or their privacy.

# Help reads the pages that ship in the build

Status: accepted. Date: 2026-12-20.

## Context

**Help → Getting Started** and **Help → Keyboard Shortcuts** opened pages on GitHub, so the first
question a person asks needed a network and a browser. The pages are Markdown in `docs/guides` and
`docs/reference`, written once for the web copy.

## Decision

The guides and the reference are part of the renderer build. `src/renderer/help/pages.ts` takes
their text, and the PNG and JPEG pictures of `docs/media`, from the documentation folder as the
build is made. There is no second copy of a page and no download.

A Help plane (`help`, one per workspace) shows a page with the Markdown renderer Viewer already uses
for a person's own documents. `domain/help/pages.ts` decides what a link does:

- a page that ships opens in the same plane, and a heading scrolls into view;
- any other file of the source, and a page this copy does not hold, opens on the web at the
  installed release;
- an `http`, `https` or `mailto` address opens through the existing `openAddress` check;
- a link in any other scheme stays text.

Headings carry the names the web copy gives them, as `data-anchor`, so a link written for the web
lands on the same heading here. A page's raw HTML is skipped, as in every Markdown preview.

The Help menu chooses commands (`help`, `help-getting-started`, `help-keyboard-shortcuts`), so the
same pages are in **⌘K**. From Settings or a report window the command goes to the workspace window;
with no window open, the page's web copy opens.

## Consequences

- `tests/help-pages.test.tsx` draws every page and fails when a link leads nowhere, a heading a link
  names is missing or a picture does not ship. A change to a guide is held to that.
- A page shows PNG and JPEG pictures only. A recording is named, not played.
- The build grows by the pages and their pictures, about 3.5 MB.
- A saved Help plane names its page. A page renamed in a later version shows a message with a way
  back to the contents.
- The research, development and decision pages do not ship. A link to one opens the web copy.

## Alternatives considered

- **Copying the documentation into the app's resources and reading it from disk.** It needs a build
  step that removes what it copied before, a file route for the window and a rule for links that
  leave the copied folder.
- **Opening a page's file in a preview plane.** The plane would offer Edit, Rename and Move to Trash
  on a file inside the application, and a change there breaks the application's signature.
- **Shipping every page of `docs/`.** Research and decision records are for people changing Viewer,
  and would sit beside the guides as if they described what Viewer does.

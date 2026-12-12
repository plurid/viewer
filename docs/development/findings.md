# Review findings

Open problems found by a review of the code and documents (commits `c89e21f1` and `f0dbe549`). Each
item names its first place in the code, relative to `packages/viewer-electron/app`. An item leaves
this page in the change that fixes it.

How to read an item:

- **S1** data, safety or the person's authority at risk on a common path. **S2** a wrong result or a
  blocked task people will meet. **S3** a rare state, a rough edge, or a page that disagrees with
  the code.
- **Confirmed** means a second reviewer reproduced it with a test or traced it end to end. Every
  other item was found by one reviewer reading the code: confirm it before you fix it.
- Findings about security, an agent acting beyond its grant, or losing files are kept out of this
  page until they are fixed.

Open here: 8 (S1 0, S2 0, S3 8); 0 confirmed.

## Decisions the owner made

- **Empty Trash.** The Trash window has **Empty Trash…**, which erases for good after a native
  confirmation (`tools/trash-ui.h`). Decision: keep it as a command only the person can choose;
  agents can never reach it, and the pages say so. Done.
- **What an agent may read from the configuration.** Decision: configuration reads show only paths
  inside the agent's granted folders. Done.

## How to verify a fix

Reproduce the problem with the smallest example that shows the behavior. Add a regression test at
the public entry point and run the relevant checks. For interface changes, capture the affected
[review scenes](review.md) at the supported window sizes and inspect the results.

See the [roadmap](../research/roadmap.md) for what comes next.

## Browsing and search

- **S3** The file index has no size limit of its own. Settings → Search shows its size, 5.3 GB for 3
  million files on the owner's Mac, where three in four are hidden files in the Home folder.
  `src/desktop/search/index-core.ts`

## Interface controls and styles

- **S3** Seven screens show full home paths instead of ~.

## Documents and the pages that describe the code

- **S3** DESIGN.md gives two minimum window sizes; the window's own minimum is 780 × 560.
  `DESIGN.md:509`
- **S3** DESIGN.md states seven rules twice in different words. `DESIGN.md:324`
- **S3** docs/reference/agents.md is loaded as agent instructions (AGENTS.md) on a case-insensitive
  volume. `docs/reference/agents.md:1`
- **S3** Robot Check Rule governs panels the shipped app never mounts. `DESIGN.md:431`
- **S3** Rules disagree: DESIGN.md keeps a Robot Check Rule for a report the app no longer has.
  `DESIGN.md:431`
- **S3** Speech Setup Rule asks for MiB; Settings → Speech shows decimal MB. `DESIGN.md:734`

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

Open here: 1 (S1 0, S2 0, S3 1); 0 confirmed.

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

## Documents and the pages that describe the code

- **S3** docs/reference/agents.md is loaded as agent instructions (AGENTS.md) on a case-insensitive
  volume. `docs/reference/agents.md:1`

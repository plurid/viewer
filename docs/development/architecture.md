# Architecture

Paths on this page are relative to `packages/viewer-electron/app`.

## Dependency direction

Domain modules own serializable contracts, schemas and pure decisions. They have no Node, Electron
or React dependencies. Desktop services own authority and I/O. Preload exposes a fixed typed API.
The sandboxed renderer owns presentation and user intent.

```mermaid
flowchart LR
  R[Renderer features] --> P[Typed preload]
  P --> D[Desktop services]
  D --> N[Native adapters and workers]
  R --> C[Domain contracts]
  D --> C
```

IPC validates arguments, sender/origin and the sending main frame. A renderer resource is an
owner-bound capability, not a raw filesystem or process channel.

## Feature ownership

| Feature                  | Domain                               | Desktop                                        | Renderer                                          |
| ------------------------ | ------------------------------------ | ---------------------------------------------- | ------------------------------------------------- |
| Preferences              | `domain/preferences`                 | `desktop/preferences`                          | `state`, Settings, workspace presentation         |
| Files and operations     | `domain/files`, `domain/operations`  | `desktop/files`, `desktop/operations`          | Explorer and operation review                     |
| Editing and previews     | `domain/editing`, `domain/previews`  | `desktop/editing`, `desktop/previews`, workers | Editors and preview modules                       |
| Search and comparison    | `domain/search`, `domain/comparison` | Corresponding services                         | Search and Git/comparison planes                  |
| Workspaces and tasks     | `domain/workspaces`                  | `desktop/workspaces`, windows                  | Workspace adapter and task controller             |
| Actions and workflows    | `domain/automation`                  | `desktop/actions`, `desktop/automation`        | Contextual commands and review                    |
| Agents and models        | `domain/agents`, `domain/models`     | Agent/model/chat services                      | Explicit permissions, proposals and conversations |
| Conversation canvases    | `domain/canvases`                    | `desktop/canvases`, private web previews       | `renderer/canvases`, quote branches in Chat       |
| Runtimes and diagnostics | Shared contracts                     | Terminals, browsers, servers, Journal          | Feature views and recovery                        |

Shared UI primitives live at the UI root; business dialogs belong to their feature. Architecture
tests enforce layer boundaries and refuse runtime import cycles; a lazy `import()` or a type-only
import does not count. Shared catalogs remain in domain code rather than repeated renderer/desktop
unions.

## UI primitives

The shared controls are in `src/renderer/ui/`. [DESIGN.md](../../DESIGN.md) holds their rules and
the [domain map](../../CONTEXT.md#interface) their owners. Use one before styling a one-off:

- `Disclosure` for every `<details>`: `variant` `row`, `compact` or `inline`, and `group` with
  `closeOnEscape` for sections in a dialog that close each other.
- `Button` with a `variant` for a text button. A bare `<button>` stays the quiet ghost.
- `Row` for a label, a detail line and a control at the shared edge.
- `PathField` for a read-only path and `CopyButton` for any copy. Both go through `copyPaths` and
  `copyText` in `state/ui.ts`.
- `Panel` and `PanelSection` for a panel beside the work. Its holder places it and sets its width;
  the panel never uses a fixed position.
- `Popover` for an anchored layer, and `useAnchoredLayer` for a menu with its own markup.
- `FormField`, `FileNameField` and `DestinationField` for an output form: the label above, the field
  filling its row.
- `FileName` for a file name: too long for its room, it loses its middle and keeps its extension.
- `NumberField` for a number: a text field with no spin arrows, applied on Return or blur.
- `ChoiceButton`, `MenuButton` and `SegmentedControl` in `ChoiceMenu.tsx` for a choice. The renderer
  has no native `<select>`; `tests/no-native-select.test.ts` refuses one.
- `useListKeys` for a list in a dialog or a panel: arrows, type-ahead and Return as Finder's.

Size type with the `--text-*` tokens and space with `--gap-*`, both in `styles/base.css`.
`tests/design-tokens.test.ts` checks them against DESIGN.md and keeps a budget of off-scale spacing
per stylesheet: it fails a file over its budget, and one under it until the budget is lowered to
match.

## Views and lifetimes

The workspace controller is the Plurid adapter. It owns engine IDs, placement, framing and view
restoration. Explorer session state and shared path-keyed folder presentation have different owners.
Input selection and camera input stay separate.

`workspace/content-planes.ts` owns content-view reuse and checks asynchronous results against the
captured workspace. It delegates placement to the workspace adapter.

Desktop IPC is grouped by feature in `desktop/ipc/*-handlers.ts`. Each group receives ports, the few
services and bridge callbacks it uses, so its authority is visible in its signature.
`desktop/bridge.ts` composes the services and keeps `quiesceRoot`, the order of shutdown and the
table of handlers. `ipc/request-gate.ts` validates sender and window role before a handler is
called. In `desktop/windows`, `window-records.ts` owns the open windows with what each has
published, `agent-dispatch.ts` agent work sent to a window and the authority of its requests,
`window-lifetime.ts` what ends as a window reloads, stops or closes, `workspace-startup.ts`
bootstrap, and `window-saves.ts` and `workspace-saves.ts` saving. `agents/access-changes.ts` owns
changes to agent access. Native panels go through `desktop/native/dialogs.ts`, which grants access
to exactly what was chosen. Git mutations still bind and validate the captured target before service
entry.

Views are not resources. Notes, checks, task references and command receipts can outlive their
views. Terminals and window-owned servers have different close behavior. Preview leases, decoders,
browser guests and cancellation release their own work. Restoring a task or project never authorizes
replay of commands or agent input.

Fabrication check planes hold a private document ID. `desktop/fabrication/check-store.ts` persists
the document; `desktop/fabrication/service.ts` owns its lifecycle and execution authority. Closing a
view detaches its owner without canceling the run. Reopening reads the saved result. Interrupted
runs never restart through workspace restoration. `domain/fabrication/requirements.ts` separates
source verification and explicit human confirmation from model claims and measured geometry.

A comparison never reads again over unsaved edits. `ComparisonSession` (`renderer/diff`) owns the
files of one text, picture or Git comparison: it hears of a change through the folder watches every
plane shares, waits until the file stays as it is, and then shows the new version or, over unsaved
edits, only names what is out of date. A folder comparison is watched by the desktop, with
everything inside both folders (`ComparisonSourceWatches`, `desktop/comparison`), and is compared
again only when the person asks.

The workspace adapter translates stable host pane IDs to engine IDs for pinning, evidence comparison
and stacks. Pinning is permitted per instance for notes and checks. Shared preview routes retain
their identity through Save As. Geometry and stack restoration metadata travel together in layout
persistence and history; asynchronous review retains its originating workspace and source versions.

`desktop/windows/quit-sequence.ts` owns Quit's order: ask about running file operations, wait for
them, finish backup exports, save every window and its placement, stop browser guests, close the
windows, stop the services. A failed wait or guest stop asks Retry or Keep Open, as a failed save
does. `desktop/windows/quit-shortcut.ts` asks for a second ⌘Q; every other Quit starts at once.
`main.ts` keeps Electron's events, the questions' wording and each window's own close.

## Typed boundaries

Each boundary has one typed definition that both sides use.

- Parts of one renderer window signal each other through `renderer/app/window-events.ts`.
  `WindowEvents` names each event and its detail. Send with `sendWindowEvent`; listen with
  `useWindowEvent` or `onWindowEvent`.
- A worker's requests form a method map (`WorkerMethods` in `desktop/workers/utility-client.ts`).
  The client's `call` checks the arguments and types the reply; the worker narrows its
  `WorkerRequest` by `method`. The file-services map is `desktop/workers/index-protocol.ts`.
- `desktop/agents/tool-catalog.ts` and `desktop/agents/service-catalog.ts` define each tool's input
  with Zod. The broker and service handlers parse with those same schemas. `tools/list` advertises
  the JSON Schema generated from each input.
- Every window and page starts from `isolatedContent` in `desktop/windows/web-content-policy.ts`:
  sandboxed, context-isolated, without Node.

## Persistence and authority

Atomic persistence and durable save barriers protect documents through save/close. Migration
versions come from `CURRENT_STATE_VERSION` and migration code; old inputs and invalid files remain
recoverable. Profiles are window-local presentation overlays; shared configuration stays canonical.

File access, provider data permission and local agent grants remain separate. Captured targets and
source identities are rechecked after asynchronous work or review. Editable configuration is not
effective authority. The desktop removal boundary enforces [AGENTS.md](../../AGENTS.md).
[Request IDs](../adr/0026-desktop-issued-agent-dispatch-ids.md) distinguish a person's actions from
an agent's work in the same window. The desktop carries that distinction through asynchronous calls
in `operations/actor.ts` and captures the actor when queuing a job.

Only a reviewed agent request can submit its captured selection and folder proofs to
`Operations.trashAfterAgentReview`. The queue checks them again under file coordination. A failed
Trash move leaves the item in place. The direct filesystem helpers in `operations/removal.ts` serve
the person's own file transactions and private housekeeping. Agent work cannot use them, even for
temporary files, empty folders or recovery reservations. A cross-volume move would unlink the
original, so the agent must copy first and propose Trash separately.

`AgentAccess` notifies the broker before persisting a withdrawal. The broker owns authority
lifetimes independently of socket lifetimes: a completed CLI request can leave a task running, while
revocation cancels its proposals, workflows and recipe planning. Later reads and queued admission
check the captured authority signal, so re-enabling access cannot revive old work. Model requests
additionally retain their user/agent origin; withdrawing agent sharing leaves separately authorized
user requests alone.

## Performance boundaries

Large parsing, image/media rendering, indexing and folder-size scans use bounded workers/utility
processes. Decoded allocations, queues, caches and output sizes have explicit limits. Last-consumer
cancellation terminates owned work.

Model controls must disconnect before their DOM root detaches; renderer-owned GPU resources cannot
be retained through module-global texture listeners. Tests and heap snapshots cover these known
lifecycle regressions. Hidden-window frame intervals do not establish physical compositor/GPU
performance.

Search compiles one exclusion policy for traversal, watcher registration and extraction; indexed
queries apply the same normalized names and paths. Name patterns use RE2 with no backtracking
fallback. Clean note sessions outlive a closed view only within retained workspace/arrangement
history; unsaved and pending documents keep their owner until a successful save.

Read the [domain map](../../CONTEXT.md), [ADRs](../adr/README.md),
[preview extension guide](previews.md) and [testing guide](testing.md) for the next level of detail.

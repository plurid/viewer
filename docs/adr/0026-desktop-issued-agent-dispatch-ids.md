# Desktop-issued per-request agent dispatch IDs

Status: accepted. Date: 2026-11-21.

## Context

Marking an entire window as agent-driven while an agent command was pending caused two problems: a
person's own actions in that window (such as saving a note or invoking a menu command) could be
blocked as agent-driven, while a late renderer IPC call could lose its agent attribution. The owner
decided to replace the window-wide lock with per-request IDs issued by the desktop.

## Decision

When the desktop sends an `agent-command` or `agent-task` event to a workspace window
(`AgentDispatches.send` in `src/desktop/windows/agent-dispatch.ts`), it generates a random UUID,
records the `(id, webContents.id)` pair in `issued` (bounded to 1,000 entries) and sends the ID with
a 24-second deadline.

The renderer echoes that ID only for synchronous IPC calls started inside `withAgentDispatch`
(`src/renderer/app/agent-dispatch.ts`), propagated through command, navigation and task paths
(`src/renderer/App.tsx`, `src/renderer/workspace/agent-navigation.ts`,
`src/renderer/commands/registry.ts`, `src/renderer/commands/folder.ts`,
`src/renderer/commands/programs.ts`, `src/renderer/command-line/run.ts`) via `window.viewerDispatch`
in `src/preload.ts`.

On every `viewer:request`, `RequestGate.call` (`src/desktop/ipc/request-gate.ts`) has
`AgentDispatches.admit` check that any supplied dispatch ID was issued for that sender and reject
unknown or cross-window IDs, and runs the handler inside an `AsyncLocalStorage` context
(`AgentDispatches.run`). `isAgentDriven` reads that per-request context. The window-level
`hasPending` remains only for the Start panel's Run notice.

A file command also carries the dispatch ID in its command context until the last operation starts,
including after a destination dialog or a folder lookup. The desktop records the actor on each
queued file job. The queue restores that actor when the job runs, even if a different request
started the queue. Only the desktop review service can submit an agent's exact selection and folder
contents for a Trash move. Ordinary operations cannot use Replace or unlink an original on an
agent's behalf.

## Consequences

A person's own actions in a window are never attributed to a pending agent command, and agent
requests stay attributed to the agent across asynchronous desktop work. A renderer cannot forge or
reuse another window's dispatch ID.

See [Private agent authority](0002-private-agent-authority-v2.md) and
[Defined workspaces and explicit command starts](0020-defined-workspaces.md).

# A stopped terminal starts with a declared command

Status: accepted. Date: 2026-12-18. Amends [ADR 0022](0022-declared-commands-are-typed-lines.md),
which introduced no terminal-plane start.

## Context

A terminal plane that a workspace reopens is stopped: it shows **Terminal ready** and starts no
shell until the person chooses. Most such terminals exist to run one line the folder already
declares, `pnpm run dev` or `make watch`, and the person typed it again after every reopen.

ADR 0022 lists declared lines in **Run Command…**, where a pick fills an input that the person
reviews and submits. A button on a terminal plane is a different act: Viewer supplies the line and
types it into a shell, with no input in between. A workspace's saved state is also editable outside
Viewer, so a line kept there could be replaced by another.

## Decision

A stopped plain terminal lists its folder's declared commands under **Start Terminal**, which stays
the primary button. Choosing a row starts the shell with that line. The plane then keeps a
reference, the declaring file relative to its owning root and the entry's name, and no command text.
A stopped plane with a reference offers **Run** with the line as the file has it now, and **Shell
only** beside it. There is no Run all for these planes.

The rule: when Viewer supplies the line that a button runs, the start takes the path of
[commands a workspace starts](../reference/terminals.md#commands-a-workspace-starts).
`DeclaredStarts` (`src/desktop/terminals/declared-starts.ts`) owns it:

- The window names the entry. The desktop reads the line from the file, without the ten-second list
  cache, and refuses an entry the folder no longer declares.
- The plane is found in the desktop's own saved state: a plain terminal of the workspace that window
  shows, with the request's folder and profile. A terminal of the workspace's definition and a Git
  result are refused.
- The first start asks in a native dialog that shows the folder, the profile, the line, the
  declaring file and the body the row shows. The approval is the definition-command fingerprint with
  the scope `declared:` and the real owning root, plus that body, so an edited script asks again. It
  is kept in `confirmed-actions-v1.json` with the other approvals.
- After the approval the desktop reads the file and the plane again and starts only what was
  reviewed. The line is typed by the same held-input path that types a definition's command.
- Only a person in a workspace window can ask. Agents, agent-driven windows and Settings are refused
  before any file is read, and the caller is checked again after each wait.

The reference lives on the terminal pane in saved state. A backup drops it, an agent's copy of a
plane never carries it, and learned workspaces do not record it.

## Consequences and limits

The approval covers what the row shows: the line and up to 200 characters of the body. A script that
changes beyond those characters, or a tool the line calls, can change what runs without a new
approval, as with any command the person types. The approval is a check that the person saw this
line for this folder and profile, not a sandbox.

A reopened terminal still starts nothing by itself. A plane whose entry was renamed or removed says
so and offers **Start Terminal** and the current list.

See
[Start a terminal with a declared command](../reference/terminals.md#start-a-terminal-with-a-declared-command).

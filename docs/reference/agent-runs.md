# Agent runs, history and window access

Use [Automate](../guides/automate.md#catch-up-on-several-projects) for the steps. This page covers
**Where Are We?**, **Delegate Work…**, **Agent Runs…** and **Inspect Window…**. For a client that
calls Viewer tools, see [Models and agents](agents.md).

## Local history

**Agent Sessions…** starts with the current project. **Where Are We?** includes all projects. A
session can be a report from a connected client, a Viewer run or a local history entry. **Working**,
**Needs attention** and the date reflect the latest information available. Viewer never treats a
recently edited conversation as proof that an agent is working.

**Connect…** asks for permission to index one source for this app session. The index stays in
memory. **Refresh** reads it again. **Disconnect** releases it. Opening a conversation does not
start a client turn, resume a session or authorize a model request.

| Source      | Local information                                                                                                                                                    |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Codex       | Thread titles from the last 4 MiB of `~/.codex/session_index.jsonl` and conversations from `~/.codex/sessions`. Execution sessions appear under **Background runs**. |
| Claude Code | Conversations from `~/.claude/projects`. The installed client can also supply session status.                                                                        |
| Antigravity | The installed client's conversation list. A row without a project offers the ID for use in Antigravity. Viewer does not import its messages.                         |

Viewer checks up to 12,000 entries and indexes up to 2,000 saved conversations per file source. It
skips links, side conversations and unsupported records. It reads a 64 KiB prefix for the project
and title. Opening a file reads the final 1 MiB and shows up to 100 recent user and assistant
messages, each up to 8,000 characters. Lines over 131,072 characters are skipped. A changed file
requires a refresh. The installed client lists can also be partial.

**Catch Up…** starts with the latest conversation from each of up to 16 matching projects. Only
conversations with a project can contribute. A brief uses the first available user message and
recent messages, excluding tool entries. Check the excerpts for private details, including paths or
secrets quoted in messages. The project label uses the final folder name. If names repeat, a number
distinguishes the projects in this selection. The local link includes a version. Editing an excerpt
detaches that link. Copying, saving or sending a brief creates a separate copy that disconnecting
the source cannot recall.

A goal beginning with **Continue** followed by project names offers **Find Project Conversations…**.
Use commas, `and` or `&` between names and a period before the instructions. Quote names such as
`"Research and Development"`. The search matches whole folder names without regard to case. It
excludes background runs. Duplicate folder names require a choice. The search reads titles and
project names. **Add Excerpts** reads the selected conversations.

## What a run can do

The project sets the scope for notes and defaults. An assignment can analyze the supplied material,
ask for more evidence or prepare a draft. The desktop validates each answer and its citation
numbers. Check the cited sources before relying on a conclusion. These assignments have no project
filesystem, shell, terminal input or Viewer tool access. They cannot approve a change or remove a
file.

| Mode           | Behavior                                                                                                                                                    |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Observe**    | Read reports and history locally.                                                                                                                           |
| **Assist**     | Ask one provider for a suggested next step. No retries or fallback.                                                                                         |
| **Batch**      | Run the approved assignments once, then stop. This is the initial default.                                                                                  |
| **Autonomous** | When a reviewer requests corrections, repeat the affected work and the steps that depend on it. Keep independent results. Stop on a question or at a limit. |
| **Steward**    | Wait for updated evidence between batches. The time limit includes waiting. An approved window watch can supply updates.                                    |

The default for a project overrides the global default. Changes to a draft apply to that run unless
you save them as defaults. The desktop checks the project folder, providers and approvals again
before dispatch. On each request it rechecks the linked files, conversations and provider. An
assignment starts as soon as its dependencies finish and a slot is available. If an answer needs a
decision, Viewer waits for requests already underway and starts no more. **Stop Now** interrupts
active requests. **Finish Batch** keeps the current batch and ends the run before another. In the
run list, finishing applies to the matching active runs that can start another batch. **Stop All
Runs** applies across projects and filters. Already sent material may remain with a provider. A quit
or restart never starts a new turn.

## Retrying a partial run

**Retry Unfinished…** is available after a failure, stop, interruption or limit when a batch has
both complete and unfinished assignments. Viewer checks the project folder and the original source
versions. The batch must have only text evidence, no outstanding question or revision and no live
window watch. A later round of autonomous corrections needs a new brief.

A retry reuses completed answers and their citations. It keeps the original goal, assignments,
dependencies and evidence recipients. It asks for new approval, uses the original time and request
limits and makes at most one new request per unfinished assignment. Reused answers consume none of
this new budget. **Continue…** creates a separate editable draft for review.

**Provider Usage** combines the reports for visible runs, including failed attempts. It marks
incomplete token reports and shows how many requests reported a cost. Reused answers are counted
only in the original run. Remaining quota is the most recent report from that provider and model.
Other activity or a reset can change the amount after the time shown.

## Providers and recipients

A [model connection](agents.md) needs permission for agent requests and document text. A picture
also needs image permission. The direct Mac build can use a signed Codex app server, Claude Code's
structured client or Antigravity over the Agent Client Protocol. Viewer looks in `~/.local/bin`,
`/opt/homebrew/bin` and `/usr/local/bin`. It also checks the native Codex binary in common npm
installations and `/Applications/Codex.app`. A script, shell alias or arbitrary executable cannot be
a managed client.

Installed clients use their own sign-in and default model. Viewer checks the binary and publisher
and starts each request in a private working folder with restricted access. A listed client can
still fail to sign in or lack an available model. Use the provider's app to manage its account. A
handoff sends reviewed context in a new request. It leaves the original conversation in its source
app.

- Every assignment receives the shared goal, its own instructions and any approved picture.
- **Send to** controls text excerpts. A dependent step receives the answers it depends on. Include
  it in the recipients of any evidence those answers can contain. In **Autonomous** mode, feedback
  can also travel back to the work under review.
- A reviewer must use a different model or endpoint from the work it checks. The same rule includes
  fallback choices. A fallback can receive the same inputs on an approved retry.
- **Project Notes** stays local until **Add to Brief** copies it into an excerpt. Local source links
  are kept out of provider requests. Text inside an excerpt goes as shown.

## Run limits

| Limit                          | Initial value | Range                                                                               |
| ------------------------------ | ------------- | ----------------------------------------------------------------------------------- |
| Assignments                    | 1             | 1 to 8                                                                              |
| Concurrent requests            | 2             | 1 to 6 per run, 12 reserved across active runs                                      |
| Minutes                        | 10            | 1 to 1,440                                                                          |
| Requests                       | 8             | 1 to 60, at least one per assignment                                                |
| Retries per assignment attempt | 0             | 0 to 3 on retryable errors                                                          |
| Batches                        | 3             | 1 to 10 for **Autonomous** or **Steward**                                           |
| Output tokens                  | Unset         | 256 per allowed request to 720,000 total, on supporting model connections           |
| Spending                       | Unset         | One US cent per allowed request to 100,000 cents total, with the Claude Code client |
| Codex reserve                  | Unset         | 1 to 100 percent                                                                    |

The desktop divides a token or spending limit equally across allowed requests, rounding down. Every
selected provider must support that limit. Retries count as requests. A Codex reserve blocks a turn
when the available quota is unknown or at or below the reserve. Missing usage figures remain
unknown. A time or request limit alone gives no spending guarantee.

A goal holds 12,000 characters. Each assignment holds 4,000. A run accepts 16 text excerpts of up to
32,000 characters each, 64,000 in total. Each answer holds up to 24,000 characters. The in-memory
list keeps up to 32 recent runs, preserving active work. **Save brief and results locally** retains
the goal, assignments, text excerpts and answers. Pictures stay in memory. The local
`agent-work-v1.json` store holds up to 100 retained runs and 500 project records, with a 32 MiB
limit. Saved runs that were active at shutdown appear interrupted.

## Regions and watches

**Select Region…** takes a snapshot of a Viewer file plane. **Include preview context** is optional.
File details can describe content outside the selected rectangle. **Inspect Window…** uses macOS
screen recording access and lists up to 200 visible windows. Viewer asks before taking the first
snapshot. Text recognition runs locally on the crop. Accessibility labels require separate
permission and are limited to controls inside the region.

Each Viewer window can watch one external window. The initial limits are 5 seconds between checks,
10 minutes and 10 matches. Set 2 to 300 seconds, 1 to 120 minutes and 1 to 120 matches. Automatic
sharing permits at most 10 matches with one provider and a goal of up to 8,000 characters.

- **When pixels change** compares a sample with the last accepted picture. Small changes can be
  missed. **When text appears** needs text recognition and fires when a phrase becomes present.
  **Every interval** checks on each pass.
- **Keep on this Mac** keeps the latest match local. **Pause for review** waits for your decision.
  **Send to an agent** needs separate approval and sends the selected text, labels or cropped image
  within the approved limits.
- A title, window identity or size change, lost access, **Stop Watching** or closing the Viewer
  window ends capture. Changing documents inside a window can leave all those attributes intact. Use
  review for changing or sensitive material.

[Reference](README.md)

# Agent runs, history and window access

Use [Automate](../guides/automate.md#catch-up-on-several-projects) for the steps. This page covers
**Where Are We?**, **Delegate Work…**, **Agent Runs…**, **Inspect Window…** and the notifications
about them. For a client that calls Viewer tools, see [Models and agents](models-and-agents.md).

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

### What is new

A conversation that changed after you last saw it has a small dot and **New since** with the time of
that look. Its project shows how many are new, those behind **Show More** included, and the earliest
of those times.

- A conversation counts as seen once its row, or the conversation itself, has been in sight for a
  second with nothing moving, in a window that has your focus. One further down the list, covered or
  too small to read stays new.
- Marks stay until you close the list. The next time you open it, what you saw is no longer marked.
- Nothing is marked before your first look. A conversation that already existed then, and that you
  have not seen, becomes new when it changes.
- Viewer keeps this across restarts in `agent-seen-v1.json` in its private data: for up to 2,000
  conversations an ID, the time of the version you saw and the time you saw it. It holds no title,
  folder or message. **Disconnect** leaves these entries.
- Connected history is read when you connect or refresh it, so a mark follows the last **Refresh**.
- An agent cannot read the marks or clear them.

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

A [model connection](models-and-agents.md) needs permission for agent requests and document text. A
picture also needs image permission. The direct Mac build can use a signed Codex app server, Claude
Code's structured client or Antigravity over the Agent Client Protocol. Viewer looks in
`~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`. It also checks the native Codex binary in
common npm installations and `/Applications/Codex.app`. A script, shell alias or arbitrary
executable cannot be a managed client.

Installed clients use their own sign-in and default model. Viewer checks the binary and publisher
and starts each request in a private working folder with restricted access: the client gets a home
folder of its own for that request, can start no other program and reaches only port 443.

| Client      | Its sign-in for a request                                                                                                                                                                                                                    |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Codex       | Reads `auth.json` and `installation_id` in `~/.codex`; everything else in that folder is missing for it, so no rules, instructions or configuration of the person's apply. It may use the system's certificate services to check its server. |
| Claude Code | Keeps its sign-in where the restricted client cannot read it. A request ends with "Sign in to this provider and try a new run." until Viewer can hand the client a sign-in.                                                                  |
| Antigravity | The same as Claude Code.                                                                                                                                                                                                                     |

A listed client can also lack an available model. Use the provider's app to manage its account. A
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

The Claude Code client compares what a turn has cost with its share of the spending limit after each
request it makes to its service. The request that passes the share is made and paid for; the
assignment then fails with "Claude reached the approved spending limit." and the attempt keeps what
the turn used.

A model's reasoning counts toward its share of the output tokens. An answer cut off at that share
fails its assignment with "The answer was cut off at this run’s output limit. Raise Output tokens
and run it again.", and the attempt keeps the tokens the request used. Leave room: a short answer
from a Claude model takes several hundred output tokens. Without an output limit, one request may
use 12,000 output tokens.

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

## Notifications

**Notify when an agent finishes or needs you** in **Settings → Agents** shows a macOS notification.
It is off until you turn it on. A notification never starts, resumes or approves anything.

| Source                                      | Tells you when                                                                                                                               |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| A run you start in Viewer                   | It completes, finishes a batch and waits for evidence, needs a decision, fails or reaches a limit                                            |
| A session a connected client reports        | Its status becomes `waiting`, `done` or `failed`                                                                                             |
| A watched Codex or Claude Code conversation | A turn ends, or the client asks you a question and waits. A Claude Code turn that ends in a usage limit or a provider error reads **failed** |

**Stop Now**, **Finish Batch** on a waiting run and closing the window show nothing: you did those
yourself.

The title names the client and what happened, such as **Codex finished** or **Viewer needs you**.
Below it are the project folder's name and the run's goal or the conversation's title, up to 160
characters. Each event shows once. Click the notification to open **Agent Runs…** for a run you
started in Viewer, or **Agent Sessions…** for that project.

**Say it aloud** adds one spoken line in the voice set in **System Settings → Accessibility → Spoken
Content**. The notification then makes no sound of its own.

- The line is Viewer's own sentence: the client, what happened and the folder's name, with letters
  and digits only. A goal, a title and an agent's text are never read aloud.
- Nothing is spoken while dictation records.
- One line is spoken at a time and two more can wait. Later ones only show.
- The spoken line is in the direct Mac build.

**Send Test Notification** shows a sample and, with **Say it aloud** on, speaks it. If macOS shows
nothing, allow Viewer in **System Settings → Notifications**.

### Watched conversations

**Watch Codex conversations** and **Watch Claude Code conversations** cover conversations you run
outside Viewer. Each needs your approval in a system dialog. Viewer keeps the approval in its
private data: `config.jsonc`, an imported configuration and an agent cannot give it. Turn the switch
off to take it back.

Viewer reads only while notifications are on. It follows changes under `~/.codex/sessions` or
`~/.claude/projects`. Once a conversation has rested for 2 seconds, Viewer reads its last 256 KiB
and looks for the client's own record that the turn ended:

| Client      | A turn has ended when                                                                          |
| ----------- | ---------------------------------------------------------------------------------------------- |
| Codex       | The conversation ends with its `task_complete` event                                           |
| Claude Code | Its last reply stopped for a reason other than a tool call, or a turn duration follows a reply |

In the same lines Viewer looks for a question that the client recorded without an answer:

| Client      | It waits for you when                                                                                 |
| ----------- | ----------------------------------------------------------------------------------------------------- |
| Codex       | A `request_user_input` call has no output                                                             |
| Claude Code | An `AskUserQuestion` call, or an `ExitPlanMode` call that presents a plan for approval, has no result |

The notification reads **Codex needs you** or **Claude Code needs you**, once for each question. A
question you answer before the conversation rests shows nothing. The question's own words are
neither shown nor spoken.

**A permission prompt is not reported.** Neither client's conversation file tells one apart: a
command that waits for your permission is recorded the same way as a command that is running. Viewer
does not guess it from a conversation that has gone quiet.

Viewer then reads the first 64 KiB for the project and the title. A Codex title can also come from
the last 4 MiB of `~/.codex/session_index.jsonl`.

- Only a turn that ends, or a question asked, after the watch began is reported. Editing or
  reopening a conversation shows nothing.
- A turn you interrupt shows nothing.
- A Codex background run and a helper's conversation show nothing: they report to the agent that
  started them.
- Links, another user's files and lines over 131,072 characters are skipped, as in
  [local history](#local-history).
- Nothing is indexed, kept or sent to a model. A watch does not connect **Local History**, and
  **Connect…** does not start a watch.
- Antigravity has no watch: Viewer does not read its conversations.
- The App Store edition has no watch.

[Reference](README.md)

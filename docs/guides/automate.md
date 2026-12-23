# Make repeated work a command

Use this guide when you do the same thing twice: save a shell line as an action, type commands, open
Viewer from your terminal, prepare reviews automatically, and, if you want them, add a model or
connect an agent. Saved actions, typed commands, the CLI and workflows need no model or agent.

**Find it:** **Settings → Actions** · **⌘K** → **Command Line…** (or type `:`) and **Ask in Words…**
(or type `>`) · type `!` for a shell command · **File → Workflows…** · **Settings → Models** and
**Settings → Agents**

## Run a quick shell command

1. Press **⌘K**, type `!`, then enter a command such as `pwd` or `git status`.
2. Check the folder shown above the command. It is captured when you open the panel: the active
   folder or column, the terminal's starting folder, a preview's parent, or Home in an empty
   workspace.
3. Press **Return** to run. **Shift+Return** adds a line. Output appears in the panel with its
   status and exit code; **Stop**, **Copy Output** and **Open Receipt** act on that run.

Closing the panel keeps the command running. Open `!` again to return to its output. Use a terminal
plane for programs that ask for input. [Terminals and command output](../reference/terminals.md)
lists the limits and receipts.

Your shell's aliases and functions load by default, including those in `.zshrc` for zsh. Change this
in **Settings → Terminals → Command startup**. **Default shell profile** selects the shell and its
arguments.

## Save a shell line as an action

1. Press **⌘K** → **Run Command…** in the folder you work in, type the line and choose **Run**.
2. When it does what you want, open **Run Command…** again, pick the line under **Recent** and
   choose **Save as Action…**. Type a **Name**, then choose **Review in Settings**.
3. **Settings → Actions** shows the draft under **Custom commands**. Choose **Add Command**.
4. Open the new command to change it: **Available for** and **File extensions** say when it applies,
   and **Add Parameter** asks for a part that changes between runs, such as a test name.

The action now appears in **⌘K** and the file menu whenever it applies. Its first run asks you to
confirm it. Choose **Executable** with literal **Arguments** when filenames should be passed
directly to a program.

To run saved _Test_ and _Build_ commands together, create a **Workflow** in **Settings → Actions**.
Use **Add Command Step** to select each command in order. Remove any unneeded built-in step. The
workflow asks for their parameters once and waits for _Test_ to finish before starting _Build_. Each
program keeps its own first-run confirmation.

To chain built-in commands, choose **Command sequence (macro)**. For example, put `select-all` on
the first line and `copy-path` on the second to copy the paths of all items in the active folder.

## Type commands

Type `:` in the command palette, or choose **Command Line…** in **⌘K**, to switch to the command
line. Try:

| Line         | What it does                     |
| ------------ | -------------------------------- |
| `:help`      | Lists every verb                 |
| `:set grid!` | Turns the space's grid on or off |
| `:vs`        | Opens a tile to the right        |
| `:pwd`       | Shows the current plane's folder |

Completion shows what each verb takes. A misspelled verb gets a suggestion; nothing runs until you
correct it. Aliases, key bindings, modes and macros are in
[the command language](../reference/command-line.md).

## Open Viewer from your terminal

1. Press **⌘K** → **Install Viewer CLI**. It installs `viewer` at `~/.local/bin/viewer` and never
   replaces another file there. **Settings → Navigation → Install Shell Command** does the same.
2. In a terminal, run `viewer .` to open the current folder.
3. If your shell cannot find `viewer`, add `~/.local/bin` to your `PATH`.

To search and script from the terminal, keep Viewer open and
[create an agent client](#connect-an-agent) with only the folders it needs. Put its token in
`VIEWER_AGENT_TOKEN`:

```sh
viewer workspace list
viewer search 'invoice' --root ./Documents
viewer git status .
```

Anything that changes files opens a review in Viewer first. [The terminal CLI](../reference/cli.md)
lists every command.

## Open things in Viewer from other apps

On macOS, other apps can hand Viewer a file or a text. None of these ways changes or removes a file.

- **Services:** select files in Finder, or text in an app, then choose **Services** in the
  right-click menu or the app's own menu. **Open in Viewer** opens the files and folders; **New Text
  in Viewer** puts the text in a new plane, unsaved until you save it. If an item is missing, turn
  it on in **System Settings → Keyboard → Keyboard Shortcuts… → Services**, where you can also give
  it a shortcut.
- **Shortcuts:** in the Shortcuts app, search the actions for **Viewer**. **Open in Viewer** takes
  files and folders, and **New Text in Viewer** takes text, so either can end a shortcut of yours.
  **Get Text with Viewer** gives the text of a document or a PDF, or the words in a picture. **Find
  Files with Viewer** gives the files in a folder that have your words in their names, or also in
  their text. Both work on this Mac without a model.
- **Show in Finder:** turn on **Settings → Navigation → Show in Finder opens Viewer**, and that
  command in a browser, a chat app or an editor shows the file selected in its folder in Viewer.
  Files you open from Finder open as before. Turn it off to give the command back to Finder. An app
  that was already running may need to be reopened, and some apps always ask Finder.

macOS finds the Services and Shortcuts items after Viewer has been opened once from the Applications
folder.

## Prepare reviews automatically

A [workflow](../reference/terms.md#commands-and-automation) chains inspection, comparison and
proposed changes; open one with **File → Workflows…**. A watch rule starts one when new files arrive
in a folder, for example to propose names for new scans. Applying the changes always waits for your
review. [Workflows and watch rules](../reference/automation.md) shows how to write them.

## Add a model

A model is optional. It can answer requests in words, explore a folder, suggest names and actions,
and identify an unknown file.

1. Open **Settings → Models** and choose **Add Model**. Pick the provider, or **Local endpoint** for
   a model on your Mac or network, then choose **Set Up Model**.
2. Enter the **API key** and the **Model** ID, or choose **Load Models** to pick from the provider's
   list.
3. Open **Data access**, choose what the model may read, and choose **Allow Selected Data**. Confirm
   with **Allow** in the system dialog. [What a model may read](#what-a-model-may-read) explains the
   choices.

The first model you add is the **Default for Ask Viewer**: it answers requests in words. To use
another, choose **Use for Ask Viewer** beside it.

To ask in words, press **⌘K** and type `>`, or choose **Ask in Words…**, then describe what you
want, such as _show PDFs changed this week_. The model answers with a command line and what it does.
Nothing runs yet: press **Return** to run the line as if you typed it, or **Tab** to edit it first.
**Continue in Chat** carries the request into a Chat plane.

### What a model may read

Each model has one [data level](../reference/terms.md#models-and-agents). Each level includes the
one before it. Until you allow one, no file data is sent.

| Level     | Label in **Data access**                                                                | Used by                                                                  |
| --------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Names     | **filenames and file metadata**                                                         | Ask Viewer, model suggestions, Explore this folder                       |
| Excerpts  | **filenames, metadata and document excerpts**                                           | Explore reading inside files, identifying a file, renaming from contents |
| Full text | **filenames, metadata and extracted document text**                                     | **Summarize…**                                                           |
| Pictures  | **filenames, metadata, document text and pictures (photos and rendered drawing pages)** | **Check Laser Job…**                                                     |

Viewer asks for a level when a feature needs one you have not allowed. **Revoke Access** withdraws
it. Changing the model's endpoint or clearing its key revokes access too, and stops its running
requests.

Actions an agent starts never use your approval on their own. To let them send the same data, turn
on **Allow agent-started actions to send the same data** under **Data access**; Viewer confirms in a
system dialog.

## Catch up on several projects

1. Press **⌘K**, then choose **Where Are We?**. For one folder, use **Agent Sessions…**.
2. Expand **Local History** and choose **Connect…** beside a source you want to see. Confirm the
   local read. **Refresh** checks that source again. **Disconnect** drops its index from Viewer.
3. Search for a project, conversation or provider. **Needs attention** shows reported requests for
   input and failures. **Background runs** has its own list. A saved conversation can be old. A dot
   with **New since** marks what changed after you last saw it;
   [what counts as seen](../reference/agent-runs.md#what-is-new) is in the reference.
4. Choose **Open** to read one conversation. **Prepare Handoff…** makes an editable excerpt. Use
   **Copy Brief**, **Open as Chat Draft** or **Delegate…** after checking it for private text.
5. For a combined review, choose **Catch Up…**. Check the conversations you want and choose **Run
   in** when several projects are selected. This sets the folder for the run and its notes.
6. Choose **Review Brief…**. Edit the goal and excerpts, or choose **Exclude** beside an item.
   **Copy Brief** works without a model. Nothing goes to a provider until you approve a run.

To continue named projects, type
`Continue Viewer and Procad. Give the design to Claude and verification to Codex.` in **⌘K**. Choose
**Review Assignments…**, then **Find Project Conversations…**. Viewer offers the latest conversation
for each matching folder in connected history and reports. Choose a folder if more than one matches.
**Add Excerpts** brings the selected conversations into the draft. Check the recipients and edit or
exclude anything private before you send it.

An Antigravity entry without a project has **Details** and **Copy Session ID**. Open the ID in
Antigravity to see the conversation.

## Delegate a batch

1. In a project folder, press **⌘K** and choose **Delegate Work…**. Type or dictate a goal. You can
   also type a command such as
   `delegate Give a release summary to Claude and independent verification to Codex. Stop after this batch.`
2. Check the suggested assignments. When available, **Use Named Agents** fills them from your goal.
   You can choose a **Provider** for each assignment. Installed clients use their own accounts. A
   Viewer model needs permission for agent requests and the data you send.
3. Choose **Batch** for one pass. Use **Add Assignment** for parallel work, **Use results from** for
   a dependent step or **Add Reviewer** for an independent check.
4. Choose **Add Evidence** to supply the inputs. With several assignments, use **Send to** under
   each excerpt to select its recipients. Each assignment receives the shared goal. A picture goes
   to all assignments. Review the picture or choose **Exclude Picture**.
5. Expand **Project Notes** to record decisions and questions on this Mac. **Add to Brief** copies
   those notes into the reviewed evidence. **Limits and Defaults** sets the time, requests, parallel
   work and retries. **Use for Project** saves the limits and mode for this folder.
6. Choose **Review Run…**. Check the providers, evidence numbers, limits and local retention in the
   system dialog. Choose **Send** to start.

Use **Agent Runs…** to see progress, answers and citations. Search by project, goal, provider or
status. Expand **Provider Usage** for the reports available for those runs. Use **Finish Batch** to
let work in progress finish and prevent another batch. When several batches match, check the count
on the button. **Stop All Runs** interrupts every active run, including any outside the filter.

Choose **View** for a single run. **Open Source** follows a linked excerpt. **Stop Now** interrupts
that run. After an interruption or failure, **Retry Unfinished…** lets you keep completed answers
and choose a provider for each remaining assignment. Expand each reused result and **Original
Evidence** to see what the next step can receive. Choose **Review Retry…** to check the new budget
and recipients. Use **Continue…** for a new brief if a source changed or the run needs a decision.
Attach a fresh picture if needed.

These assignments produce drafts and analysis. To review a connected client's proposed file change,
see [Connect an agent](#connect-an-agent). See
[run modes, limits and privacy](../reference/agent-runs.md) for what each provider can receive.

## Know when an agent finishes

1. Choose **Viewer → Settings…** (**⌘,**), then **Agents**.
2. Under **Notifications**, turn on **Notify when an agent finishes or needs you**.
3. To hear it too, turn on **Say it aloud**. Viewer says who, what happened and the project folder,
   such as "Codex finished in Website".
4. For conversations you run in a terminal or another app, turn on **Watch Codex conversations** or
   **Watch Claude Code conversations**. Choose **Watch** in the system dialog. Viewer tells you when
   a turn ends and when the client asks you a question. It cannot see a permission prompt.
5. Choose **Send Test Notification** to check the banner and the voice. If nothing shows, allow
   Viewer in **System Settings → Notifications**.

Runs you start with **Delegate Work…** and sessions a connected client reports need no watch. Click
a notification to open **Agent Runs…** or **Agent Sessions…** for that project. A notification never
starts, resumes or approves anything. See
[what each one tells you](../reference/agent-runs.md#notifications).

## Ask about a selection or watch a window

1. In a file plane, select text, a range of cells or a point in a supported drawing or array. Choose
   **Ask About Selection…** from the preview commands. For a picture of part of the plane, choose
   **Select Region…**.
2. To inspect another app on a Mac, press **⌘K**, choose **Inspect Window…**, then **Choose
   Window…**. Review the system prompt and select one visible window.
3. Drag over the part you need. **Recognize text** reads the crop locally. For another app,
   **Include visible control labels** can add text from its accessibility controls.
4. Choose **Review Region**. Check the picture and details. In a Viewer file, **Include preview
   context** adds the listed file details, which may extend beyond the crop.
5. Choose **Ask About Region…** to prepare a brief, or **Watch…** to keep checking the selected
   window. Choose when to check and when to stop. **Keep on this Mac** is the default. **Pause for
   review** lets you inspect each match. **Send to an agent** asks for a provider, a goal and
   separate approval for the limited series.
6. Choose **Start Watch…**. **Hide** leaves the watch active. Use the title bar to reopen it or
   choose **Stop Watching**. Closing that Viewer window ends the watch.

Check a crop for names, financial data, private messages and other details before sharing it. A
different document can appear inside the same window and region. Use **Pause for review** if a
future frame may be sensitive.

## Connect an agent

A coding agent on your Mac can connect to Viewer, look around the folders you allow and propose
changes for your review.

1. In **Settings → Agents**, turn on **Allow local agent clients** and confirm in the system dialog.
2. Under **Agent clients**, type a **Name** for the client and choose **Choose Folder…** for each
   folder it may use.
3. Turn on only what it needs: **Metadata and discovery**, **Read file contents**, **Navigate
   without review**, **Propose changes** or **Read terminal output**.
4. Choose **Create Client**, then **Copy**, and paste the configuration into your agent.

An agent can never run shell commands, empty the Trash or type into a terminal. Every change it
proposes names the requesting client, waits for your review (with keyboard focus starting on
**Reject** or **Discard**), and an item it removes goes to the Trash only after you approve it.
**Permissions** changes a client later, **Stop Tasks** stops its work and **Revoke** disconnects it;
**Remove** then clears a revoked client from the list. Read
[agents and permissions](../reference/models-and-agents.md) before connecting one, and use
[Journal](../reference/journal.md) to see what it did.

Folder access, agent access and model data access are
[three separate approvals](../reference/terms.md#three-separate-permissions); none of them grants
another.

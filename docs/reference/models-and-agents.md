# Models and agents

This page describes how a local agent connects to Viewer over MCP, every tool it can call and what
each needs, what it can never do, its limits and errors, and the model settings agents depend on.

Agents and models are optional. Browsing, previews and the built-in tools work without either. For
assignments you start in Viewer, see [Agent runs, history and window access](agent-runs.md).

Agents can discover and switch only open workspaces. They cannot open a workspace definition or
start its commands. Definition keys, catalog entries and command-plane references are not exposed by
workspace tools. Navigation and task opening leave new terminals stopped for the person; the Start
panel's **Run** stays disabled in an agent-driven or deferred view. See
[workspace commands](terminals.md#commands-a-workspace-starts).

## What an agent can do

An agent works inside the folders the person gives it. It can look around the workspace, read what
its capabilities allow and propose changes. Changes to files, configuration, tasks and speech models
wait for the person's review in Viewer.

**Needs** names the capability a call requires (see [capabilities](#capabilities)). "Named" means
only a [named client](#named-client-or-shared-connection) can call it; the shared connection is
refused. Every path argument must be inside the client's folders.

### Discover the workspace

| Tool              | Needs      | What it does                                                                                                                                                                                                                                                                                                            |
| ----------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_context`     | `metadata` | The active workspace, root, plane and selected sources, keeping only granted paths                                                                                                                                                                                                                                      |
| `list_workspaces` | `metadata` | Each workspace with its granted planes (ID, type, path, view mode) and root plane IDs. Planes outside the folders and search planes over all locations are left out                                                                                                                                                     |
| `list_planes`     | `metadata` | The granted planes of one workspace; `workspaceID` defaults to the active one. Fails if the workspace is unknown or outside the client's folders                                                                                                                                                                        |
| `list_task_areas` | `metadata` | Task names, checkout paths, branches and commits inside the folders, for every workspace or one `workspace` (an ID or an exact unique name)                                                                                                                                                                             |
| `list_commands`   | `metadata` | The commands an agent may propose for the captured folder and selection: ID, label, group, aliases and key, with the removal policy                                                                                                                                                                                     |
| `explain_command` | `metadata` | One command (`commandID`), its captured target, and a custom action's definition                                                                                                                                                                                                                                        |
| `list_actions`    | `metadata` | Action recipes: ID, name, formats, data level and kind                                                                                                                                                                                                                                                                  |
| `read_config`     | `metadata` | The effective configuration: `version`, `settings`, `ui` and `revision`. Paths outside the client's folders are hidden or omitted; terminal arguments and environment values, shell scripts, executable arguments and ungranted path-like executables (in terminal profiles, tmux and custom actions) read `[redacted]` |
| `validate_config` | `metadata` | Checks up to 100 patches without applying them, evaluated against the client's scoped configuration                                                                                                                                                                                                                     |

### Read files and checkouts

| Tool                     | Needs                                                         | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read_metadata`          | `metadata`                                                    | One file's entry: name, kind, size, dates and identity                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `search_files`           | `metadata`; `content: true` needs `content`, named            | Searches an indexed granted folder (`root`) with the [search syntax](search.md); `query` up to 1,000 characters, `offset` for the next page. Matching passages come back only for `content: true`                                                                                                                                                                                                                                                                                                  |
| `get_relationships`      | `metadata`; `content: true` needs `content`, named            | Operation provenance between granted files and, with `content: true`, local references in the file. Private notes and reported links are left out                                                                                                                                                                                                                                                                                                                                                  |
| `inspect_file`           | `content`, named                                              | Source-versioned facts and original evidence. `ocr: true` runs OCR                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `read_content`           | `content`, named                                              | Bounded extracted passages with the source version and reader coverage                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `query_table`            | `content`, named                                              | A row window of a CSV, TSV or XLSX file (also XLSM, XLTX and XLTM): `offset` 0 to 100,000, `limit` 1 to 200 (default 100), `sheet` for XLSX (default: the first visible sheet). Stored values and formula text; no formula runs                                                                                                                                                                                                                                                                    |
| `read_drawing_geometry`  | `content`, named                                              | DXF entity bounds, lengths, areas, radii and bounded TEXT/MTEXT strings (untrusted file data, up to 512 characters per entity, 50 text entities and 16,384 characters per page, with a coverage notice): `offset` 0 to 50,000, `limit` 1 to 100 (default 50), optional `layer` and `points`. Use `measurements: true` to include whole-drawing manufacturing dimensions in mm, hole counts and pitches, or a refusal reason. Entity filters apply only to the list. Viewer uses the declared units |
| `read_fabrication_check` | `content`, named                                              | Most recent completed check for a job folder or originally selected `path`. Returns the saved summary, versioned sources, parts and findings. `offset` 0 to 200 and `limit` 1 to 50 (default 20) page parts and findings together. All sources must still match and be in scope. No model runs                                                                                                                                                                                                     |
| `read_sqlite`            | `content`, named                                              | Read-only, immutable, file-coordinated SQLite inspection (up to 2 GB): list tables, views and `CREATE` schema (`kind: "tables"`, default), or page rows (`kind: "rows"`, `table` up to 1,024 characters, `offset` 0 to 10,000,000, `limit` 1 to 200, default 100). Returns the file's `version`; stored SQL never runs                                                                                                                                                                             |
| `list_archive`           | `content`, named                                              | Lists ZIP and TAR entries without extracting to disk: `offset` 0 to 20,000, `limit` 1 to 500 (default 200)                                                                                                                                                                                                                                                                                                                                                                                         |
| `read_archive_entry`     | `content`, named                                              | Reads bounded UTF-8 text (untrusted file data) from one ZIP or TAR `entry` (up to 4,096 characters; `maxBytes` 1 to 262,144, default 65,536) without extracting; trims trailing incomplete UTF-8 bytes and refuses unsafe paths, binary entries, invalid UTF-8 and private keys (PEM, OpenSSH, OpenPGP and DER)                                                                                                                                                                                    |
| `git_status`             | `metadata`                                                    | Git status of the checkout that contains `path`                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `git_diff`               | `metadata`, `content`, named                                  | A bounded tracked-file diff against `base`, a branch or commit up to 300 characters (default `HEAD`)                                                                                                                                                                                                                                                                                                                                                                                               |
| `read_terminal`          | `terminal-read` and a [terminal read grant](#terminal-output) | A terminal's folder and the last 128,000 characters it showed. `id` is the terminal plane's ID from `list_planes`                                                                                                                                                                                                                                                                                                                                                                                  |

When `search_files` omits `content`, it searches document text if the client holds `content`, and
returns no passages. Read `coverage.state` and `coverage.reasons` before treating an empty result as
complete. `scanLimited` reports the 20,000-candidate limit. `coverage.roots` includes only
authorized indexed roots within the requested folder.

For [editable media](media.md), `inspect_file` reports duration in seconds, available streams,
codecs, pixel dimensions, sample rate and channel count when known. Set `media: true` to read a
`.ts` file as a transport stream. Other `.ts` files open as text. Media coverage is partial because
stream information does not describe the recording's contents.

`git_status` and `git_diff` run system Git 2.36 or later inside a macOS sandbox that denies writes,
network access and child processes. A repository that configures `filter.*.clean`, `smudge` or
`process` is refused. Both tools fail on other platforms, in the Mac App Store build and while
**Settings → Browsing → Git → Show Git status** (`settings.git.enabled`) is off. Use the Git review
plane in those cases.

### Move around the workspace

| Tool                       | Needs        | What it does                                                                                                        |
| -------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------- |
| `propose_open_path`        | `navigation` | Opens a granted `path`; `placement` is `current` (default), `root` or `linked`                                      |
| `propose_selection`        | `navigation` | Selects up to 2,000 `paths`, all in the captured folder; empty `paths` clears the selection                         |
| `propose_focus_plane`      | `navigation` | Focuses a granted plane of the active workspace by `paneID`                                                         |
| `propose_workspace_switch` | `navigation` | Switches to a workspace by `workspaceID` or exact unique `name` (one of the two); every plane in it must be granted |

A named client with `navigation` moves at once and gets `requiresUserReview: false`; opening a
`viewer.project.jsonc` file or a `.viewer-tour.jsonc` tour still waits for review, because each
opens many planes. The shared connection's navigation always waits.

### Propose changes

| Tool                  | Needs                                                 | What it does                                                                                                                                                                                                                      |
| --------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `propose_command`     | `propose`                                             | Proposes a command from `list_commands` for the captured folder and selection                                                                                                                                                     |
| `propose_config`      | `propose`                                             | Proposes up to 100 configuration patches, previewed against the client's scoped configuration and checked against the real configuration at approval; see [configuration an agent may change](#configuration-an-agent-may-change) |
| `propose_transform`   | `propose`, `content`                                  | Proposes an image, PDF, PDF pages, media or layout export: `sources` (1 to 16), `destination` folder, output `name` and a typed `plan`. Creates a new file                                                                        |
| `run_action`          | `propose`; `content` for a recipe that reads contents | Starts a recipe (`recipeID`) on up to 2,000 `sources`, with optional `instructions` (up to 12,000 characters) and `recursive`. Returns `applyRequiresUserReview: true`                                                            |
| `ask_in_words`        | `metadata`, `propose`                                 | Asks the person's model to turn a `prompt` (up to 12,000 characters) into a checked command proposal; nothing runs                                                                                                                |
| `propose_task_create` | `propose`, `navigation`                               | Proposes a worktree and task area: `name`, `repo`, destination `path`, `branch`, optional `base` or `existing`, and `workspace`. The terminal stays stopped                                                                       |

`propose_task_create` is available in the direct build only, and a prepared task expires after 5
minutes.

`propose_transform` accepts `image` and `pdf` plans for one source, and `media`, `pdf-pages` and
`layout` plans for 1 to 16 sources. The `name` must end with the format's extension. Sources must be
regular files; existing files are kept.

`run_action` and `ask_in_words` reach a model only when the person has turned on **Allow
agent-started actions to send the same data** for it ([Add a model](#add-a-model)).

### Run workflows

| Tool              | Needs                                   | What it does                                                                                                                            |
| ----------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `read_workflow`   | `metadata`, `content`, named            | Reads and validates a granted workflow `file` without running it                                                                        |
| `run_workflow`    | `metadata`, `content`, `propose`, named | Runs a workflow `file` for the focused granted folder, with optional `bindings` (name to absolute path). Mutation steps prepare reviews |
| `list_workflows`  | `metadata`, `content`, named            | The client's own workflow runs that its current folders still cover                                                                     |
| `get_workflow`    | `metadata`, `content`, `propose`, named | Reads one of the client's runs by `id`                                                                                                  |
| `resume_workflow` | `metadata`, `content`, `propose`, named | Resumes one of the client's runs                                                                                                        |
| `cancel_workflow` | `metadata`                              | Cancels one of the client's runs                                                                                                        |

The workflow format is in [workflows and watch rules](automation.md).

### Follow up

| Tool              | Needs                                      | What it does                                                                                              |
| ----------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `list_proposals`  | Any client                                 | Recent proposals created by the client (`limit` 1 to 100, default 50): `id`, `kind`, `title` and `status` |
| `get_proposal`    | Any client                                 | The status of the client's own proposal by `id`                                                           |
| `cancel_proposal` | Any client                                 | Cancels the client's own pending or running proposal; completed output stays                              |
| `list_tasks`      | Any client                                 | Recent recipe tasks started by the client whose sources stay granted (`limit` 1 to 100, default 50)       |
| `get_task`        | Any client; `content` for a content recipe | The client's own recipe task by `id`                                                                      |
| `cancel_task`     | Any client                                 | Cancels the client's own recipe task                                                                      |

A proposal's `status` is `review`, `running`, `completed`, `failed`, `rejected` or `cancelled`. Poll
`get_proposal` until it is one of the last four. There are no change notifications.

### Speech models

| Tool                     | Needs                       | What it does                                                                 |
| ------------------------ | --------------------------- | ---------------------------------------------------------------------------- |
| `speech_models`          | `metadata`                  | The local speech model catalog and what is installed                         |
| `speech_status`          | `metadata`                  | The same catalog and installation state                                      |
| `propose_speech_install` | `propose`                   | Proposes downloading a pinned catalog `model`                                |
| `propose_speech_use`     | `propose`                   | Proposes choosing an installed `model`                                       |
| `propose_speech_import`  | `propose`, `content`, named | Proposes importing a granted `source` file that matches the model's checksum |

None of them records, opens the microphone or installs a program. [Speech](speech.md) has the
catalog.

### Session reports

| Tool             | Needs      | What it does                                                                         |
| ---------------- | ---------- | ------------------------------------------------------------------------------------ |
| `report_session` | `metadata` | Saves the agent's own transcript, status and file or diff links for a granted folder |

The format is in [Report a session](#report-a-session).

## Connect an agent

Viewer must be running: the agent starts Viewer's executable with `--mcp`, which relays to the open
app over a private socket. If the agent client cannot use MCP, the [`viewer` CLI](cli.md) uses the
same connection and token.

### Named client or shared connection

| Connection        | Credential                               | Folders and capabilities | Use it for                                                   |
| ----------------- | ---------------------------------------- | ------------------------ | ------------------------------------------------------------ |
| Named client      | Its own token, shown once                | Its own                  | Each agent you connect. Content tools and workflows need one |
| Shared connection | Viewer's agent token, replaced on demand | Shared by every holder   | One agent that only discovers, searches and proposes         |

Viewer keeps up to 100 named clients, revoked ones included. To make room,
[remove a revoked client](#remove-a-client).

### Connect a named client

1. Choose **Viewer → Settings…** (**⌘,**), then **Agents**.
2. Turn on **Allow local agent clients**. A system dialog, **Allow local agent clients to use
   Viewer?**, lists the shared connection's folders and capabilities. Choose **Allow**.
3. Under **Agent clients**, in **New client**, enter a **Name**.
4. Use **Choose Folder…** to add each folder the agent may use. Adding an agent folder always opens
   the native macOS folder panel.
5. Turn on the capabilities it needs. A new client starts with **Metadata and discovery** only.
6. Set **Maximum returned content (MiB)**, 1 to 8, and **Tasks at a time**, then choose **Create
   Client**.
7. Choose **Copy** under the configuration and paste it into the agent client's MCP settings. The
   key is shown only once.
8. Restart or reload the agent client so it starts the server.

To change a client later, choose **Permissions**, edit, then **Save Permissions**.

### Connect through the shared connection

1. Turn on **Allow local agent clients** and choose **Allow**, as above.
2. Open **Shared connection** and choose **Authorize Folder…** for each folder. The folder panel is
   the approval.
3. Under **What the connection may do**, turn on what it needs. Adding a capability asks **Allow the
   shared agent connection more?**; choose **Allow**.
4. Choose **Generate MCP Configuration**, then **Copy**, and paste it into the agent client.

**Generate MCP Configuration** is available once access is on and a folder is authorized. Each use
makes a new token: it disconnects streams using the shared token (named clients stay connected),
stops the shared connection's work and revokes its terminal read grants.

### The client configuration

Both buttons produce this JSON, with the path of the running Viewer and a 64-character hexadecimal
token:

```json
{
  "mcpServers": {
    "viewer": {
      "command": "/Applications/Viewer.app/Contents/MacOS/Viewer",
      "args": ["--mcp"],
      "env": {
        "VIEWER_AGENT_TOKEN": "<64 hexadecimal characters>"
      }
    }
  }
}
```

When Viewer runs with `VIEWER_DATA_DIRECTORY` set, `env` carries it too. A client configured with a
command line runs the same `command` and `args` with `VIEWER_AGENT_TOKEN` in its environment. Keep
the token private: anyone holding it acts as that client.

### Folders

- Viewer itself must be able to read the folder; see
  [Allow access to your folders](../guides/install.md#allow-access-to-your-folders).
- Each client and the shared connection hold up to 100 folders. Subfolders are included.
- Viewer's own data folder cannot be an agent folder.
- A path outside the folders, missing or denied gets the same answer, so an agent cannot probe the
  disk.
- A named client's folder stays bound to its real path when saved; if it is later replaced by a
  symbolic link, requests there are refused until you save the client's folders again in Settings.

### Capabilities

| Capability       | Named client label          | Shared connection label                                | Allows                                                                               |
| ---------------- | --------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `metadata`       | **Metadata and discovery**  | **Names, sizes, dates and available tools**            | Discovery, names, sizes, dates, configuration reads, session reports                 |
| `content`        | **Read file contents**      | **Search document text and run actions that read it**  | Named: every content tool. Shared: document-text search, content recipes and exports |
| `navigation`     | **Navigate without review** | **Propose opening folders and files, for your review** | Opening, selecting, focusing and switching; at once for a named client               |
| `propose`        | **Propose changes**         | **Propose commands and changes, for your review**      | Commands, configuration, exports, recipes, tasks and speech setup, all reviewed      |
| `terminal-read`  | **Read terminal output**    | **Read terminal output, where granted**                | `read_terminal`, with a terminal read grant                                          |
| `execute`        | Not offered                 | Not offered                                            | Nothing                                                                              |
| `terminal-write` | Not offered                 | Not offered                                            | Nothing                                                                              |

When agents are turned on and the shared connection has no capabilities yet, it gets `metadata`,
`navigation` and `propose`.

### Terminal output

Terminal output needs its own grant on top of `terminal-read`:

1. Select the client (**Permissions**), or open **Shared connection**.
2. Under **Agent permissions**, choose the folder in **Grant for folder**.
3. Turn on **Read terminal output**.

The grant covers terminals started in that folder, including after they change to another folder.
Git action terminals stay private. **Existing grants** lists and revokes them.

### What config.jsonc can do

`settings.agents` in [config.jsonc](configuration.md) only asks:

- `enabled: true` shows **config.jsonc turns agents on; they stay off until you allow it here.**
- A folder in `roots` appears under **Shared connection** marked **Requested in config.jsonc**, with
  **Allow…**, which asks **Allow agents to use this folder?**
- `enabled: false`, or removing a folder, applies at once.
- `allowLayout` is reserved and authorizes nothing.

Tokens, approvals and terminal read grants are kept in private app data, never in config.jsonc.
After an update from the first access format, Viewer asks for one new approval: turn **Allow local
agent clients** on again.

### Watch and stop

- **Activity** on a client shows its recent tool calls and reviews, newest first.
- **Stop Tasks** cancels the client's proposals, recipe tasks and workflows.
- **Revoke** retires the client, its token and its grants.
- **Remove** on a revoked client clears it from the list.
- Saving a client's permissions stops its work.
- Turning access off, or removing a shared folder or capability, stops every client's work.
- Turning access back on does not resume canceled work.

### Remove a client

1. In **Settings → Agents**, under **Agent clients**, choose **Revoke** on a client you no longer
   use, then **Revoke** again to confirm. Its row then reads **Revoked**.
2. Choose **Remove** on that row.

Removing forgets the client's name, folders and capabilities, and its **Activity** is no longer
listed. Sessions it reported stay in their tasks. Only a revoked client can be removed, and only
from Settings: no agent tool or CLI command removes a client.

At 100 clients, **Create Client** is off and Settings says how many are active and how many revoked,
for example **Viewer keeps up to 100 agent clients and has 100: 63 active and 37 revoked. Remove a
revoked client, then create this one.** When all 100 are active, it asks you to revoke one first.

## What the person reviews

| Request                               | Review in Viewer                                         | Then a system dialog         |
| ------------------------------------- | -------------------------------------------------------- | ---------------------------- |
| `propose_command`                     | **Run Action**, or **Move to Trash** for a removal       | **Run** or **Move to Trash** |
| `propose_config`                      | **Apply Changes**                                        | **Change**                   |
| `propose_task_create`                 | **Create Task**                                          | **Create Task**              |
| `propose_speech_*`                    | **Download Model**, **Import Model** or **Choose Model** | The same label               |
| `propose_transform`                   | **Export**                                               | None                         |
| `run_action`, workflow mutation steps | **Action Tasks**: **Apply _n_ Changes**                  | None                         |
| Navigation, shared connection         | The proposal's title, such as **Open Path**              | None                         |
| Navigation, named client              | None, except opening `viewer.project.jsonc` or a tour    | None                         |

The review names the requesting client (or **Chat**, or **Shared agent connection**), and the system
dialog names the same requester. Every review dialog opens with keyboard focus on **Reject**,
**Cancel** or **Discard** and resets focus there when moving to the next queued proposal, so
pressing Return or Space by mistake never approves a request.

The review ends with what approving does for that request and that target, and whether a system
dialog follows. For example, a command on two selected items reads **After Run Action, a system
dialog asks once more. Then “Rename” runs on the 2 selected items.**, and an export reads **Export
saves Photo.png as a new file in /work/Exports. The sources and existing files are kept. No system
dialog follows: this review is the approval.** An export only adds a file, so no dialog follows it.
Large Trash confirmations keep whole lines within 6,000 characters, followed by the count of
remaining items and the closing note.

**Reject** or closing the review rejects the proposal. Before anything runs, Viewer checks again
that the folder, selection, file identities and action definition are what was reviewed. A change
fails the proposal; it never retargets a new selection.

When an agent command or navigation runs in a window, the desktop issues a per-request dispatch ID
and a deadline. Your own actions in that window stay separate and are never counted as the agent's,
and an agent request cannot elevate to a person's action, including across multi-step sequences.

## What an agent cannot do

- **Run programs.** No shell scripts, executables, terminal profiles, external apps or terminal
  input. A custom action that runs one is refused, also through a sequence. `write_terminal` is not
  listed and always fails, and execution grants cannot be saved.
- **Delete anything.** Removal is the `trash` command on an exact selection in the captured folder.
  It needs the review and the system dialog every time, and goes to the system Trash only.
- **Remove protected items.** Trash contents, a granted folder itself, Home, a whole disk and system
  folders (`/Users`, `/System`, `/Library`, `/Applications`, `/Volumes`, `/private`, `/usr`, `/bin`,
  `/sbin`, `/etc`, `/tmp`, `/var`) are refused. A folder and its contents must fit within 10,000
  entries.
- **Replace an existing item.** Choose **Keep Both** or **Skip** at a conflict. Removing the
  existing item requires its own review, even on a volume with a Trash.
- **Move an original across volumes.** Copy it first, check the copy and propose moving the original
  to the Trash separately. On a volume without a Trash, the original stays in place.
- **Empty or browse the Trash, or use file Undo.** Only the person can choose **Empty Trash…** in
  the Trash window, after a native confirmation; no agent tool, CLI verb, workflow or custom action
  reaches it.
- **Run Git actions.** Staging, committing, pulling and pushing are the person's.
- **Paste.** The clipboard is outside the captured selection; use `copy-to` or `move-to`.
- **Save nestings, DXF corrections, handoffs or mail attachments.** `propose_transform` refuses
  them: nestings are saved from the Layout plane, corrections from a reviewed fabrication check,
  handoffs are exported from a fabrication check, attachments are saved from the message preview.
- **Read Viewer's private data.** Credentials, grants, recovery files and saved transcripts are
  outside every file tool.
- **Grant itself access.** Editing config.jsonc, imported configuration, custom-action aliases and
  saved grants cannot add folders, capabilities or execution.
- **Use the browser's signed-in sessions, start a local server, dictate or speak a request.**

### Commands an agent may propose

`list_commands` returns those of these that the captured folder and selection offer. Everything else
is refused, including commands added later.

| Kind              | Commands                                                                                                                                                                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Files             | `trash`, `duplicate`, `compress`, `extract`, `make-alias`, `rename`, `new-folder`, `new-file`, `new-folder-with-selection`, `copy-to`, `move-to`                                                                                                         |
| New copies        | `rotate-copy-left`, `rotate-copy-right`, `convert-jpeg`, `convert-png`, `images-to-pdf`                                                                                                                                                                  |
| Dialogs           | `new-workspace`, `rename-workspace`, `new-task-from-branch`, `lay-out`, `nest-parts`                                                                                                                                                                     |
| Inspect           | `copy-path`, `path`, `add-to-basket`, `calculate-size`, `info`, `tags`, `inspect-file`, `related-files`, `quick-preview`, `native-quick-look`                                                                                                            |
| Select and find   | `select-all`, `invert-selection`, `refresh`, `hidden`, `search`, `find-file`, `go-to`, `back`, `forward`, `parent`                                                                                                                                       |
| Planes and layout | `linked`, `another-plane`, `frame-plane`, `frame-all`, `dock`, `arrange-horizontal`, `arrange-vertical`, `plane-notes`, `plane-sidebar`, `toggle-sidebar`, `focus-mode`, `profile-restore`, `wrap-file-names`, `reset-list-columns`, `reset-folder-view` |
| Prefixes          | `view-…`, `column.…`, `group.…`, `sort.…`, `recipe.…`                                                                                                                                                                                                    |
| Profiles          | `profile.focus`, `profile.present` and `profile.full`                                                                                                                                                                                                    |
| Settings          | `setting.<path>` and `setting.<path>=<value>` for an on/off or choice setting an agent may also change as configuration                                                                                                                                  |
| Custom actions    | `custom.<id>` for a built-in command, a recipe, or a sequence of built-in command IDs without arguments and without Trash                                                                                                                                |

`parent-plane` and `view-open-plane` are refused; use `propose_focus_plane`. A custom action changed
while its proposal waited fails at approval with
`Action configuration changed. Ask the agent for a new proposal.` One changed after approval fails
with `The action changed after it was reviewed. Ask the agent for a new proposal.`

### Configuration an agent may change

`propose_config` and `setting.` commands accept only these paths and anything below them:
`settings.appearance`, `settings.browsing.mode`, `sort`, `descending`, `group`, `columnWidth`,
`density`, `foldersFirst`, `showHidden`, `newPlaneLocation`, `newPlanePath`,
`emptyWorkspaceLocation` and `emptyWorkspacePath`, `settings.folders`, `settings.previews`,
`settings.recipes`, `settings.savedSearches` and `ui`.

A patch is `{ "path": "settings.browsing.mode", "value": "columns" }`. Use `keys` (up to 10) for a
key that contains dots, such as a folder path:
`{ "path": "", "keys": ["settings", "folders", "/absolute/path"], "value": { "mode": "list" } }`.

## Limits and errors

### Limits

| Limit                               | Value                                                                                   |
| ----------------------------------- | --------------------------------------------------------------------------------------- |
| One request                         | 65,536 bytes on one line, `paths` and `sources` lists included                          |
| Result size                         | **Maximum returned content**: 1 to 8 MiB, default 4; shared: 4 MiB                      |
| One reply                           | 17 MiB (17,825,792 bytes) on one line                                                   |
| Named clients                       | 100, revoked ones included                                                              |
| Concurrent requests per client      | **Tasks at a time**: 1 to 20, default 4; shared: 20 (applies to `run_action` tasks too) |
| Order                               | One connection's requests are answered one at a time, in order                          |
| Waiting replies per `--mcp` process | 100                                                                                     |
| Time per request                    | 120 seconds; timeout cancels in-flight reads and skips queued proposals                 |
| Proposals waiting for review        | 100 across all clients                                                                  |
| Pending task proposals              | 100; a prepared task expires after 5 minutes                                            |
| Task areas per workspace            | 50                                                                                      |
| Path                                | 32,768 characters                                                                       |
| Captured selection                  | 2,000 items; with more selected, `list_commands` is empty                               |
| Concurrent Git reads                | 8                                                                                       |
| Activity                            | The last 1,000 calls are kept; **Activity** shows 50                                    |

A result reaches the agent as JSON text inside a JSON string, where each quote and backslash is
escaped once more, so a reply can take twice the result's size: 17 MiB holds any result within 8
MiB. A client saved with a larger **Maximum returned content** reads as 8 MiB.

### Protocol

The `--mcp` process speaks newline-delimited JSON-RPC 2.0 on standard input and output.

| Method            | Reply                                                                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `initialize`      | `protocolVersion` echoes `2026-07-28`, `2025-11-25` or `2025-06-18`; any other version gets `2025-11-25`. `serverInfo.name` is `viewer` |
| `tools/list`      | Every tool on this page with its input JSON Schema                                                                                      |
| `tools/call`      | `{ "content": [{ "type": "text", "text": "<JSON result>" }] }`                                                                          |
| `ping`            | `{}`                                                                                                                                    |
| `notifications/…` | No reply                                                                                                                                |
| Anything else     | Error `Unsupported MCP method.`                                                                                                         |

Tool failures come back as JSON-RPC errors, not as results. Code `-32700` is invalid JSON, `-32600`
an invalid request or one over 65,536 bytes (preserving the request `id` when present), and `-32603`
everything else, with Viewer's message.

### Errors

The `--mcp` process prints these on standard error and exits with status 1:

| Message                                                                                                              | Meaning                                                                                      |
| -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `Set VIEWER_AGENT_TOKEN to the token shown in Viewer Settings.`                                                      | The client configuration has no token                                                        |
| `Can’t connect to Viewer. Open Viewer and allow agent access in Settings → Agents.`                                  | Agent access was never turned on                                                             |
| `Viewer is not running. Open Viewer (/Applications/Viewer.app), then start the agent again.`                         | Viewer quit or ended. The path is the Viewer that last ran, or else the one the agent starts |
| `… This agent starts another copy, at …`                                                                             | Added when the agent's configuration names another copy of Viewer than the one that last ran |
| `Agent access is off in Viewer. Turn on Allow local agent clients in Settings → Agents, then start the agent again.` | Viewer runs with agent access off                                                            |
| `Viewer is running, but its agent connection has closed. Quit and reopen Viewer, then start the agent again.`        | The socket went while Viewer kept running                                                    |

Viewer marks its connection record in its own data, atomically, before the socket goes: as it quits
or when agent access is turned off. An agent started later reads why. A record left by a Viewer that
ended without quitting reads as not running once its process is gone.

Calls fail with these:

| Message                                                                                                          | Meaning                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Agent access is disabled or its token is invalid.`                                                              | Access is off, or the token was replaced or revoked                                                                                                                                                                                                                                                                       |
| `This file is outside the agent’s authorized folders.`                                                           | Outside the folders, missing or denied. Also when the person's focused plane or selection is outside them, for any command, navigation, export, `ask_in_words` or `run_workflow` call. Adds `A granted folder moved behind a link; save the client’s folders again in Settings.` when a named client's root became a link |
| `Unknown agent tool. Call tools/list to see available tools.`                                                    | The tool name is not in Viewer's catalog                                                                                                                                                                                                                                                                                  |
| `This agent client has no … capability.`                                                                         | Turn the capability on under **Permissions**                                                                                                                                                                                                                                                                              |
| `The shared connection has no … capability. Allow it in Settings → Agents.`                                      | Turn it on under **What the connection may do**                                                                                                                                                                                                                                                                           |
| `Use a named client with content permission.`                                                                    | A content tool called through the shared connection                                                                                                                                                                                                                                                                       |
| `Focus a granted files plane in Viewer first.` or `Open a workspace in Viewer first.`                            | No workspace window is open and ready in Viewer                                                                                                                                                                                                                                                                           |
| `Workspace not found or outside the agent’s authorized folders. Call list_workspaces to see visible workspaces.` | `list_planes` asked for a workspace ID that does not exist or has no granted planes                                                                                                                                                                                                                                       |
| `Command is unavailable in the captured context.`                                                                | The ID is not in the current `list_commands`                                                                                                                                                                                                                                                                              |
| `Agents cannot propose “…”. Ask the person to run it themselves.`                                                | The command is not on the agent list                                                                                                                                                                                                                                                                                      |
| `Selection changed. Ask the agent for a new proposal.`                                                           | A file changed identity before the proposal ran                                                                                                                                                                                                                                                                           |
| `The source changed. Read it again.`                                                                             | The file changed while it was read                                                                                                                                                                                                                                                                                        |
| `Agent permissions changed while this request was running. Try again.`                                           | Access, folders or capabilities changed during the call                                                                                                                                                                                                                                                                   |
| `This client already runs as many requests as it may. Wait for one to finish.`                                   | Too many calls at once                                                                                                                                                                                                                                                                                                    |
| `Review or stop a task before starting another.`                                                                 | The client's recipe tasks fill its budget                                                                                                                                                                                                                                                                                 |
| `The read_content result is 5.3 MiB, over this client’s read budget of 4 MiB. …`                                 | Ask for less, as the message says; see below                                                                                                                                                                                                                                                                              |
| `The reply is … bytes, over the 17,825,792 one reply to an agent may take. …`                                    | A reply too long for the relay. A result within its budget never is                                                                                                                                                                                                                                                       |
| `Review pending proposals before submitting another.`                                                            | 100 proposals are waiting                                                                                                                                                                                                                                                                                                 |
| `Proposal belongs to another actor.`                                                                             | The ID is another client's                                                                                                                                                                                                                                                                                                |
| `Allow agents to send this data to the provider in Settings → Models before an agent runs this action.`          | The model's agent permission is off                                                                                                                                                                                                                                                                                       |
| `Viewer request timed out.`                                                                                      | No reply within 120 seconds                                                                                                                                                                                                                                                                                               |
| `Viewer disconnected. Reconnect to the running app.`                                                             | Viewer quit, or access was turned off                                                                                                                                                                                                                                                                                     |
| `Viewer sent a reply over 17,825,792 bytes, more than this agent connection carries. …`                          | Another version of Viewer sent a reply the relay does not accept, and the connection closed                                                                                                                                                                                                                               |
| `Too many pending requests.`                                                                                     | 100 replies are already waiting in this `--mcp` process                                                                                                                                                                                                                                                                   |
| `Terminal output needs a separate read grant in Settings → Agents.`                                              | `read_terminal` without a terminal read grant for that folder                                                                                                                                                                                                                                                             |
| `Git is disabled in Settings.`                                                                                   | **Show Git status** is off, or this is the Mac App Store build                                                                                                                                                                                                                                                            |
| `Git inspection has reached its concurrent request limit. Retry after another request finishes.`                 | 8 Git reads are already running                                                                                                                                                                                                                                                                                           |
| `Branch task creation is available in the direct build only.`                                                    | `propose_task_create` in the Mac App Store build                                                                                                                                                                                                                                                                          |

A result over its budget names its size and the budget, then what to ask for instead: fewer rows
(`limit`, `offset`) for `query_table` and `read_fabrication_check`, fewer entities or no points or
measurements for `read_drawing_geometry`, the passages through `search_files` with `content: true`
for `read_content` and `inspect_file`, a narrower query or a later `offset` for `search_files`, and
otherwise a smaller range, fewer files or a summary. A named client's message suggests raising
**Maximum returned content** to the size that holds the result; the shared connection's points to a
named client; past 8 MiB it says no client can return it. Sizes that round alike are given in bytes.

## Report a session

Tasks can show a session an agent reports. `report_session` uses the client's identity and a granted
folder. It does not start an agent, open a plane or grant access.

```json
{
  "sessionID": "homepage-review",
  "directory": "/work/project",
  "title": "Review homepage change",
  "sequence": 1,
  "status": "waiting",
  "entries": [
    {
      "id": "message-1",
      "role": "assistant",
      "text": "The change is ready to review.",
      "links": [{ "kind": "file", "path": "/work/project/index.html", "line": 12 }]
    }
  ]
}
```

| Field       | Rule                                                                                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `sessionID` | 1 to 128 characters, private to the client                                                                                          |
| `directory` | An ordinary granted folder, not a link. The session stays bound to it                                                               |
| `title`     | 1 to 200 characters                                                                                                                 |
| `sequence`  | A positive integer that grows with each report. Repeating the last report unchanged is accepted                                     |
| `status`    | `working`, `waiting`, `done` or `failed`; shown as **Reported** with the time                                                       |
| `entries`   | Up to 8 per report. `id` 1 to 128 characters, `role` `user`, `assistant` or `tool`, `text` up to 8,000 characters, up to 16 `links` |
| `links`     | `kind` `file` or `git-diff`, a granted absolute `path`, optional `line`                                                             |

A report is at most 48 KB. An entry ID cannot be rewritten; new IDs are appended. Viewer keeps up to
100 sessions, 500 entries each and 8 MiB in all; at 100 sessions, a new report evicts the least
recently updated `done` or `failed` session and refuses when all 100 are `working` or `waiting`.
Links open the checkout as it is now, not a saved patch. Report only text the person may read: no
credentials and no hidden reasoning. Revoking a client blocks new reports and keeps the saved ones.

## Add a model

Models are added in **Settings → Models**; [Add a model](../guides/automate.md#add-a-model) has the
steps.

| Label                                                 | What it does                                                                                                                                                 |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Add Model**, then **Set Up Model**                  | Adds a provider: OpenAI, Anthropic, z.ai, DeepSeek, Qwen, Gemini, OpenRouter, Meta or **Local endpoint**                                                     |
| **Default for Ask Viewer**                            | The model that answers requests in words and reads spoken requests into plans                                                                                |
| **Data access**                                       | What the provider may receive                                                                                                                                |
| **Allow Selected Data**                               | Approves the chosen level, after a system dialog (**Allow**)                                                                                                 |
| **Revoke Access**                                     | Withdraws it                                                                                                                                                 |
| **Allow agent-started actions to send the same data** | Lets `ask_in_words`, agent recipes and agent workflows use the model, after a system dialog (**Allow**). Choosing **Allow Selected Data** again turns it off |
| **Reasoning effort**                                  | How long the model reasons before it answers; shown only for a provider that takes it, such as Meta                                                          |
| **Outlines with SAM**                                 | The SAM model a local server also answers, such as `sam-3.1`; shown only for **Local endpoint**                                                              |

| Level       | Label in **Data access** | Includes                                                          |
| ----------- | ------------------------ | ----------------------------------------------------------------- |
| `names`     | **Names and metadata**   | Filenames and file metadata                                       |
| `excerpts`  | **Document excerpts**    | Names, metadata and document excerpts                             |
| `full-text` | **Full document text**   | Names, metadata and extracted document text                       |
| `images`    | **Text and pictures**    | Names, metadata, document text, photos and rendered drawing pages |

Each choice shows its full scope. Selecting a level changes the pending choice; **Allow Selected
Data** grants it. The current allowed scope remains visible separately.

Each level includes the ones above it. Pictures come last: an approval of `full-text` never sends a
photo or a drawing page. Pictures go only to providers that use the Chat Completions API, each one
an `image_url` part of the message after its text; OpenAI and Anthropic refuse them with "Viewer
does not send pictures to OpenAI yet." One request sends at most 16 pictures, each up to 4 MB and 16
MB together.

**Meta** uses `https://api.meta.ai/v1` and starts with the model `muse-spark-1.3`. Its key is
entered here, apart from the key for Meta speech in **Settings → Speech**. Answers are held to the
schema with a strict `json_schema`, and either reply envelope is read: `choices[0].message.content`
or `completion_message.content`. Its segmentation model, SAM 3.1, answers through the same
provider's `/responses` route, with the same key and under the same `images` approval, since it
receives the same pictures.

**Anthropic** uses `https://api.anthropic.com/v1` and the Messages API. The answer comes back as a
call to one tool, `propose`, declared with the answer's schema as its input. The request leaves the
call to the model (`"tool_choice": {"type": "auto", "disable_parallel_tool_use": true}`) and asks
for it in the instructions, because Claude's newer models, among them Claude Opus 5.5, Claude Sonnet
5.5 and Claude Fable 5.2, refuse a request that forces a tool call. A reply without that call is
shown as "The model did not return a structured proposal."; one that was declined, or cut off at its
output limit, as "The model response was refused or incomplete. Retry or edit the recipe."

**Reasoning effort** is sent as Chat Completions' `reasoning_effort`, and only to a provider that
takes it:

| Choice                       | Sent                            | Kinds  |
| ---------------------------- | ------------------------------- | ------ |
| **Provider default**         | Nothing: the API's own          | Any    |
| **Minimal: fastest answers** | `"reasoning_effort": "minimal"` | `meta` |
| **Low**                      | `"reasoning_effort": "low"`     | `meta` |

It is saved as the provider's `effort` in [config.jsonc](configuration.md#models-and-recipes); a
value its kind does not take is refused. A request waits 120 seconds for an answer; a
[laser-job check](fabrication.md#what-is-sent) waits 240.

A **Local endpoint** that also serves SAM names its model in **Outlines with SAM**, saved as the
provider's `segmentation`. A [laser-job check](fabrication.md#outlines) read by that provider then
asks its `/responses` route to outline features as Meta's SAM 3.1 does, with the provider's own key,
if it has one, and under its own `images` approval. Only a local provider takes `segmentation`;
Meta's endpoint stays `https://api.meta.ai/v1`.

A named cloud provider uses its own endpoint; Qwen accepts its regional and workspace endpoints.
**Local endpoint** accepts HTTPS, or HTTP to `localhost`, `127.0.0.1` or `[::1]`. Changing the
endpoint or clearing the key revokes data access and stops running requests; removing a provider
clears its stored key too. A provider's agent-data approval and endpoint key binding recheck the
current data level, key and revision before taking effect, so a concurrent change cannot be approved
silently. In a Chat plane, model command proposals stay limited to the conversation's attached
folder scopes. The model's data permission, an agent's capabilities and macOS folder access are
three separate approvals.

### Ask Viewer by voice

A spoken request ([the steps](../guides/speech.md#ask-viewer-by-voice)) becomes a plan of commands
where the person spoke. Its transcript is data, as a document is: it can only pick commands offered
there.

| Stage    | What happens                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reading  | With the **Default for Ask Viewer** model allowed `names`, the model receives the words, up to 2,000 characters, the folder's path, up to 50 selected names and up to 600 commands there: each ID, label, what it acts on, such as "Job 1042", and the command it follows. The answer must match `spokenAnswerSchema`, sent as a strict `json_schema` to a provider that takes one. Without that model or its permission, or when it does not answer, Viewer matches the words to command labels and aliases itself, and says so |
| Checking | Each step is a command offered there, or one that follows an earlier step, such as **Prepare Cut Sheets** after **Check Laser Job…**: at most 6, each once, in order. A step naming a target its command does not act on, such as "Job 1043" where Job 1042 is shown, or a part of the request no command does, makes the plan wait for the person's press                                                                                                                                                                       |
| Running  | Steps run one after another on the folder and selection captured when the recording began, each once the one before is done: a check once it is graded                                                                                                                                                                                                                                                                                                                                                                           |

| Runs                  | Commands                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| At once               | `check-laser-job`, `check-cut-sheets`, `check-tour`, `quick-preview`, `native-quick-look`, `info`, `inspect-file`, `related-files`, `calculate-size`, `select-all`, `invert-selection`, `refresh`, `hidden`, `back`, `forward`, `parent`, `linked`, `another-plane`, `frame-plane`, `frame-all`, `dock`, `arrange-horizontal`, `arrange-vertical`, `toggle-sidebar`, `plane-sidebar`, `focus-mode`, `wrap-file-names`, and `view-…`, `sort.…`, `group.…` and `column.…` |
| On the person's press | Every other command offered there, such as `check-corrections`, `check-handoff`, `rename` and `trash`, and any command added later                                                                                                                                                                                                                                                                                                                                      |
| Never                 | What a model may not put in a line: workspace definitions and their commands, network sharing, terminals, other apps, Git actions, emptying the Trash, file Undo, pasting, and custom actions that run programs                                                                                                                                                                                                                                                         |

A plan that cannot run says why, and nothing runs:

| The plan                  | The panel says                                                             |
| ------------------------- | -------------------------------------------------------------------------- |
| Names a command not there | "The plan names “empty-trash”, which is not a command here."               |
| Has more than 6 steps     | "That is more than 6 steps. Ask for fewer at a time."                      |
| Names what may never run  | "Open in Terminal does not run from a spoken request: it uses a terminal." |
| Follows a check not in it | "Check a laser job first: this follows its check."                         |

A check runs at once only when its model may already receive pictures (`images`); see
[fabrication checks](fabrication.md#by-voice). A spoken request never changes data permission, audio
consent or agent grants. Agents cannot start one, and the check's next steps are not among the
[commands an agent may propose](#commands-an-agent-may-propose).

## For an agent reading this

1. Call `initialize`, then `tools/list` for the accepted fields, defaults and limits. Viewer checks
   paths, grants and combinations of fields when each tool runs.
2. Call `get_context` and `list_planes` to see where the person is. `list_commands` gives the
   command IDs for that place; never infer an ID from a label.
3. After a proposal, poll `get_proposal` until it is final, then read the context again. A reviewed
   change can move or rename files.
4. Expect a refusal for anything in [What an agent cannot do](#what-an-agent-cannot-do), and tell
   the person what they can do instead.

| To learn                                     | Read                                                                   |
| -------------------------------------------- | ---------------------------------------------------------------------- |
| Every command and where it lives             | [Features and where to find them](capabilities.md) and `list_commands` |
| The words Viewer uses                        | [Terms](terms.md)                                                      |
| How copies, moves, the Trash and Undo behave | [File operations](file-operations.md)                                  |
| Settings, defaults and ranges                | [Configuration](configuration.md); `read_config` for current values    |
| The query syntax of `search_files`           | [Search](search.md)                                                    |
| The workflow file format                     | [Workflows and watch rules](automation.md)                             |
| The same tools from a shell                  | [Terminal CLI](cli.md)                                                 |

**Related:** [Make repeated work a command](../guides/automate.md#connect-an-agent) ·
[Terminal CLI](cli.md) · [Custom actions](actions.md) · [Tasks and Git](tasks-and-git.md) ·
[Terminals](terminals.md) · [Private agent authority](../adr/0002-private-agent-authority-v2.md)

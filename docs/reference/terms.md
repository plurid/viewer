# Words Viewer uses

The words in Viewer's labels, guides and references, with where each shows in the app and where it
is taught. Every command, key and menu is in [Features and where to find them](capabilities.md).

**Index:** [Action](#commands-and-automation) · [Agent](#models-and-agents) ·
[Agent access](#three-separate-permissions) · [Branch task](#text-notes-and-tasks) ·
[Camera](#planes-and-the-space) · [Checklist](#text-notes-and-tasks) ·
[Checkpoint](#changes-and-recovery) · [CLI](#commands-and-automation) ·
[Columns preview](#looking-at-files) · [Command](#commands-and-automation) ·
[Command language](#commands-and-automation) · [Curated definition](#workspace-definitions) ·
[Declared command](#commands-and-automation) · [Defined workspace](#workspace-definitions) ·
[Definition key](#workspace-definitions) · [Docked](#planes-and-the-space) ·
[File overview](#suggestions) · [Files plane](#planes-and-the-space) ·
[Folder access](#three-separate-permissions) · [Found workspace](#workspace-definitions) ·
[Insight](#suggestions) · [Job](#changes-and-recovery) · [Journal](#changes-and-recovery) ·
[Layout of planes](#planes-and-the-space) · [Layout template](#workspace-definitions) ·
[Lens](#looking-at-files) · [Linked plane](#planes-and-the-space) · [Model](#models-and-agents) ·
[Model data](#three-separate-permissions) · [Model data levels](#models-and-agents) ·
[Note](#text-notes-and-tasks) · [Open workspace](#workspace-definitions) ·
[Plane](#planes-and-the-space) · [Prefix key](#commands-and-automation) ·
[Project](#planes-and-the-space) · [Proposal and review](#models-and-agents) ·
[Quick Preview](#looking-at-files) · [Receipt](#changes-and-recovery) ·
[Recipe](#commands-and-automation) · [Remembered planes](#workspace-definitions) ·
[Root plane](#planes-and-the-space) · [Scratch buffer](#text-notes-and-tasks) ·
[Sequence](#commands-and-automation) · [Space](#planes-and-the-space) ·
[Stop](#planes-and-the-space) · [Suggested](#suggestions) · [Task area](#text-notes-and-tasks) ·
[Tiled](#planes-and-the-space) · [Tour](#planes-and-the-space) · [Trash rule](#changes-and-recovery)
· [Undo and Redo](#changes-and-recovery) · [Watch rule](#commands-and-automation) ·
[Workflow](#commands-and-automation) · [Workspace](#planes-and-the-space) ·
[Workspace definition](#workspace-definitions) · [Worktree](#text-notes-and-tasks)

## Workspace definitions

- **Found workspace**: a defined workspace Viewer recognizes from folders you use. It opens one
  files plane and shows **Found** with its root in search and Manage. Finding stays private and
  never runs a command. _In Viewer:_ **Not a Workspace** in Manage hides one. _Learn:_
  [Workspaces Viewer finds](../guides/workspaces.md#workspaces-viewer-finds)

- **Open workspace**: a workspace in the saved session, with live plane records. Only open
  workspaces appear in agent discovery. _In Viewer:_ the workspace menu and **Change Workspace…**.
  _Learn:_ [Use several workspaces](../guides/workspaces.md#use-several-workspaces)
- **Defined workspace**: available to search and open, with no live workspace record until opened.
  _In Viewer:_ **Change Workspace…** and the workspace matches in **⌘K**. _Learn:_
  [Open a defined workspace](../guides/workspaces.md#open-a-defined-workspace)
- **Workspace definition**: the recipe in `workspaces.jsonc`, derived live from a VS Code Project
  Manager project, or found from folders you use. It names a root and planes. Command terminals
  offer **Run** and **Shell only**, plus **Run all** for the waiting commands. _In Viewer:_ **Edit
  Workspace Definitions** and **Settings → Configuration**. _Learn:_
  [Workspace definitions](configuration.md#workspace-definitions)
- **Definition key**: the stable path-shaped identifier derived from a `>`-separated project name,
  such as `sample/tools/sample-cli`. _In Viewer:_ the detail below a defined workspace's name.
  _Learn:_ [Workspace definitions](configuration.md#workspace-definitions)
- **Curated definition**: a definition marked `curated: true`. Saving asks for **Save over
  definition** confirmation and keeps the marker. Opening it does not rewrite it. _Learn:_
  [Workspace definitions](configuration.md#workspace-definitions)
- **Layout template**: a saved set of plane kinds that adds planes to the current workspace. It is
  distinct from a workspace definition and a folder's `viewer.project.jsonc` project. _Learn:_
  [Space, tiling and tours](configuration.md#space-tiling-and-tours)
- **Remembered planes**: the private snapshot kept by **Close Workspace**. Reopening the definition
  restores it; **Forget remembered planes** makes the next open use the definition. _Learn:_
  [Close and remember a workspace](../guides/workspaces.md#close-and-remember-a-workspace)

## Planes and the space

- **Plane**: one open view in a workspace: a folder, a file, a note, unsaved text, a terminal, a web
  page, a search, a chat, Git changes, the Journal and more. Closing a plane closes the view; the
  file stays, and a note keeps its text. _In Viewer:_ each plane's header, with its title, **Frame
  plane**, **Dock plane** and **Close plane** (**×**). _Learn:_
  [Keep your work together](../guides/workspaces.md)
- **Files plane**: a plane that browses a folder: its files in a view such as List or Columns, with
  its own navigation, history, selection and search. It shows a folder; **New Folder…** creates one
  on disk. _In Viewer:_ **New Files Plane**, **+** in the title bar, **Open in Another Plane**.
  _Learn:_ [Browse and organize](../guides/files.md)
- **Linked plane**: a plane opened from another, such as a file opened from its folder. It is that
  plane's child: a line joins them, **Back to parent plane** (**⌥⌘↑**) returns to the parent, and
  opening the same file again in that branch shows the plane it already has. _In Viewer:_ **Open
  Linked Plane**, **Related planes** in the header, **View linked plane** beside a file's name.
  _Learn:_ [Keep your work together](../guides/workspaces.md)
- **Root plane**: a plane with no parent, the start of its own branch of linked planes. A file
  opened again in another root gets a plane of its own there. _In Viewer:_ **New Files Plane**
  (**⌘N**), **Open in Another Plane**, **Open in New Root Plane** in the sidebar. _Learn:_
  [Keep your work together](../guides/workspaces.md)
- **Docked** and **tiled**: docked, one plane fills the window while the rest wait in the space;
  **⌘Return** switches between that plane and all of them. Tiled, the planes in view sit face-on in
  a layout such as **Side by side** or **Grid** until **Stop Tiling**. _In Viewer:_ **Dock Plane**
  and **Reveal Space**; **Tile the Planes in View**. _Learn:_
  [Keep your work together](../guides/workspaces.md)
- **Space** and its **camera**: the space is the surface the planes sit in, each where you put it.
  The camera is your view of it: after working inside a plane, click the background or press
  **Escape** to move around again, and **Frame All Planes** (**⌘0**) brings every plane into view. A
  saved view keeps a camera position to fly back to. _In Viewer:_ the space toolbar, minimap and
  viewcube; **Save View…**. _Learn:_ [Keep your work together](../guides/workspaces.md)
- **Overview**: a popup map for navigating the space, available even when the minimap is hidden.
  **Minimap corner** chooses automatic avoidance of controls or a fixed corner for both maps. _In
  Viewer:_ **⌘K → Overview**; **Settings → Space → Minimap corner**. _Learn:_
  [Move between planes](../guides/workspaces.md#move-between-planes)
- **Workspace**: a named set of planes and where you put them. Viewer saves it as you go and brings
  it back at launch; your files stay in their own folders. _In Viewer:_ the workspace menu in the
  title bar, and the **Workspace** menu. _Learn:_ [Keep your work together](../guides/workspaces.md)
- **Project**: a `viewer.project.jsonc` file in a folder that records which files are open and how
  they are arranged, with paths relative to that folder, so the arrangement opens the same way on
  another computer. It never copies your files, terminal history, conversations or keys. _In
  Viewer:_ **File → Create Project…**, **Open Project…**, **Save Project**. _Learn:_
  [Keep your work together](../guides/workspaces.md)
- **Tour** and **stop**: a tour shows files one stop at a time. A stop is a file opened at a place
  in it (a page, an outlined region, highlighted drawing entities, a camera view of a model) with a
  caption. A tour is a `.viewer-tour.jsonc` file beside its files and plays when opened; it never
  runs commands. A stop whose file is gone is skipped; one whose file changed opens without its
  place. **Tour the Views** tours the saved views instead. _In Viewer:_ **Record a Tour**, the tour
  bar, **Profile: Present**. _Learn:_
  [Show someone around: tours](../guides/workspaces.md#show-someone-around-tours)
- **Layout of planes**: where the planes sit and how large they are. **Size & Position** sets one
  plane's width, height and alignment; a layout template keeps an arrangement of plane kinds to
  apply to other folders. A **Layout** plane is something else: it lays out photos and PDFs on
  pages. _In Viewer:_ **View → Size & Position**, **Layout** in a plane's header, **Save Layout as
  Template…**. _Learn:_ [Keep your work together](../guides/workspaces.md)

## Looking at files

- **Quick Preview**: a look inside the selected files over the folder, opened with **Space**; for a
  folder, a card with its size, path, dates and contents. With several selected, **←** and **→**
  step through them; otherwise the arrows move the folder's selection and Quick Preview follows.
  **Space** or **Escape** closes it. **⌘K** and **…** in its title bar hold what you can do with the
  file; its footer opens it elsewhere and offers **Edit** for text. In a picture, **⌘L** and **⌘R**
  turn it. _In Viewer:_ **Space**, **File → Quick Preview**, **Quick Preview** in **⌘K**. _Learn:_
  [Read and inspect files](../guides/previews.md)
- **Linked plane from a preview**: **Open Linked Plane** in Quick Preview, or
  **Option**-double-click on a file, keeps the file open in a plane of its own, linked to the folder
  it came from. _In Viewer:_ **Open Linked Plane**. _Learn:_
  [Your first five minutes](../guides/getting-started.md)
- **Columns preview**: in Columns view (**⌘3**), the selected file's preview sits beside the folder
  trail, so you browse and read at once. _In Viewer:_ **Columns View**. _Learn:_
  [Your first five minutes](../guides/getting-started.md)
- **Lens**: a set of named groups for a folder's own items, made without moving a file. Groups can
  nest, follow rules and become regions on the Map view. A writable folder keeps its lenses in
  `.viewer/lenses/`; any other folder keeps them on this Mac. _In Viewer:_ **Lenses** in a folder's
  header, **New Lens…**, **Group by**. _Learn:_ [Lenses and Map view](lenses.md)

## Suggestions

- **Suggested**: the actions that fit the selection, each with its reason, such as **Extract Here**
  for an archive. What you choose for a kind of file rises for that kind next time, and a model can
  add picks once you allow it. _In Viewer:_ **Suggested** in the right-click menu and in **⌘K**
  before you type; the best one as a button in Quick Preview. _Learn:_
  [Browse and organize](../guides/files.md)
- **Insight**: a card above a folder's files that points out something that may need attention, such
  as old installers or five or more screenshots, with one action. The action selects the files
  first, then opens the same command as the file menu; nothing runs by itself. One card offers the
  workspace the folder belongs to when it remembers planes, opens more than a folder or is open
  elsewhere. _In Viewer:_ the cards, **×** to hide one in that folder, **Show Hidden Insights**.
  _Learn:_ [Explore a folder](../guides/explore.md) ·
  [Open the workspace a folder belongs to](../guides/workspaces.md#open-the-workspace-a-folder-belongs-to)
- **File overview**: a plane that searches the filename index for what may need a look across your
  indexed locations, such as old installers, files over 1 GB and old downloads. It reads only the
  index. _In Viewer:_ **File Overview** in **⌘K**. _Learn:_ [Explore a folder](../guides/explore.md)

## Changes and recovery

- **Job**: one file operation, such as a copy, a move, a conversion, an extraction or a move to the
  Trash, with its progress, name conflicts, finished outputs, errors and Undo. _In Viewer:_ **File
  operations** in the title bar or **⌘K**. _Learn:_ [File operations](file-operations.md)
- **Undo** and **Redo**: **⌘Z** undoes the latest file operation or lens edit, after checking that
  its files are still as it left them; **⇧⌘Z** does it again, a file operation as a new job. Moving
  and closing planes has its own Undo, **⌥⌘Z**; Git actions and other apps' changes have none in
  Viewer. _In Viewer:_ **Edit → Undo**, **Undo File Operation**, **Undo Arrangement**. _Learn:_
  [File operations](file-operations.md)
- **Receipt**: Viewer's private record of work it did. An operation receipt is written before a file
  change and holds what Undo needs; a command receipt keeps a command's script, exit, times and
  bounded output. Viewer never replays a receipt. _In Viewer:_ **File Operations**, the **Command
  receipt** plane. _Learn:_ [File operations](file-operations.md) · [Terminals](terminals.md)
- **Journal**: a bounded, private history of what Viewer did, filtered by source, severity,
  workspace, plane or time. It only records: it cannot apply, undo or replay anything. _In Viewer:_
  **Open Journal**, **Journal for Workspace**, **Journal for Plane**. _Learn:_ [Journal](journal.md)
- **Trash rule**: A removal goes to the system Trash, where **Put Back** brings it back (using
  Viewer's private `trash-origins-v1.json` store past the 100-job history); on a volume without a
  Trash it fails and the item stays. Viewer never deletes a file for good unless you choose **Empty
  Trash…** yourself in the Trash window, after a confirmation; agents, commands, workflows, custom
  actions and the CLI cannot empty it, and an agent's removal waits for your approval of the exact
  items. _In Viewer:_ **Move to Trash…** (**⌘⌫**), **Trash** in the sidebar. _Learn:_
  [Browse and organize](../guides/files.md) · [File operations](file-operations.md)
- **Checkpoint**: a copy of files' contents and mode that Viewer keeps before it applies a reviewed
  batch change, when you ask for one. It leaves out Finder tags and ACLs, and all checkpoints share
  a 5 GB budget by default. _In Viewer:_ **Keep a copy of the originals** or **Keep a copy of the
  originals first** in a review; **Content Checkpoints…** restores one to a folder. _Learn:_
  [Custom actions](actions.md) · [Configuration](configuration.md)

## Text, notes and tasks

- **Scratch buffer**: a plane of text that is not a file yet. Viewer keeps it privately, through
  quitting, until you save it as a file or discard it. _In Viewer:_ **New Scratch Plane** (**⌘T**);
  it shows as **Unsaved text** in **⌘K**. _Learn:_ [Make a quick change](../guides/create.md)
- **Note**: a private document that saves as you type. It lives in Viewer's data, apart from the
  planes that show it: closing its plane keeps the note, and **Move to Trash…** in the note removes
  it. _In Viewer:_ **New Note Plane**, **Notes…**. _Learn:_
  [Make a quick change](../guides/create.md)
- **Checklist**: a note made of items you tick off; a dictated phrase becomes an unchecked item. _In
  Viewer:_ **New Checklist Plane**. _Learn:_ [Make a quick change](../guides/create.md)
- **Task area**: a named piece of work in a workspace: a folder or checkout with its notes,
  checklists, terminals, browsers, servers and conversations. Closing a tool's plane keeps it in the
  task. _In Viewer:_ **New Task Area…**, **Tasks…**. _Learn:_
  [Tasks, branches and worktrees](tasks-and-git.md)
- **Branch task**: a task area made with a new Git branch in its own worktree, opened with its
  folder, a note, a terminal and its Git changes. The terminal starts stopped, and Git changes load
  when you ask. _In Viewer:_ **New Task from Branch…**, **Create Task**. _Learn:_
  [Work on a project](../guides/develop.md)
- **Worktree**: a second checkout of a Git repository in its own folder, on its own branch, with its
  own working files and staging. Views of one worktree share them; different worktrees do not. _In
  Viewer:_ **Open Worktree…**. _Learn:_ [Tasks, branches and worktrees](tasks-and-git.md)

## Commands and automation

- **Declared command**: a line a folder's package scripts, Makefile targets, justfile recipes,
  Procfile entries or Deno tasks declare. Picking one fills the input; the person's **Run** runs it
  as a typed line. The nearest reachable declaration is offered; parent Make targets name their
  folder with `make -C`. _In Viewer:_ **Run Command…** and `!` in **⌘K**. _Learn:_
  [Declared commands](terminals.md#declared-commands)

- **Command**: one thing Viewer can do, such as **Copy Path**, with an id such as `copy-path`. The
  same command runs from **⌘K**, a menu, a key, a typed line or an agent's proposal, and shows only
  where it applies. _In Viewer:_ **⌘K**, **Help → What Can I Do Here?**. _Learn:_
  [Features and where to find them](capabilities.md)
- **Prefix key**: **⌃B**, then one more key, runs a command, as in tmux: **⌃B** then **x** closes a
  plane. _In Viewer:_ **Show Key Sequences** (**⌃B** then **?**). _Learn:_
  [Keyboard shortcuts](shortcuts.md)
- **Action**: a command you make in **Settings → Actions**. It runs a built-in command, a recipe, a
  shell line, a program with literal arguments, a terminal profile, a sequence or a workflow, and
  can ask for inputs and show only where it applies. _In Viewer:_ **Save as Action…**, the
  **Actions** menu. _Learn:_ [Make repeated work a command](../guides/automate.md)
- **Recipe**: a prepared change to the selection, such as **Batch rename…** or **Organize files…**,
  that becomes a proposal for you to review. Some recipes ask a model. _In Viewer:_ the **Actions**
  menu, **Action Tasks…**. _Learn:_ [Custom actions and sequences](actions.md)
- **Sequence**: an action that runs built-in command lines in order, such as `select-all` followed
  by `copy-path`. It stops at the first failure. _In Viewer:_ **Settings → Actions**, **Command
  sequence (macro)**. _Learn:_ [Custom actions and sequences](actions.md)
- **Workflow command**: an action that runs built-in lines and saved executable or shell commands in
  order, such as Test then Build. It asks for the steps' parameters once and waits for each step to
  finish. _In Viewer:_ **Settings → Actions**, **Workflow**. _Learn:_
  [Workflow commands](actions.md#workflow-commands)
- **Workflow**: a `viewer.workflow.jsonc` file of typed steps, such as inspections, comparisons,
  copies, conversions and recipes. Running it prepares reviews: you apply each, then resume. Opening
  a workflow never runs it. _In Viewer:_ **File → Workflows…**, **Run Workflow**. _Learn:_
  [Workflows and watch rules](automation.md)
- **Watch rule**: a rule that starts a workflow when new files arrive in a folder, for example to
  propose names for new scans. It prepares a review and never applies it. _In Viewer:_ **Watch a
  folder…** in **Workflows…**. _Learn:_ [Workflows and watch rules](automation.md)
- **Command language**: lines you type after `:` in **⌘K**, in the style of vim and tmux, such as
  `:set grid!` or `:vs ~/Documents`. Any command id also works as a line. _In Viewer:_ **Command
  Line…**. _Learn:_ [The command language](command-line.md)
- **CLI**: the `viewer` command for your terminal. `viewer .` opens a folder; with a client token
  from **Settings → Agents** it also searches, reads and prepares reviews in the running app. _In
  Viewer:_ **Install Viewer CLI**. _Learn:_ [Viewer CLI](cli.md)

## Models and agents

- **Model**: a language model you add in **Settings → Models**, from a provider or a local endpoint.
  It answers **Ask in Words…**, chats, **Explore This Folder** and model recipes; what it returns is
  a proposal for you to review. _In Viewer:_ **Add Model**, **Use for Ask Viewer**. _Learn:_
  [Make repeated work a command](../guides/automate.md)
- **Model data levels**: what a model may receive from your files: **filenames and file metadata**,
  **filenames, metadata and document excerpts**, **filenames, metadata and extracted document
  text**, or **filenames, metadata, document text and pictures (photos and rendered drawing
  pages)**. Each level includes the one before; until you allow one, no file data is sent. Pictures
  come last, so an approval of text never sends a photo. _In Viewer:_ **Data access**, **Allow
  Selected Data**, **Revoke Access**. _Learn:_ [Explore a folder](../guides/explore.md)
- **Agent**: a program on your Mac, such as a coding assistant, that connects to Viewer with a token
  from **Settings → Agents**. It looks around, reads what it may and proposes changes; it cannot run
  programs or type into a terminal, and it removes nothing without your approval. _In Viewer:_
  **Settings → Agents**, **Agent Sessions…**. _Learn:_ [Models and agents](models-and-agents.md)
- **Agent access and folders**: agents connect only after you turn on **Allow local agent clients**
  and confirm it. Each named client, and the shared connection, has its own folders and
  capabilities; a path outside them is refused, and narrowing them stops the work in progress. _In
  Viewer:_ **Authorize Folder…**, **What the connection may do**. _Learn:_
  [Models and agents](models-and-agents.md)
- **Proposal and review**: a proposal is a change prepared for you by a recipe, a workflow, a model
  or an agent. You review it, untick what you do not want and apply the rest; Viewer checks the
  files again first and refuses to act on a selection that changed. _In Viewer:_ **Review** in the
  title bar, **Apply** and the count of changes, **Review Changes** in a chat. _Learn:_
  [Custom actions and sequences](actions.md)

## Three separate permissions

Viewer asks for each on its own. None of them grants another.

- **Folder access**: macOS's permission for Viewer to read a folder such as Documents, an external
  drive or a share. Full Disk Access, needed to browse the Trash, is a separate grant. When macOS
  still refuses a folder chosen through **Allow Folder Access…**, **Open Privacy Settings…** opens
  the matching Privacy & Security list. _In Viewer:_ the macOS dialog, **Allow Folder Access…**,
  **Open Privacy Settings…**, **Settings → Permissions**. _Learn:_
  [Install and update Viewer](../guides/install.md)
- **Model data**: which data level a model may receive, for that model and endpoint. Changing its
  endpoint or clearing its key revokes it, and requests an agent starts need **Allow agent-started
  actions to send the same data** too. _In Viewer:_ **Settings → Models → Data access**. _Learn:_
  [Explore a folder](../guides/explore.md)
- **Agent access**: what a connected agent may do, and in which folders. An agent still reads only
  folders Viewer itself can read, and reaches a model only with that model's agent permission. _In
  Viewer:_ **Settings → Agents**. _Learn:_ [Models and agents](models-and-agents.md)

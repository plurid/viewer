# Work on a project

Use this guide for a code project: editing files, running commands, reviewing Git changes, giving a
branch its own task and checkout, and looking at a site you are building. Open the project folder
first; the editor, terminal, Git review and local server all start from that folder.

**Find it:** **Edit Text** edits the selected file, and **⌘E** the one a preview shows · **⌘K** →
**Run Command…**, **Open Terminal Plane**, **Git Changes**, **New Task from Branch…** · **File → New
Terminal Plane** and **File → Start Local Server**

## Edit and save

1. Select a source file and choose **Edit Text** from **⌘K**, or right-click → **More file
   actions**. It opens in a plane, ready to edit. In a preview or Quick Preview, press **⌘E** or
   choose **Edit**.
2. Press **⌘S** to save, or **⇧⌘S** to save it under another name. **Done** ends editing.

Unsaved changes survive quitting Viewer; closing a window or quitting waits for pending saves and
reports any failed save instead of closing silently. The first save of an editing session moves the
version it replaces to the Trash, and **File operations** in the title bar offers **Undo** for it.
If another app changes the file while you edit, Viewer keeps your draft and says so: choose
**Reload**, **Save Over It** or **Cancel** (**Save As…** also keeps your unsaved draft from a
refusal view).

## Run commands

- **⌘K** → **Run Command…** runs one shell line in the current folder. Type the line and choose
  **Run**, or press **⌘Return**. Its output appears in the command progress panel, with a **Stop**
  button while it runs and **Open Receipt** for the full record.
- Commands declared in `package.json`, Makefiles, justfiles, `Procfile` and Deno task files appear
  under their file names above **Recent**. Pick a row to fill the line, review it, then choose
  **Run**. In **⌘K**, type `!` to find the same rows while the quick-command draft is empty. A pick
  never runs anything. [Declared commands](../reference/terminals.md#declared-commands) explains the
  parsing rules and private **Last run** reference.
- To keep a line for next time, open **Run Command…** again, pick it under **Recent**, and choose
  **Save as Action…**. [Make repeated work a command](automate.md) has the rest.
- **⌘K** → **Open Terminal Plane** opens an interactive shell in the folder. **File → New Terminal
  Plane** opens one from the menu.
- A terminal that a reopened workspace shows stopped lists the same declared commands under **Start
  Terminal**. Pick one to start the shell with it; Viewer asks once for each line and folder. Next
  time the terminal offers **Run** with that line, and **Shell only**
  ([Start a terminal with a declared command](../reference/terminals.md#start-a-terminal-with-a-declared-command)).

## Review changes with Git

1. Turn on **Settings → Browsing → Git → Show Git status** to see change badges on files.
2. In the repository folder, press **⌘K** and choose **Git Changes**.
3. Choose **Unstaged**, **Staged** or **Against base**, then select a changed file. For **Against
   base**, pick the branch to compare with.
4. Choose **Stage Hunk 1** beside a hunk, or **Stage All Hunks** for the whole file. In **Staged**,
   the same buttons unstage. **Open Diff** opens the file's changes in their own plane.

To stage whole files, select them in the folder and right-click: **Git → Stage Selection**. The same
**Git** menu has **Commit Staged Changes…**, **Pull (Fast-Forward Only)** and **Push to Upstream**.
Git runs on the real checkout with its own hooks and configuration.

## Start a task from a branch

A task gives one piece of work its own checkout and tools.

1. In the repository folder, press **⌘K** and choose **New Task from Branch…**.
2. Type the **Task name** and the **Branch name**, or choose **Existing Branch**. Pick the branch to
   **Start from** and check the **Destination** folder for the new worktree.
3. Choose **Create Task**. Viewer creates the worktree and opens it with a note, a terminal and its
   Git changes.
4. Come back to it later from **⌘K** → **Tasks…**.

![A branch task with its folder, note, terminal and Git changes](../media/develop.png)

The terminal waits until you choose **Start Terminal**, and Git changes load when you choose **Load
Git changes**. Closing a tool's plane keeps it in the task. **Open Worktree…** opens an existing
worktree without making a task. [Tasks and Git](../reference/tasks-and-git.md) covers the details.

## Look at a local site

1. In the folder that holds the site, choose **File → Start Local Server**, or **⌘K** → **Start
   local server**. A server plane opens with its address and its **Requests** log.
2. Choose **Open in Viewer** to open the site in a browser plane beside the source. **Open server in
   browser** opens it in your default browser instead.
3. Reopen the server's controls later from **⌘K** → **Local Servers…**.

The built-in server serves files as they are. For a framework with its own build and hot reload, run
its development command in a terminal plane, then choose **⌘K** → **Open Web Page…** and enter its
address. [Browser planes](../reference/web.md) explains the difference between a browser plane and
an HTML preview.

## Keep a conversation with the task

In the task's plane, choose **Attach Conversation…** to attach a Viewer conversation, or a session
report from a connected agent. Its file and diff links open as linked planes. A reported status
shows as **Reported** with its time. [Agents](../reference/models-and-agents.md) explains how an
agent reports.

To run the same test or build steps every time, see [Make repeated work a command](automate.md).

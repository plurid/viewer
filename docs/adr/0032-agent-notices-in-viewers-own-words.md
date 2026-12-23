# Agent notices in Viewer's own words

Status: accepted. Date: 2026-12-18.

## Context

Work runs in several places at once: runs started in Viewer, sessions a connected client reports and
conversations in Codex or Claude Code that the person runs in a terminal. Nothing told the person
when one of them finished or needed a decision. **Where Are We?** reads history on request and never
treats an edited conversation as proof of work.

Three things could go wrong with a listener. It could act on what it sees. It could read the
person's conversations without their knowing. And a spoken line could carry an agent's words into
the room, where they sound like Viewer's.

## Decision

`AgentNotices` (`src/desktop/agents/notices.ts`) turns three events into a notice: a change of one
of Viewer's runs, an accepted session report and the end of a turn in a watched conversation. The
rules are pure functions in `src/domain/agents/notices.ts`. A notice shows a macOS notification and
can open **Agent Runs…** or **Agent Sessions…** when clicked. It never starts, resumes or approves
anything, and what the person did themselves (**Stop Now**, **Finish Batch** on a waiting run,
closing the window, interrupting a turn) is no notice.

Showing notices is a setting, `settings.notifications.agents`, off by default. It changes in
Settings or `config.jsonc`, since it shows only what Viewer already holds.

Watching another client's conversations is a separate approval. It reads files outside any folder
the person opened, so it is given in a system dialog from **Settings → Agents** and kept in
`agent-notices-v1.json` in private data. `config.jsonc`, an imported configuration and agents cannot
write it. Conversations are read only while the setting is on and the client is approved.

`HistoryWatch` (`src/desktop/agents/history-watch.ts`) reports a turn only from the client's own
record that it ended (`src/desktop/agents/history-turns.ts`): Codex's `task_complete` event, or a
Claude Code reply that stopped for a reason other than a tool call. It reports turns that ended
after the watch began, once the conversation has rested, and reads with the checks every history
read uses. It keeps and indexes nothing.

Since 2026-12-23 it also reports a question the client waits on, by the same rule: only from the
client's own record (`src/desktop/agents/history-questions.ts`). A call of a tool that does nothing
but ask is that record, and its result is the answer: Codex's `request_user_input`, Claude Code's
`AskUserQuestion` and `ExitPlanMode`. Viewer reads the conversation once more before it tells, so a
question answered meanwhile stays quiet.

The spoken line, `settings.notifications.spoken`, is Viewer's own sentence: the client's name, what
happened and the project folder's name, reduced to letters and digits. The goal, the title and any
text an agent wrote are shown and never spoken. The line goes to `/usr/bin/say` on standard input
(`src/desktop/native/spoken-lines.ts`), so nothing in it is an option or a synthesizer command.
Nothing is spoken while dictation records.

## Consequences

The person hears about finished work without keeping a window open, and a notice can be trusted to
be Viewer's own statement. A turn that waits for a permission prompt inside the client is not
reported: its transcript holds no record of that. Codex leaves its approval requests out of the
saved conversation (`codex-rs/rollout/src/policy.rs`), and in both clients a call that waits for
permission looks the same as one that is running. A pause is no evidence of either. Antigravity has
no watch, because Viewer reads no transcript of its conversations. The App Store edition has no
watch and no spoken line until a signed build is qualified.

See [Agent runs, history and window access](../reference/agent-runs.md#notifications),
[Private agent authority](0002-private-agent-authority-v2.md) and
[Window-owned speech](0009-window-owned-speech.md).

import { appendFile, mkdir, realpath, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { claudeQuestion, codexQuestion } from '@/desktop/agents/history-questions';
import { claudeTurnEnd, codexTurnEnd } from '@/desktop/agents/history-turns';
import { HistoryWatch } from '@/desktop/agents/history-watch';
import type { AgentNotice } from '@/domain/agents/notices';
import { temporaryRoot } from '@tools/temporary';

const lines = (rows: unknown[]) => rows.map((row) => JSON.stringify(row));
const at = (seconds: number) => new Date(Date.UTC(2026, 9, 12, 9, 0, seconds)).toISOString();
const reply = (seconds: number, reason: string | null, extra = {}) => ({
  type: 'assistant',
  timestamp: at(seconds),
  message: { role: 'assistant', stop_reason: reason, content: [{ type: 'text', text: 'Reply' }] },
  ...extra,
});
const prompt = (seconds: number, extra = {}) => ({
  type: 'user',
  timestamp: at(seconds),
  message: { role: 'user', content: 'Compare both budgets' },
  ...extra,
});

it('reads the end of a Claude Code turn from how its last reply stopped', () => {
  const ended = Date.parse(at(8));
  expect(claudeTurnEnd(lines([prompt(1), reply(2, 'tool_use'), reply(8, 'end_turn')]))).toEqual({
    at: ended,
    failed: false,
  });
  // each part of one reply is a line of its own: the last one ends the turn
  expect(claudeTurnEnd(lines([prompt(1), reply(7, 'end_turn'), reply(8, 'end_turn')]))?.at).toBe(
    ended,
  );
  // the client's own notes after the reply change nothing
  expect(
    claudeTurnEnd(
      lines([
        prompt(1),
        reply(8, 'stop_sequence'),
        { type: 'system', subtype: 'turn_duration', timestamp: at(9), durationMs: 7000 },
        { type: 'ai-title', aiTitle: 'Budgets' },
        prompt(10, { isMeta: true }),
        { type: 'cost-state' },
      ]),
    )?.at,
  ).toBe(ended);
  // a usage limit or a provider error ends the turn as a failure
  expect(
    claudeTurnEnd(lines([prompt(1), reply(8, 'stop_sequence', { isApiErrorMessage: true })])),
  ).toEqual({ at: ended, failed: true });

  // still working: a tool call, its result, a new prompt, or a reply that has not stopped
  expect(claudeTurnEnd(lines([prompt(1), reply(2, 'tool_use')]))).toBeUndefined();
  expect(claudeTurnEnd(lines([reply(8, 'end_turn'), prompt(9)]))).toBeUndefined();
  expect(claudeTurnEnd(lines([prompt(1), reply(2, 'pause_turn')]))).toBeUndefined();
  expect(claudeTurnEnd(lines([prompt(1), reply(2, null)]))).toBeUndefined();
  // a helper's transcript line belongs to no turn of the person's
  expect(
    claudeTurnEnd(lines([prompt(1), reply(8, 'end_turn', { isSidechain: true })])),
  ).toBeUndefined();

  // a client that records no stop reason still records a long turn's duration
  const timed = { type: 'system', subtype: 'turn_duration', timestamp: at(9) };
  expect(claudeTurnEnd(lines([prompt(1), reply(8, null), timed]))).toEqual({
    at: ended,
    failed: false,
  });
  // a turn the person interrupted ends with their own line
  expect(claudeTurnEnd(lines([reply(2, 'tool_use'), prompt(3), timed]))).toBeUndefined();
  expect(claudeTurnEnd(['', 'not json', '[]', 'x'.repeat(200_000)])).toBeUndefined();
});

it('reads the end of a Codex turn from its completion event', () => {
  const event = (seconds: number, type: string) => ({
    type: 'event_msg',
    timestamp: at(seconds),
    payload: { type },
  });
  const item = { type: 'response_item', payload: { type: 'message', role: 'assistant' } };
  expect(codexTurnEnd(lines([event(1, 'task_started'), item, event(8, 'task_complete')]))).toEqual({
    at: Date.parse(at(8)),
    failed: false,
  });
  expect(codexTurnEnd(lines([event(8, 'task_complete'), { type: 'token_usage_record' }]))?.at).toBe(
    Date.parse(at(8)),
  );
  expect(codexTurnEnd(lines([event(1, 'task_started'), item]))).toBeUndefined();
  expect(
    codexTurnEnd(lines([event(8, 'task_complete'), event(9, 'task_started')])),
  ).toBeUndefined();
  // interrupted by the person
  expect(codexTurnEnd(lines([event(1, 'task_started'), event(2, 'turn_aborted')]))).toBeUndefined();
  expect(
    codexTurnEnd(lines([{ type: 'event_msg', payload: { type: 'task_complete' } }])),
  ).toBeUndefined();
});

const calls = (seconds: number, name: string, id: string, reply = 'reply-1') => ({
  type: 'assistant',
  timestamp: at(seconds),
  message: {
    id: reply,
    role: 'assistant',
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name, id, input: {} }],
  },
});
const result = (seconds: number, id: string) => ({
  type: 'user',
  timestamp: at(seconds),
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Yes' }] },
});

it('reads a question Claude Code left open, and none that was answered', () => {
  const asks = calls(3, 'AskUserQuestion', 'ask');
  expect(claudeQuestion(lines([prompt(1), asks]))).toEqual({
    call: 'ask',
    at: Date.parse(at(3)),
  });
  expect(claudeQuestion(lines([prompt(1), calls(3, 'ExitPlanMode', 'plan')]))?.call).toBe('plan');
  // another tool of the same reply finishes while the question stays open
  expect(
    claudeQuestion(lines([prompt(1), calls(2, 'Read', 'read'), asks, result(4, 'read')]))?.call,
  ).toBe('ask');
  // the client's own notes, and a helper's work, answer nothing
  expect(claudeQuestion(lines([asks, prompt(4, { isMeta: true }), { type: 'x' }]))?.call).toBe(
    'ask',
  );

  expect(claudeQuestion(lines([asks, result(4, 'ask')]))).toBeUndefined();
  expect(claudeQuestion(lines([asks, prompt(4)]))).toBeUndefined();
  expect(claudeQuestion(lines([asks, calls(5, 'Read', 'read', 'reply-2')]))).toBeUndefined();
  expect(claudeQuestion(lines([{ ...asks, isSidechain: true }]))).toBeUndefined();
  expect(claudeQuestion(lines([{ ...asks, timestamp: undefined }]))).toBeUndefined();
  // a command that waits for permission looks the same as one that runs: nothing is claimed
  expect(claudeQuestion(lines([prompt(1), calls(2, 'Bash', 'run')]))).toBeUndefined();
});

const codexCall = (timestamp: string, name: string, id: string) => ({
  type: 'response_item',
  timestamp,
  payload: { type: 'function_call', name, call_id: id, arguments: '{}' },
});
const codexOutput = (timestamp: string, id: string) => ({
  type: 'response_item',
  timestamp,
  payload: { type: 'function_call_output', call_id: id, output: '{}' },
});

it('reads a question Codex left open, and none that was answered', () => {
  const asks = codexCall(at(3), 'request_user_input', 'ask');
  const event = (type: string) => ({ type: 'event_msg', timestamp: at(5), payload: { type } });
  expect(codexQuestion(lines([event('task_started'), asks, event('token_count')]))).toEqual({
    call: 'ask',
    at: Date.parse(at(3)),
  });
  expect(codexQuestion(lines([asks, codexOutput(at(4), 'other')]))?.call).toBe('ask');
  expect(codexQuestion(lines([asks, codexOutput(at(4), 'ask')]))).toBeUndefined();
  expect(codexQuestion(lines([asks, event('turn_aborted')]))).toBeUndefined();
  expect(codexQuestion(lines([asks, event('task_started')]))).toBeUndefined();
  // this one lets the turn go on, and a command says nothing of a permission prompt
  expect(
    codexQuestion(lines([codexCall(at(3), 'request_user_input_async', 'later')])),
  ).toBeUndefined();
  expect(codexQuestion(lines([codexCall(at(3), 'shell', 'run')]))).toBeUndefined();
});

const codexID = '01a16c2b-2246-4001-802e-28465bc4845a';
const claudeID = '9c17b5a4-2246-4001-802e-28465bc4845a';
async function fixture() {
  const home = await realpath(await temporaryRoot('viewer-history-watch-'));
  const directory = path.join(home, 'Office');
  await mkdir(directory);
  const codexFolder = path.join(home, '.codex/sessions/2026/10/12');
  const claudeFolder = path.join(home, '.claude/projects/-Users-sample-Office');
  await mkdir(codexFolder, { recursive: true });
  await mkdir(claudeFolder, { recursive: true });
  const notices: AgentNotice[] = [];
  const stopped: string[] = [];
  const roots = new Map<string, { changed(file: string): void; failed(): void }>();
  const watch = new HistoryWatch(home, {
    settle: 5,
    notice: (notice) => void notices.push(notice),
    stopped: (source, message) => void stopped.push(source + ': ' + message),
    watch: (root, changed, failed) => {
      roots.set(root, { changed, failed });
      return { close: () => void roots.delete(root) };
    },
  });
  const codexRoot = path.join(home, '.codex/sessions');
  const claudeRoot = path.join(home, '.claude/projects');
  const later = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
  const codexName = '2026/10/12/rollout-2026-10-12T09-00-00-' + codexID + '.jsonl';
  const codexFile = path.join(codexRoot, codexName);
  const writeCodex = (source: string, extra: unknown[] = []) =>
    writeFile(
      codexFile,
      lines([
        { type: 'session_meta', payload: { id: codexID, cwd: directory, source } },
        {
          type: 'response_item',
          payload: {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: 'Compare both budgets' }],
          },
        },
        { type: 'event_msg', timestamp: later(1), payload: { type: 'task_started' } },
        ...extra,
      ]).join('\n') + '\n',
    );
  const append = (file: string, row: unknown) => appendFile(file, JSON.stringify(row) + '\n');
  // long enough for the settle time and the two reads behind a notice
  const rest = () => new Promise((resolve) => setTimeout(resolve, 80));
  return {
    home,
    directory,
    notices,
    stopped,
    roots,
    watch,
    codexRoot,
    claudeRoot,
    claudeFolder,
    codexName,
    codexFile,
    writeCodex,
    append,
    later,
    rest,
  };
}

it('tells of a Codex turn that ends after the watch began, once', async () => {
  const f = await fixture();
  await f.writeCodex('cli');
  await f.watch.start('codex');
  expect(f.watch.watching()).toEqual(['codex']);
  const changed = () => f.roots.get(f.codexRoot)!.changed(f.codexName);

  // a conversation that is only being written says nothing
  changed();
  await f.rest();
  expect(f.notices).toEqual([]);

  const completed = f.later(2);
  await f.append(f.codexFile, {
    type: 'event_msg',
    timestamp: completed,
    payload: { type: 'task_complete', last_agent_message: 'Check the March line.' },
  });
  changed();
  changed();
  await vi.waitFor(() => expect(f.notices).toHaveLength(1));
  expect(f.notices[0]).toMatchObject({
    kind: 'finished',
    client: 'Codex',
    directory: f.directory,
    title: 'Compare both budgets',
  });
  expect(JSON.stringify(f.notices[0])).not.toContain('March');

  // what the client writes after the turn is no second ending
  await f.append(f.codexFile, { type: 'token_usage_record' });
  changed();
  await f.rest();
  expect(f.notices).toHaveLength(1);

  // the next turn is told of again
  await f.append(f.codexFile, {
    type: 'event_msg',
    timestamp: f.later(3),
    payload: { type: 'task_started' },
  });
  await f.append(f.codexFile, {
    type: 'event_msg',
    timestamp: f.later(4),
    payload: { type: 'task_complete' },
  });
  changed();
  await vi.waitFor(() => expect(f.notices).toHaveLength(2));
  expect(f.notices[1]!.key).not.toBe(f.notices[0]!.key);
  f.watch.close();
  expect(f.roots.size).toBe(0);
});

it('tells of a question once while it waits, and never of one already answered', async () => {
  const f = await fixture();
  await f.writeCodex('cli', [
    codexCall('2026-10-12T09:00:00.000Z', 'request_user_input', 'asked-before-the-watch'),
  ]);
  await f.watch.start('codex');
  const changed = () => f.roots.get(f.codexRoot)!.changed(f.codexName);
  changed();
  await f.rest();
  expect(f.notices).toEqual([]);
  await f.append(f.codexFile, codexOutput(f.later(1), 'asked-before-the-watch'));

  await f.append(f.codexFile, codexCall(f.later(2), 'request_user_input', 'first'));
  changed();
  await vi.waitFor(() => expect(f.notices).toHaveLength(1));
  expect(f.notices[0]).toMatchObject({
    kind: 'waiting',
    client: 'Codex',
    directory: f.directory,
    title: 'Compare both budgets',
  });
  // what is written while it waits is no second question
  await f.append(f.codexFile, { type: 'token_usage_record' });
  changed();
  await f.rest();
  expect(f.notices).toHaveLength(1);

  // answered before the conversation came to rest
  await f.append(f.codexFile, codexOutput(f.later(3), 'first'));
  await f.append(f.codexFile, codexCall(f.later(4), 'request_user_input', 'second'));
  await f.append(f.codexFile, codexOutput(f.later(5), 'second'));
  changed();
  await f.rest();
  expect(f.notices).toHaveLength(1);

  await f.append(f.codexFile, codexCall(f.later(6), 'request_user_input', 'third'));
  changed();
  await vi.waitFor(() => expect(f.notices).toHaveLength(2));
  expect(f.notices[1]!.key).not.toBe(f.notices[0]!.key);

  // a run another agent started asks that agent
  await f.writeCodex('exec', [codexCall(f.later(7), 'request_user_input', 'background')]);
  changed();
  await f.rest();
  expect(f.notices).toHaveLength(2);
  f.watch.close();
});

it('says nothing of turns that ended before the watch, background runs and other files', async () => {
  const f = await fixture();
  // ended before the watch began
  await f.writeCodex('cli', [
    {
      type: 'event_msg',
      timestamp: '2026-10-12T09:00:00.000Z',
      payload: { type: 'task_complete' },
    },
  ]);
  await f.watch.start('codex');
  const { changed } = f.roots.get(f.codexRoot)!;
  changed(f.codexName);
  await f.rest();
  expect(f.notices).toEqual([]);

  // a run another agent started reports to that agent
  await f.writeCodex('exec', [
    { type: 'event_msg', timestamp: f.later(2), payload: { type: 'task_complete' } },
  ]);
  changed(f.codexName);
  await f.rest();
  expect(f.notices).toEqual([]);

  // not a conversation: the index, a note, a file too deep
  changed('session_index.jsonl');
  changed('2026/10/12/notes.txt');
  changed('2026/10/12/extra/deeper/rollout-x.jsonl');
  await f.rest();
  expect(f.notices).toEqual([]);

  // a watch that is stopped reads nothing more
  await f.writeCodex('cli', [
    { type: 'event_msg', timestamp: f.later(2), payload: { type: 'task_complete' } },
  ]);
  changed(f.codexName);
  f.watch.stop('codex');
  await f.rest();
  expect(f.notices).toEqual([]);
  expect(f.watch.watching()).toEqual([]);
});

it('tells of a Claude Code turn, and never of a helper’s transcript', async () => {
  const f = await fixture();
  const name = '-Users-sample-Office/' + claudeID + '.jsonl';
  const file = path.join(f.claudeRoot, name);
  const identity = { sessionId: claudeID, cwd: f.directory };
  await writeFile(
    file,
    lines([
      { ...prompt(1), ...identity, timestamp: f.later(1) },
      { ...reply(2, 'tool_use'), ...identity, timestamp: f.later(1) },
    ]).join('\n') + '\n',
  );
  await f.watch.start('claude');
  const { changed } = f.roots.get(f.claudeRoot)!;
  changed(name);
  await f.rest();
  expect(f.notices).toEqual([]);

  await f.append(file, { ...reply(8, 'end_turn'), ...identity, timestamp: f.later(2) });
  await f.append(file, { type: 'system', subtype: 'turn_duration', timestamp: f.later(2) });
  changed(name);
  await vi.waitFor(() => expect(f.notices).toHaveLength(1));
  expect(f.notices[0]).toMatchObject({
    kind: 'finished',
    client: 'Claude Code',
    directory: f.directory,
    title: 'Compare both budgets',
  });

  const helper = '-Users-sample-Office/' + claudeID + '/subagents/agent-a1.jsonl';
  await mkdir(path.dirname(path.join(f.claudeRoot, helper)), { recursive: true });
  await writeFile(
    path.join(f.claudeRoot, helper),
    lines([{ ...reply(8, 'end_turn'), ...identity, timestamp: f.later(3) }]).join('\n') + '\n',
  );
  changed(helper);
  await f.rest();
  expect(f.notices).toHaveLength(1);

  // a usage limit ends the turn as a failure
  await f.append(file, { ...prompt(9), ...identity, timestamp: f.later(4) });
  await f.append(file, {
    ...reply(10, 'stop_sequence', { isApiErrorMessage: true }),
    ...identity,
    timestamp: f.later(5),
  });
  changed(name);
  await vi.waitFor(() => expect(f.notices).toHaveLength(2));
  expect(f.notices[1]!.kind).toBe('failed');
  f.watch.close();
});

it('follows the changes macOS reports, by each file’s path under the history folder', async () => {
  const f = await fixture();
  const notices: AgentNotice[] = [];
  // no stand-in: the system's own recursive watch
  const real = new HistoryWatch(f.home, {
    settle: 50,
    notice: (notice) => void notices.push(notice),
    stopped: () => {},
  });
  await f.writeCodex('cli');
  await real.start('codex');
  // macOS begins to watch a moment after it is asked: a change before that is not reported
  const end = { type: 'event_msg', timestamp: f.later(2), payload: { type: 'task_complete' } };
  await vi.waitFor(
    async () => {
      if (!notices.length) await f.append(f.codexFile, end);
      expect(notices).toHaveLength(1);
    },
    { timeout: 10_000, interval: 500 },
  );
  expect(notices[0]).toMatchObject({ kind: 'finished', client: 'Codex', directory: f.directory });
  real.close();
});

it('refuses a missing or linked history folder and reports a watch that ends by itself', async () => {
  const f = await fixture();
  const empty = await realpath(await temporaryRoot('viewer-history-watch-empty-'));
  const none = new HistoryWatch(empty, { notice: () => {}, stopped: () => {} });
  await expect(none.start('codex')).rejects.toThrow('No Codex history found on this Mac.');
  await mkdir(path.join(empty, '.claude'));
  await symlink(f.claudeRoot, path.join(empty, '.claude/projects'));
  await expect(none.start('claude')).rejects.toThrow('without links');
  expect(none.watching()).toEqual([]);

  await f.watch.start('codex');
  await f.watch.start('codex');
  expect(f.roots.size).toBe(1);
  f.roots.get(f.codexRoot)!.failed();
  expect(f.watch.watching()).toEqual([]);
  expect(f.stopped).toEqual([
    'codex: Viewer stopped watching Codex conversations. Turn it on again.',
  ]);
  f.watch.close();
  await f.watch.start('codex');
  expect(f.watch.watching()).toEqual([]);
});

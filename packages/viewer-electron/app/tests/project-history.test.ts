import { mkdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import { AgentSessions } from '../src/desktop/agents/sessions';
import { ProjectHistory } from '../src/desktop/agents/history';
import { antigravityList, claudeList } from '../src/desktop/agents/history-index';
import { schemas } from '../src/desktop/ipc/schemas';
import { temporaryRoot } from '../tools/temporary';

const id = '01a16c2b-2246-4001-802e-28465bc4845a';
async function fixture() {
  const home = await realpath(await temporaryRoot('viewer-project-history-'));
  const directory = path.join(home, 'Office');
  const root = path.join(home, '.codex/sessions/2026/09/20');
  await mkdir(root, { recursive: true });
  await mkdir(directory);
  const log = path.join(root, 'rollout-2026-09-20T08-00-00-' + id + '.jsonl');
  const write = async (rows: unknown[]) =>
    writeFile(log, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
  await write([
    { type: 'session_meta', payload: { id, cwd: directory, source: 'cli' } },
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: 'Compare both budgets' }],
      },
    },
    { type: 'response_item', payload: { type: 'reasoning', summary: 'hidden thoughts' } },
    {
      type: 'response_item',
      payload: { type: 'function_call_output', output: 'sensitive command' },
    },
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'Check the March line.' }],
      },
    },
  ]);
  return { home, directory, log, root, write };
}

it('opens a local project after consent and keeps its history out of reports, storage and restart', async () => {
  const { home, directory } = await fixture();
  let approved = false;
  const sessions = new AgentSessions(
    home,
    () => {},
    new ProjectHistory(home, async () => approved),
  );
  const connect = () => sessions.request({ kind: 'connect', source: 'codex' }, 7);
  await expect(sessions.request({ kind: 'list' })).resolves.toMatchObject({ sessions: [] });
  await connect();
  await expect(sessions.request({ kind: 'list' })).resolves.toMatchObject({ sessions: [] });
  approved = true;
  await connect();
  const list = await sessions.request({ kind: 'list', directory });
  expect(list).toMatchObject({
    kind: 'list',
    sessions: [
      { status: 'historical', title: 'Compare both budgets', clientName: 'Codex', directory },
    ],
  });
  if (list.kind !== 'list') throw new Error();
  const key = list.sessions[0]!.id;
  expect(JSON.stringify(list)).not.toContain('Check the March line.');
  const result = await sessions.request({ kind: 'read', id: key });
  expect(result).toMatchObject({
    session: {
      entries: [
        { role: 'user', text: 'Compare both budgets' },
        { role: 'assistant', text: 'Check the March line.' },
      ],
    },
  });
  expect(JSON.stringify(result)).not.toMatch(/hidden thoughts|sensitive command/);
  await sessions.request({ kind: 'disconnect', source: 'codex' }, 7);
  await expect(sessions.request({ kind: 'read', id: key })).rejects.toThrow();
  await connect();
  await expect(sessions.request({ kind: 'list' })).resolves.toMatchObject({
    sessions: [{ id: key }],
  });
  await expect(new AgentSessions(home, () => {}).request({ kind: 'list' })).resolves.toMatchObject({
    sessions: [],
  });
});

it('groups conversations by project across providers, skips children and refuses changed or disconnected logs', async () => {
  const { home, directory, log } = await fixture();
  const project = path.join(home, '.claude', 'projects', 'encoded-project');
  await mkdir(project, { recursive: true });
  const source = path.join(project, id + '.jsonl');
  const transcript = [
    {
      type: 'user',
      sessionId: id,
      cwd: directory,
      message: { role: 'user', content: 'Audit March' },
    },
    {
      type: 'assistant',
      sessionId: id,
      cwd: directory,
      message: {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'hidden' },
          { type: 'text', text: 'I found an issue.' },
        ],
      },
    },
    { type: 'user', isMeta: true, message: { role: 'user', content: 'system prompt' } },
    {
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', content: 'private output' }] },
    },
  ]
    .map((x) => JSON.stringify(x))
    .join('\n');
  await writeFile(source, transcript);
  await mkdir(path.join(project, 'subagents'));
  await writeFile(path.join(project, 'subagents', id + '.jsonl'), transcript);
  await writeFile(
    path.join(home, '.codex/session_index.jsonl'),
    JSON.stringify({ id, thread_name: 'Check totals' }) + '\n',
  );
  const sessions = new AgentSessions(home, () => {}, new ProjectHistory(home, async () => true));
  await sessions.request({ kind: 'connect', source: 'claude' }, 7);
  await sessions.request({ kind: 'connect', source: 'codex' }, 7);
  const list = await sessions.request({ kind: 'list', directory });
  if (list.kind !== 'list') throw new Error();
  expect(list.sessions.map((s) => s.title).sort()).toEqual(['Audit March', 'Check totals']);
  const claude = list.sessions.find((s) => s.history === 'claude')!;
  const codex = list.sessions.find((s) => s.history === 'codex')!;
  expect(claude.id).not.toEqual(codex.id);
  await expect(sessions.request({ kind: 'read', id: claude.id })).resolves.toMatchObject({
    session: {
      entries: [
        { role: 'user', text: 'Audit March' },
        { role: 'assistant', text: 'I found an issue.' },
      ],
    },
  });
  await writeFile(log, 'Changed');
  await expect(sessions.request({ kind: 'read', id: codex.id })).rejects.toThrow('changed');
  await sessions.request({ kind: 'disconnect', source: 'claude' }, 7);
  await expect(sessions.request({ kind: 'list' })).resolves.toMatchObject({
    sessions: [{ id: codex.id }],
  });
});

it('shows only observed activity from the installed provider interfaces', async () => {
  const agy = antigravityList(
    '3 conversations\nID                                    SIZE      MODIFIED          STATUS  TITLE\n' +
      id +
      '  2.3 MB   2026-10-12 08:15  idle    Compare inputs\n',
  );
  expect(agy.conversations.map((c) => c.summary)).toMatchObject([
    { history: 'agy', status: 'unknown', title: 'Compare inputs', directory: '' },
  ]);
  await expect(agy.conversations[0]!.read()).resolves.toMatchObject({
    externalID: id,
    entries: [],
  });
  expect(() => antigravityList('Unexpected output')).toThrow('format');
  const claude = claudeList(
    JSON.stringify([
      {
        sessionId: id,
        cwd: '/workspace',
        startedAt: 1700000000000,
        kind: 'interactive',
        name: 'Review',
      },
      {
        sessionId: '01a16c2b-2246-4001-802e-28465bc4845b',
        cwd: '/workspace',
        startedAt: 1700000000000,
        kind: 'background',
        name: 'Build',
        state: 'failed',
      },
    ]),
  );
  expect(claude.map((s) => s.summary.status)).toEqual(['unknown', 'failed']);
});

it('restricts history requests to fixed sources and honors disconnect while native review is pending', async () => {
  expect(schemas.agentSessions.safeParse([{ kind: 'connect', source: 'codex' }]).success).toBe(
    true,
  );
  expect(schemas.agentSessions.safeParse([{ kind: 'connect', source: 'abc' }]).success).toBe(false);
  expect(
    schemas.agentSessions.safeParse([
      { kind: 'connect', source: 'claude', command: '/tmp/unexpected' },
    ]).success,
  ).toBe(false);
  const { home } = await fixture();
  let answer!: (approved: boolean) => void;
  const sessions = new AgentSessions(
    home,
    () => {},
    new ProjectHistory(
      home,
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    ),
  );
  const pending = sessions.request({ kind: 'connect', source: 'codex' }, 7);
  await sessions.request({ kind: 'disconnect', source: 'codex' }, 8);
  answer(true);
  await pending;
  await expect(sessions.request({ kind: 'list' })).resolves.toMatchObject({ sessions: [] });
  await expect(sessions.request({ kind: 'refresh', source: 'codex' }, 7)).rejects.toThrow(
    'Connect',
  );
});

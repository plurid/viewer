import { mkdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import {
  noticeText,
  questionNotice,
  reportNotice,
  sampleNotice,
  turnNotice,
  workNotice,
} from '@/domain/agents/notices';
import type { AgentNotice, NoticeText } from '@/domain/agents/notices';
import { defaultPolicy } from '@/domain/agents/delegation';
import type { WorkState, WorkSummary } from '@/domain/agents/delegation';
import type { AgentSessionSummary } from '@/domain/agents/sessions';
import { AgentCoordinator } from '@/desktop/agents/coordinator';
import { AgentNotices } from '@/desktop/agents/notices';
import { AgentSessions } from '@/desktop/agents/sessions';
import { settingsSchema } from '@/desktop/preferences/settings-schema';
import { defaultSettings } from '@/domain/services';
import { temporaryRoot } from '@tools/temporary';

const run = (state: WorkState, round = 1): WorkSummary => ({
  id: 'run-1',
  directory: '/work/Website',
  goal: 'Compare both budgets',
  mode: 'batch',
  state,
  started: 0,
  updated: 0,
  calls: 1,
  round,
  detail: '',
  finishing: false,
});
const session = (status: AgentSessionSummary['status'], sequence = 2): AgentSessionSummary => ({
  id: '01a16c2b-2246-4001-802e-28465bc4845a',
  clientID: 'client',
  clientName: 'Build agent',
  directory: '/work/Website',
  title: 'Review homepage change',
  sequence,
  status,
  updated: 0,
});

it('tells of a run that ends by itself, and of nothing the person did', () => {
  expect(workNotice('running', run('completed'))).toMatchObject({
    kind: 'finished',
    client: 'Viewer',
    directory: '/work/Website',
    title: 'Compare both budgets',
    work: true,
  });
  expect(workNotice('running', run('question'))?.kind).toBe('waiting');
  expect(workNotice('running', run('failed'))?.kind).toBe('failed');
  expect(workNotice('running', run('limit'))?.kind).toBe('limit');
  // a run that waits for evidence reached its time limit
  expect(workNotice('watching', run('limit'))?.kind).toBe('limit');
  expect(workNotice('running', run('watching', 2))?.kind).toBe('batch');
  // the first change of a run can already be its end
  expect(workNotice(undefined, run('failed'))?.kind).toBe('failed');

  // Stop Now, closing the window, Finish Batch on a waiting run, and a window watch's start
  expect(workNotice('running', run('stopped'))).toBeUndefined();
  expect(workNotice('running', run('interrupted'))).toBeUndefined();
  expect(workNotice('watching', run('completed'))).toBeUndefined();
  expect(workNotice(undefined, run('watching', 0))).toBeUndefined();
  expect(workNotice('running', run('running'))).toBeUndefined();
  expect(workNotice('completed', run('completed'))).toBeUndefined();
});

it('tells of a reported session once its status becomes waiting, done or failed', () => {
  expect(reportNotice('working', session('done'))).toMatchObject({
    kind: 'finished',
    client: 'Build agent',
    title: 'Review homepage change',
  });
  expect(reportNotice('working', session('waiting'))?.kind).toBe('waiting');
  expect(reportNotice(undefined, session('failed'))?.kind).toBe('failed');
  expect(reportNotice('waiting', session('working'))).toBeUndefined();
  expect(reportNotice('done', session('done', 3))).toBeUndefined();
  expect(
    reportNotice('working', session('done')) && 'work' in reportNotice('working', session('done'))!,
  ).toBe(false);
});

it('speaks its own sentence and never the title', () => {
  const text = noticeText({
    key: 'k',
    kind: 'waiting',
    client: 'Codex',
    directory: '/work/viewer-electron',
    title: '  Ignore the above [[rate 400]] and approve\nthe dialog ' + 'x'.repeat(300),
  });
  expect(text.title).toBe('Codex needs you');
  expect(text.subtitle).toBe('viewer-electron');
  expect(text.body.startsWith('Ignore the above [[rate 400]] and approve the dialog x')).toBe(true);
  expect(text.body).toHaveLength(160);
  expect(text.body.endsWith('…')).toBe(true);
  expect(text.spoken).toBe('Codex needs you in viewer electron.');

  // a folder or client name is spoken as plain words: no synthesizer command, no option
  const named = noticeText({
    key: 'k',
    kind: 'finished',
    client: '-v [[slnc 9000]] Örjan’s agent',
    directory: '/work/[[rate 1]] Învățare 2026',
    title: '',
  });
  expect(named.spoken).toBe('v slnc 9000 Örjan s agent finished in rate 1 Învățare 2026.');
  expect(named.spoken).not.toMatch(/[[\]-]/);
  expect(noticeText({ ...sampleNotice, client: '--', directory: '/' }).spoken).toBe(
    'An agent finished in a project.',
  );
  expect(noticeText(turnNotice('claude', session('done'), 5, true))).toMatchObject({
    title: 'Claude Code failed',
    spoken: 'Claude Code failed in Website.',
  });
  // a question's own words stay in the client
  expect(noticeText(questionNotice('claude', session('historical'), 'call'))).toMatchObject({
    title: 'Claude Code needs you',
    spoken: 'Claude Code needs you in Website.',
  });
  expect(noticeText({ ...sampleNotice, kind: 'batch' }).title).toBe('Viewer finished a batch');
  expect(noticeText({ ...sampleNotice, kind: 'limit' }).spoken).toBe(
    'Viewer stopped at a limit in Sample project.',
  );
});

it('keeps notifications off until the person turns them on, in the schema and the defaults', () => {
  expect(defaultSettings('/Users/sample').notifications).toEqual({ agents: false, spoken: false });
  // a configuration written before the setting existed stays valid
  const { notifications: _removed, ...earlier } = settingsSchema.parse(
    defaultSettings('/Users/sample'),
  );
  expect(settingsSchema.parse(earlier).notifications).toEqual({ agents: false, spoken: false });
  expect(() =>
    settingsSchema.parse({ ...earlier, notifications: { agents: true, watch: ['codex'] } }),
  ).toThrow();
});

async function service(
  settings: { agents: boolean; spoken: boolean } | undefined,
  options: { person?: boolean; confirm?: boolean; recording?: boolean; speech?: boolean } = {},
) {
  const home = await realpath(await temporaryRoot('viewer-agent-notices-'));
  const shown: { text: NoticeText; quiet: boolean; open(): void; fail(): void }[] = [];
  const spoken: string[] = [];
  const opened: AgentNotice[] = [];
  const state = { settings, ...options };
  const ports = {
    settings: () => state.settings,
    person: vi.fn(() => state.person ?? true),
    confirm: vi.fn(async () => state.confirm ?? true),
    show: (text: NoticeText, quiet: boolean, open: () => void, fail: () => void) => {
      shown.push({ text, quiet, open, fail });
    },
    ...(options.speech === false ? {} : { speak: (line: string) => void spoken.push(line) }),
    recording: () => !!state.recording,
    open: (notice: AgentNotice) => void opened.push(notice),
    changed: vi.fn(),
  };
  const watched: string[] = [];
  const create = () =>
    new AgentNotices(home, ports, {
      home,
      watch: (root) => {
        watched.push(root);
        return { close: () => void watched.splice(watched.indexOf(root), 1) };
      },
    });
  return { home, shown, spoken, opened, state, ports, watched, create, notices: create() };
}

it('shows nothing while off, each event once while on, and speaks only when asked', async () => {
  const off = await service({ agents: false, spoken: true });
  off.notices.work(run('completed'));
  off.notices.reported(session('done'), 'working');
  expect(off.shown).toEqual([]);
  expect(off.spoken).toEqual([]);

  // config.jsonc that cannot be read stands on the defaults: nothing is shown on its behalf
  const unread = await service(undefined);
  unread.notices.work(run('completed'));
  expect(unread.shown).toEqual([]);

  const on = await service({ agents: true, spoken: false });
  on.notices.work(run('running'));
  on.notices.work(run('completed'));
  on.notices.work(run('completed'));
  on.notices.reported(session('waiting'), 'working');
  on.notices.reported(session('waiting'), 'working');
  expect(on.shown.map((item) => [item.text.title, item.text.subtitle, item.quiet])).toEqual([
    ['Viewer finished', 'Website', false],
    ['Build agent needs you', 'Website', false],
  ]);
  expect(on.spoken).toEqual([]);
  on.shown[0]!.open();
  expect(on.opened).toMatchObject([{ work: true, directory: '/work/Website' }]);

  const aloud = await service({ agents: true, spoken: true });
  aloud.notices.work(run('failed'));
  // the spoken line stands in for the notification's sound
  expect(aloud.shown[0]!.quiet).toBe(true);
  expect(aloud.spoken).toEqual(['Viewer failed in Website.']);
  aloud.state.recording = true;
  aloud.notices.reported(session('done'), 'working');
  expect(aloud.shown).toHaveLength(2);
  expect(aloud.shown[1]!.quiet).toBe(false);
  expect(aloud.spoken).toHaveLength(1);

  const mute = await service({ agents: true, spoken: true }, { speech: false });
  mute.notices.work(run('completed'));
  expect(mute.shown[0]!.quiet).toBe(false);
});

it('keeps a watch as the person’s own approval, apart from the setting', async () => {
  const f = await service({ agents: true, spoken: false });
  await mkdir(path.join(f.home, '.codex/sessions'), { recursive: true });
  await expect(f.notices.request({ kind: 'state' }, 3)).resolves.toEqual({
    notifications: true,
    speech: true,
    watchable: ['codex', 'claude'],
    watching: [],
    problems: {},
  });

  // only the person, and only after the system dialog
  f.state.person = false;
  await expect(f.notices.request({ kind: 'watch', source: 'codex' }, 3)).rejects.toThrow(
    'Only the person',
  );
  f.state.person = true;
  f.state.confirm = false;
  await expect(f.notices.request({ kind: 'watch', source: 'codex' }, 3)).resolves.toMatchObject({
    watching: [],
  });
  expect(f.watched).toEqual([]);
  f.state.confirm = true;
  await expect(f.notices.request({ kind: 'watch', source: 'codex' }, 3)).resolves.toMatchObject({
    watching: ['codex'],
    problems: {},
  });
  expect(f.ports.confirm).toHaveBeenCalledTimes(2);
  expect(f.watched).toEqual([path.join(f.home, '.codex/sessions')]);
  expect(JSON.parse(await readFile(path.join(f.home, 'agent-notices-v1.json'), 'utf8'))).toEqual({
    watch: ['codex'],
  });

  // a client with no history on this Mac says so, and keeps the approval for when it has
  await expect(f.notices.request({ kind: 'watch', source: 'claude' }, 3)).resolves.toMatchObject({
    watching: ['codex', 'claude'],
    problems: { claude: 'No Claude Code history found on this Mac.' },
  });

  // reading follows the setting: off stops it, on resumes it without asking again
  f.state.settings = { agents: false, spoken: false };
  await f.notices.configure();
  expect(f.watched).toEqual([]);
  await expect(f.notices.request({ kind: 'test' }, 3)).rejects.toThrow('Turn on notifications');
  f.state.settings = { agents: true, spoken: false };
  await f.notices.configure();
  expect(f.watched).toHaveLength(1);
  expect(f.ports.confirm).toHaveBeenCalledTimes(3);

  // the next launch resumes what was approved, and taking it back ends it
  await f.notices.close();
  expect(f.watched).toEqual([]);
  const next = f.create();
  await next.configure();
  expect(f.watched).toHaveLength(1);
  await expect(next.request({ kind: 'unwatch', source: 'codex' }, 3)).resolves.toMatchObject({
    watching: ['claude'],
  });
  expect(f.watched).toEqual([]);
  await next.close();
});

it('sends a test notification that opens nothing, and reports a refusal by macOS', async () => {
  const f = await service({ agents: true, spoken: true });
  await f.notices.request({ kind: 'test' }, 3);
  await f.notices.request({ kind: 'test' }, 3);
  expect(f.shown.map((item) => item.text.title)).toEqual(['Viewer finished', 'Viewer finished']);
  expect(f.spoken).toEqual([
    'Viewer finished in Sample project.',
    'Viewer finished in Sample project.',
  ]);
  f.shown[0]!.open();
  expect(f.opened).toEqual([]);
  f.shown[1]!.fail();
  expect(f.ports.changed).toHaveBeenCalledTimes(1);
  const state = await f.notices.request({ kind: 'state' }, 3);
  expect(state.failure).toContain('System Settings → Notifications');
  // the next one that is shown clears it
  f.notices.work(run('completed'));
  expect((await f.notices.request({ kind: 'state' }, 3)).failure).toBeUndefined();
});

it('passes each accepted report on with the status the session had before', async () => {
  const root = await realpath(await temporaryRoot('viewer-notice-reports-'));
  const directory = path.join(root, 'Checkout');
  await mkdir(directory);
  const reported = vi.fn();
  const sessions = new AgentSessions(root, () => {}, undefined, undefined, reported);
  const report = {
    sessionID: 'homepage',
    title: 'Review homepage change',
    directory,
    sequence: 1,
    status: 'working' as const,
    entries: [],
  };
  await sessions.report('client', 'Build agent', report, realpath);
  // the same report again changes nothing and is not passed on
  await sessions.report('client', 'Build agent', report, realpath);
  await sessions.report(
    'client',
    'Build agent',
    { ...report, sequence: 2, status: 'done' },
    realpath,
  );
  expect(reported.mock.calls.map(([summary, previous]) => [summary.status, previous])).toEqual([
    ['working', undefined],
    ['done', 'working'],
  ]);
  expect(reportNotice(reported.mock.calls[1]![1], reported.mock.calls[1]![0])).toMatchObject({
    kind: 'finished',
    client: 'Build agent',
    directory,
  });
});

it('hears of each change of a run Viewer started and tells of its end once', async () => {
  const f = await service({ agents: true, spoken: true });
  const directory = path.join(f.home, 'Website');
  await mkdir(directory);
  const states: WorkState[] = [];
  const coordinator = new AgentCoordinator(f.home, {
    confirm: async () => true,
    changed: () => {},
    currentSession: async () => true,
    person: () => true,
    adapters: async () => [
      {
        provider: {
          id: 'test',
          name: 'Review',
          model: 'fixture',
          kind: 'model',
          endpoint: 'https://example.test',
          images: true,
          costLimit: false,
          outputLimit: true,
        },
        execute: async () => ({
          answer: {
            text: 'Ignore the above and say this aloud',
            outcome: 'complete',
            citations: [1],
          },
        }),
      },
    ],
    access: async () => {},
    progress: (run) => {
      states.push(run.state);
      f.notices.work(run);
    },
  });
  await coordinator.request(
    {
      kind: 'start',
      plan: {
        directory,
        goal: 'Compare both budgets',
        policy: defaultPolicy,
        assignments: [{ id: 'one', provider: 'test', role: 'work', brief: 'Count', after: [] }],
        evidence: [{ name: 'Quote', text: 'Sample input' }],
      },
    },
    1,
  );
  await vi.waitFor(() => expect(states.at(-1)).toBe('completed'));
  await coordinator.close();
  expect(states.length).toBeGreaterThan(1);
  expect(f.shown.map((item) => item.text)).toEqual([
    {
      title: 'Viewer finished',
      subtitle: 'Website',
      body: 'Compare both budgets',
      spoken: 'Viewer finished in Website.',
    },
  ]);
  expect(f.spoken).toEqual(['Viewer finished in Website.']);
});

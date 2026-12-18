// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DesktopEvent } from '../src/domain/contracts';
import type { NoticeRequest, NoticeState } from '../src/domain/agents/notices';
import { settingCatalog } from '../src/domain/preferences/catalog';
import { defaultSettings } from '../src/domain/services';
import type { SettingsSnapshot } from '../src/domain/services';
import { AgentNoticesDetail } from '../src/renderer/ui/settings/AgentNoticesSettings';
import type { SettingsEditor } from '../src/renderer/ui/settings/editor';

afterEach(cleanup);

const box = (name: RegExp) => screen.findByRole<HTMLInputElement>('checkbox', { name });
const test = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: 'Send Test Notification' });

const full: NoticeState = {
  notifications: true,
  speech: true,
  watchable: ['codex', 'claude'],
  watching: [],
  problems: {},
};
function setup(
  notifications: { agents: boolean; spoken: boolean },
  initial: NoticeState,
  reply: (request: NoticeRequest, state: NoticeState) => NoticeState = (_request, state) => state,
) {
  let state = initial;
  const listeners = new Set<(event: DesktopEvent) => void>();
  const agentNotices = vi.fn(async (request: NoticeRequest) => (state = reply(request, state)));
  Object.assign(window, {
    viewer: {
      agentNotices,
      onEvent: (listener: (event: DesktopEvent) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  });
  const error = vi.fn();
  const editor = {
    snapshot: {
      revision: 1,
      settings: { ...defaultSettings('/Users/sample'), notifications },
    } as SettingsSnapshot,
    error,
  } as unknown as SettingsEditor;
  render(<AgentNoticesDetail editor={editor} />);
  return {
    agentNotices,
    error,
    set: (next: NoticeState) => (state = next),
    emit: (event: DesktopEvent) => listeners.forEach((listener) => listener(event)),
  };
}

it('lists the two notification settings under Agents, off by default', () => {
  const rows = settingCatalog.filter((item) => item.path.startsWith('settings.notifications.'));
  expect(rows.map((item) => [item.path, item.category, item.section, item.kind])).toEqual([
    ['settings.notifications.agents', 'Agents', 'Notifications', 'boolean'],
    ['settings.notifications.spoken', 'Agents', 'Notifications', 'boolean'],
  ]);
});

it('asks the desktop for each watch and shows only what it approved', async () => {
  const f = setup({ agents: true, spoken: false }, full, (request, state) =>
    request.kind === 'watch'
      ? // the system dialog was cancelled for Claude Code
        request.source === 'codex'
        ? { ...state, watching: ['codex'] }
        : state
      : request.kind === 'unwatch'
        ? { ...state, watching: [] }
        : state,
  );
  const codex = await box(/Watch Codex conversations/);
  const claude = await box(/Watch Claude Code conversations/);
  expect(codex.checked).toBe(false);
  expect(screen.getByText(/under ~\/\.codex\/sessions\. A system dialog asks/)).toBeTruthy();

  fireEvent.click(codex);
  await waitFor(() => expect(codex.checked).toBe(true));
  expect(f.agentNotices).toHaveBeenLastCalledWith({ kind: 'watch', source: 'codex' });
  fireEvent.click(claude);
  await waitFor(() =>
    expect(f.agentNotices).toHaveBeenLastCalledWith({ kind: 'watch', source: 'claude' }),
  );
  expect(claude.checked).toBe(false);
  fireEvent.click(codex);
  await waitFor(() => expect(codex.checked).toBe(false));
  expect(f.agentNotices).toHaveBeenLastCalledWith({ kind: 'unwatch', source: 'codex' });

  fireEvent.click(screen.getByRole('button', { name: 'Send Test Notification' }));
  await waitFor(() => expect(f.agentNotices).toHaveBeenLastCalledWith({ kind: 'test' }));
  expect(f.error).not.toHaveBeenCalled();
});

it('keeps a watch revocable while notifications are off, and offers no new one', async () => {
  setup({ agents: false, spoken: false }, { ...full, watching: ['codex'] });
  const codex = await box(/Watch Codex conversations/);
  expect(codex.checked).toBe(true);
  expect(codex.disabled).toBe(false);
  expect((await box(/Watch Claude Code conversations/)).disabled).toBe(true);
  expect(screen.getByText(/under ~\/\.claude\/projects\. Needs notifications on\./)).toBeTruthy();
  expect(test().disabled).toBe(true);
});

it('shows why a watch stopped and what macOS refused, as the desktop reports them', async () => {
  const f = setup({ agents: true, spoken: true }, full);
  await box(/Watch Codex conversations/);
  expect(screen.queryByRole('alert')).toBeNull();
  f.set({
    ...full,
    watching: ['claude'],
    problems: { claude: 'No Claude Code history found on this Mac.' },
    failure: 'macOS did not show the notification.',
  });
  f.emit({ type: 'agent-notices' });
  expect((await screen.findByRole('alert')).textContent).toBe(
    'macOS did not show the notification.',
  );
  expect(screen.getByRole('status').textContent).toBe('No Claude Code history found on this Mac.');
});

it('says what an edition cannot do, and offers no watch it cannot keep', async () => {
  setup(
    { agents: true, spoken: true },
    { notifications: true, speech: false, watchable: [], watching: [], problems: {} },
  );
  expect(
    await screen.findByText('This version of Viewer shows notifications without the spoken line.'),
  ).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(test().disabled).toBe(false);
});

it('reports a failed request beside the page’s other errors', async () => {
  const f = setup({ agents: true, spoken: false }, full, (request, state) => {
    if (request.kind === 'test') throw new Error('Turn on notifications first.');
    return state;
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Send Test Notification' }));
  await waitFor(() => expect(f.error).toHaveBeenCalledWith('Turn on notifications first.'));
});

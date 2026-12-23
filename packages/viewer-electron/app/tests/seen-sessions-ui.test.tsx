// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { SessionsDialog } from '@/renderer/chat/SessionsDialog';

vi.mock('@/renderer/workspace/context', () => ({ useWorkspace: () => ({}) }));

/** Stands in for the browser's observer: a test says which rows are in view. */
class Views {
  static current: Views[] = [];
  private elements = new Set<Element>();
  constructor(private changed: (entries: unknown[]) => void) {
    Views.current.push(this);
  }
  observe(element: Element) {
    this.elements.add(element);
  }
  unobserve(element: Element) {
    this.elements.delete(element);
  }
  disconnect() {
    this.elements.clear();
  }
  static show(title: string, isIntersecting = true) {
    for (const view of Views.current) {
      const targets = [...view.elements].filter((element) => element.textContent?.includes(title));
      if (targets.length) view.changed(targets.map((target) => ({ target, isIntersecting })));
    }
  }
}

const since = new Date(2026, 9, 12, 9, 5).getTime();
const session = (index: number, title: string, directory: string, isNew: boolean) => ({
  id: '01a16c2b-2246-4001-802e-28465bc4845' + index,
  clientName: 'Codex',
  history: 'codex',
  directory,
  title,
  status: 'historical',
  sequence: 0,
  updated: since + 100_000 - index,
  ...(isNew ? { newSince: since } : {}),
});
let agentSessions: ReturnType<typeof vi.fn>;
let sessions: ReturnType<typeof session>[];
let event: (event: { type: string; id: string }) => void;
let hit: Element | null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  Views.current = [];
  vi.stubGlobal('IntersectionObserver', Views);
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open');
  };
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 100,
    height: 40,
  } as DOMRect);
  hit = null;
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => hit });
  sessions = [
    session(0, 'Check plates', '/work/Assembly', true),
    session(1, 'Order bolts', '/work/Assembly', true),
    session(2, 'Review navigation', '/work/Site', false),
  ];
  agentSessions = vi.fn(async (request: { kind: string }) =>
    request.kind === 'list' ? { kind: 'list', sessions, connections: [] } : { kind: 'seen' },
  );
  Object.assign(window, {
    viewer: {
      agentSessions,
      onEvent: (listener: typeof event) => {
        event = listener;
        return () => {};
      },
    },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const reports = () =>
  agentSessions.mock.calls.map(([request]) => request).filter(({ kind }) => kind === 'seen');
const open = async () => {
  await act(async () => void render(<SessionsDialog onClose={() => {}} />));
};
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

it('marks each new conversation and counts them for its project', async () => {
  await open();
  expect(screen.getByText(/^2 new since /)).toBeTruthy();
  expect(screen.getAllByText(/^New since /)).toHaveLength(2);
  expect(screen.getByRole('heading', { name: /Site/ }).textContent).not.toContain('new');
});

it('reports a row as seen only once it rested in sight, and keeps its mark until closing', async () => {
  await open();
  const title = screen.getByText('Check plates');
  Views.show('Check plates');
  await pass(999);
  expect(reports()).toEqual([]);

  // something lies over it
  hit = screen.getByRole('searchbox');
  await pass(5000);
  expect(reports()).toEqual([]);

  hit = title;
  act(() => void window.dispatchEvent(new Event('focus')));
  await pass(1000);
  expect(reports()).toEqual([
    { kind: 'seen', sessions: [{ id: sessions[0]!.id, updated: sessions[0]!.updated }] },
  ]);

  // the list is read again, and its answer no longer marks what was seen
  sessions = sessions.map(({ newSince: _seen, ...rest }) => rest);
  await act(async () => event({ type: 'agent-session', id: 'other' }));
  expect(screen.getAllByText(/^New since /)).toHaveLength(2);
  cleanup();
  await open();
  expect(screen.queryByText(/^New since /)).toBeNull();
});

it('leaves a row new while the window has no focus or the row was only scrolled past', async () => {
  vi.mocked(document.hasFocus).mockReturnValue(false);
  await open();
  hit = screen.getByText('Check plates');
  Views.show('Check plates');
  await pass(5000);
  expect(reports()).toEqual([]);

  vi.mocked(document.hasFocus).mockReturnValue(true);
  act(() => void window.dispatchEvent(new Event('focus')));
  await pass(500);
  Views.show('Check plates', false);
  await pass(5000);
  expect(reports()).toEqual([]);
});

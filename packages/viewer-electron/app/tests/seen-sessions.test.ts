import { realpath, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentSessions } from '@/desktop/agents/sessions';
import { schemas } from '@/desktop/ipc/schemas';
import {
  newSince,
  seenReportLimit,
  seenSessionLimit,
  seenSessionsSchema,
  withSeen,
} from '@/domain/agents/seen-sessions';
import { temporaryRoot } from '@tools/temporary';

afterEach(() => void vi.useRealTimers());

const id = (index: number) => '01a16c2b-2246-4001-802e-' + index.toString(16).padStart(12, '0');
const minute = 60_000;

it('marks nothing before the first look, then only what changed after a session was seen', () => {
  const [first, second] = [
    { id: id(1), updated: 100 },
    { id: id(2), updated: 200 },
  ];
  expect(newSince([first, second], null).size).toBe(0);

  const seen = withSeen(null, [first], 1000)!;
  // the second was there at the first look, off screen: it is old, not news
  expect(newSince([first, second], seen).size).toBe(0);
  expect([...newSince([{ ...first, updated: 1500 }], seen)]).toEqual([[id(1), 1000]]);
  expect([...newSince([{ id: id(3), updated: 1500 }], seen)]).toEqual([[id(3), 1000]]);

  // seeing it again takes the mark away, and an older report cannot bring it back
  const again = withSeen(seen, [{ ...first, updated: 1500 }], 2000)!;
  expect(newSince([{ ...first, updated: 1500 }], again).size).toBe(0);
  const late = withSeen(again, [first], 2000 + 5 * minute)!;
  expect(late.sessions[0]!.updated).toBe(1500);
});

it('dates a session that stayed off screen from before the look that missed it', () => {
  const seen = withSeen(null, [{ id: id(1), updated: 1 }], 1000)!;
  const later = withSeen(seen, [{ id: id(1), updated: 1 }], 1000 + 5 * minute)!;
  // arrived before the second look, which did not show it
  expect(newSince([{ id: id(2), updated: 2000 }], later).get(id(2))).toBe(1000);
  // arrived after the second look
  const after = 1000 + 6 * minute;
  expect(newSince([{ id: id(3), updated: after }], later).get(id(3))).toBe(1000 + 5 * minute);
});

it('writes nothing for a session seen unchanged a moment ago', () => {
  const seen = withSeen(null, [{ id: id(1), updated: 1 }], 1000)!;
  expect(withSeen(seen, [{ id: id(1), updated: 1 }], 2000)).toBe(seen);
  expect(withSeen(seen, [{ id: id(1), updated: 1 }], 1000 + minute)).not.toBe(seen);
});

it('keeps a bounded list, and what it drops never becomes new again', () => {
  let seen = withSeen(null, [{ id: id(0), updated: 10 }], 5);
  const all = Array.from({ length: seenSessionLimit + 50 }, (_, index) => ({
    id: id(index),
    updated: 10 + index,
  }));
  for (let from = 0; from < all.length; from += seenReportLimit)
    seen = withSeen(seen, all.slice(from, from + seenReportLimit), 5000);
  expect(seen!.sessions).toHaveLength(seenSessionLimit);
  expect(seenSessionsSchema.safeParse(seen).success).toBe(true);
  expect(newSince(all, seen).size).toBe(0);
  expect(newSince([{ id: id(0), updated: 6000 }], seen).size).toBe(1);
});

it('keeps marks across a restart, without a title or a folder, until the session is seen', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });
  const root = await realpath(await temporaryRoot('viewer-seen-sessions-'));
  const report = (sequence: number) => ({
    sessionID: 'homepage',
    title: 'Review homepage change',
    directory: root,
    sequence,
    status: 'working' as const,
    entries: [],
  });
  const list = async (sessions: AgentSessions) => {
    const reply = await sessions.request({ kind: 'list' });
    if (reply.kind !== 'list') throw new Error('Expected a list.');
    return reply.sessions[0]!;
  };
  const first = new AgentSessions(root, () => {});
  await first.report('client', 'Build agent', report(1), realpath);
  const shown = await list(first);
  expect(shown.newSince).toBeUndefined();
  await first.request({ kind: 'seen', sessions: [{ id: shown.id, updated: shown.updated }] });

  vi.setSystemTime(1_000_000 + 10 * minute);
  await first.report('client', 'Build agent', report(2), realpath);
  await first.flush();
  const file = path.join(root, 'agent-seen-v1.json');
  expect(await readFile(file, 'utf8')).not.toMatch(/homepage|viewer-seen/);

  const next = new AgentSessions(root, () => {});
  const changed = await list(next);
  expect(changed.newSince).toBe(1_000_000);
  // reading the list, or the conversation, is not seeing it
  await next.request({ kind: 'read', id: changed.id });
  expect((await list(next)).newSince).toBe(1_000_000);
  await next.request({ kind: 'seen', sessions: [{ id: changed.id, updated: changed.updated }] });
  expect((await list(next)).newSince).toBeUndefined();
  await next.flush();
  expect((await list(new AgentSessions(root, () => {}))).newSince).toBeUndefined();

  // a file that cannot be read marks nothing and never hides the sessions
  await writeFile(file, '{"since":');
  const damaged = new AgentSessions(root, () => {});
  expect(await list(damaged)).toMatchObject({ title: 'Review homepage change' });
  expect((await list(damaged)).newSince).toBeUndefined();
});

it('accepts a bounded report of IDs and times only', () => {
  const valid = (sessions: unknown) =>
    schemas.agentSessions.safeParse([{ kind: 'seen', sessions }]).success;
  expect(valid([{ id: id(1), updated: 1 }])).toBe(true);
  expect(valid([])).toBe(false);
  expect(valid([{ id: 'other', updated: 1 }])).toBe(false);
  expect(valid([{ id: id(1), updated: 1, title: 'Private' }])).toBe(false);
  expect(valid(Array(seenReportLimit + 1).fill({ id: id(1), updated: 1 }))).toBe(false);
});

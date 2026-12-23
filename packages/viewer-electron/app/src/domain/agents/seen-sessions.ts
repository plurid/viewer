import { z } from 'zod';

/** One session as the person last saw it. IDs and times only: no title, folder or message. */
const seenSessionSchema = z.strictObject({
  id: z.uuid(),
  /** The session's own `updated` time when it was on screen. */
  updated: z.number().finite(),
  /** When it was on screen. */
  looked: z.number().finite(),
});
export type SeenSession = z.infer<typeof seenSessionSchema>;

/** Sessions remembered one by one. Past this, the oldest are covered by `since` alone. */
export const seenSessionLimit = 2000;

export const seenSessionsSchema = z.strictObject({
  /** A session that was never on screen is new only if it changed after this: the first look, or
   * later once older sessions were dropped to keep the list short. */
  since: z.number().finite(),
  /** The last look at any session. */
  looked: z.number().finite(),
  sessions: z.array(seenSessionSchema).max(seenSessionLimit),
});
export type SeenSessions = z.infer<typeof seenSessionsSchema>;

/** The sessions one report can name: more than fit on a screen. */
export const seenReportLimit = 200;
export const seenReportSchema = z
  .array(z.strictObject({ id: z.uuid(), updated: z.number().finite() }))
  .min(1)
  .max(seenReportLimit);
export type SeenReport = z.infer<typeof seenReportSchema>;

/** A session seen again unchanged within this time is not written again. */
const sameLook = 60_000;

type Dated = Pick<SeenSession, 'id' | 'updated'>;

/**
 * Since when each session that changed is new to the person, by its ID. Before the first look
 * nothing is new: there is no earlier look to compare with.
 */
export function newSince(sessions: readonly Dated[], seen: SeenSessions | null) {
  const marks = new Map<string, number>();
  if (!seen) return marks;
  const known = new Map(seen.sessions.map((session) => [session.id, session]));
  for (const { id, updated } of sessions) {
    const last = known.get(id);
    if (updated <= (last?.updated ?? seen.since)) continue;
    // a session that already waited at the last look, off screen, is new since before that look
    const looked = last?.looked ?? (updated > seen.looked ? seen.looked : seen.since);
    marks.set(id, Math.min(looked, updated));
  }
  return marks;
}

/** What is remembered after these sessions were on screen, or `seen` itself if nothing changed. */
export function withSeen(
  seen: SeenSessions | null,
  report: SeenReport,
  now: number,
): SeenSessions | null {
  const known = new Map((seen?.sessions ?? []).map((session) => [session.id, session]));
  let changed = !seen;
  for (const { id, updated } of report) {
    const last = known.get(id);
    if (last && last.updated >= updated && now - last.looked < sameLook) continue;
    known.set(id, { id, updated: Math.max(updated, last?.updated ?? updated), looked: now });
    changed = true;
  }
  if (!changed) return seen;
  const sessions = [...known.values()].sort((left, right) => right.updated - left.updated);
  const dropped = sessions.splice(seenSessionLimit)[0];
  return {
    // what was dropped stays seen: nothing that old can be new again
    since: Math.max(seen?.since ?? now, dropped?.updated ?? 0),
    looked: now,
    sessions,
  };
}

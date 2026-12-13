import type { WorkAttempt, WorkSummary, WorkUsage } from './delegation';

export interface ProviderActivity extends WorkUsage {
  key: string;
  name: string;
  calls: number;
  active: number;
  missing: number;
  costs: number;
  measuredAt?: number;
}

function totals(rows: Iterable<ProviderActivity>) {
  const values = new Map<string, ProviderActivity>();
  for (const row of rows) {
    const current = values.get(row.key);
    if (!current) {
      values.set(row.key, { ...row });
      continue;
    }
    current.calls += row.calls;
    current.active += row.active;
    current.missing += row.missing;
    current.costs += row.costs;
    for (const field of ['inputTokens', 'outputTokens', 'cents'] as const) {
      if (row[field] !== undefined) current[field] = (current[field] ?? 0) + row[field];
    }
    if (row.measuredAt !== undefined && row.measuredAt >= (current.measuredAt ?? 0)) {
      current.measuredAt = row.measuredAt;
      current.remainingPercent = row.remainingPercent;
      current.resetAt = row.resetAt;
    }
  }
  return [...values.values()];
}

/** Quota snapshots replace each other. Reported tokens and costs add up across actual attempts. */
export function providerActivity(attempts: WorkAttempt[]) {
  return totals(
    attempts.flatMap((item) => {
      if (item.reused) return [];
      const { usage } = item;
      return [
        {
          key: JSON.stringify([item.provider, item.providerKey ?? item.name]),
          name: item.name,
          calls: 1,
          active: Number(item.state === 'running'),
          missing: Number(usage?.inputTokens === undefined || usage.outputTokens === undefined),
          costs: Number(usage?.cents !== undefined),
          ...usage,
          measuredAt:
            usage?.remainingPercent === undefined ? undefined : (item.ended ?? item.started),
        },
      ];
    }),
  );
}

export function usageForRuns(runs: WorkSummary[]) {
  return totals(runs.flatMap((run) => run.activity ?? [])).sort(
    (a, b) => b.active - a.active || b.calls - a.calls || a.name.localeCompare(b.name),
  );
}

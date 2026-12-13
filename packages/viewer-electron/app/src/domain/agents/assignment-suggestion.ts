import type { Assignment, WorkProvider } from './delegation';

function destinations(providers: WorkProvider[]) {
  const index = new Map<string, Set<string>>();
  function add(name: string, id?: string) {
    const key = name.toLowerCase().trim();
    if (!key || key.length > 100) return;
    const ids = index.get(key) ?? new Set<string>();
    if (id) ids.add(id);
    index.set(key, ids);
  }
  const names = {
    claude: ['claude', 'claude code'],
    agy: ['agy', 'antigravity', 'google antigravity'],
    codex: ['codex'],
  };
  for (const [kind, aliases] of Object.entries(names)) {
    for (const name of aliases) {
      add(name);
      for (const provider of providers) if (provider.kind === kind) add(name, provider.id);
    }
  }
  for (const provider of providers) add(provider.name, provider.id);
  return [...index]
    .sort(([a], [b]) => b.length - a.length)
    .map(([name, ids]) => ({ name, id: ids.size === 1 ? [...ids][0]! : '' }));
}

type Destination = ReturnType<typeof destinations>[number];
type Part = { provider: string; brief: string };
const divider = /(,\s*(?:and\s+)?|\s+and\s+)/iu;
function clause(source: string, targets: Destination[]): Part[] {
  const text = source.replace(/^(?:please\s+)?(?:ask|have|let)\s+/iu, '');
  if (/^(?:give|assign|send)\s+/iu.test(text)) {
    const fields = text.replace(/^\S+\s+/u, '').split(divider);
    const parts: Part[] = [];
    let current = '';
    for (let i = 0; i < fields.length; i += 2) {
      current += fields[i];
      const dest = targets.find((t) => current.toLowerCase().endsWith(' to ' + t.name));
      if (dest) {
        parts.push({ provider: dest.id, brief: current.slice(0, -dest.name.length - 4).trim() });
        current = '';
      } else current += fields[i + 1] ?? '';
    }
    return current ? [] : parts;
  }
  const prefix = (phrase: string) =>
    targets.find(
      (t) =>
        phrase.toLowerCase().startsWith(t.name) && /^[\s,:]/u.test(phrase.slice(t.name.length)),
    );
  const first = prefix(text);
  if (!first) return [];
  const parts: Part[] = [];
  let target = first;
  let work = text.slice(first.name.length).replace(/^[,:\s]+(?:to\s+)?/iu, '');
  const fields = work.split(divider);
  work = fields[0]!;
  for (let i = 1; i < fields.length; i += 2) {
    const next = fields[i + 1]!.replace(/^ask\s+/iu, '');
    const dest = prefix(next);
    if (!dest) work += fields[i] + fields[i + 1]!;
    else {
      parts.push({ provider: target.id, brief: work.trim() });
      target = dest;
      work = next.slice(dest.name.length).replace(/^[,:\s]+(?:to\s+)?/iu, '');
    }
  }
  parts.push({ provider: target.id, brief: work.trim() });
  return parts;
}

/** Recognize explicit assignments locally. The complete goal stays visible for review. */
export function suggestAssignments(goal: string, providers: WorkProvider[]) {
  if (!goal || goal.length > 12000) return;
  const targets = destinations(providers);
  const parts = goal
    .split(/[.!?;](?:\s+|$)|\n+/u)
    .flatMap((sentence) => clause(sentence.trim(), targets));
  if (!parts.length || parts.length > 8 || parts.some((p) => !p.brief || p.brief.length > 4000))
    return;
  const review = (p: Part) =>
    /^(?:independent(?:ly)?\s+)?(?:review|verify|verification|validate|validation|check|audit|double-check)\b/iu.test(
      p.brief,
    );
  const work = parts.filter((p) => !review(p));
  const jobs: Assignment[] = (work.length ? work : parts).map((part, i) => ({
    ...part,
    id: 'step' + (i + 1),
    role: 'work',
    after: [],
  }));
  if (work.length) {
    const after = jobs.map((job) => job.id);
    for (const part of parts.filter(review))
      jobs.push({ ...part, id: 'step' + (jobs.length + 1), role: 'review', after });
  }
  return {
    jobs,
    batch: /\b(?:stop after (?:this|one|the) batch|one batch only|run once)\b/iu.test(goal),
  };
}

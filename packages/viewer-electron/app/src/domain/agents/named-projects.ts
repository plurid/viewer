import type { AgentSessionSummary } from './sessions';

const key = (name: string) => name.normalize('NFC').toLowerCase();

/** An explicit list at the start of the goal can suggest projects. Only local folder names match. */
export function namedProjects(goal: string): string[] {
  const match = /^(?:please\s+)?continue\s+(?:projects?\s+)?/iu.exec(goal.trimStart());
  if (!match || goal.length > 12000) return [];
  let rest = goal.trimStart().slice(match[0].length);
  const names = new Map<string, string>();
  while (rest && names.size <= 16) {
    let name = '';
    if (rest.startsWith('"')) {
      const end = rest.indexOf('"', 1);
      if (end < 0) return [];
      name = rest.slice(1, end).trim();
      rest = rest.slice(end + 1);
    } else {
      const at = rest.search(/[,;&!?\n]|\.(?:\s|$)|\sand\s+/iu);
      name = (at < 0 ? rest : rest.slice(0, at)).trim();
      rest = at < 0 ? '' : rest.slice(at);
    }
    if (!name || name.length > 200 || /[\u0000-\u001f/"\\]/u.test(name) || /^\.{1,2}$/u.test(name))
      return [];
    if (!names.has(key(name))) names.set(key(name), name);
    if (!rest || /^\s*[.!?;\n]/u.test(rest)) break;
    const divider = /^\s*(?:,\s*(?:and\s+)?|&\s*|and\s+)/iu.exec(rest);
    if (!divider) return [];
    rest = rest.slice(divider[0].length);
    if (!rest) return [];
  }
  return names.size > 16 ? [] : [...names.values()];
}

export function projectChoices(names: string[], sessions: AgentSessionSummary[]) {
  const latest = new Map<string, AgentSessionSummary>();
  for (const session of sessions) {
    if (!session.directory || session.background) continue;
    const previous = latest.get(session.directory);
    if (!previous || session.updated > previous.updated) latest.set(session.directory, session);
  }
  const projects = [...latest.values()].sort((a, b) => b.updated - a.updated);
  return names.map((name) => ({
    name,
    matches: projects.filter(
      (item) => key(item.directory.split('/').filter(Boolean).at(-1) ?? '') === key(name),
    ),
  }));
}

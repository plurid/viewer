import { expect, it } from 'vitest';
import { namedProjects, projectChoices } from '../src/domain/agents/named-projects';
import type { AgentSessionSummary } from '../src/domain/agents/sessions';

it('recognizes explicit project lists without reading assignment terms as folders', () => {
  expect(
    namedProjects('Continue Viewer and Procad. Give UI to Claude and review to Codex.'),
  ).toEqual(['Viewer', 'Procad']);
  expect(
    namedProjects('continue projects "Ports and Harbors", A.2, and Viewer. Stop after this batch.'),
  ).toEqual(['Ports and Harbors', 'A.2', 'Viewer']);
  expect(namedProjects('Continue Alpha & Beta & alpha')).toEqual(['Alpha', 'Beta']);
  for (const goal of [
    'Continue',
    'Ask Claude to continue this work',
    'Continue /my/project.',
    'Continue ../folder.',
    'Continue "Open quotes',
    'summarize the release',
  ]) {
    expect(namedProjects(goal)).toEqual([]);
  }
});

it('limits suggestions to the latest non-background conversation per exact project folder and preserves ambiguity', () => {
  const session = (
    directory: string,
    updated: number,
    background = false,
  ): AgentSessionSummary => ({
    id: crypto.randomUUID(),
    clientName: 'Codex',
    clientID: 'codex',
    status: 'historical',
    directory,
    title: 'Review',
    updated,
    sequence: updated,
    background,
  });
  const a = session('/Work/viewer', 12);
  const b = session('/Other/Viewer', 80);
  const c = session('/Work/procad', 15);
  expect(
    projectChoices(
      ['Viewer', 'Procad', 'Missing'],
      [
        session('/Work/viewer-next', 100),
        session('/Work/viewer', 300, true),
        session('/Work/viewer', 10),
        a,
        b,
        c,
        session('', 100),
      ],
    ),
  ).toEqual([
    { name: 'Viewer', matches: [b, a] },
    { name: 'Procad', matches: [c] },
    { name: 'Missing', matches: [] },
  ]);
});

import { it, expect, vi } from 'vitest';
import { projectMatch } from '../src/domain/workspaces/ownership';
import { learnedLayout } from '../src/desktop/workspaces/learned';
import { sampleDefinition, sampleWorkspace } from './workspace-definition-fixtures';
import type { SavedState } from '../src/domain/contracts';
import { ComparisonViews } from '../src/renderer/previews/comparison';

it('requires a clear in-project majority and filters mixed project state', () => {
  const definition = sampleDefinition();
  const panes = ['a', 'b', 'c', 'd', 'e'].map((id, index) => ({
    id,
    type: 'preview' as const,
    path: (index < 3 ? definition.root : '/unrelated') + '/' + id,
  }));
  const space = sampleWorkspace('demo', {
    panes,
    roots: ['a', 'd'],
    activePane: 'd',
    arrangement: { private: 'outside' },
    tiling: { panes: ['b', 'e'], main: 0.5, layout: 'tiled' },
  });
  const match = projectMatch(space, [definition])!;
  expect(match).toMatchObject({ planes: ['a', 'b', 'c'], partial: true });
  const { workspace, positions } = learnedLayout(
    space,
    {
      previewStates: { 'demo:b': { 'pdf.page': 4 }, 'demo:d': { 'pdf.page': 6 } },
    } as unknown as SavedState,
    match,
  );
  expect(workspace.roots).toEqual(['a', 'b', 'c']);
  expect(workspace.tiling?.panes).toEqual(['b']);
  expect(workspace.arrangement).toEqual({});
  expect(workspace.activePane).toBe('a');
  expect(positions.previewStates).toEqual({ 'demo:b': { 'pdf.page': 4 } });
  expect(projectMatch({ ...space, panes: panes.slice(1) }, [definition])).toBeUndefined();
  expect(projectMatch(space, [definition], [definition.root])).toBeUndefined();
  expect(projectMatch(space, [{ ...definition, hidden: true }])).toBeUndefined();
  expect(projectMatch(space, [{ ...definition, rootState: 'missing' }])).toBeUndefined();
  expect(projectMatch({ ...space, panes: panes.slice(0, 1) }, [definition])).toBeUndefined();
});
it('limits sync to compatible controls and prevents follower feedback', async () => {
  const views = new ComparisonViews();
  const a = views.tile(0),
    b = views.tile(1),
    c = views.tile(2);
  const image = vi.fn(),
    pdf = vi.fn(),
    feedback = vi.fn();
  a.subscribe!('pdf.page', feedback);
  b.subscribe!('pdf.page', pdf);
  c.subscribe!('image.zoom', image);
  a.set('pdf.page', 6);
  expect(pdf).not.toHaveBeenCalled();
  views.sync(true);
  expect(pdf).toHaveBeenCalledWith(6);
  b.set('pdf.page', 2);
  a.set('image.zoom', 3);
  await Promise.resolve();
  expect(image).toHaveBeenCalledWith(3);
  expect(feedback).not.toHaveBeenCalled();
  views.sync(false);
  a.set('image.zoom', 2);
  await Promise.resolve();
  expect(image).toHaveBeenCalledTimes(1);
});

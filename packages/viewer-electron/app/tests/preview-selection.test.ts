// @vitest-environment jsdom
import { it, expect, afterEach } from 'vitest';
import {
  cellSelection,
  sourceSelection,
  projectRegion,
  collectSelection,
} from '../src/renderer/previews/selection';
import { workInput, type WorkTurn } from '../src/desktop/agents/work-adapter';
import type { FileEntry } from '../src/domain/contracts';

afterEach(() => document.getSelection()?.removeAllRanges());
it('translates a viewport crop to a visible part of a page and refuses unrelated pixels', () => {
  const viewport = { x: 100, y: 50, width: 400, height: 300 };
  const target = { x: 150, y: 0, width: 300, height: 500 };
  expect(projectRegion(viewport, target, { x: 0.125, y: 0, width: 0.75, height: 0.5 })).toEqual({
    x: 0,
    y: 0.1,
    width: 1,
    height: 0.3,
  });
  expect(projectRegion(viewport, target, { x: 0, y: 0, width: 0.1, height: 0.3 })).toBeUndefined();
});
it('reads selected code and its exact range without borrowing neighboring words or other planes', () => {
  const host = document.createElement('div');
  host.innerHTML =
    '<div class="code-line" data-index="11"><span>12</span><code>const <b>amount</b> = 6</code></div>';
  document.body.append(host);
  const node = host.querySelector('b')!.firstChild!;
  const range = document.createRange();
  range.setStart(node, 1);
  range.setEnd(node, 5);
  document.getSelection()!.addRange(range);
  expect(sourceSelection(host)).toMatchObject({
    text: 'moun',
    anchor: { kind: 'text', line: 12, start: 7, end: 11 },
  });
  expect(sourceSelection(document.createElement('div'))).toBeUndefined();
});
it('retains the range, addresses, displayed values, formulas and revision locally while stripping paths for providers', () => {
  const part = cellSelection('Quarter 1', { fromRow: 12, toRow: 13, fromColumn: 2, toColumn: 3 }, [
    {
      row: 12,
      cells: [
        { column: 1, value: 'private' },
        { column: 2, value: '3' },
        { column: 3, value: '4' },
      ],
    },
    {
      row: 13,
      cells: [{ column: 2, formula: 'SUM(B12:C12)', cached: true, value: '7', formatted: '$7.00' }],
    },
  ]);
  expect(part.name).toContain('B12:C13');
  expect(part.text).toContain('SUM(B12:C12)');
  expect(part.text).toContain('$7.00');
  expect(part.text).not.toContain('private');
  const entry = {
    path: '/private/customer/invoice.xlsx',
    name: 'invoice.xlsx',
    modified: 3,
    size: 200,
    identity: '1:2',
    kind: 'file',
    created: 2,
  } as FileEntry;
  const evidence = collectSelection(entry, [part]);
  expect(evidence[0]?.source).toMatchObject({
    path: entry.path,
    version: { modified: 3, size: 200 },
    anchor: { kind: 'cells', row: 12, column: 2, sheet: 'Quarter 1' },
  });
  const outgoing = workInput({
    goal: 'Confirm',
    assignment: { brief: 'Compute' },
    evidence,
  } as WorkTurn);
  expect(JSON.stringify(outgoing)).not.toContain('/private/customer');
  expect(JSON.stringify(outgoing)).toContain('SUM(B12:C12)');
});

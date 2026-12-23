import { expect, it } from 'vitest';
import type { Pane } from '@/domain/contracts';
import { planeIcon } from '@/renderer/workspace/plane-icon';

const pane = (type: Pane['type'], path = '/files') => ({ id: 'a', type, path }) as unknown as Pane;

it('shows a previewed file as its row in a list does', () => {
  for (const [name, icon] of [
    ['Forest.jpg', 'image'],
    ['Field notes.pdf', 'pdf'],
    ['Motion.mp4', 'video'],
    ['Soft tone.mp3', 'audio'],
    ['Reference block.stl', 'model'],
    ['Notes.txt', 'file'],
    ['.jpg', 'file'],
  ] as const)
    expect(planeIcon(pane('preview', '/files/' + name)), name).toBe(icon);
});

it('shows a plane’s own kind, and a file’s for a kind without an icon', () => {
  expect(planeIcon(pane('search'))).toBe('search');
  expect(planeIcon(pane('folder'))).toBe('folder');
  expect(planeIcon(pane('receipt'))).toBe('file');
  expect(planeIcon(undefined)).toBe('file');
});

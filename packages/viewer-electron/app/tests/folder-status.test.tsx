// @vitest-environment jsdom
/** A SIZE IS SAID ONCE: the line under the files adds one only where the view does not show it. */
import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { FileEntry } from '@/domain/contracts';
import { FolderStatus, type FileBrowser } from '@/renderer/explorer/file-browser';

afterEach(cleanup);

const file = (name: string, size: number): FileEntry => ({
  path: '/files/' + name,
  parent: '/files',
  name,
  directory: false,
  kind: 'file',
  extension: 'txt',
  size,
  created: 1,
  modified: 1,
  hidden: false,
  mime: 'text/plain',
  identity: name,
});
const first = file('a.txt', 1000);
const second = file('b.txt', 2000);
const line = (selected: FileEntry[], showsSizes: boolean) => {
  const browser = { entries: [first, second], selected, showsSizes } as unknown as FileBrowser;
  const { container } = render(<FolderStatus browser={browser} fallback="" />);
  return container.textContent;
};

it('leaves out one file’s size where its row, tile or preview shows it', () => {
  expect(line([first], true)).toBe('2 items · 1 selected');
});

it('adds up several, and says one file’s size in a view without sizes', () => {
  expect(line([first, second], true)).toBe('2 items · 2 selected3 KB');
  expect(line([first], false)).toBe('2 items · 1 selected1 KB');
});

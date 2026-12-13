// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PreviewCompatibility } from '../src/renderer/previews/PreviewCompatibility';
import { initialize } from '../src/renderer/state/store';
import type { FileEntry } from '../src/domain/contracts';

vi.mock('../src/renderer/previews/PreviewHost', () => ({
  PreviewHost: () => <div>File contents</div>,
}));
afterEach(() => cleanup());

function file(name: string, fields: Partial<FileEntry> = {}): FileEntry {
  return {
    name,
    path: '/Library/' + name,
    parent: '/Library',
    extension: name.split('.').at(-1)!,
    size: 140,
    kind: 'file',
    identity: 'test',
    modified: 1,
    created: 1,
    hidden: false,
    mime: 'application/octet-stream',
    directory: false,
    ...fields,
  };
}
it('reviews file metadata locally and expands nested folders only on request, leaving links and hidden files out', async () => {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open');
  };
  const folder = file('Plans', { kind: 'directory', directory: true });
  const list = vi.fn(async (path: string) => ({
    path,
    entries:
      path === '/Library'
        ? [
            file('Bill.pdf'),
            file('Odd.qx5'),
            file('Link', { kind: 'symlink', directory: true }),
            file('.secret', { hidden: true }),
            folder,
          ]
        : [file('Page.pages', { parent: path, path: path + '/Page.pages' })],
  }));
  const stat = vi.fn(async (path: string) =>
    path === folder.path ? folder : file('Library', { path, kind: 'directory', directory: true }),
  );
  Object.assign(window, { viewer: { list, stat } });
  initialize({ home: '/Library', platform: 'darwin', state: null, locations: [], openPaths: [] });
  render(<PreviewCompatibility directory="/Library" selection={[]} onClose={() => {}} />);
  expect(await screen.findByText('Odd.qx5')).toBeTruthy();
  expect(screen.getByText('Bill.pdf')).toBeTruthy();
  expect(screen.queryByText('.secret')).toBeNull();
  expect(list).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByLabelText('Include subfolders'));
  expect(await screen.findByText('Page.pages')).toBeTruthy();
  expect(list).not.toHaveBeenCalledWith('/Library/Link');
  fireEvent.click(screen.getByRole('button', { name: /Preview type All files/ }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: /Saved picture/ }));
  expect(screen.queryByText('Bill.pdf')).toBeNull();
  expect(screen.getByText('Page.pages')).toBeTruthy();
});

it('checks the opened file against the report before passing its contents to a reader', async () => {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open');
  };
  const expected = file('Estimate.pdf');
  const release = vi.fn(async () => {});
  const resource = vi.fn(async () => ({
    id: 'new-version',
    entry: { ...expected, modified: 8 },
  }));
  Object.assign(window, { viewer: { resource, release } });
  initialize({ home: '/Library', platform: 'darwin', state: null, locations: [], openPaths: [] });
  render(<PreviewCompatibility directory="/Library" selection={[expected]} onClose={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Preview Estimate.pdf' }));
  expect(await screen.findByText('The file changed after the scan.')).toBeTruthy();
  expect(resource).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('File contents')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Back to Report' }));
  expect(release).toHaveBeenCalledWith('new-version');
});

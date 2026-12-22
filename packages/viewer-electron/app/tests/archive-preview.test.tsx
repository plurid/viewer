// @vitest-environment jsdom
/**
 * ArchivePreview child view: opening an entry keeps its name visible in the preview's footer
 * details alongside the parent archive's identity.
 */
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { Resource } from '@/domain/contracts';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { PreviewFrameContext } from '@/renderer/previews/controls';
import ArchivePreview from '@/renderer/previews/modules/ArchivePreview';
import { CommandsContext } from '@/renderer/commands/context';
import { CommandRegistry } from '@/renderer/commands/registry';
import { initialize } from '@/renderer/state/store';
import type { ArchiveEntry } from '@/domain/contracts';
import { encryptedArchiveMessage } from '@/domain/files/archive-limits';
import { setCatalog } from '@/domain/language/text';

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count, estimateSize }: { count: number; estimateSize(): number }) => ({
    measureElement: () => {},
    scrollToIndex: () => {},
    getTotalSize: () => count * estimateSize(),
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: index,
        start: index * estimateSize(),
        size: estimateSize(),
      })),
  }),
}));

beforeAll(() => {
  initialize({ home: '/fixtures', platform: 'darwin', locations: [], state: null, openPaths: [] });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  Object.assign(window, {
    viewer: {
      read: vi.fn(async () => ({ text: 'inside archive', binary: false, truncated: false })),
      release: vi.fn(async () => {}),
      onEvent: vi.fn(() => () => {}),
    },
  });
});

afterEach(() => {
  cleanup();
  setCatalog();
});

it('keeps the opened archive entry name visible in footer details or toolbar', async () => {
  const archive: Resource = {
    id: 'zip-1',
    url: 'viewer-resource://zip-1/asset/bundle.zip',
    entry: {
      path: '/fixtures/bundle.zip',
      name: 'bundle.zip',
      parent: '/fixtures',
      extension: 'zip',
      kind: 'file',
      directory: false,
      size: 256,
      modified: 1,
      created: 1,
      hidden: false,
      mime: 'application/zip',
      identity: 'zip-1',
    },
  };
  const child: Resource = {
    id: 'entry-1',
    url: 'viewer-resource://entry-1/asset/report.txt',
    entry: {
      path: '/fixtures/bundle.zip -> report.txt',
      name: 'report.txt',
      parent: '/fixtures',
      extension: 'txt',
      kind: 'file',
      directory: false,
      size: 14,
      modified: 1,
      created: 1,
      hidden: false,
      mime: 'text/plain',
      identity: 'entry-1',
    },
  };
  const context = {
    resource: archive,
    active: true,
    interactive: true,
    look: 'dark',
    signal: new AbortController().signal,
    services: {
      archive: async () => ({
        entries: [{ name: 'report.txt', size: 14, directory: false, previewable: true }],
        truncated: false,
      }),
      archiveEntry: async () => child,
      release: async () => {},
    },
  } as unknown as PreviewContext;
  const recorded = new Map<string, readonly string[]>();
  const frame = {
    details: (id: string, values: readonly string[]) => {
      recorded.set(id, values);
      return () => {
        recorded.delete(id);
      };
    },
  };
  const { container } = render(
    <CommandsContext.Provider value={new CommandRegistry()}>
      <PreviewFrameContext value={frame}>
        <ArchivePreview {...context} />
      </PreviewFrameContext>
    </CommandsContext.Provider>,
  );
  const row = await waitFor(() => {
    const button = container.querySelector<HTMLButtonElement>('.archive-row');
    if (!button) throw new Error('waiting for row');
    return button;
  });
  fireEvent.click(row);
  const toolbar = await waitFor(() => {
    const back = container.querySelector('button[aria-label="Back to archive"]');
    if (!back) throw new Error('waiting for child view');
    return back.closest('.preview-toolbar')!;
  });
  const footerDetails = [...recorded.values()].flat();
  const visible =
    (toolbar.textContent ?? '').includes('report.txt') ||
    footerDetails.some((detail) => detail.includes('report.txt'));
  expect(visible).toBe(true);
});

/** The list of an archive, with no entry opened. */
async function listed(entries: ArchiveEntry[]) {
  const context = {
    resource: {
      id: 'zip-2',
      url: 'viewer-resource://zip-2/asset/Locked.zip',
      entry: { path: '/fixtures/Locked.zip', name: 'Locked.zip', extension: 'zip', size: 256 },
    },
    active: true,
    interactive: true,
    look: 'dark',
    signal: new AbortController().signal,
    services: {
      archive: async () => ({ entries, truncated: false }),
      archiveEntry: async () => {
        throw new Error('No entry opens in this test.');
      },
      release: async () => {},
    },
  } as unknown as PreviewContext;
  const { container } = render(
    <CommandsContext.Provider value={new CommandRegistry()}>
      <PreviewFrameContext value={{ details: () => () => {} }}>
        <ArchivePreview {...context} />
      </PreviewFrameContext>
    </CommandsContext.Provider>,
  );
  await waitFor(() => {
    if (!container.querySelector('.archive-row')) throw new Error('waiting for rows');
  });
  const rows = [...container.querySelectorAll<HTMLButtonElement>('.archive-row')];
  return {
    summary: container.querySelector('.archive-closed')?.textContent,
    rows: rows.map((row) => ({
      disabled: row.disabled,
      says: row.querySelector('.tabular')?.textContent,
      title: row.title,
    })),
  };
}
const entry = (name: string, extra: Partial<ArchiveEntry> = {}): ArchiveEntry => ({
  name,
  size: 2048,
  directory: false,
  previewable: true,
  ...extra,
});

it('says an archive is encrypted above its list, and on each row in place of a size', async () => {
  const { summary, rows } = await listed([
    entry('Notes/', { directory: true, previewable: false, size: 0 }),
    entry('Notes/plan.txt', { previewable: false, closed: 'encrypted' }),
    entry('Notes/costs.csv', { previewable: false, closed: 'encrypted' }),
  ]);
  expect(summary).toBe(
    'This archive is encrypted. Its files open once extracted: Extract Here asks for the password.',
  );
  expect(rows).toEqual([
    { disabled: true, says: 'Folder', title: 'Notes/. A folder doesn’t open here.' },
    {
      disabled: true,
      says: 'Encrypted',
      title: 'Notes/plan.txt. This entry is encrypted. Extract Here asks for the password.',
    },
    {
      disabled: true,
      says: 'Encrypted',
      title: 'Notes/costs.csv. This entry is encrypted. Extract Here asks for the password.',
    },
  ]);
});

it('keeps the open rows of a partly closed archive as they were, each closed row with its reason', async () => {
  const { summary, rows } = await listed([
    entry('plan.txt'),
    entry('locked.txt', { previewable: false, closed: 'encrypted' }),
    entry('movie.mov', { previewable: false, closed: 'size', size: 48_000_000 }),
    entry('packed.dat', { previewable: false, closed: 'compression' }),
    entry('shortcut', { previewable: false, closed: 'special', size: 0 }),
    entry('twice.txt', { previewable: false }),
  ]);
  expect(summary).toBe(
    '1 of 6 files is encrypted. Extract Here asks for the password. 3 files are outside what Viewer reads: their rows say why.',
  );
  expect(rows.map((row) => [row.disabled, row.says])).toEqual([
    [false, '2 KB'],
    [true, 'Encrypted'],
    [true, 'Over 32 MB'],
    [true, 'Unsupported compression'],
    [true, 'Not a regular file'],
    [true, '2 KB'],
  ]);
  expect(rows[0]!.title).toBe('plan.txt');
  expect(rows[2]!.title).toBe(
    'movie.mov. This entry is larger than 32 MB, the most Viewer opens from an archive.',
  );
  expect(rows[5]!.title).toBe('twice.txt. Viewer can’t open this entry of the archive.');
});

it('adds no line above an archive that opens in full', async () => {
  const { summary, rows } = await listed([entry('plan.txt'), entry('costs.csv')]);
  expect(summary).toBeUndefined();
  expect(rows.every((row) => !row.disabled)).toBe(true);
});

it('still asks for the password of a sealed archive in another language', async () => {
  setCatalog({
    language: 'ro',
    texts: {
      [encryptedArchiveMessage]: 'Lista este criptată.',
      'This archive needs a password': 'Arhiva are nevoie de o parolă',
    },
    counted: {},
  });
  const context = {
    resource: {
      id: 'sealed',
      url: 'viewer-resource://sealed/asset/papers.7z',
      entry: { path: '/fixtures/papers.7z', name: 'papers.7z', extension: '7z', kind: 'file' },
    },
    active: true,
    interactive: true,
    look: 'dark',
    signal: new AbortController().signal,
    openInApp: vi.fn(),
    services: {
      archive: async () => {
        throw new Error(encryptedArchiveMessage);
      },
      release: async () => {},
    },
  } as unknown as PreviewContext;
  const view = render(
    <CommandsContext.Provider value={new CommandRegistry()}>
      <ArchivePreview {...context} />
    </CommandsContext.Provider>,
  );
  expect(await view.findByText('Arhiva are nevoie de o parolă')).toBeTruthy();
  expect(view.getByRole('button', { name: 'Extract Here…' })).toBeTruthy();
});

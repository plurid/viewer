// @vitest-environment jsdom
import { selectedPassage, passageRange } from '../src/renderer/previews/pdf/passages';
import { temporalIdentity } from '../src/domain/files/item-identity';
/**
 * Notebooks, calendars and contacts, and subtitles render as documents from their text, keep a
 * Source view of that text, and fall back to the text view for content they do not read.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import type { ComponentType } from 'react';
import type { FileEntry, ResourceRead } from '../src/domain/contracts';
import type { PreviewCommand, PreviewContext } from '../src/renderer/previews/contracts';
import NotebookPreview from '../src/renderer/previews/modules/NotebookPreview';
import CardsPreview from '../src/renderer/previews/modules/CardsPreview';
import SubtitlesPreview from '../src/renderer/previews/modules/SubtitlesPreview';
import TextPreview from '../src/renderer/previews/modules/TextPreview';
import ZoteroPlane from '../src/renderer/previews/ZoteroPlane';
import ResearchPlane from '../src/renderer/previews/ResearchPlane';
import { WorkspaceContext, type WorkspaceController } from '../src/renderer/workspace/context';
import { addPane, initialize, saveCollection } from '../src/renderer/state/store';
import { mockElementBox } from './support/layout';
import { PreviewFrameFixture } from './support/preview-frame';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open');
  };
  // the text view reads the editor's font settings
  initialize({ home: '/fixtures', platform: 'darwin', locations: [], state: null, openPaths: [] });
  // virtualized lists measure their scroller; jsdom lays nothing out
  HTMLElement.prototype.getBoundingClientRect = () =>
    ({ width: 800, height: 800, top: 0, left: 0, right: 800, bottom: 800, x: 0, y: 0 }) as DOMRect;
  mockElementBox(800, 800);
});
afterEach(cleanup);

function context(name: string, text: string, read: Partial<ResourceRead> = {}): PreviewContext {
  const extension = name.split('.').pop()!;
  const entry = {
    path: `/fixtures/${name}`,
    name,
    parent: '/fixtures',
    extension,
    mime: 'text/plain',
    size: text.length,
    kind: 'file',
    directory: false,
    identity: '1:1',
    modified: 1,
    created: 1,
    hidden: false,
  } as FileEntry;
  const reply: ResourceRead = { text, truncated: false, binary: false, ...read };
  return {
    resource: { id: 'resource', entry, url: '' } as unknown as PreviewContext['resource'],
    active: true,
    interactive: true,
    signal: new AbortController().signal,
    look: 'dark',
    services: { read: async () => reply } as unknown as PreviewContext['services'],
  };
}

const show = (Preview: ComponentType<PreviewContext>, name: string, text: string) =>
  render(
    <PreviewFrameFixture>
      <Preview {...context(name, text)} />
    </PreviewFrameFixture>,
  );

const pixel =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const notebook = JSON.stringify({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: {
    kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' },
    language_info: { name: 'python' },
  },
  cells: [
    { cell_type: 'markdown', source: ['# Sales\n', '<script>window.ran = true</script>Totals'] },
    {
      cell_type: 'code',
      execution_count: 3,
      source: 'import math\nprint(math.pi)',
      outputs: [
        { output_type: 'stream', name: 'stdout', text: '3.141592653589793\n' },
        { output_type: 'display_data', data: { 'image/png': pixel, 'text/plain': 'Figure' } },
        {
          output_type: 'display_data',
          data: { 'text/html': '<img src=x onerror="window.ran = true">' },
        },
      ],
    },
  ],
});

describe('Zotero library plane', () => {
  afterEach(() => vi.unstubAllGlobals());
  const catalog = {
    kind: 'collections',
    collections: [
      { key: 'ABCD1234', name: 'Studies' },
      { key: 'ABCD1235', name: 'Papers', parent: 'ABCD1234' },
    ],
    limited: false,
  };
  const results = {
    kind: 'references',
    limited: false,
    entries: [
      {
        type: 'book',
        key: 'river',
        citationKey: 'river',
        title: 'River',
        authors: 'Ann Lee',
        date: '2023',
        issues: [],
      },
      {
        type: 'journal article',
        key: 'hill',
        citationKey: 'hill',
        title: 'Hill',
        authors: 'Mia Lin',
        date: '2025',
        doi: '10.1234/abc',
        issues: [],
      },
    ],
  };
  it('connects on demand, scopes nested collections, filters locally, and discards results at disconnect', async () => {
    const zotero = vi
      .fn()
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce(results)
      .mockResolvedValueOnce({ ...results, entries: [results.entries[1]] });
    const lookupMetadata = vi.fn(),
      list = vi.fn();
    vi.stubGlobal('viewer', { zotero, lookupMetadata, list });
    const view = render(<ZoteroPlane />);
    expect(zotero).not.toHaveBeenCalled();
    fireEvent.click(view.getByText('Connect to Zotero'));
    fireEvent.click(await view.findByRole('button', { name: /Zotero collection/ }));
    fireEvent.click(await view.findByText('Studies / Papers'));
    expect(zotero).toHaveBeenCalledTimes(1);
    expect(zotero).toHaveBeenLastCalledWith({ kind: 'collections', requestID: expect.any(String) });
    fireEvent.click(view.getByText('Read References'));
    await view.findByRole('heading', { name: 'River' });
    expect(zotero).toHaveBeenLastCalledWith({
      kind: 'references',
      collection: 'ABCD1235',
      requestID: expect.any(String),
    });
    expect(view.queryByText('Open Reference')).toBeNull();
    expect(view.queryByText('Show in Source')).toBeNull();
    expect(view.getByText('Copy 2 As')).toBeTruthy();
    fireEvent.change(view.getByRole('searchbox'), { target: { value: 'author:lin has:doi' } });
    expect(view.getByRole('heading', { name: 'Hill' })).toBeTruthy();
    expect(view.getByText('1 of 2')).toBeTruthy();
    expect(zotero).toHaveBeenCalledTimes(2);
    expect(list).not.toHaveBeenCalled();
    expect(lookupMetadata).not.toHaveBeenCalled();
    fireEvent.click(view.getByText('Refresh'));
    expect(await view.findByText('1 reference')).toBeTruthy();
    expect(view.getByRole('searchbox')).toHaveProperty('value', 'author:lin has:doi');
    fireEvent.click(view.getByText('Disconnect'));
    expect(view.queryByText('Hill')).toBeNull();
    expect(view.getByText('Connect to Zotero')).toBeTruthy();
    expect(zotero).toHaveBeenCalledTimes(3);
  });
  it('keeps the selected citation across reordered results', async () => {
    const zotero = vi
      .fn()
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce(results)
      .mockResolvedValueOnce({ ...results, entries: [...results.entries].reverse() });
    vi.stubGlobal('viewer', { zotero });
    const view = render(<ZoteroPlane />);
    fireEvent.click(view.getByText('Connect to Zotero'));
    fireEvent.click(await view.findByText('Read References'));
    fireEvent.click(await view.findByRole('option', { name: /Hill/ }));
    fireEvent.click(view.getByText('Refresh'));
    await waitFor(() => expect(view.getAllByRole('option')[0]?.textContent).toContain('Hill'));
    expect(view.getByRole('heading', { name: 'Hill' })).toBeTruthy();
  });
  it('handles a disabled local API and ignores late replies after disconnect', async () => {
    let finish!: (result: typeof results) => void;
    const pending = new Promise<typeof results>((resolve) => {
      finish = resolve;
    });
    const zotero = vi
      .fn()
      .mockRejectedValueOnce(new Error('Enable Zotero local access.'))
      .mockResolvedValueOnce(catalog)
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce({ kind: 'canceled' });
    vi.stubGlobal('viewer', { zotero });
    const view = render(<ZoteroPlane />);
    fireEvent.click(view.getByText('Connect to Zotero'));
    expect((await view.findByRole('alert')).textContent).toContain('Enable Zotero');
    fireEvent.click(view.getByText('Try Again'));
    fireEvent.click(await view.findByText('Read References'));
    const read = zotero.mock.calls[2]![0];
    expect(read.collection).toBeUndefined();
    fireEvent.click(view.getByText('Disconnect'));
    expect(zotero).toHaveBeenLastCalledWith({ kind: 'cancel', requestID: read.requestID });
    await act(async () => finish(results));
    expect(view.getByText('Connect to Zotero')).toBeTruthy();
    expect(view.queryByText('Hill')).toBeNull();
  });
});

describe('bibliography preview', () => {
  function withFolder(name: string, text: string, extra: PreviewContext[] = []) {
    const props = context(name, text);
    const siblings = [
      context(
        'Other.bib',
        '@article{one,title={Café}}\n@book{two,title={Hill},year=2023,author={J. Park}}',
      ),
      context('Notes.md', 'A draft.\nFrom [@two].'),
      ...extra,
    ];
    props.openEvidence = vi.fn();
    props.services.list = vi.fn(async (path) => ({
      path,
      parent: '/',
      entries: siblings.map((item) => item.resource.entry).filter((item) => item.parent === path),
    }));
    props.services.resource = vi.fn(async (path) => ({
      ...siblings.find((item) => item.resource.entry.path === path)!.resource,
      id: path,
    }));
    props.services.stat = vi.fn(
      async (path) => siblings.find((item) => item.resource.entry.path === path)!.resource.entry,
    );
    const original = props.services.read;
    props.services.read = vi.fn(async (id) =>
      id === 'resource'
        ? original(id)
        : siblings.find((item) => item.resource.entry.path === id)!.services.read(id),
    );
    props.services.release = vi.fn(async () => {});
    return props;
  }
  it('sends only the chosen identifier, compares metadata and copies without changing the source', async () => {
    const props = context(
      'notes.bib',
      '@article{river,title={Local notes},doi={10.1234/test},pmid={12345},abstract={Private text}}',
    );
    const lookup = vi.fn(async () => ({
      citationKey: 'remote',
      title: 'Published paper',
      authors: 'Li May',
      type: 'article',
      date: '2020',
      pmid: '12345',
      issues: [],
    }));
    props.services.lookupMetadata = lookup;
    const clipboardWriteText = vi.fn(async () => {});
    vi.stubGlobal('viewer', { clipboardWriteText, clipboardRead: async () => null });
    try {
      const view = render(
        <PreviewFrameFixture>
          <TextPreview {...props} />
        </PreviewFrameFixture>,
      );
      fireEvent.click(await view.findByRole('button', { name: 'Look Up Metadata…' }));
      expect(view.getByRole('dialog').textContent).toContain('api.crossref.org');
      fireEvent.click(view.getByRole('button', { name: 'PMID' }));
      expect(view.getByRole('dialog').textContent).toContain('eutils.ncbi.nlm.nih.gov');
      expect(lookup).not.toHaveBeenCalled();
      fireEvent.click(view.getByRole('button', { name: 'Look Up' }));
      const table = await view.findByRole('table', { name: 'Compare metadata' });
      expect(table.textContent).toContain('Local notes');
      expect(table.textContent).toContain('Published paper');
      expect(lookup).toHaveBeenCalledWith('12345', expect.any(AbortSignal));
      fireEvent.click(view.getByText('Copy BibTeX'));
      await view.findByText('BibTeX copied');
      expect(clipboardWriteText).toHaveBeenCalledWith(expect.stringContaining('@article{river,'));
      expect(clipboardWriteText).toHaveBeenCalledWith(expect.stringContaining('Published paper'));
      expect(clipboardWriteText).not.toHaveBeenCalledWith(expect.stringContaining('Private text'));
      fireEvent.click(view.getByText('Copy CSL JSON'));
      await view.findByText('CSL JSON copied');
      expect(clipboardWriteText).toHaveBeenLastCalledWith(expect.stringContaining('"id": "river"'));
      fireEvent.click(view.getByText('Change Identifier'));
      fireEvent.change(view.getByLabelText('DOI, PMID, arXiv ID or ISBN'), {
        target: { value: '9780140328720' },
      });
      expect(view.queryByText('Published paper')).toBeNull();
      expect(view.getByRole('button', { name: 'Look Up' })).toHaveProperty('disabled', true);
      fireEvent.click(view.getByText('Cancel'));
      expect(view.getByRole('heading', { name: 'Local notes' })).toBeTruthy();
      expect(lookup).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('allows manual lookup without a local ID, shows failures and cancels when closed', async () => {
    const props = context('book.bib', '@book{a,title={Title}}');
    const lookup = vi
      .fn<NonNullable<PreviewContext['services']['lookupMetadata']>>()
      .mockRejectedValueOnce(new Error('No matching record.'))
      .mockImplementationOnce(async () => new Promise(() => {}));
    props.services.lookupMetadata = lookup;
    const view = render(
      <PreviewFrameFixture>
        <TextPreview {...props} />
      </PreviewFrameFixture>,
    );
    fireEvent.click(await view.findByText('Look Up Metadata…'));
    fireEvent.change(view.getByLabelText('DOI, PMID, arXiv ID or ISBN'), {
      target: { value: 'ISBN 978-0-14-032872-1' },
    });
    expect(view.getByRole('dialog').textContent).toContain('Open Library');
    fireEvent.click(view.getByText('Look Up'));
    expect((await view.findByRole('alert')).textContent).toContain('No matching record');
    fireEvent.click(view.getByText('Look Up'));
    expect(lookup).toHaveBeenCalledWith('9780140328721', expect.any(AbortSignal));
    fireEvent.click(view.getByText('Cancel'));
    expect(lookup.mock.calls[1]?.[1].aborted).toBe(true);
    expect(view.queryByRole('dialog')).toBeNull();
  });
  it('checks a manuscript on request, opens a particular reference and reveals a missing key in source', async () => {
    const props = withFolder('draft.tex', 'A paper.\n\\cite{two}\n\\citep{unknown}');
    const view = render(
      <PreviewFrameFixture>
        <TextPreview {...props} />
      </PreviewFrameFixture>,
    );
    const button = await view.findByRole('button', { name: 'Citations' });
    expect(props.services.list).not.toHaveBeenCalled();
    fireEvent.click(button);
    fireEvent.click(await view.findByRole('button', { name: /Hill/ }));
    expect(props.openEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/fixtures/Other.bib',
        anchor: { kind: 'reference', index: 1, key: 'two' },
      }),
    );
    fireEvent.click(view.getByRole('button', { name: 'Missing 1' }));
    fireEvent.click(view.getByRole('button', { name: 'Line 3' }));
    await waitFor(() =>
      expect(view.container.querySelector('.evidence-line')?.textContent).toContain('unknown'),
    );
  });
  const catalog = {
    kind: 'collections',
    collections: [
      { key: 'ABCD1234', name: 'Studies' },
      { key: 'ABCD1235', name: 'Papers', parent: 'ABCD1234' },
    ],
    limited: false,
  };
  function zoteroBook(key: string | undefined, title: string) {
    return {
      type: 'book',
      key,
      citationKey: key ?? 'lee2023',
      title,
      authors: 'Ann Lee',
      date: '2023',
      issues: [],
    };
  }
  async function checkWithZotero(
    name: string,
    text: string,
    zotero: NonNullable<PreviewContext['services']['zotero']>,
  ) {
    const props = withFolder(name, text);
    props.services.zotero = zotero;
    const view = render(
      <PreviewFrameFixture>
        <TextPreview {...props} />
      </PreviewFrameFixture>,
    );
    fireEvent.click(await view.findByRole('button', { name: 'Citations' }));
    fireEvent.click(await view.findByRole('button', { name: /Check against/ }));
    fireEvent.click(await view.findByText('Zotero Library'));
    return view;
  }
  it('checks a Markdown manuscript against one Zotero collection independently of nearby files', async () => {
    const zotero = vi
      .fn()
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce({
        kind: 'references',
        limited: false,
        entries: [zoteroBook('third', 'Highland'), zoteroBook('other', 'Pasture')],
      });
    const view = await checkWithZotero('draft.md', '[@third]\n[@two]\nAgain @third', zotero);
    expect(zotero).not.toHaveBeenCalled();
    expect(view.getByText(/Your manuscript stays in Viewer/)).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Connect to Zotero' }));
    fireEvent.click(await view.findByRole('button', { name: /Zotero collection/ }));
    fireEvent.click(await view.findByText('Studies / Papers'));
    expect(zotero.mock.calls).toEqual([[{ kind: 'collections', requestID: expect.any(String) }]]);
    fireEvent.click(view.getByRole('button', { name: 'Check Citations' }));
    await view.findByText('Highland');
    expect(zotero).toHaveBeenLastCalledWith({
      kind: 'references',
      collection: 'ABCD1235',
      requestID: expect.any(String),
    });
    expect(view.getByText('Matched')).toBeTruthy();
    expect(view.getByText('Line 3')).toBeTruthy();
    expect(view.queryByText('Hill')).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Uncited 1' }));
    expect(view.getByText('Pasture')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Missing 1' }));
    expect(view.getByText('two')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Line 2' }));
    await waitFor(() =>
      expect(view.container.querySelector('.evidence-line')?.textContent).toContain('@two'),
    );
  });
  it('distinguishes duplicate Zotero keys from suggestions and shows the chosen record in a TeX check', async () => {
    const zotero = vi
      .fn()
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce({
        kind: 'references',
        limited: false,
        entries: [
          { ...zoteroBook('hill', 'North slope'), citationKey: 'lee2023-1' },
          { ...zoteroBook('hill', 'South slope'), citationKey: 'lee2023-2', doi: '10.1234/south' },
          zoteroBook(undefined, 'Only a suggestion'),
        ],
      });
    const view = await checkWithZotero('draft.tex', '\\cite{hill,lee2023,Hill}', zotero);
    fireEvent.click(view.getByText('Connect to Zotero'));
    fireEvent.click(await view.findByText('Check Citations'));
    await view.findByText(/1 reference without a citation key/);
    expect(view.getByText('Missing 2')).toBeTruthy();
    expect(view.getByText('Uncited 0')).toBeTruthy();
    fireEvent.click(view.getByText('Ambiguous 1'));
    expect(view.getByText('North slope')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: /South slope/ }));
    expect(view.getByText('10.1234/south')).toBeTruthy();
    expect(view.queryByText('Show in Source')).toBeNull();
    fireEvent.click(view.getByRole('button', { name: /Check against/ }));
    fireEvent.click(await view.findByText('Folder libraries'));
    await view.findByText('Missing 3');
    expect(view.queryByText('10.1234/south')).toBeNull();
  });
  it('marks a partial Zotero check as inconclusive until the requested collection is fully read', async () => {
    const zotero = vi
      .fn()
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce({
        kind: 'references',
        limited: true,
        entries: [zoteroBook('hill', 'North slope')],
      })
      .mockResolvedValueOnce({
        kind: 'references',
        limited: false,
        entries: [zoteroBook('plain', 'Meadow')],
      });
    const view = await checkWithZotero('draft.qmd', '[@hill; @plain]', zotero);
    fireEvent.click(view.getByText('Connect to Zotero'));
    fireEvent.click(await view.findByText('Check Citations'));
    await view.findByText('North slope');
    expect(view.getByText(/Partial check.*5,000/)).toBeTruthy();
    expect(view.queryByText('Missing 1')).toBeNull();
    expect(view.queryByText('Matched')).toBeNull();
    fireEvent.click(view.getByText('Unverified 1'));
    expect(view.getByText('plain')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: /Zotero collection/ }));
    fireEvent.click(view.getByText('Studies / Papers'));
    expect(view.queryByText('Unverified 1')).toBeNull();
    fireEvent.click(view.getByText('Check Citations'));
    await view.findByText('Meadow');
    expect(view.getByText('Matched')).toBeTruthy();
    expect(view.getByText('Missing 1')).toBeTruthy();
  });
  it('keeps citations unchecked for an empty Zotero selection and cancels refresh on return to folders', async () => {
    let finish!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    const zotero = vi
      .fn()
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce({ kind: 'references', limited: false, entries: [] })
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce({ kind: 'canceled' });
    const view = await checkWithZotero('draft.md', '[@two]', zotero);
    fireEvent.click(view.getByText('Connect to Zotero'));
    fireEvent.click(await view.findByText('Check Citations'));
    await view.findByText('Refresh');
    expect(view.getByText('Unchecked')).toBeTruthy();
    expect(view.getByText(/No references in this selection/)).toBeTruthy();
    fireEvent.click(view.getByText('Refresh'));
    const read = zotero.mock.calls.at(-1)![0];
    fireEvent.click(view.getByRole('button', { name: /Check against/ }));
    fireEvent.click(view.getByText('Folder libraries'));
    await view.findByText('Hill');
    expect(zotero).toHaveBeenLastCalledWith({ kind: 'cancel', requestID: read.requestID });
    await act(async () =>
      finish({ kind: 'references', limited: false, entries: [zoteroBook('two', 'Late reply')] }),
    );
    expect(view.queryByText('Late reply')).toBeNull();
    expect(view.getByText('Hill')).toBeTruthy();
  });
  it('can page back when a Zotero refresh shortens a long list of unused records', async () => {
    const books = Array.from({ length: 125 }, (_, i) => zoteroBook('key' + i, 'Study ' + i));
    const zotero = vi
      .fn()
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce({ kind: 'references', limited: false, entries: books })
      .mockResolvedValueOnce({ kind: 'references', limited: false, entries: books.slice(0, 47) });
    const view = await checkWithZotero('draft.tex', '\\cite{key0}', zotero);
    fireEvent.click(view.getByText('Connect to Zotero'));
    fireEvent.click(await view.findByText('Check Citations'));
    fireEvent.click(await view.findByText('Uncited 124'));
    for (let i = 0; i < 3; i++) fireEvent.click(view.getByText('Next'));
    expect(view.getByText('Study 121')).toBeTruthy();
    fireEvent.click(view.getByText('Refresh'));
    await view.findByText('Uncited 46');
    expect(view.getByText('Study 41')).toBeTruthy();
    fireEvent.click(view.getByText('Previous'));
    expect(view.getByText('Study 1')).toBeTruthy();
  });
  async function folderCheck(props: PreviewContext) {
    const view = render(
      <PreviewFrameFixture>
        <TextPreview {...props} />
      </PreviewFrameFixture>,
    );
    fireEvent.click(await view.findByRole('button', { name: 'Citations' }));
    await view.findByRole('button', { name: 'Export Cited…' });
    return view;
  }
  async function citationDialog(text: string, extra: PreviewContext[] = []) {
    const view = await folderCheck(withFolder('Draft.tex', text, extra));
    fireEvent.click(view.getByText('Export Cited…'));
    await view.findByRole('dialog', { name: 'Export Cited References' });
    await waitFor(() => expect(view.queryByText('Formatting…')).toBeNull());
    return view;
  }
  it('saves a BibTeX cited export in first-use order, once per key and without uncited records', async () => {
    const textSaveAs = vi.fn(async () => ({ file: '/exports/Draft-cited.bib' }));
    const textEditEnd = vi.fn(async () => {});
    vi.stubGlobal('viewer', { textSaveAs, textEditEnd });
    try {
      const view = await citationDialog('Private draft.\\cite{two,one} Later \\citep{two}', [
        context('Unused.bib', '@book{other,title={Unused}}'),
      ]);
      expect(view.getByRole('dialog', { name: 'Export Cited References' })).toBeTruthy();
      expect(textSaveAs).not.toHaveBeenCalled();
      fireEvent.click(await view.findByRole('button', { name: 'Save As…' }));
      await waitFor(() =>
        expect(textSaveAs).toHaveBeenCalledWith(
          '@book{two,\n  title = {Hill},\n  author = {J. Park},\n  year = {2023}\n}\n\n@article{one,\n  title = {Café}\n}',
          'Draft-cited.bib',
          expect.any(String),
        ),
      );
      expect(textEditEnd).toHaveBeenCalledWith(textSaveAs.mock.calls[0]!.at(-1));
      await waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('previews omitted keys and copies only uniquely matched records in a CSL JSON cited export', async () => {
    const clipboardWriteText = vi.fn(async (_text: string) => {});
    vi.stubGlobal('viewer', { clipboardWriteText, clipboardRead: async () => null });
    try {
      const view = await citationDialog('\\cite{one,absent,two}', [
        context('Another.bib', '@article{one,title={Different article}}'),
      ]);
      const dialog = view.getByRole('dialog');
      expect(dialog.textContent).toContain('1 reference');
      expect(dialog.textContent).toContain('1 missing key');
      expect(dialog.textContent).toContain('1 ambiguous key');
      expect(dialog.textContent).not.toContain('Different article');
      fireEvent.click(view.getByRole('button', { name: 'CSL JSON' }));
      expect(await view.findByText('Draft-cited.csl.json')).toBeTruthy();
      await view.findByLabelText('Bibliography preview');
      fireEvent.click(view.getByRole('button', { name: 'Copy' }));
      await view.findByText('CSL JSON copied');
      expect(JSON.parse(clipboardWriteText.mock.calls[0]![0])).toEqual([
        expect.objectContaining({ id: 'two', title: 'Hill', type: 'book' }),
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('warns on a partial Zotero cited export and saves RIS from the whole check when viewing one filter', async () => {
    const zotero = vi
      .fn()
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce({
        kind: 'references',
        limited: true,
        entries: [
          zoteroBook('hill', 'Brown Hill'),
          zoteroBook('valley', 'Unused valley'),
          zoteroBook(undefined, 'Suggested'),
        ],
      });
    const textSaveAs = vi.fn(async () => null);
    const textEditEnd = vi.fn(async () => {});
    vi.stubGlobal('viewer', { textSaveAs, textEditEnd });
    try {
      const view = await checkWithZotero('paper.qmd', '[@hill; @lee2023]\nAgain @hill', zotero);
      fireEvent.click(view.getByText('Connect to Zotero'));
      fireEvent.click(await view.findByText('Check Citations'));
      fireEvent.click(await view.findByText('Unverified 1'));
      fireEvent.click(view.getByText('Export Cited…'));
      const dialog = view.getByRole('dialog');
      expect(dialog.textContent).toContain('Partial check');
      expect(dialog.textContent).toContain('1 unverified key');
      fireEvent.click(view.getByText('RIS'));
      await view.findByLabelText('Bibliography preview');
      fireEvent.click(view.getByText('Save As…'));
      await waitFor(() =>
        expect(textSaveAs).toHaveBeenCalledWith(
          'TY  - BOOK\nID  - hill\nTI  - Brown Hill\nAU  - Ann Lee\nPY  - 2023\nER  -',
          'paper-cited.ris',
          expect.any(String),
        ),
      );
      expect(textEditEnd).toHaveBeenCalledOnce();
      expect(view.getByRole('dialog')).toBeTruthy();
      expect(zotero).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('respects include-all in a cited export even without individual citations', async () => {
    const view = await citationDialog('\\nocite{*}', [
      context('Third.bib', '@article{one,title={Conflict}}\n@article{more,title={One more}}'),
    ]);
    const dialog = view.getByRole('dialog');
    expect(dialog.textContent).toContain('2 references');
    expect(dialog.textContent).toContain('1 ambiguous key');
    expect(dialog.textContent).toContain('@book{two,');
    expect(dialog.textContent).toContain('@article{more,');
    expect(dialog.textContent).not.toContain('Conflict');
  });
  it('never substitutes suggested keys in a cited export and offers an exact ID in another format', async () => {
    const view = await citationDialog('\\cite{map!}', [
      context('Maps.bib', '@book{map!,title={Atlas},year=2020}'),
    ]);
    const dialog = view.getByRole('dialog');
    expect(dialog.textContent).toContain('1 key Viewer cannot export to BibTeX');
    expect(dialog.textContent).not.toContain('atlas2020');
    expect(view.getByRole('button', { name: 'Save As…' })).toHaveProperty('disabled', true);
    expect(view.getByRole('button', { name: 'Copy' })).toHaveProperty('disabled', true);
    fireEvent.click(view.getByText('CSL JSON'));
    await waitFor(() => expect(dialog.textContent).toContain('"id": "map!"'));
    expect(view.getByRole('button', { name: 'Save As…' })).toHaveProperty('disabled', false);
    fireEvent.click(view.getByText('RIS'));
    await waitFor(() => expect(dialog.textContent).toContain('ID  - map!'));
  });
  it('limits the cited export preview while preserving the full bibliography when saving', async () => {
    const textSaveAs = vi.fn(async (_text: string) => null);
    vi.stubGlobal('viewer', { textSaveAs, textEditEnd: vi.fn(async () => {}) });
    try {
      const abstract = 'Sediment layers. '.repeat(1300) + 'End of chapter.';
      const view = await citationDialog('\\cite{deep}', [
        context('Bank.bib', '@book{deep,title={Depth},abstract={' + abstract + '}}'),
      ]);
      const dialog = view.getByRole('dialog');
      expect(dialog.textContent).toContain('Preview shortened');
      expect(dialog.textContent).not.toContain('End of chapter.');
      fireEvent.click(view.getByRole('button', { name: 'Save As…' }));
      await waitFor(() => expect(textSaveAs.mock.calls[0]?.[0]).toContain(abstract));
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('lets a person copy an oversized cited export and prevents a save beyond the UTF-8 byte limit', async () => {
    const abstract = '河'.repeat(1_400_000);
    const zotero = vi
      .fn()
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce({
        kind: 'references',
        limited: false,
        entries: [{ ...zoteroBook('hill', 'Brown Hill'), abstract }],
      });
    const view = await checkWithZotero('paper.qmd', '[@hill]', zotero);
    fireEvent.click(view.getByText('Connect to Zotero'));
    fireEvent.click(await view.findByText('Check Citations'));
    fireEvent.click(await view.findByText('Export Cited…'));
    expect(await view.findByText(/4 MiB/)).toBeTruthy();
    expect(view.getByRole('button', { name: 'Save As…' })).toHaveProperty('disabled', true);
    expect(view.getByRole('button', { name: 'Copy' })).toHaveProperty('disabled', false);
  });
  it('refuses a cited export that exceeds the clipboard limit without offering a truncated file', async () => {
    const zotero = vi
      .fn()
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce({
        kind: 'references',
        limited: false,
        entries: Array.from({ length: 17 }, (_, i) => ({
          ...zoteroBook('hill' + i, 'Brown Hill'),
          abstract: 'a'.repeat(1_000_000),
        })),
      });
    const view = await checkWithZotero('paper.qmd', "---\nnocite: '@*'\n---\n", zotero);
    fireEvent.click(view.getByText('Connect to Zotero'));
    fireEvent.click(await view.findByText('Check Citations'));
    fireEvent.click(await view.findByText('Export Cited…'));
    expect((await view.findByRole('alert')).textContent).toContain('clipboard limit');
    expect(view.getByRole('button', { name: 'Save As…' })).toHaveProperty('disabled', true);
    expect(view.getByRole('button', { name: 'Copy' })).toHaveProperty('disabled', true);
  });
  it('uses a folder citation choice once for repeated citations and keeps other matches in order', async () => {
    const props = withFolder('draft.tex', '\\cite{one,two} Later \\cite{one}', [
      context('Second.bib', '@article{one,title={Alternative}}'),
    ]);
    const view = await folderCheck(props);
    fireEvent.click(await view.findByText('Ambiguous 1'));
    const record = view.getByRole('group', { name: 'Alternative' });
    fireEvent.click(within(record).getByRole('button', { name: 'Use for Export' }));
    expect(view.getByText('Ambiguous 0')).toBeTruthy();
    expect(view.getByText('Resolved 1')).toBeTruthy();
    fireEvent.click(view.getByText('Export Cited…'));
    const preview = await view.findByLabelText('Bibliography preview');
    expect(preview.textContent).toBe(
      '@article{one,\n  title = {Alternative}\n}\n\n@book{two,\n  title = {Hill},\n  author = {J. Park},\n  year = {2023}\n}',
    );
    expect(view.getByRole('dialog').textContent).not.toContain('ambiguous');
    expect(props.openEvidence).not.toHaveBeenCalled();
  });

  it('can change a citation choice after switching filters and clear it before exporting', async () => {
    const view = await folderCheck(
      withFolder('draft.tex', '\\cite{two,one,missing}', [
        context('Second.bib', '@article{one,title={Alternative}}'),
      ]),
    );
    const record = (name: string) => within(view.getByRole('group', { name }));
    fireEvent.click(record('Café').getByText('Use for Export'));
    fireEvent.click(view.getByText('Missing 1'));
    fireEvent.click(view.getByText('Resolved 1'));
    fireEvent.click(record('Alternative').getByText('Use for Export'));
    expect(record('Café').getByText('Use for Export')).toBeTruthy();
    fireEvent.click(view.getByText('Export Cited…'));
    fireEvent.click(view.getByText('CSL JSON'));
    const preview = await view.findByLabelText('Bibliography preview');
    expect(JSON.parse(preview.textContent!)).toEqual([
      expect.objectContaining({ id: 'two', title: 'Hill' }),
      expect.objectContaining({ id: 'one', title: 'Alternative' }),
    ]);
    expect(view.getByRole('dialog').textContent).toContain('1 missing key');
    fireEvent.click(view.getByText('Cancel'));
    fireEvent.click(record('Alternative').getByText('Clear Choice'));
    expect(view.getByRole('button', { name: 'Ambiguous 1', pressed: true })).toBeTruthy();
    expect(view.queryByText('Resolved 1')).toBeNull();
    fireEvent.click(view.getByText('Export Cited…'));
    expect(view.getByRole('dialog').textContent).toContain('1 ambiguous key');
    expect((await view.findByLabelText('Bibliography preview')).textContent).not.toContain(
      'Alternative',
    );
  });

  it('exports the manuscript key for a citation choice within one library and keeps the original source link', async () => {
    const props = withFolder('draft.tex', '\\cite{map,map!}', [
      context(
        'Atlas.bib',
        '@book{map,title={North}}\n@book{map,title={South}}\n@book{map!,title={East}}\n@book{map!,title={West}}',
      ),
    ]);
    const view = await folderCheck(props);
    await view.findByText('Ambiguous 2');
    for (const name of ['South', 'West'])
      fireEvent.click(within(view.getByRole('group', { name })).getByText('Use for Export'));
    fireEvent.click(view.getByText('Export Cited…'));
    expect(view.getByRole('dialog').textContent).toContain('1 key Viewer cannot export to BibTeX');
    expect((await view.findByLabelText('Bibliography preview')).textContent).toBe(
      '@book{map,\n  title = {South}\n}',
    );
    fireEvent.click(view.getByText('RIS'));
    const ris = (await view.findByLabelText('Bibliography preview')).textContent!;
    expect(ris).toContain('ID  - map\n');
    expect(ris).toContain('ID  - map!\n');
    expect(ris).not.toMatch(/North|East/);
    fireEvent.click(view.getByText('Cancel'));
    fireEvent.click(view.getByText('South'));
    expect(props.openEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/fixtures/Atlas.bib',
        anchor: { kind: 'reference', index: 1, key: 'south' },
      }),
    );
  });

  it('discards a Zotero citation choice when the same key returns in a refreshed check', async () => {
    const north = { ...zoteroBook('hill', 'North slope'), citationKey: 'lee2023-1' };
    const south = { ...zoteroBook('hill', 'South slope'), citationKey: 'lee2023-2' };
    const zotero = vi
      .fn()
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce({ kind: 'references', limited: false, entries: [north, south] })
      .mockResolvedValueOnce({
        kind: 'references',
        limited: false,
        entries: [south, { ...north, title: 'Revised north slope' }],
      });
    const view = await checkWithZotero('paper.qmd', '[@hill]', zotero);
    fireEvent.click(view.getByText('Connect to Zotero'));
    fireEvent.click(await view.findByText('Check Citations'));
    fireEvent.click(await view.findByText('Ambiguous 1'));
    fireEvent.click(
      within(view.getByRole('group', { name: 'South slope' })).getByText('Use for Export'),
    );
    fireEvent.click(view.getByText('Export Cited…'));
    const output = (await view.findByLabelText('Bibliography preview')).textContent!;
    expect(output).toContain('@book{hill,');
    expect(output).toContain('South slope');
    expect(output).not.toContain('North slope');
    expect(zotero).toHaveBeenCalledTimes(2);
    fireEvent.click(view.getByText('Cancel'));
    fireEvent.click(view.getByText('Refresh'));
    await view.findByText('Revised north slope');
    expect(view.queryByText('Resolved 1')).toBeNull();
    expect(view.getByText('Ambiguous 1')).toBeTruthy();
    fireEvent.click(view.getByText('Export Cited…'));
    expect(view.getByRole('dialog').textContent).toContain('1 ambiguous key');
    expect(view.getByText('Save As…')).toHaveProperty('disabled', true);
  });

  it('allows a citation choice for an include-all directive without inventing line numbers', async () => {
    const view = await folderCheck(
      withFolder('draft.tex', '\\nocite{*}', [
        context('Third.bib', '@article{one,title={Conflict}}\n@article{more,title={One more}}'),
      ]),
    );
    fireEvent.click(view.getByText('Ambiguous 1'));
    expect(view.queryByRole('button', { name: /^Line / })).toBeNull();
    fireEvent.click(
      within(view.getByRole('group', { name: 'Conflict' })).getByText('Use for Export'),
    );
    fireEvent.click(view.getByText('Export Cited…'));
    expect(view.getByRole('dialog').textContent).toContain('3 references');
    const text = (await view.findByLabelText('Bibliography preview')).textContent!;
    expect(text.match(/@\w+\{[^,]+/g)).toEqual(['@article{one', '@book{two', '@article{more']);
    expect(text).toContain('Conflict');
    expect(text).not.toContain('Café');
  });

  it('keeps a citation choice beyond the first 40 records visible when reopening Resolved', async () => {
    const books = Array.from({ length: 41 }, (_, i) => ({
      ...zoteroBook('hill', 'Study ' + (i + 1)),
      citationKey: 'book' + i,
    }));
    const zotero = vi
      .fn()
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce({ kind: 'references', limited: false, entries: books });
    const view = await checkWithZotero('draft.md', '[@hill]', zotero);
    fireEvent.click(view.getByText('Connect to Zotero'));
    fireEvent.click(await view.findByText('Check Citations'));
    fireEvent.click(await view.findByText('Show more (1 left)'));
    fireEvent.click(
      within(view.getByRole('group', { name: 'Study 41' })).getByText('Use for Export'),
    );
    fireEvent.click(view.getByText('Resolved 1'));
    expect(
      within(view.getByRole('group', { name: 'Study 41' })).getByText('Clear Choice'),
    ).toBeTruthy();
    expect(view.getAllByText('Study 41')).toHaveLength(1);
  });

  it('counts a citation choice only in formats that can include it and explains remaining conflicts', async () => {
    const view = await folderCheck(
      withFolder('draft.tex', '\\cite{one,rare!}', [
        context(
          'Maps.bib',
          '@article{one,title={Conflict}}\n@book{rare!,title={Atlas}}\n@book{rare!,title={Map}}',
        ),
      ]),
    );
    const candidate = within(view.getByRole('group', { name: 'Atlas' }));
    fireEvent.click(candidate.getByText('Use for Export'));
    expect(candidate.getByRole('button', { name: 'Clear Choice' })).toBeTruthy();
    expect(view.getByText('Resolved 1')).toBeTruthy();
    fireEvent.click(view.getByText('Export Cited…'));
    const dialog = view.getByRole('dialog');
    expect(dialog.textContent).toContain('1 ambiguous key');
    expect(dialog.textContent).toContain('Use for Export');
    expect(dialog.textContent).not.toContain('1 resolved key');
    fireEvent.click(view.getByText('CSL JSON'));
    expect(dialog.textContent).toContain('1 resolved key');
    expect(dialog.textContent).toContain('1 ambiguous key');
    expect(JSON.parse((await view.findByLabelText('Bibliography preview')).textContent!)).toEqual([
      expect.objectContaining({ id: 'rare!', title: 'Atlas' }),
    ]);
  });

  it('distinguishes identical titles by author and date before making a citation choice', async () => {
    const view = await folderCheck(
      withFolder('draft.tex', '\\cite{map}', [
        context(
          'Maps.bib',
          '@book{map,title={Atlas},author={J. Park},year={2021}}\n@book{map,title={Atlas},author={R. Shaw},year={2024}}',
        ),
      ]),
    );
    expect(view.getByRole('button', { name: /Atlas.*J\. Park.*2021/ })).toBeTruthy();
    expect(view.getByRole('button', { name: /Atlas.*R\. Shaw.*2024/ })).toBeTruthy();
  });

  it('resolves a missing key in a subfolder and discards results when that folder changes', async () => {
    const directory = context('Studies', '');
    directory.resource.entry.directory = true;
    directory.resource.entry.kind = 'directory';
    const book = context('Other.bib', '@article{third,title={Highland}}');
    book.resource.entry.parent = directory.resource.entry.path;
    book.resource.entry.path = book.resource.entry.parent + '/Other.bib';
    const props = withFolder('draft.md', '[@third]', [directory, book]);
    const stop = vi.fn();
    const observe = vi.fn((_folders: ReadonlySet<string>, _changed: () => void) => stop);
    props.services.observeFolders = observe;
    const view = render(
      <PreviewFrameFixture>
        <TextPreview {...props} />
      </PreviewFrameFixture>,
    );
    fireEvent.click(await view.findByRole('button', { name: 'Citations' }));
    await view.findByRole('button', { name: 'Missing 1' });
    fireEvent.click(view.getByRole('button', { name: 'Subfolders' }));
    await view.findByRole('button', { name: /Highland/ });
    expect(stop).toHaveBeenCalledTimes(1);
    const [watched, changed] = observe.mock.calls.at(-1)!;
    expect([...watched]).toEqual(['/fixtures', '/fixtures/Studies']);
    act(() => changed());
    await view.findByText(/A folder changed/);
    expect(view.queryByRole('button', { name: /Highland/ })).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Refresh' }));
    fireEvent.click(await view.findByRole('button', { name: /Highland/ }));
    expect(props.openEvidence).toHaveBeenCalledWith(
      expect.objectContaining({ path: book.resource.entry.path }),
    );
  });
  it('limits the initial line buttons for a frequently cited key and can show the rest', async () => {
    const props = withFolder('draft.md', '[@two]\n'.repeat(45));
    const view = render(
      <PreviewFrameFixture>
        <TextPreview {...props} />
      </PreviewFrameFixture>,
    );
    fireEvent.click(await view.findByRole('button', { name: 'Citations' }));
    const more = await view.findByRole('button', { name: 'Show more (5 left)' });
    expect(view.queryByRole('button', { name: 'Line 45' })).toBeNull();
    fireEvent.click(more);
    expect(view.getByRole('button', { name: 'Line 45' })).toBeTruthy();
  });
  it('searches additional libraries on request and links back to a manuscript line', async () => {
    const props = withFolder('papers.bib', '@book{first,title={One}}');
    const view = render(
      <PreviewFrameFixture>
        <TextPreview {...props} />
      </PreviewFrameFixture>,
    );
    fireEvent.click(await view.findByRole('button', { name: 'Folder Libraries' }));
    await view.findByText('3 references');
    fireEvent.change(view.getByRole('searchbox'), { target: { value: 'file:other year:2023' } });
    fireEvent.click(view.getByRole('button', { name: 'Open Reference' }));
    expect(props.openEvidence).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/fixtures/Other.bib' }),
    );
    expect(view.queryByRole('button', { name: 'Show in Source' })).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Find Citations' }));
    fireEvent.click(await view.findByRole('button', { name: /Notes.md.*Line 2/ }));
    expect(props.openEvidence).toHaveBeenLastCalledWith(
      expect.objectContaining({
        path: '/fixtures/Notes.md',
        anchor: expect.objectContaining({ kind: 'text', line: 2 }),
      }),
    );
  });
  it('follows contributors and connected works, then opens a citation and its matching PDF', async () => {
    const props = withFolder(
      'papers.bib',
      '@article{first,title={One},author={J. Park and Maria},related={two}}',
      [context('two.pdf', '')],
    );
    props.openRelated = vi.fn();
    const view = render(
      <PreviewFrameFixture>
        <TextPreview {...props} />
      </PreviewFrameFixture>,
    );
    fireEvent.click(await view.findByRole('button', { name: 'Citation Graph' }));
    fireEvent.click(await view.findByRole('button', { name: /Author J. Park/ }));
    expect(view.getByText('2 works')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: /Authored Hill/ }));
    fireEvent.click(view.getByRole('button', { name: /Cited by Notes.md/ }));
    expect(props.openEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/fixtures/Notes.md',
        anchor: expect.objectContaining({ line: 2 }),
      }),
    );
    fireEvent.click(view.getByRole('button', { name: /PDF .*two.pdf/ }));
    expect(props.openRelated).toHaveBeenCalledWith('/fixtures/two.pdf', 'two', {
      library: expect.objectContaining({ path: '/fixtures/Other.bib' }),
      paper: expect.objectContaining({ path: '/fixtures/two.pdf' }),
    });
    fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(view.getByText('2 works')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(view.getByRole('button', { name: /Related Hill/ })).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Reference List' }));
    expect(view.getByRole('listbox')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Find Citations' }));
    expect(props.services.read).toHaveBeenCalledTimes(3);
  });
  it('saves a named search and reapplies its query and subfolders from a reopened bibliography', async () => {
    const props = withFolder('main.bib', '@article{first,title={One}}');
    const show = () =>
      render(
        <PreviewFrameFixture>
          <TextPreview {...props} />
        </PreviewFrameFixture>,
      );
    const first = show();
    fireEvent.click(await first.findByRole('button', { name: 'Folder Libraries' }));
    await first.findByText('3 references');
    fireEvent.click(first.getByRole('button', { name: 'Subfolders' }));
    await first.findByText('3 references');
    fireEvent.change(first.getByRole('searchbox'), { target: { value: 'author:park' } });
    fireEvent.click(first.getByRole('button', { name: 'Collections…' }));
    fireEvent.change(first.getByRole('textbox', { name: 'Collection name' }), {
      target: { value: 'Hills' },
    });
    fireEvent.click(first.getByRole('button', { name: 'Save Search' }));
    expect(first.queryByRole('dialog')).toBeNull();
    first.unmount();
    const next = show();
    fireEvent.click(await next.findByRole('button', { name: 'Folder Libraries' }));
    await next.findByText('3 references');
    expect(next.getByRole('searchbox')).toHaveProperty('value', '');
    fireEvent.click(next.getByRole('button', { name: 'Collections…' }));
    fireEvent.click(next.getByRole('button', { name: 'Use Hills' }));
    await next.findByText('1 of 3');
    expect(next.getByRole('heading', { name: 'Hill' })).toBeTruthy();
    expect(next.getByRole('button', { name: 'Subfolders' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });
  it('shows the saved scope before reading a collection and opens a filtered reference in its own file', async () => {
    const props = withFolder('main.bib', '');
    const { services } = props;
    const directory: FileEntry = {
      ...props.resource.entry,
      path: '/fixtures',
      name: 'fixtures',
      parent: '/',
      kind: 'directory',
      directory: true,
    };
    const stat = services.stat!;
    const viewer = {
      ...services,
      stat: vi.fn(async (path) => (path === directory.path ? directory : stat(path))),
      lookupMetadata: vi.fn(),
      onEvent: vi.fn(() => () => {}),
    };
    vi.stubGlobal('viewer', viewer);
    const collection = {
      id: crypto.randomUUID(),
      kind: 'research' as const,
      name: 'Fieldwork',
      sources: ['/fixtures'],
      query: 'author:park',
    };
    const workspace = {
      openEvidence: vi.fn(async () => 'new-plane'),
    } as unknown as WorkspaceController;
    try {
      const view = render(
        <WorkspaceContext.Provider value={workspace}>
          <ResearchPlane paneID="saved" collection={collection} />
        </WorkspaceContext.Provider>,
      );
      expect(view.getByText('Fieldwork')).toBeTruthy();
      expect(view.getByText('/fixtures')).toBeTruthy();
      expect(viewer.list).not.toHaveBeenCalled();
      expect(viewer.stat).not.toHaveBeenCalled();
      fireEvent.click(view.getByRole('button', { name: 'Search Folders' }));
      await view.findByRole('heading', { name: 'Hill' });
      expect(view.getByText('1 of 2')).toBeTruthy();
      expect(view.getByRole('searchbox')).toHaveProperty('value', 'author:park');
      fireEvent.click(view.getByText('Look Up Metadata…'));
      expect(viewer.lookupMetadata).not.toHaveBeenCalled();
      fireEvent.click(view.getByText('Cancel'));
      fireEvent.click(view.getByRole('button', { name: 'Open Reference' }));
      expect(workspace.openEvidence).toHaveBeenCalledWith(
        expect.objectContaining({ path: '/fixtures/Other.bib' }),
        'saved',
      );
      fireEvent.click(view.getByRole('button', { name: 'Citation Graph' }));
      expect(await view.findByRole('button', { name: /Cited by Notes.md/ })).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('checks a manuscript against the saved folders without narrowing its references to the saved filter', async () => {
    const directory = context('Studies', '');
    Object.assign(directory.resource.entry, { directory: true, kind: 'directory' });
    const extra = context('Sources.bib', '@article{third,title={Highland}}');
    Object.assign(extra.resource.entry, {
      parent: '/fixtures/Studies',
      path: '/fixtures/Studies/Sources.bib',
    });
    saveCollection({
      id: crypto.randomUUID(),
      kind: 'research',
      name: 'Studies',
      sources: ['/fixtures/Studies'],
      query: 'author:Someone',
    });
    const props = withFolder('draft.md', '[@third]', [directory, extra]);
    const view = render(
      <PreviewFrameFixture>
        <TextPreview {...props} />
      </PreviewFrameFixture>,
    );
    fireEvent.click(await view.findByRole('button', { name: 'Citations' }));
    await view.findByRole('button', { name: 'Missing 1' });
    fireEvent.click(view.getByRole('button', { name: 'Collections…' }));
    fireEvent.click(view.getByRole('button', { name: 'Use Studies' }));
    await view.findByRole('button', { name: 'Missing 0' });
    fireEvent.click(view.getByRole('button', { name: /Highland/ }));
    expect(props.openEvidence).toHaveBeenCalledWith(
      expect.objectContaining({ path: extra.resource.entry.path }),
    );
    expect(view.getByRole('button', { name: 'Uncited 0' })).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Replace /fixtures/Studies with /fixtures' }));
    await view.findByRole('button', { name: 'Missing 1' });
  });
  it('can open a saved collection in a dedicated plane while keeping the current search', async () => {
    const props = withFolder('main.bib', '@article{first,title={One}}');
    const id = crypto.randomUUID();
    saveCollection({ id, kind: 'research', name: 'Coastal papers', sources: ['/fixtures'] });
    const workspace = { openCollection: vi.fn() } as unknown as WorkspaceController;
    const view = render(
      <WorkspaceContext.Provider value={workspace}>
        <PreviewFrameFixture>
          <TextPreview {...props} />
        </PreviewFrameFixture>
      </WorkspaceContext.Provider>,
    );
    fireEvent.click(await view.findByRole('button', { name: 'Folder Libraries' }));
    await view.findByText('3 references');
    fireEvent.change(view.getByRole('searchbox'), { target: { value: 'title:Hill' } });
    fireEvent.click(view.getByRole('button', { name: 'Collections…' }));
    fireEvent.click(view.getByRole('button', { name: 'Open Plane for Coastal papers' }));
    expect(workspace.openCollection).toHaveBeenCalledWith(id);
    expect(view.queryByRole('dialog')).toBeNull();
    expect(view.getByRole('searchbox')).toHaveProperty('value', 'title:Hill');
  });
  it('only reads an additional library when requested and can exclude it again', async () => {
    const extra = context('Other.bib', '@book{third,title={Highland}}');
    const directory: FileEntry = {
      ...extra.resource.entry,
      path: '/Archive',
      name: 'Archive',
      parent: '/',
      kind: 'directory',
      directory: true,
    };
    const book = extra.resource.entry;
    book.parent = directory.path;
    book.path = '/Archive/Other.bib';
    const props = withFolder('papers.bib', '@book{first,title={One}}', [extra]);
    props.services.chooseFolder = vi.fn(async () => directory.path);
    const stat = props.services.stat!;
    props.services.stat = vi.fn(async (path) => (path === directory.path ? directory : stat(path)));
    const view = render(
      <PreviewFrameFixture>
        <TextPreview {...props} />
      </PreviewFrameFixture>,
    );
    fireEvent.click(await view.findByRole('button', { name: 'Folder Libraries' }));
    await view.findByText('3 references');
    expect(props.services.resource).not.toHaveBeenCalledWith(book.path);
    fireEvent.click(view.getByRole('button', { name: 'Add Folder…' }));
    await view.findByText('4 references');
    expect(props.services.chooseFolder).toHaveBeenCalledWith('/fixtures');
    fireEvent.change(view.getByRole('searchbox'), { target: { value: 'file:Archive/Other.bib' } });
    expect(view.getByRole('heading', { name: 'Highland' })).toBeTruthy();
    fireEvent.click(view.getByRole('option', { name: /Highland/ }));
    fireEvent.change(view.getByRole('searchbox'), { target: { value: '' } });
    fireEvent.click(view.getByRole('button', { name: 'Refresh' }));
    await view.findByText('4 references');
    expect(view.getByRole('heading', { name: 'Highland' })).toBeTruthy();
    fireEvent.change(view.getByRole('searchbox'), { target: { value: 'file:Archive/Other.bib' } });
    fireEvent.click(view.getByRole('button', { name: 'Exclude /Archive' }));
    await view.findByText('0 of 3');
    expect(view.queryByText('Highland')).toBeNull();
  });
  it('opens only a matching local PDF with the selected reference key', async () => {
    const props = context('papers.bib', '@article{one,title={Café},file={:/nested/book.pdf:PDF}}');
    props.openRelated = vi.fn();
    const local = {
      ...props.resource.entry,
      name: 'book.pdf',
      path: '/fixtures/book.pdf',
      extension: 'pdf',
    };
    props.services.list = vi.fn().mockResolvedValue({
      path: '/fixtures',
      entries: [local, { ...local, kind: 'symlink' }, { ...local, parent: '/nested' }],
    });
    const view = render(
      <PreviewFrameFixture>
        <TextPreview {...props} />
      </PreviewFrameFixture>,
    );
    const open = await view.findByRole('button', { name: 'Open PDF' });
    expect(props.openRelated).not.toHaveBeenCalled();
    fireEvent.change(view.getByRole('searchbox'), { target: { value: 'cafe' } });
    fireEvent.click(open);
    expect(props.openRelated).toHaveBeenCalledWith('/fixtures/book.pdf', 'one');
  });
  it('rebuilds a selection across PDF spans after zoom and checks the quote', () => {
    const view = render(
      <div data-testid="layer">
        <span>First part</span>
        <span> ends</span>
      </div>,
    );
    const layer = view.getByTestId('layer');
    const range = document.createRange();
    range.setStart(layer.firstChild!.firstChild!, 6);
    range.setEnd(layer.lastChild!.firstChild!, 4);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    const passage = selectedPassage(layer, 3)!;
    expect(passage).toEqual({ page: 3, offset: 6, quote: 'part end' });
    view.rerender(
      <div data-testid="layer">
        <span>First part ends</span>
      </div>,
    );
    expect(passageRange(layer, passage)?.toString()).toBe('part end');
    expect(passageRange(layer, { ...passage, offset: 5 })).toBeUndefined();
  });
  it('filters, moves through the list and reveals the selected BibTeX source line', async () => {
    const source =
      '@book{first,title={One},author={Jack},year=2020}\n@article{second,title={Two},author={Ana},year=2021, keywords={surveys},doi={10.0000/2}}\n@book{third,title={Three}}';
    const view = show(TextPreview, 'papers.bib', source);
    const list = await view.findByRole('listbox', { name: 'References' });
    expect(view.getByRole('heading', { name: 'One' })).toBeTruthy();
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(view.getByRole('heading', { name: 'Two' })).toBeTruthy();
    expect(view.getByText('10.0000/2')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Check 1' }));
    expect(view.getByRole('heading', { name: 'Three' })).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Check 1' }));
    const search = view.getByRole('searchbox', { name: 'Search references' });
    fireEvent.change(search, { target: { value: 'SURVEYS' } });
    expect(view.getByText('1 of 3')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Show in Source' }));
    await waitFor(() =>
      expect(view.container.querySelector('.evidence-line')?.textContent).toContain(
        '@article{second',
      ),
    );
    fireEvent.click(view.getByRole('button', { name: 'References' }));
    expect(view.getByRole('heading', { name: 'Two' })).toBeTruthy();
    expect(view.getByText('1 of 3')).toBeTruthy();
  });
  it('keeps the original Tree and Source for CSL JSON and treats imported markup as text', async () => {
    const title = '<img src="x">Birds';
    const view = show(
      TextPreview,
      'export.json',
      JSON.stringify([
        {
          id: 'birds',
          type: 'book',
          issued: { 'date-parts': [[2021]] },
          author: [{ family: 'Lin' }],
          title,
        },
      ]),
    );
    expect(await view.findByRole('heading', { name: title })).toBeTruthy();
    expect(view.container.querySelector('img')).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Tree' }));
    expect(view.getByRole('tree')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Source' }));
    expect(view.getByLabelText('File text')).toBeTruthy();
  });
  it('shows readable source with an explanation for malformed or truncated input', async () => {
    const file = show(TextPreview, 'bad.bib', '@article{a,title="unterminated');
    expect(await file.findByLabelText('File text')).toBeTruthy();
    expect(file.container.textContent).toContain('unreadable record');
    file.unmount();
    const partial = render(
      <TextPreview {...context('large.ris', 'TY  - JOUR\nTI  - Truncated', { truncated: true })} />,
    );
    expect(await partial.findByLabelText('File text')).toBeTruthy();
    expect(partial.queryByRole('listbox')).toBeNull();
  });
});

describe('notebook preview', () => {
  it('renders Markdown, highlighted code and safe outputs, never the HTML', async () => {
    const view = show(NotebookPreview, 'sales.ipynb', notebook);
    await waitFor(() => expect(view.getByRole('heading', { name: 'Sales' })).toBeTruthy());
    await waitFor(() =>
      expect(view.container.querySelector('.notebook-source .token.keyword')?.textContent).toBe(
        'import',
      ),
    );
    expect(view.getByText('[3]')).toBeTruthy();
    expect(view.getByText('3.141592653589793')).toBeTruthy();
    expect(view.getByRole('img', { name: 'Figure' }).getAttribute('src')).toBe(
      `data:image/png;base64,${pixel}`,
    );
    expect(view.getByText('HTML output is not rendered.')).toBeTruthy();
    expect(view.container.querySelector('script, [onerror]')).toBeNull();
    expect(view.getByText('Python 3 · 2 cells')).toBeTruthy();
    expect((window as { ran?: boolean }).ran).toBeUndefined();
  });

  it('shows the notebook source in the text view and returns to the notebook', async () => {
    const view = show(NotebookPreview, 'sales.ipynb', notebook);
    fireEvent.click(await view.findByRole('button', { name: 'Source' }));
    await waitFor(() =>
      expect(view.getByLabelText('File text').textContent).toContain('"nbformat":4'),
    );
    expect(view.getByRole('button', { name: 'Source' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(view.getByRole('button', { name: 'Notebook' }));
    await waitFor(() => expect(view.getByRole('heading', { name: 'Sales' })).toBeTruthy());
  });

  it('keeps a malformed notebook’s JSON exception in diagnostics and its source available', async () => {
    const diagnosticReport = vi.fn(async () => {});
    const viewer = window.viewer;
    vi.stubGlobal('viewer', { ...viewer, diagnosticReport });
    try {
      const source = '{"cells": nope}';
      const view = show(NotebookPreview, 'broken.ipynb', source);
      await waitFor(() => expect(view.getByLabelText('File text').textContent).toContain(source));
      expect(view.container.querySelector('.inline-warning')?.textContent).toBe(
        "Viewer couldn't read this notebook. The file is not valid JSON.",
      );
      expect(diagnosticReport).toHaveBeenCalledWith(
        expect.objectContaining({
          detail: expect.stringMatching(/Unexpected token|JSON/i),
        }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows invalid and oversized notebooks as text with a note', async () => {
    const invalid = show(NotebookPreview, 'broken.ipynb', '{"cells": [');
    await waitFor(() =>
      expect(invalid.container.textContent).toContain("Viewer couldn't read this notebook."),
    );
    await waitFor(() => expect(invalid.getByLabelText('File text')).toBeTruthy());
    cleanup();
    const large = render(
      <NotebookPreview {...context('large.ipynb', notebook, { truncated: true })} />,
    );
    await waitFor(() =>
      expect(large.container.textContent).toContain('Notebooks over 4 MB show as text.'),
    );
  });
});

const calendar = [
  'BEGIN:VCALENDAR',
  'X-WR-CALNAME:Team',
  'BEGIN:VEVENT',
  'DTSTART:20261103T093000Z',
  'DTEND:20261103T100000Z',
  'SUMMARY:Stand-up',
  'LOCATION:Room 4\\, Floor 2',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTSTART;VALUE=DATE:20261102',
  'DTEND;VALUE=DATE:20261103',
  'SUMMARY:Offsite',
  'END:VEVENT',
  'BEGIN:VTODO',
  'SUMMARY:Book rooms',
  'STATUS:COMPLETED',
  'END:VTODO',
  'END:VCALENDAR',
].join('\r\n');

const contacts = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'FN:Ana Pop',
  'ORG:Plurid',
  'TITLE:Engineer',
  'item1.EMAIL;type=INTERNET:ana@example.com',
  'item1.X-ABLabel:_$!<Work>!$_',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:4.0',
  'FN:Ion Rusu',
  'TEL;TYPE=cell:+40 721 000 111',
  'END:VCARD',
].join('\r\n');

describe('calendar and contacts preview', () => {
  it('lists events in start order and tasks briefly', async () => {
    const view = show(CardsPreview, 'team.ics', calendar);
    await waitFor(() => expect(view.getByRole('heading', { name: 'Team' })).toBeTruthy());
    const summaries = [...view.container.querySelectorAll('.calendar-what > strong')];
    expect(summaries.map((item) => item.textContent)).toEqual(['Offsite', 'Stand-up']);
    expect(view.getByText('All day')).toBeTruthy();
    expect(view.getByText('Room 4, Floor 2')).toBeTruthy();
    expect(view.getByText('Book rooms').className).toBe('is-done');
    expect(view.getByText('2 events · 1 task')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Calendar' })).toBeTruthy();
  });

  it('shows one card per contact with labelled values', async () => {
    const view = show(CardsPreview, 'people.vcf', contacts);
    await waitFor(() => expect(view.getByRole('article', { name: 'Ana Pop' })).toBeTruthy());
    expect(view.getByRole('article', { name: 'Ion Rusu' })).toBeTruthy();
    expect(view.getByText('Engineer, Plurid')).toBeTruthy();
    expect(view.getByText('ana@example.com').parentElement?.textContent).toBe(
      'ana@example.com · Work',
    );
    expect(view.getByText('+40 721 000 111')).toBeTruthy();
    expect(view.getByText('2 contacts')).toBeTruthy();
  });

  it('shows a genomic VCF file as text without a document view', async () => {
    const variants =
      '##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\n20\t14370\trs6054257\tG\tA\n';
    const view = show(CardsPreview, 'calls.vcf', variants);
    await waitFor(() =>
      expect(view.getByLabelText('File text').textContent).toContain('rs6054257'),
    );
    expect(view.queryByRole('button', { name: 'Contacts' })).toBeNull();
    expect(view.container.querySelector('.inline-warning')).toBeNull();
  });
});

const srt = [
  '1',
  '00:00:01,000 --> 00:00:04,000',
  '<i>Hello</i> there',
  '',
  '2',
  '00:00:05,000 --> 00:01:02,500',
  'General Kenobi',
  '',
].join('\n');

describe('subtitles preview', () => {
  it('shows cues in a searchable table with their count and duration', async () => {
    const view = show(SubtitlesPreview, 'episode.srt', srt);
    await waitFor(() => expect(view.getByText('Hello there')).toBeTruthy());
    expect(view.getByText('2 cues · 1:02')).toBeTruthy();
    const rows = view.getAllByRole('row');
    expect(rows[0]!.textContent).toBe('#StartEndText');
    expect(rows[2]!.textContent).toBe('200:00:05.00000:01:02.500General Kenobi');
    fireEvent.change(view.getByRole('searchbox', { name: 'Search cues' }), {
      target: { value: 'kenobi' },
    });
    await waitFor(() => expect(view.queryByText('Hello there')).toBeNull());
    expect(view.getByRole('status').textContent).toBe('1 of 2 cues');
    expect(view.container.querySelector('mark')?.textContent).toBe('Kenobi');
  });

  it('opens Source at a search result line', async () => {
    const found = context('episode.srt', srt);
    found.evidence = {
      path: found.resource.entry.path,
      version: { size: srt.length, modified: 1, identity: temporalIdentity('1:1') },
      anchor: { kind: 'text', line: 7, start: 0, end: 7 },
      quote: 'General Kenobi',
    };
    const view = render(<SubtitlesPreview {...found} />);
    await waitFor(() =>
      expect(view.container.querySelector('.evidence-line')?.textContent).toContain('General'),
    );
    expect(view.getByRole('button', { name: 'Source' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('shows a file without timed cues as text with a note', async () => {
    const view = show(SubtitlesPreview, 'empty.srt', 'just words\n');
    await waitFor(() => expect(view.container.textContent).toContain('No timed cues were found'));
  });
});

describe('preview toolbar and command availability', () => {
  it('tags ParsedDocument view controls for overflow and moves its summary fact to footer details', async () => {
    const view = show(NotebookPreview, 'sales.ipynb', notebook);
    const notebookButton = await view.findByRole('button', { name: 'Notebook' });
    const sourceButton = view.getByRole('button', { name: 'Source' });
    expect(notebookButton.closest('[data-header-item]')?.getAttribute('data-header-commands')).toBe(
      'preview.view-source',
    );
    expect(sourceButton.closest('[data-header-item]')?.getAttribute('data-header-commands')).toBe(
      'preview.view-source',
    );
    const toolbar = view.container.querySelector('.preview-toolbar')!;
    expect(toolbar.textContent).not.toContain('Python 3 · 2 cells');
    expect(view.getByText('Python 3 · 2 cells')).toBeTruthy();
  });

  it('marks read-only TextPreview commands unavailable while editing and hides Tree/Source for truncated JSON', async () => {
    let registered: readonly PreviewCommand[] = [];
    const pane = addPane('/fixtures/notes.md', 'preview', true);
    Object.assign(window, {
      viewer: {
        save: vi.fn(async () => {}),
        textOpen: vi.fn(async () => ({
          editable: false,
          reason: 'Read-only fixture',
        })),
        textEditEnd: vi.fn(async () => {}),
      },
    });
    const mdContext: PreviewContext = {
      ...context('notes.md', '# Hello\n'),
      editing: { paneID: pane.id },
      commands: {
        register: (commands) => {
          registered = commands;
          return () => {};
        },
      },
    };
    const md = render(<TextPreview {...mdContext} />);
    await waitFor(() => expect(md.getByRole('button', { name: 'Edit' })).toBeTruthy());
    expect(registered.find((item) => item.id === 'view-source')?.available).toBe(true);
    expect(registered.find((item) => item.id === 'text-wrap')?.available).toBe(true);
    fireEvent.click(md.getByRole('button', { name: 'Edit' }));
    await waitFor(() => expect(registered.every((item) => item.available === false)).toBe(true));
    md.unmount();

    registered = [];
    const truncatedJson: PreviewContext = {
      ...context('huge.json', '{"a": 1}', { truncated: true }),
      commands: {
        register: (commands) => {
          registered = commands;
          return () => {};
        },
      },
    };
    const json = render(<TextPreview {...truncatedJson} />);
    await waitFor(() => expect(json.getByLabelText('File text')).toBeTruthy());
    expect(json.queryByRole('button', { name: 'Tree' })).toBeNull();
    expect(json.queryByRole('button', { name: 'Source' })).toBeNull();
    expect(registered.find((item) => item.id === 'view-source')?.available).toBe(false);
  });

  it('keeps Tree and Source in one place: last in the toolbar of either view', async () => {
    // A plane header packs its toolbar against the plane's own buttons, so only what stands last
    // keeps its place when the tools before it change with the view.
    const view = show(TextPreview, 'stations.json', '{"stations":[{"name":"Upper weir"}]}');
    await view.findByRole('button', { name: 'Expand All' });
    // the two give way together, as one item of the toolbar; only the toolbar's own "…" follows
    const last = () => {
      const items = view.container.querySelectorAll('.preview-toolbar > [data-header-item]');
      const group = items[items.length - 1]!;
      const after = group.nextElementSibling;
      expect(!after || after.hasAttribute('data-header-menu')).toBe(true);
      return [...group.querySelectorAll('button')].map(
        (button) => `${button.textContent}:${button.getAttribute('aria-pressed')}`,
      );
    };
    expect(view.container.querySelectorAll('.preview-toolbar')).toHaveLength(1);
    expect(last()).toEqual(['Tree:true', 'Source:false']);
    fireEvent.click(view.getByRole('button', { name: 'Source' }));
    await waitFor(() => expect(view.getByRole('button', { name: 'Wrap' })).toBeTruthy());
    expect(view.container.querySelectorAll('.preview-toolbar')).toHaveLength(1);
    expect(last()).toEqual(['Tree:false', 'Source:true']);
    fireEvent.click(view.getByRole('button', { name: 'Tree' }));
    await view.findByRole('button', { name: 'Expand All' });
    expect(last()).toEqual(['Tree:true', 'Source:false']);
  });

  it('refuses binary plists larger than 8 MB before fetching bytes', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(new Uint8Array()));
    try {
      const base = context('huge.plist', 'bplist00', { binary: true });
      const plistContext: PreviewContext = {
        ...base,
        resource: {
          ...base.resource,
          url: 'viewer-resource://plist/asset/huge.plist',
          entry: { ...base.resource.entry, size: 9 * 1024 * 1024 },
        },
      };
      const view = render(<TextPreview {...plistContext} />);
      expect(await view.findByLabelText('File bytes')).toBeTruthy();
      // HexView may issue bounded Range requests, but binaryPlist must never fetch the full file.
      const fullFetches = fetchSpy.mock.calls.filter(([, init]) => {
        const headers = init?.headers as Record<string, string> | undefined;
        return !headers?.Range;
      });
      expect(fullFetches).toHaveLength(0);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

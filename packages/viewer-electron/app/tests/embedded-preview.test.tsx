// @vitest-environment jsdom
/**
 * A document shown by the picture it saved: the largest the desktop serves, said to be the saved
 * image with the document's kind and facts, or an honest absence. A `.key` file written as text
 * keeps the preview it had.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type {
  ArchiveEntry,
  ArchiveListing,
  FileEntry,
  Resource,
  ResourceRead,
} from '../src/domain/contracts';
import type { PreviewContext } from '../src/renderer/previews/contracts';
import EmbeddedPreview from '../src/renderer/previews/modules/EmbeddedPreview';
import { choosePreview, previewModules } from '../src/renderer/previews/registry';

vi.mock('../src/renderer/previews/modules/PDFPreview', () => ({
  default: (props: PreviewContext & { printable?: boolean }) => (
    <p>
      {props.resource.entry.name}{' '}
      {props.printable === false && !props.editPDF && !props.optimize ? 'read-only' : 'editable'}
    </p>
  ),
}));
vi.mock('../src/renderer/ui/navigation/NativeOpenActions', () => ({
  NativeOpenActions: ({ path }: { path: string }) => <p>Open {path} in its app</p>,
}));
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const file = (name: string, directory = false): FileEntry => ({
  path: `/fixtures/${name}`,
  name,
  parent: '/fixtures',
  extension: name.split('.').pop()!.toLowerCase(),
  mime: 'application/octet-stream',
  size: 64,
  kind: directory ? 'directory' : 'file',
  directory,
  identity: name,
  modified: 1,
  created: 1,
  hidden: false,
});
const listed = (name: string, size = 100): ArchiveEntry => ({
  name,
  size,
  directory: false,
  previewable: true,
});
const child = (name: string): Resource => ({
  id: `child:${name}`,
  url: `viewer-resource://child/asset/${encodeURIComponent(name)}`,
  dimensions: { width: 640, height: 480 },
  entry: { ...file(name.split('/').pop()!), path: `/fixtures/source → ${name}` },
});

/** Services over a container's listing and member texts; a picture in `refused` fails its check. */
function fixture(
  entry: FileEntry,
  listing: ArchiveListing | Error,
  texts: Record<string, string> = {},
  refused: string[] = [],
) {
  const services = {
    archive: vi.fn(async () => {
      if (listing instanceof Error) throw listing;
      return listing;
    }),
    archiveEntry: vi.fn(async (_id: string, name: string) => {
      if (refused.includes(name))
        throw new Error('This picture is not the PNG or JPEG it is named.');
      return child(name);
    }),
    read: vi.fn(async (id: string): Promise<ResourceRead> => {
      const name = id.replace(/^child:/, '');
      if (id === 'source')
        return { text: '-----BEGIN PRIVATE KEY-----', binary: false, truncated: false };
      return { text: texts[name] ?? '', binary: false, truncated: false };
    }),
    release: vi.fn(async () => {}),
  };
  const context = {
    resource: { id: 'source', url: '', entry },
    active: true,
    interactive: true,
    signal: new AbortController().signal,
    look: 'dark',
    services,
    editImage: vi.fn(),
    optimize: vi.fn(),
  } as unknown as PreviewContext;
  return { context, services };
}
const picture = (view: ReturnType<typeof render>) =>
  waitFor(() => {
    const image = view.container.querySelector<HTMLImageElement>('.embedded-viewer img');
    expect(image).toBeTruthy();
    return image!;
  });

it('shows the largest picture a Pages document saved, said to be that, and releases it', async () => {
  const { context, services } = fixture(file('Field notes.pages'), {
    entries: [listed('preview-micro.jpg', 900), listed('preview.jpg', 64000)],
    truncated: false,
  });
  const view = render(<EmbeddedPreview {...context} />);
  expect((await picture(view)).getAttribute('src')).toBe(child('preview.jpg').url);
  expect(services.archiveEntry).toHaveBeenCalledTimes(1);
  expect(services.archiveEntry).toHaveBeenCalledWith('source', 'preview.jpg');
  // said in a caption above the picture, so a plane's header keeps one row of controls
  const caption = screen.getByText('Pages document').closest('.embedded-caption');
  expect(caption?.textContent).toContain('The image this document saved, not a live rendering');
  expect(caption?.closest('.preview-toolbar')).toBeNull();
  // the picture is no image file to edit or optimize
  expect(screen.queryByText('Image tools…')).toBeNull();
  expect(screen.queryByText('Optimize…')).toBeNull();
  view.unmount();
  expect(services.release).toHaveBeenCalledWith('child:preview.jpg');
  expect(services.release).not.toHaveBeenCalledWith('source');
});

it('reads a Krita canvas size and tries the next picture when one fails its check', async () => {
  const { context, services } = fixture(
    file('Study.kra'),
    {
      entries: [
        listed('maindoc.xml', 200),
        listed('mergedimage.png', 90000),
        listed('preview.png', 4000),
      ],
      truncated: false,
    },
    { 'maindoc.xml': '<DOC><IMAGE width="640" height="480"/></DOC>' },
    ['mergedimage.png'],
  );
  const view = render(<EmbeddedPreview {...context} />);
  expect((await picture(view)).getAttribute('src')).toBe(child('preview.png').url);
  expect(screen.getByText('Krita image · 640 × 480 canvas')).toBeTruthy();
  expect(services.archiveEntry.mock.calls.map(([, name]) => name)).toEqual([
    'maindoc.xml',
    'mergedimage.png',
    'preview.png',
  ]);
  // the member read for the canvas size is released once read
  expect(services.release).toHaveBeenCalledWith('child:maindoc.xml');
});

it('says an XPS document saved no picture, with its page count', async () => {
  const { context } = fixture(
    file('Plain.oxps'),
    {
      entries: [listed('FixedDocumentSequence.fdseq'), listed('Documents/1/FixedDocument.fdoc')],
      truncated: false,
    },
    {
      'FixedDocumentSequence.fdseq':
        '<FixedDocumentSequence><DocumentReference Source="/Documents/1/FixedDocument.fdoc"/>' +
        '</FixedDocumentSequence>',
      'Documents/1/FixedDocument.fdoc':
        '<FixedDocument><PageContent/><PageContent/></FixedDocument>',
    },
  );
  render(<EmbeddedPreview {...context} />);
  await screen.findByText('No preview image in this document');
  expect(screen.getByText('OpenXPS document · 2 pages')).toBeTruthy();
  expect(screen.getByText('Open /fixtures/Plain.oxps in its app')).toBeTruthy();
});

it('shows the picture inside an iWork package folder', async () => {
  const { context, services } = fixture(file('Report.key', true), {
    entries: [listed('QuickLook/Thumbnail.jpg')],
    truncated: false,
  });
  const view = render(<EmbeddedPreview {...context} />);
  expect((await picture(view)).getAttribute('src')).toBe(child('QuickLook/Thumbnail.jpg').url);
  expect(screen.getByText('Keynote presentation')).toBeTruthy();
  expect(services.read).not.toHaveBeenCalled();
});

it('hands a non-archive `.key` file to the certificate preview without reading its bytes', async () => {
  const entry = file('server.key');
  const next = choosePreview(
    entry,
    previewModules.filter((module) => module.id !== 'embedded'),
  );
  const load = next.load;
  next.load = async () => ({ default: () => <p>Read as key</p> });
  try {
    const { context, services } = fixture(entry, new Error('ZIP directory was not found.'));
    render(<EmbeddedPreview {...context} />);
    await screen.findByText('Read as key');
    expect(services.read).not.toHaveBeenCalled();
    expect(services.archiveEntry).not.toHaveBeenCalled();
  } finally {
    next.load = load;
  }
});

it('says a damaged document could not be read', async () => {
  const { context, services } = fixture(
    file('Broken.pages'),
    new Error('ZIP directory was not found.'),
  );
  services.read.mockResolvedValue({ text: '', binary: true, truncated: false });
  render(<EmbeddedPreview {...context} />);
  await screen.findByText("Can't read this document");
  expect(screen.getByText('The archive is damaged or incomplete.')).toBeTruthy();
  expect(screen.queryByText('ZIP directory was not found.')).toBeNull();
  expect(screen.getByText(/Open .*Broken\.pages in its app/)).toBeTruthy();
});

it('follows XPS page order, draws only local material and releases page resources', async () => {
  const part = 'Documents/1/';
  const first = part + 'Pages/west side.fpage';
  const last = part + 'Pages/east.fpage';
  const picture = 'Resources/Images/bridge.png';
  const files = {
    'Sequence.fdseq':
      '<FixedDocumentSequence><DocumentReference Source="/Documents/1/Fixed.fdoc"/></FixedDocumentSequence>',
    [part + 'Fixed.fdoc']:
      '<FixedDocument><PageContent Source="Pages/west%20side.fpage"/><PageContent Source="/Documents/1/Pages/east.fpage"/></FixedDocument>',
    [first]:
      '<FixedPage Width="420" Height="640"><Canvas RenderTransform="2,0,0,2,12,24" Opacity="0.5">' +
      '<Path Data="F1 M0 0 L40 0 40 30 Z" Fill="#8044AA22"/>' +
      '<Glyphs FontRenderingEmSize="12" OriginX="2" OriginY="6" UnicodeString="{}West &amp; center" Fill="#FF212121"/>' +
      '<Path Data="M0,0 L40,0 40,30 Z"><Path.Fill><ImageBrush ImageSource="../../../Resources/Images/bridge.png" Viewport="0,0,40,30"/></Path.Fill></Path>' +
      '<Path Data="M0 0 L10 12" Stroke="url(https://example.test/blocked)"/>' +
      '<Path Data="M0 0 L40 0 40 30 Z"><Path.Fill><ImageBrush ImageSource="https://example.test/image.png" Viewport="0,0,40,30"/></Path.Fill></Path>' +
      '</Canvas></FixedPage>',
    [last]:
      '<FixedPage Width="300" Height="500"><Glyphs FontRenderingEmSize="18" OriginX="12" OriginY="42" UnicodeString="East shore"/></FixedPage>',
  };
  const names = [last, picture, ...Object.keys(files).filter((name) => name !== last)];
  const { context, services } = fixture(
    file('Map.xps'),
    {
      entries: names.map((name) => listed(name)),
      truncated: false,
    },
    files,
  );
  const view = render(<EmbeddedPreview {...context} />);
  const label = await screen.findByText('West & center');
  expect(label.closest('svg')?.getAttribute('viewBox')).toBe('0 0 420 640');
  expect(label.closest('g')?.getAttribute('transform')).toBe('matrix(2 0 0 2 12 24)');
  expect(view.container.querySelector('path[fill="#44AA2280"]')).toBeTruthy();
  expect(view.container.querySelector('image')?.getAttribute('href')).toBe(child(picture).url);
  expect(view.container.innerHTML).not.toContain('example.test');
  expect(services.archiveEntry).not.toHaveBeenCalledWith('source', last);
  expect(services.release).toHaveBeenCalledWith('child:' + first);
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await screen.findByText('East shore');
  expect(screen.queryByText('West & center')).toBeNull();
  expect(services.release).toHaveBeenCalledWith('child:' + picture);
  expect(services.archiveEntry.mock.calls.map(([, name]) => name)).toEqual([
    'Sequence.fdseq',
    part + 'Fixed.fdoc',
    first,
    picture,
    last,
  ]);
});

it('keeps XPS navigation available when one page is missing or malformed', async () => {
  const files = {
    'Document.fdoc':
      '<FixedDocument><PageContent Source="lost.fpage"/><PageContent Source="bad.fpage"/><PageContent Source="three.fpage"/></FixedDocument>',
    'bad.fpage': '<!DOCTYPE test><FixedPage Width="1" Height="1"/>',
    'three.fpage':
      '<FixedPage Width="300" Height="240"><Glyphs UnicodeString="Page three" FontRenderingEmSize="22" OriginX="20" OriginY="25"/></FixedPage>',
  };
  const { context, services } = fixture(
    file('Report.oxps'),
    {
      entries: Object.keys(files).map((name) => listed(name)),
      truncated: false,
    },
    files,
  );
  render(<EmbeddedPreview {...context} />);
  await screen.findByText('Can’t display page 1');
  expect(services.archiveEntry).not.toHaveBeenCalledWith('source', 'lost.fpage');
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await screen.findByText('Can’t display page 2');
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await screen.findByText('Page three');
});

it('prefers the saved iWork pages over the cover and releases the read-only PDF', async () => {
  const part = 'QuickLook/Preview.pdf';
  const listing = { entries: [listed('preview.jpg', 600), listed(part)], truncated: false };
  const { context, services } = fixture(file('Report.pages', true), listing);
  const view = render(<EmbeddedPreview {...context} editPDF={vi.fn()} />);
  await screen.findByText('Preview.pdf read-only');
  expect(services.archiveEntry.mock.calls.map(([, name]) => name)).toEqual([part]);
  view.unmount();
  expect(services.release).toHaveBeenCalledWith('child:' + part);
  const fallback = fixture(file('Slides.key'), listing, {}, [part]);
  const slide = render(<EmbeddedPreview {...fallback.context} />);
  expect((await picture(slide)).getAttribute('src')).toBe(child('preview.jpg').url);
});

it('resolves named paints per XPS canvas and shares one image grant across uses', async () => {
  const part = 'Pages/1.fpage';
  const picture = 'Resources/sky.png';
  const files = {
    'Notes.fdoc': '<FixedDocument><PageContent Source="/Pages/1.fpage"/></FixedDocument>',
    [part]:
      '<FixedPage Width="720" Height="600" xmlns:x="urn:keys"><FixedPage.Resources><ResourceDictionary>' +
      '<ImageBrush x:Key="b1" Viewport="0,0,320,180" ImageSource="/Resources/sky.png"/>' +
      '<LinearGradientBrush x:Key="b0" StartPoint="0,0" EndPoint="0,600"><LinearGradientBrush.GradientStops>' +
      '<GradientStop Color="#FFFFFFFF" Offset="0"/><GradientStop Color="#33888800" Offset="1"/>' +
      '</LinearGradientBrush.GradientStops></LinearGradientBrush>' +
      '</ResourceDictionary></FixedPage.Resources>' +
      '<Path Fill="{StaticResource b0}" Data="M0,0 H720 V600 H0Z"/>' +
      '<Path Fill="{StaticResource b1}" Data="M0,0 H320 V180 H0Z"/>' +
      '<Canvas RenderTransform="1,0,0,1,0,200"><Canvas.Resources><ResourceDictionary>' +
      '<SolidColorBrush x:Key="b0" Color="#334455"/>' +
      '</ResourceDictionary></Canvas.Resources><Path Fill="{StaticResource b0}" Data="M0,0 H720 V20 H0Z"/>' +
      '<Path Fill="{StaticResource b1}" Data="M0,0 H320 V180 H0Z"/></Canvas></FixedPage>',
  };
  const { context, services } = fixture(
    file('Paint.xps'),
    {
      entries: [...Object.keys(files), picture].map((name) => listed(name)),
      truncated: false,
    },
    files,
  );
  const view = render(<EmbeddedPreview {...context} />);
  await waitFor(() => expect(view.container.querySelectorAll('image')).toHaveLength(2));
  expect(services.archiveEntry.mock.calls.filter(([, name]) => name === picture)).toHaveLength(1);
  expect(view.container.querySelector('path[fill="#334455"]')).toBeTruthy();
  expect(view.container.querySelectorAll('.fixed-page stop')).toHaveLength(2);
  expect(view.container.querySelector('stop[offset="1"]')?.getAttribute('stop-color')).toBe(
    '#88880033',
  );
});

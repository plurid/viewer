import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  headingSlug,
  headingSlugs,
  helpHome,
  helpLink,
  helpPages,
  helpPageTitle,
  helpPicture,
  isHelpPage,
  sourceAddress,
} from '../src/domain/help/pages';
import { helpPageList, helpPictureAddress, helpText, helpTitle } from '../src/renderer/help/pages';
import { MarkdownContent } from '../src/renderer/previews/Markdown';

const repository = path.resolve(__dirname, '../../../..');

describe('a Help page’s name', () => {
  it('is a guide or a reference page, by its place in the documentation', () => {
    for (const page of ['guides/README.md', 'guides/getting-started.md', 'reference/pdf.md'])
      expect(isHelpPage(page), page).toBe(true);
    for (const page of [
      'research/roadmap.md',
      'guides/../adr/0001.md',
      'guides/files.txt',
      'guides/nested/files.md',
      '/guides/files.md',
      'guides/.md',
      'guides/' + 'a'.repeat(200) + '.md',
      7,
      undefined,
    ])
      expect(isHelpPage(page), String(page)).toBe(false);
  });

  it('names the pages the Help menu opens', () => {
    expect(helpHome).toBe('guides/README.md');
    expect(helpPages).toEqual({
      home: 'guides/README.md',
      gettingStarted: 'guides/getting-started.md',
      shortcuts: 'reference/shortcuts.md',
    });
  });
});

describe('a link in a Help page', () => {
  const from = 'guides/files.md';
  it('opens another page that ships, with the heading it names', () => {
    expect(helpLink(from, 'explore.md')).toEqual({ kind: 'page', page: 'guides/explore.md' });
    expect(helpLink(from, './explore.md')).toEqual({ kind: 'page', page: 'guides/explore.md' });
    expect(helpLink(from, '../reference/shortcuts.md#prefix-keys')).toEqual({
      kind: 'page',
      page: 'reference/shortcuts.md',
      anchor: 'prefix-keys',
    });
    expect(helpLink('reference/pdf.md', '../guides/README.md')).toEqual({
      kind: 'page',
      page: 'guides/README.md',
    });
    // a query is not part of the file, and an encoded name is read as written
    expect(helpLink(from, 'explore.md?plain=1#find%20files')).toEqual({
      kind: 'page',
      page: 'guides/explore.md',
      anchor: 'find files',
    });
  });

  it('scrolls on its own page for a heading, named alone or with the page', () => {
    expect(helpLink(from, '#move-and-copy')).toEqual({ kind: 'anchor', anchor: 'move-and-copy' });
    expect(helpLink(from, 'files.md#move-and-copy')).toEqual({
      kind: 'anchor',
      anchor: 'move-and-copy',
    });
    // the page itself, with no heading, is a page link: it goes back to the top
    expect(helpLink(from, 'files.md')).toEqual({ kind: 'page', page: 'guides/files.md' });
    expect(helpLink(from, '#')).toBeUndefined();
  });

  it('names a file of the source that is not Help by its path from the top', () => {
    expect(helpLink(from, '../research/roadmap.md#next')).toEqual({
      kind: 'source',
      path: 'docs/research/roadmap.md',
      anchor: 'next',
    });
    expect(helpLink(from, '../adr/0023-remote-planes-over-system-openssh.md')).toEqual({
      kind: 'source',
      path: 'docs/adr/0023-remote-planes-over-system-openssh.md',
    });
    expect(helpLink(from, '../../CONTRIBUTING.md')).toEqual({
      kind: 'source',
      path: 'CONTRIBUTING.md',
    });
    expect(helpLink(from, '../README.md')).toEqual({ kind: 'source', path: 'docs/README.md' });
    expect(helpLink(from, '../media/create.mp4')).toEqual({
      kind: 'source',
      path: 'docs/media/create.mp4',
    });
    // a page deeper than the two folders that ship is source too
    expect(helpLink(from, 'more/deep.md')).toEqual({
      kind: 'source',
      path: 'docs/guides/more/deep.md',
    });
  });

  it('keeps a web or mail address, and nothing in another scheme', () => {
    expect(helpLink(from, 'https://plurid.com/viewer')).toEqual({
      kind: 'address',
      address: 'https://plurid.com/viewer',
    });
    expect(helpLink(from, 'http://example.com/a b')).toEqual({
      kind: 'address',
      address: 'http://example.com/a%20b',
    });
    expect(helpLink(from, 'mailto:someone@example.com')).toEqual({
      kind: 'address',
      address: 'mailto:someone@example.com',
    });
    for (const href of ['file:///etc/passwd', 'javascript:alert(1)', 'viewer://open', 'x-apple:a'])
      expect(helpLink(from, href), href).toBeUndefined();
  });

  it('does nothing when it leaves the source, starts at a root or cannot be read', () => {
    for (const href of [
      undefined,
      '',
      '/etc/passwd',
      '//example.com/x',
      '../../../outside.md',
      '../../..',
      '%E0%A4%A',
      'a%00b.md',
      'a\\b.md',
    ])
      expect(helpLink(from, href), String(href)).toBeUndefined();
    // a page that is not Help has no links of its own
    expect(helpLink('research/roadmap.md', 'formats.md')).toBeUndefined();
  });
});

describe('a picture in a Help page', () => {
  it('is one of the pictures that ship, by its file name', () => {
    expect(helpPicture('guides/create.md', '../media/create.png')).toBe('create.png');
    expect(helpPicture('reference/media.md', '../media/source.jpg')).toBe('source.jpg');
    expect(helpPicture('guides/create.md', '../media/create.png?raw=1')).toBe('create.png');
  });

  it('is nothing from the web, from another folder or of another kind', () => {
    for (const source of [
      undefined,
      '',
      'https://example.com/a.png',
      'data:image/png;base64,AAAA',
      '../media/create.gif',
      '../media/create.mp4',
      '../media/nested/a.png',
      '../guides/a.png',
      'a.png',
      '../../../a.png',
      '../media/.png',
    ])
      expect(helpPicture('guides/create.md', source), String(source)).toBeUndefined();
    expect(helpPicture('research/roadmap.md', '../media/create.png')).toBeUndefined();
  });
});

describe('where a file of the source is on the web', () => {
  it('is the release as installed, or the default branch in a development run', () => {
    const page = 'docs/research/roadmap.md';
    expect(sourceAddress(page, { version: '0.1.0-0', build: 584 })).toBe(
      'https://github.com/plurid/viewer/blob/v0.1.0-0/docs/research/roadmap.md',
    );
    expect(sourceAddress(page, { version: '0.1.0-0' })).toBe(
      'https://github.com/plurid/viewer/blob/master/docs/research/roadmap.md',
    );
    expect(sourceAddress('a b/c#d.md', { version: '0.1.0-3', build: 1 }, 'the part')).toBe(
      'https://github.com/plurid/viewer/blob/v0.1.0-3/a%20b/c%23d.md#the%20part',
    );
  });
});

describe('a heading’s name', () => {
  it('is what the web copy of the page gives it', () => {
    expect(headingSlug('Prefix keys')).toBe('prefix-keys');
    expect(headingSlug('  Move, copy & rename  ')).toBe('move-copy--rename');
    expect(headingSlug('What’s new in 0.1.0-0?')).toBe('whats-new-in-010-0');
    expect(headingSlug('snake_case and CamelCase')).toBe('snake_case-and-camelcase');
    expect(headingSlug('Fișiere și dosare')).toBe('fișiere-și-dosare');
    expect(headingSlug('⌘K')).toBe('k');
  });

  it('numbers a heading that repeats on the page', () => {
    const slug = headingSlugs();
    expect([slug('Limits'), slug('Limits'), slug('Other'), slug('Limits')]).toEqual([
      'limits',
      'limits-1',
      'other',
      'limits-2',
    ]);
    // each page counts for itself
    expect(headingSlugs()('Limits')).toBe('limits');
  });
});

describe('a page’s title', () => {
  it('is its first top-level heading, without its emphasis marks', () => {
    expect(helpPageTitle('guides/files.md', 'intro\n\n# Work with **files**\n\n# Second')).toBe(
      'Work with files',
    );
    expect(helpPageTitle('guides/files.md', '## Not a title\n\ntext')).toBe('files');
    expect(helpPageTitle('guides/files.md', '#No space')).toBe('files');
  });
});

describe('the pages that ship with Viewer', () => {
  const pages = helpPageList();

  /** One page as Help draws it: its headings' names, and every link and picture it holds. */
  const drawn = new Map(
    pages.map((page) => {
      const links: string[] = [];
      const pictures: string[] = [];
      const markup = renderToStaticMarkup(
        <MarkdownContent
          text={helpText(page)!}
          path={page}
          anchors
          link={(href) => {
            links.push(href ?? '');
            return undefined;
          }}
          picture={(source) => {
            pictures.push(source);
            return undefined;
          }}
        />,
      );
      const anchors = new Set(
        [...markup.matchAll(/data-anchor="([^"]*)"/g)].map((match) =>
          match[1]!
            .replace(/&amp;/g, '&')
            .replace(/&#x27;/g, "'")
            .replace(/&quot;/g, '"'),
        ),
      );
      return [page, { links, pictures, anchors }] as const;
    }),
  );

  it('are every guide and reference page of the documentation, but for the guide to servers', () => {
    // written, and held back until servers are on in every direct build (ADR 0023)
    const heldBack = 'guides/servers.md';
    const files = ['guides', 'reference'].flatMap((folder) =>
      readdirSync(path.join(repository, 'docs', folder))
        .filter((name) => name.endsWith('.md'))
        .map((name) => `${folder}/${name}`),
    );
    expect(files).toContain(heldBack);
    expect(pages).toEqual(files.filter((page) => page !== heldBack).sort());
    expect(helpText(heldBack)).toBeUndefined();
    expect(pages.length).toBeGreaterThan(40);
    for (const page of Object.values(helpPages)) expect(pages, page).toContain(page);
    expect(helpText('guides/missing.md')).toBeUndefined();
    expect(helpTitle('guides/missing.md')).toBeUndefined();
  });

  it('each have a title and headings a link can land on', () => {
    for (const page of pages) {
      expect(helpTitle(page), page).toMatch(/\S/);
      expect(drawn.get(page)!.anchors.size, page).toBeGreaterThan(0);
    }
    expect(helpTitle('guides/getting-started.md')).toBe('Your first five minutes');
  });

  it('link only to what Help can open: a page, a heading that exists, a source file, an address', () => {
    const broken: string[] = [];
    let pagesLinked = 0;
    let headingsLinked = 0;
    for (const page of pages) {
      for (const href of drawn.get(page)!.links) {
        const link = helpLink(page, href);
        const where = `${page}: ${href}`;
        if (!link) broken.push(`${where} does nothing`);
        else if (link.kind === 'anchor') {
          headingsLinked++;
          if (!drawn.get(page)!.anchors.has(link.anchor)) broken.push(`${where} has no heading`);
        } else if (link.kind === 'page') {
          pagesLinked++;
          const target = drawn.get(link.page);
          if (!target) broken.push(`${where} is not a page that ships`);
          else if (link.anchor) {
            headingsLinked++;
            if (!target.anchors.has(link.anchor)) broken.push(`${where} has no heading`);
          }
        } else if (link.kind === 'source') {
          if (!existsSync(path.join(repository, link.path)))
            broken.push(`${where} is not in the source`);
        }
      }
    }
    expect(broken).toEqual([]);
    // the pages do link to each other and to headings: the walk above saw them
    expect(pagesLinked).toBeGreaterThan(100);
    expect(headingsLinked).toBeGreaterThan(20);
  });

  it('show only pictures that ship', () => {
    let shown = 0;
    for (const page of pages) {
      for (const source of drawn.get(page)!.pictures) {
        const name = helpPicture(page, source);
        expect(name, `${page}: ${source}`).toBeDefined();
        expect(helpPictureAddress(name!), `${page}: ${source}`).toMatch(/\.(png|jpg)$/);
        shown++;
      }
    }
    expect(shown).toBeGreaterThan(8);
    expect(helpPictureAddress('missing.png')).toBeUndefined();
  });
});

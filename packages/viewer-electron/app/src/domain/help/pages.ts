import type { InstalledRelease } from '@/domain/updates/feed';

/** The guides and the reference, which ship inside Viewer: `guides/files.md`. */
const pagePattern = /^(guides|reference)\/[A-Za-z0-9][A-Za-z0-9-]*\.md$/;
const picturePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpg|jpeg)$/;
/** Where the pages live in Viewer's source, which is where their relative links start from. */
const pagesFolder = 'docs';
const picturesFolder = 'docs/media';

/** The page Help opens with: the list of guides. */
export const helpHome = 'guides/README.md';
export const helpPages = {
  home: helpHome,
  gettingStarted: 'guides/getting-started.md',
  shortcuts: 'reference/shortcuts.md',
} as const;

export function isHelpPage(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200 && pagePattern.test(value);
}

/** What a link in a Help page leads to. */
export type HelpLink =
  /** Another page that ships with Viewer, and the heading on it when the link names one. */
  | { kind: 'page'; page: string; anchor?: string }
  /** A heading on the page itself. */
  | { kind: 'anchor'; anchor: string }
  /** A file of Viewer's source that does not ship as Help; it opens on the web. */
  | { kind: 'source'; path: string; anchor?: string }
  /** A web or mail address. */
  | { kind: 'address'; address: string };

/** A relative link's target as a path from the top of Viewer's source; none when it leaves it. */
function resolved(page: string, relative: string): string | undefined {
  const parts = `${pagesFolder}/${page}`.split('/').slice(0, -1);
  for (const part of relative.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return undefined;
      parts.pop();
    } else parts.push(part);
  }
  return parts.length ? parts.join('/') : undefined;
}

function decoded(value: string): string | undefined {
  try {
    const text = decodeURIComponent(value);
    return text.includes('\0') || text.includes('\\') ? undefined : text;
  } catch {
    return undefined;
  }
}

/**
 * Resolves a link written in a Help page. A page that ships opens in Help, any other file of the
 * source opens on the web, and a link in a scheme other than http, https or mailto does nothing.
 */
export function helpLink(page: string, href: string | undefined): HelpLink | undefined {
  if (!href || !isHelpPage(page)) return undefined;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      return undefined;
    }
    return ['https:', 'http:', 'mailto:'].includes(url.protocol)
      ? { kind: 'address', address: url.href }
      : undefined;
  }
  if (href.startsWith('/')) return undefined;
  const mark = href.indexOf('#');
  const anchor = mark < 0 ? undefined : decoded(href.slice(mark + 1)) || undefined;
  const relative = decoded((mark < 0 ? href : href.slice(0, mark)).replace(/\?.*$/, ''));
  if (relative === undefined) return undefined;
  if (!relative) return anchor ? { kind: 'anchor', anchor } : undefined;
  const target = resolved(page, relative);
  if (!target) return undefined;
  const shipped = target.startsWith(pagesFolder + '/')
    ? target.slice(pagesFolder.length + 1)
    : undefined;
  if (shipped && isHelpPage(shipped)) {
    return shipped === page && anchor
      ? { kind: 'anchor', anchor }
      : { kind: 'page', page: shipped, ...(anchor ? { anchor } : {}) };
  }
  return { kind: 'source', path: target, ...(anchor ? { anchor } : {}) };
}

/** The file name of a picture a Help page shows, when it is one of the pictures that ship. */
export function helpPicture(page: string, source: string | undefined): string | undefined {
  if (!source || !isHelpPage(page) || /^[a-z][a-z0-9+.-]*:/i.test(source)) return undefined;
  const relative = decoded(source.replace(/[?#].*$/, ''));
  const target = relative ? resolved(page, relative) : undefined;
  if (!target?.startsWith(picturesFolder + '/')) return undefined;
  const name = target.slice(picturesFolder.length + 1);
  return picturePattern.test(name) ? name : undefined;
}

/**
 * Where a file of Viewer's source is on the web. A release shows the file as it was released;
 * a development run has no release tag, so it follows the default branch.
 */
export function sourceAddress(path: string, release: InstalledRelease, anchor?: string): string {
  const ref = release.build === undefined ? 'master' : `v${release.version}`;
  const file = path.split('/').map(encodeURIComponent).join('/');
  return (
    `https://github.com/plurid/viewer/blob/${ref}/${file}` +
    (anchor ? '#' + encodeURIComponent(anchor) : '')
  );
}

/** The id a heading gets, as the web copy of the pages gives it: `Prefix keys` is `prefix-keys`. */
export function headingSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replace(/ /g, '-');
}

/** Ids for a page's headings in order: a repeated heading gets `-1`, `-2` after its id. */
export function headingSlugs(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text) => {
    const slug = headingSlug(text);
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    return count ? `${slug}-${count}` : slug;
  };
}

/** A page's title: its first top-level heading, else its file name. */
export function helpPageTitle(page: string, text: string): string {
  const heading = /^#[ \t]+(.+?)[ \t]*#*[ \t]*$/m.exec(text)?.[1];
  if (heading) return heading.replace(/[*_`]/g, '');
  return page.replace(/^.*\//, '').replace(/\.md$/, '');
}

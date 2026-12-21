import { helpPageTitle, isHelpPage } from '../../domain/help/pages';

// The guides and the reference are part of this build, so Help needs no network. Their text and
// pictures come from the same files the web copy is made from. The guide to servers is left out
// until servers are on in every direct build (the VIEWER_REMOTE gate, ADR 0023): Help would show a
// page for what this copy of Viewer does not offer.
const texts = import.meta.glob<string>(
  [
    '../../../../../../docs/guides/*.md',
    '../../../../../../docs/reference/*.md',
    '!../../../../../../docs/guides/servers.md',
  ],
  { query: '?raw', import: 'default', eager: true },
);
const addresses = import.meta.glob<string>('../../../../../../docs/media/*.{png,jpg}', {
  query: '?url',
  import: 'default',
  eager: true,
});

const pageOf = (file: string) => file.split('/').slice(-2).join('/');
const pages = new Map(
  Object.entries(texts)
    .map(([file, text]) => [pageOf(file), text] as const)
    .filter(([page]) => isHelpPage(page)),
);
const pictures = new Map(
  Object.entries(addresses).map(([file, address]) => [file.split('/').pop()!, address] as const),
);

/** Every page that ships, by its place in the documentation: `guides/files.md`. */
export const helpPageList = (): string[] => [...pages.keys()].sort();
/** A page's Markdown; none for a page this copy of Viewer does not have. */
export const helpText = (page: string): string | undefined => pages.get(page);
export const helpTitle = (page: string): string | undefined => {
  const text = pages.get(page);
  return text === undefined ? undefined : helpPageTitle(page, text);
};
/** Where the window loads a picture of the pages from, by its file name. */
export const helpPictureAddress = (name: string): string | undefined => pictures.get(name);

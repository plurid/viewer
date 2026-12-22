import { currentLanguage, tr } from '@/domain/language/text';
import { remoteLimits } from './limits';

const count = (value: number) => value.toLocaleString(currentLanguage());

/** Why an item of a server folder is not duplicated, as a person reads it. */
export const serverDuplicateProblems = {
  other: 'It is neither a file, a link nor a folder.',
  path: 'The name of the copy makes its path longer than the server allows.',
  names: 'This folder already holds too many copies of it.',
  linkBytes: 'The server names the place this link points to in bytes that are not text.',
  links: 'This server does not say how it makes links, so Viewer makes none there.',
  items: tr(
    'With what it holds it is more than {count} items, more than Viewer copies on a server at once.',
    { count: count(remoteLimits.copyFolderItems) },
  ),
  depth: tr('It holds folders more than {count} deep.', {
    count: count(remoteLimits.copyFolderDepth),
  }),
  unreadable: 'It holds an item whose name the server gives in bytes that are not text.',
  linkInside: (name: string) =>
    tr(
      'It holds the link “{name}”, which points to a place the server names in bytes that are not text.',
      { name },
    ),
  otherInside: (name: string) =>
    tr('It holds “{name}”, which is neither a file, a link nor a folder.', { name }),
};

export function serverDuplicateRefusal(name: string, reason: string): string {
  return tr('“{name}” was not duplicated. {reason}', { name, reason });
}

/** What a person reads when the original changed while its copy was being made. */
export function serverDuplicateChanged(name: string): string {
  return tr('“{name}” changed on the server while it was copied.', { name });
}

import { remoteLimits } from './limits';

const count = (value: number) => value.toLocaleString('en-US');

/** Why an item of a server folder is not duplicated, as a person reads it. */
export const serverDuplicateProblems = {
  other: 'It is neither a file, a link nor a folder.',
  path: 'The name of the copy makes its path longer than the server allows.',
  names: 'This folder already holds too many copies of it.',
  linkBytes: 'The server names the place this link points to in bytes that are not text.',
  links: 'This server does not say how it makes links, so Viewer makes none there.',
  items: `With what it holds it is more than ${count(remoteLimits.copyFolderItems)} items, more than Viewer copies on a server at once.`,
  depth: `It holds folders more than ${count(remoteLimits.copyFolderDepth)} deep.`,
  unreadable: 'It holds an item whose name the server gives in bytes that are not text.',
  linkInside: (name: string) =>
    `It holds the link “${name}”, which points to a place the server names in bytes that are not text.`,
  otherInside: (name: string) =>
    `It holds “${name}”, which is neither a file, a link nor a folder.`,
};

export function serverDuplicateRefusal(name: string, reason: string): string {
  return `“${name}” was not duplicated. ${reason}`;
}

/** What a person reads when the original changed while its copy was being made. */
export function serverDuplicateChanged(name: string): string {
  return `“${name}” changed on the server while it was copied.`;
}

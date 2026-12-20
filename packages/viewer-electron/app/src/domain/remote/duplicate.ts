/** Why an item of a server folder is not duplicated, as a person reads it. */
export const serverDuplicateProblems = {
  folder: 'On a server, Viewer duplicates a file or a link, not a folder.',
  other: 'It is neither a file nor a link.',
  path: 'The name of the copy makes its path longer than the server allows.',
  names: 'This folder already holds too many copies of it.',
  linkBytes: 'The server names the place this link points to in bytes that are not text.',
  links: 'This server does not say how it makes links, so Viewer makes none there.',
};

export function serverDuplicateRefusal(name: string, reason: string): string {
  return `“${name}” was not duplicated. ${reason}`;
}

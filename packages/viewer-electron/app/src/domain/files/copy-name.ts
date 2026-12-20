import { suffixedName } from './name-length';

/** Only a short tail without spaces after a leading name is an extension (DESIGN.md). */
const extensionTail = /\.[A-Za-z0-9]{1,8}$/;

/**
 * A name, or a path that ends in one, as its stem and extension. A folder's name and a dotted
 * name without an extension stay whole.
 */
export function splitName(name: string, directory: boolean): { stem: string; ext: string } {
  if (directory) return { stem: name, ext: '' };
  const base = name.slice(name.lastIndexOf('/') + 1);
  const tail = extensionTail.exec(base);
  const ext = tail && tail.index > 0 ? tail[0] : '';
  return { stem: name.slice(0, name.length - ext.length), ext };
}

/** What a copy's name gains before its extension: " copy", then " copy 2". */
export const copyEnding = (index: number): string => (index === 1 ? ' copy' : ' copy ' + index);

/**
 * The name of the copy numbered `index` of an item, from 1: "Name copy.ext", then
 * "Name copy 2.ext", shortened to what `platform` allows a name to be.
 */
export function copyName(
  name: string,
  index: number,
  directory: boolean,
  platform: string,
): string {
  const { stem, ext } = splitName(name, directory);
  return suffixedName(stem, copyEnding(index) + ext, platform);
}

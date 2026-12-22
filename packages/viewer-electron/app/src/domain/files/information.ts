import { tr } from '@/domain/language/text';
/** Native metadata belongs to the file, never to Viewer's configuration. */
export interface FileTag {
  name: string;
  /** Finder label numbers: none, gray, green, purple, blue, yellow, red, orange. */
  color: number;
}
export interface FileInformation {
  path: string;
  identity: string;
  revision: string;
  tags: FileTag[];
  comment: string;
  locked: boolean;
  mode: number;
  owner: string;
  group: string;
  allocatedSize: number;
  package: boolean;
  readOnly: boolean;
  canEdit: boolean;
  metadataSupported: boolean;
  metadataReadable: boolean;
  systemTagNames: string[];
  alias: boolean;
}
export interface FileInformationPatch {
  tags?: FileTag[];
  comment?: string;
  locked?: boolean;
  mode?: number;
}
export const tagColors = [
  'None',
  'Gray',
  'Green',
  'Purple',
  'Blue',
  'Yellow',
  'Red',
  'Orange',
] as const;
/** The tags a folder view shows for one item before it says how many more there are. */
export const shownTagLimit = 3;

/**
 * A tag as Finder stores it: its name, then a line break and its color number when it has one
 * ("Field work", "Red\n6"). Nothing for text that names no tag.
 */
export function finderTag(stored: string): FileTag | undefined {
  const line = stored.lastIndexOf('\n');
  const suffix = line < 0 ? '' : stored.slice(line + 1);
  const colored = /^[0-7]$/.test(suffix);
  const name = colored ? stored.slice(0, line) : stored;
  if (!name.trim() || name.length > 512) return undefined;
  return { name, color: colored ? Number(suffix) : 0 };
}

/** An item's tags from the texts Finder stores, without repeats of a name, 64 at most. */
export function finderTags(stored: readonly string[]): FileTag[] {
  const tags: FileTag[] = [];
  const names = new Set<string>();
  for (const text of stored) {
    const tag = finderTag(text);
    if (!tag || names.has(tag.name) || tags.length >= 64) continue;
    names.add(tag.name);
    tags.push(tag);
  }
  return tags;
}

/** What an item's tag dots say when pointed at or read out: "Tags: Red, Field work". */
export function tagsLabel(tags: readonly FileTag[]): string {
  return `${tags.length === 1 ? tr('Tag') : tr('Tags')}: ${tags.map((tag) => tag.name).join(', ')}`;
}

/**
 * The seven tags Finder starts with, in the order its menu shows their colors. A color in Viewer's
 * menu adds or removes the tag of that name: a person who renamed one in Finder edits it with Tags
 * and Comments.
 */
export const colorTags: readonly FileTag[] = [
  { name: 'Red', color: 6 },
  { name: 'Orange', color: 7 },
  { name: 'Yellow', color: 5 },
  { name: 'Green', color: 2 },
  { name: 'Blue', color: 4 },
  { name: 'Purple', color: 3 },
  { name: 'Gray', color: 1 },
];
export const colorTagID = (tag: FileTag) => 'tag-' + tag.name.toLowerCase();

const sameTag = (name: string) => (tag: FileTag) => tag.name.normalize('NFC') === name;

/** Whether every one of these items carries the tag: a color then removes it, otherwise adds it. */
export function allTagged(items: readonly { tags?: readonly FileTag[] }[], tag: FileTag): boolean {
  const name = tag.name.normalize('NFC');
  return items.length > 0 && items.every((item) => !!item.tags?.some(sameTag(name)));
}

/**
 * An item's tags with the tag added last, or removed. The other tags keep their order, and a tag
 * the item already carries keeps its place and takes the color asked for.
 */
export function tagsWith(tags: readonly FileTag[], tag: FileTag, present: boolean): FileTag[] {
  const same = sameTag(tag.name.normalize('NFC'));
  if (!present) return tags.filter((item) => !same(item));
  if (!tags.some(same)) return [...tags, tag];
  return tags.map((item) => (same(item) ? { ...item, color: tag.color } : item));
}

export function informationChanges(
  before: FileInformation,
  next: FileInformationPatch,
): FileInformationPatch {
  const changes: FileInformationPatch = {};
  if (next.tags && JSON.stringify(before.tags) !== JSON.stringify(next.tags))
    changes.tags = next.tags;
  if (next.comment !== undefined && next.comment !== before.comment) changes.comment = next.comment;
  if (next.locked !== undefined && next.locked !== before.locked) changes.locked = next.locked;
  if (next.mode !== undefined && next.mode !== before.mode) changes.mode = next.mode;
  return changes;
}

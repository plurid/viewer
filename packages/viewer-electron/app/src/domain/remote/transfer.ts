import { currentLanguage, tr } from '@/domain/language/text';
import { z } from 'zod';
import { planePath } from '@/domain/schemas';
import { remoteLimits } from './limits';
import { hasRemoteLocationScheme, parseRemoteLocation } from './location';

const count = (value: number) => value.toLocaleString(currentLanguage());

/** Said to the person when more is selected than one operation with a server takes. */
export const tooManyItems = tr(
  'One operation with a server takes at most {count} items. Select fewer.',
  { count: count(remoteLimits.transferSources) },
);

/** The items one operation with a server names. More than it takes is refused in words. */
export const operationItems = <Item extends z.ZodType>(item: Item) =>
  z
    .array(z.unknown())
    .min(1)
    .refine((items) => items.length <= remoteLimits.transferSources, {
      message: tooManyItems,
      params: { userFacing: true },
    })
    .pipe(z.array(item));

/** What a copy or a move names: items on this Mac or on a server, and the folder they go to. */
const transfer = {
  sources: operationItems(planePath),
  destination: planePath,
};

/**
 * A copy or a move between this Mac and a server, between two servers, or between two folders of
 * one server. The sources are on one side, the folder they go to on the same or another one; at
 * least one of them is on a server, since a job of this Mac alone is an ordinary file operation.
 */
export const transferRequests = [
  z.object({ type: z.literal('copy'), ...transfer }).strict(),
  z.object({ type: z.literal('move'), ...transfer }).strict(),
] as const;

/** Where an item of a transfer is: `mac`, or the saved connection of its server. */
export function transferSide(place: string): string {
  return hasRemoteLocationScheme(place) ? parseRemoteLocation(place).connectionID : 'mac';
}

/** Why a transfer is refused before it starts, as a person reads it. */
export const transferRequestProblems = {
  local: 'Copy and move files on this Mac in their own folders: neither place is on a server.',
  sides: 'Choose items of one place at a time: they are on this Mac and on a server.',
};

/** Why an item is not copied or moved, as a person reads it. */
export const transferProblems = {
  other: 'It is neither a file, a link nor a folder.',
  serverName: (bytes: number) =>
    tr('Its name is longer than the server takes ({count} bytes).', { count: count(bytes) }),
  serverNameInside: (name: string) =>
    tr('It holds “{name}”, whose name is longer than the server takes.', { name }),
  serverPath: 'Its path on the server would be longer than the server allows.',
  macName: tr('Its name is longer than a disk of this Mac takes ({count} characters).', {
    count: count(remoteLimits.macNameUnits),
  }),
  macNameInside: (name: string) =>
    tr('It holds “{name}”, whose name is longer than a disk of this Mac takes.', { name }),
  macPath: tr('Its path on this Mac would be longer than macOS allows ({count} bytes).', {
    count: count(remoteLimits.macPathBytes),
  }),
  /** Two names inside a folder that one disk of this Mac would give one item. */
  sameName: (one: string, other: string) =>
    tr('It holds “{one}” and “{other}”, whose names this Mac’s disk does not tell apart.', {
      one,
      other,
    }),
  items: tr(
    'With what it holds it is more than {count} items, more than Viewer copies to or from a server at once.',
    { count: count(remoteLimits.copyFolderItems) },
  ),
  depth: tr('It holds folders more than {count} deep.', {
    count: count(remoteLimits.copyFolderDepth),
  }),
  otherInside: (name: string) =>
    tr('It holds “{name}”, which is neither a file, a link nor a folder.', { name }),
  linkBytes: 'It is a link whose place it points to is not text Viewer can read.',
  linkInside: (name: string) =>
    tr(
      'It holds the link “{name}”, which points to a place whose name is not text Viewer can read.',
      { name },
    ),
  into: 'A folder cannot go inside itself.',
  here: 'It is already in that folder.',
  readOnly: 'The disk there is read-only.',
  room: (needed: string, free: string) =>
    tr('It needs {needed} and the disk there has {free} free.', { needed, free }),
};

/** The sentence a person reads when an item is not copied or moved. */
export function transferRefusal(name: string, move: boolean, reason: string): string {
  return move
    ? tr('“{name}” was not moved. {reason}', { name, reason })
    : tr('“{name}” was not copied. {reason}', { name, reason });
}

/** What a person reads when the original changed while its copy was being made. */
export function transferChanged(name: string): string {
  return tr('“{name}” changed while it was copied, so its copy was not kept.', { name });
}

/**
 * How names compare on a disk of this Mac: never by their Unicode form (APFS and HFS+ give "é" in
 * either form one item), and by case too on a disk that does not tell case apart, as most do.
 */
export function macNameKey(name: string, caseInsensitive: boolean): string {
  const form = name.normalize('NFD');
  return caseInsensitive ? form.toLocaleLowerCase('en-US') : form;
}

/**
 * The first two names of one folder that a disk of this Mac would give a single item, among the
 * relative paths of a walk (names joined by `/`, each folder before what it holds).
 */
export function macNameClash(
  paths: readonly string[],
  caseInsensitive: boolean,
): [string, string] | undefined {
  const seen = new Map<string, string>();
  for (const relative of paths) {
    const slash = relative.lastIndexOf('/');
    const folder = slash < 0 ? '' : relative.slice(0, slash);
    const name = relative.slice(slash + 1);
    // the folder by its own key, so two spellings of a folder already clashed above
    const key = macNameKey(folder, caseInsensitive) + '/' + macNameKey(name, caseInsensitive);
    const other = seen.get(key);
    if (other !== undefined) return [other, relative];
    seen.set(key, relative);
  }
  return undefined;
}

/** What of an item of this Mac, or of the items in a folder, a server does not keep. */
export interface MacOnlyData {
  /** The items with any of it: the item itself, or items in the folder. */
  items: number;
  tags: boolean;
  forks: boolean;
}

/**
 * What a server does not keep of items of this Mac, said once their copies are there: Finder tags
 * and resource forks are attributes of a Mac disk, and SFTP carries neither.
 */
export function lostOnServer(name: string, lost: MacOnlyData, folder: boolean): string {
  if (!folder) {
    const what = [lost.tags ? 'Finder tags' : '', lost.forks ? 'a resource fork' : '']
      .filter(Boolean)
      .join(' and ');
    return tr(
      '“{name}” has {what}, which the server does not keep. Its copy there has its contents, permissions and date.',
      { name, what },
    );
  }
  const what = [lost.tags ? 'Finder tags' : '', lost.forks ? 'resource forks' : '']
    .filter(Boolean)
    .join(' or ');
  if (lost.items === 1) {
    return tr(
      '1 item in “{name}” has {what}, which the server does not keep. Its copy there has its contents, permissions and date.',
      { name, what },
    );
  }
  return tr(
    '{count} items in “{name}” have {what}, which the server does not keep. Their copies there have their contents, permissions and dates.',
    { count: count(lost.items), name, what },
  );
}

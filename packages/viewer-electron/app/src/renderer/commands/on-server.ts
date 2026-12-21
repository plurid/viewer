import type { CommandDefinition } from './registry';

/**
 * The commands of a folder that work on a server's folder as they are: they open and read, choose
 * what is selected and arrange the view. What changes something there has a command of its own.
 */
const alike: ReadonlySet<string> = new Set([
  'open-selection',
  'linked',
  'another-plane',
  'quick-preview',
  'info',
  'calculate-size',
  'select-all',
  'invert-selection',
  'back',
  'forward',
  'parent',
  'hidden',
  'refresh',
  'view-list',
  'view-grid',
  'view-columns',
  'view-gallery',
  'group.none',
  'group.kind',
  'group.modified',
  'sort.name',
  'sort.modified',
  'sort.created',
  'sort.size',
  'sort.kind',
  'sort.extension',
  'column.modified',
  'column.created',
  'column.kind',
  'column.extension',
  'column.size',
  'wrap-file-names',
  'reset-list-columns',
  'reset-folder-view',
]);

/** A folder's own commands, for a plane showing a server's folder. */
export const onServer = (definitions: readonly CommandDefinition[]): CommandDefinition[] =>
  definitions
    .filter((definition) => alike.has(definition.id))
    .map((definition) => ({ ...definition, servers: true }));

/**
 * The commands that change this Mac's files, and the one a server's folder has in place of each: a
 * key and a File menu item name the first, and an agent may ask for it by that name.
 */
const inPlace: Readonly<Record<string, string>> = {
  rename: 'server-rename',
  duplicate: 'server-duplicate',
  trash: 'server-trash',
  'new-folder': 'server-new-folder',
  search: 'server-search',
};

/** What a key or menu item the person chose runs on a plane showing a server's folder. */
export const serverCommandID = (id: string): string => inPlace[id] ?? id;

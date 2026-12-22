import { countedText, tr } from '@/domain/language/text';
import type { FileEntry } from '@/domain/contracts';
import type { WorkspaceOffer } from '@/domain/workspaces/offer';
import { fileFamily, formatBytes } from '@/domain/files/entries';
import { plural } from '@/domain/plural';
import { richSummary } from '@/domain/workspaces/catalog';
import { archive, copyName, oldInstaller } from './rules';
import { extractedFolderName, extractedFrom } from '@/domain/operations/extract';

/** The insights a folder can show, by the id a dismissal keeps. */
export type InsightID =
  | 'archives.extracted'
  | 'downloads.installers'
  | 'screenshots'
  | 'pdfs.large'
  | 'photos.heic'
  | 'names.copies'
  | 'workspace.open';
/** The workspace rows Change workspace… lists: a definition to open, an open workspace. */
export type WorkspaceCommand = `defined:${string}` | `workspace:${string}`;
/** The commands an insight's action runs, as the menus name them. */
export type InsightCommand =
  | 'trash'
  | 'optimize-files'
  | 'find-duplicates'
  | 'new-folder-with-selection'
  | 'convert-jpeg'
  | WorkspaceCommand;
/**
 * What an insight's action runs on: its files, the folder with nothing selected, or the window, as
 * Change workspace… does.
 */
export type InsightTarget = 'files' | 'folder' | 'window';

/**
 * Something in a folder that may need attention, with one action. The action runs the command a
 * person would pick from the menu, on exactly the files concerned; nothing applies by itself.
 */
export interface FolderInsight {
  /** Stable: a dismissed insight stays hidden in its folder by it. */
  id: InsightID;
  /** "3 installers older than a week" */
  title: string;
  detail?: string;
  command: InsightCommand;
  /** The action's label. */
  action: string;
  /** The files concerned, in the listing's order. */
  paths: string[];
  target: InsightTarget;
}

/** What insights read: the listing the folder already has, the time and the person's Home. */
export interface InsightInput {
  folder: string;
  entries: readonly FileEntry[];
  now: number;
  home: string;
  /** The ids dismissed in this folder. */
  dismissed?: readonly string[];
  /** How many to return, strongest first. */
  limit?: number;
}

interface InsightRule {
  id: InsightID;
  weight: number;
  command: InsightCommand;
  action: string;
  target: InsightTarget;
  /** The fewest files that make a card. */
  least: number;
  matches(entry: FileEntry, input: InsightInput): boolean;
  /** Checked once the pass has seen every folder: `folders` holds the subfolders by name. */
  confirm?(entry: FileEntry, folders: ReadonlyMap<string, FileEntry>): boolean;
  title(files: readonly FileEntry[]): string;
  detail?(files: readonly FileEntry[]): string;
}

export const insightLimit = 3;
const megabytes = 1_000_000;
const screenshot = /^(?:Screenshot|Screen Shot|Screen Recording|CleanShot)/i;
const extension = (entry: FileEntry) => entry.extension.toLowerCase();
const total = (files: readonly FileEntry[]) => files.reduce((sum, file) => sum + file.size, 0);
/** "1 PDF", "3 PDFs" */
/** "a.zip", "a.zip and b.zip", "a.zip, b.zip and 3 more" */
const names = (files: readonly FileEntry[]) => {
  const shown = files.slice(0, 2).map((file) => file.name);
  const more = files.length - shown.length;
  return more
    ? tr('{shown} and {more} more', { shown: shown.join(', '), more })
    : shown.join(tr(' and '));
};
const namesAndSize = (files: readonly FileEntry[]) =>
  `${names(files)} · ${formatBytes(total(files))}`;

const insightRules: readonly InsightRule[] = [
  {
    id: 'downloads.installers',
    weight: 90,
    command: 'trash',
    action: tr('Move to Trash'),
    target: 'files',
    least: 1,
    matches: oldInstaller,
    title: (files) =>
      countedText(
        files.length,
        '{count} installer older than a week',
        '{count} installers older than a week',
      ),
    detail: namesAndSize,
  },
  {
    id: 'archives.extracted',
    weight: 85,
    command: 'trash',
    action: tr('Move to Trash'),
    target: 'files',
    least: 1,
    matches: archive,
    confirm: (entry, folders) => {
      const folder = folders.get(extractedFolderName(entry.name));
      return !!folder && extractedFrom(entry, folder);
    },
    title: (files) =>
      countedText(
        files.length,
        '{count} archive already extracted',
        '{count} archives already extracted',
      ),
    detail: namesAndSize,
  },
  {
    id: 'pdfs.large',
    weight: 70,
    command: 'optimize-files',
    action: tr('Optimize'),
    target: 'files',
    least: 1,
    matches: (entry) => extension(entry) === 'pdf' && entry.size > 10 * megabytes,
    title: (files) =>
      countedText(files.length, '{count} PDF over 10 MB', '{count} PDFs over 10 MB'),
    detail: namesAndSize,
  },
  {
    id: 'names.copies',
    weight: 60,
    command: 'find-duplicates',
    action: tr('Find duplicates'),
    target: 'folder',
    least: 2,
    matches: copyName,
    title: (files) =>
      countedText(files.length, '{count} file named as copies', '{count} files named as copies'),
    detail: names,
  },
  {
    id: 'screenshots',
    weight: 50,
    command: 'new-folder-with-selection',
    action: tr('Put in a folder'),
    target: 'files',
    least: 5,
    matches: (entry) =>
      screenshot.test(entry.name) && ['image', 'video'].includes(fileFamily(entry)),
    title: (files) => plural(files.length, 'screenshot'),
    detail: (files) => formatBytes(total(files)),
  },
  {
    id: 'photos.heic',
    weight: 40,
    command: 'convert-jpeg',
    action: tr('Convert copies to JPEG'),
    target: 'files',
    least: 3,
    matches: (entry) => ['heic', 'heif'].includes(extension(entry)),
    title: (files) => plural(files.length, 'HEIC photo'),
    detail: () => tr('HEIC opens in fewer apps'),
  },
];

/**
 * A folder's insights, strongest first: pure and quick, from one pass over the listing it already
 * has. Hidden items take no part, and a dismissed insight is left out.
 */
export function folderInsights(input: InsightInput): FolderInsight[] {
  const dismissed = new Set(input.dismissed);
  const rules = insightRules
    .filter((rule) => !dismissed.has(rule.id))
    .sort((a, b) => b.weight - a.weight);
  if (!rules.length) return [];
  const found = rules.map(() => [] as FileEntry[]);
  const folders = new Map<string, FileEntry>();
  for (const entry of input.entries) {
    if (entry.hidden) continue;
    if (entry.directory) folders.set(entry.name, entry);
    if (entry.kind !== 'file') continue;
    rules.forEach((rule, index) => {
      if (rule.matches(entry, input)) found[index]!.push(entry);
    });
  }
  return rules
    .flatMap((rule, index): FolderInsight[] => {
      const files = rule.confirm
        ? found[index]!.filter((entry) => rule.confirm!(entry, folders))
        : found[index]!;
      if (files.length < rule.least) return [];
      return [
        {
          id: rule.id,
          title: rule.title(files),
          ...(rule.detail ? { detail: rule.detail(files) } : {}),
          command: rule.command,
          action: rule.action,
          paths: files.map((file) => file.path),
          target: rule.target,
        },
      ];
    })
    .slice(0, input.limit ?? insightLimit);
}

/**
 * The workspace offer as an insight card: dismissed by its root, wherever it shows. Its root is its
 * detail, shown as a path label.
 */
export interface WorkspaceInsight extends FolderInsight {
  id: 'workspace.open';
  command: WorkspaceCommand;
  target: 'window';
  /** The root the offer belongs to, which a dismissal keeps. */
  root: string;
  /** Why the palette's Suggested section lists it: "Remembers 5 planes". */
  reason: string;
  /** The action's accessible name, with the workspace it opens: "Open Workspace “acme-site”". */
  actionName: string;
}
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * The card for a workspace offer (domain/workspaces/offer.ts): the workspace's name and what opening
 * it adds, its root as detail, and one action, the row Change workspace… lists for it.
 */
export function workspaceInsight(offer: WorkspaceOffer): WorkspaceInsight {
  const { name, root } = offer.definition;
  const card = {
    id: 'workspace.open' as const,
    target: 'window' as const,
    command: offer.command,
    paths: [root],
    root,
  };
  if (offer.reason === 'open-elsewhere') {
    const holder = offer.workspace.name;
    return {
      ...card,
      title:
        holder === name
          ? tr('“{name}” is already open', { name })
          : tr('“{name}” is open in “{holder}”', { name, holder }),
      reason: holder === name ? tr('Already open') : tr('Has “{name}” open', { name }),
      action: tr('Switch'),
      actionName: tr('Switch to “{holder}”', { holder }),
    };
  }
  const adds =
    offer.reason === 'remembered'
      ? tr('remembers {planes}', {
          planes: plural(offer.definition.remembered!.planes, 'plane'),
        })
      : richSummary(offer.definition);
  return {
    ...card,
    title: tr('“{name}” {adds}', { name, adds }),
    reason: sentence(adds),
    action: offer.resume
      ? tr('Resume {planes}', { planes: plural(offer.definition.remembered!.planes, 'plane') })
      : tr('Open Workspace'),
    actionName: offer.resume
      ? tr('Resume {name} with {planes}', {
          name,
          planes: plural(offer.definition.remembered!.planes, 'plane'),
        })
      : tr('Open Workspace “{name}”', { name }),
  };
}

/** A folder's dismissed insight, latest folder last: two hundred folders, twenty ids each. */
export function rememberDismissal(
  dismissed: Readonly<Record<string, readonly string[]>> | undefined,
  folder: string,
  id: string,
): Record<string, string[]> {
  const { [folder]: earlier = [], ...others } = dismissed ?? {};
  const kept = Object.entries(others).slice(-199);
  return {
    ...Object.fromEntries(kept.map(([path, ids]) => [path, [...ids]])),
    [folder]: [...earlier.filter((item) => item !== id), id].slice(-20),
  };
}

/**
 * Dismissals without the workspace offer's: those name definition roots, found ones included,
 * which agents never see. Folders left with no dismissal are left out.
 */
export function withoutWorkspaceDismissals(
  dismissed: Readonly<Record<string, readonly string[]>> | undefined,
): Record<string, string[]> | undefined {
  if (!dismissed) return dismissed;
  return Object.fromEntries(
    Object.entries(dismissed).flatMap(([folder, ids]) => {
      const kept = ids.filter((id) => id !== 'workspace.open');
      return kept.length ? [[folder, kept]] : [];
    }),
  );
}

/**
 * Whether a configuration change, by its key path, names a root that holds a workspace offer
 * dismissal. Viewer keeps those in a private file and drops them from configuration it reads; one
 * typed into config.jsonc by hand is there until then, and an agent's change preview must not
 * name it.
 */
export function namesWorkspaceDismissal(
  key: string,
  dismissed: Readonly<Record<string, readonly string[]>> | undefined,
): boolean {
  const prefix = 'ui.insightsDismissed.';
  if (!key.startsWith(prefix)) return false;
  const rest = key.slice(prefix.length);
  return Object.entries(dismissed ?? {}).some(
    ([root, ids]) =>
      ids.includes('workspace.open') && (rest === root || rest.startsWith(root + '.')),
  );
}

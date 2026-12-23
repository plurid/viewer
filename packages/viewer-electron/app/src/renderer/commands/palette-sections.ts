import { tr } from '@/domain/language/text';
import { categories } from '@/domain/preferences/catalog';
import type { DiscoverableCommand } from './registry';
import {
  commandScore,
  isPreviewCommand,
  normalize,
  rankCommands,
  sharedAliases,
  type ResolvedCommand,
  type SettingWords,
} from './registry';
import type { Suggestion } from './suggestions';
import type { WorkspaceChoice } from '@/domain/workspaces/definitions/query';
import type { WorkspaceDefinition } from '@/domain/workspaces/definitions/schema';
import { anchoredDefinitionMatch } from '@/domain/workspaces/definitions/query';
import { plural } from '@/domain/plural';
import { scoreLabel } from '@/domain/search/name-score';

/**
 * Settings apart in the palette. Every setting is a command (window-commands/
 * settings.ts), a few hundred of them, whose labels start alike ("Turn off: …", "Hide …"), so loose
 * matching listed them for nearly anything typed. The palette lists them in a Settings section after
 * the commands, found only by the words of their names and a few at a time; `,` (as ⌘, opens
 * Settings) searches the settings alone. A setting with choices is one row with its value until its
 * name and a colon, or one of its values, is typed.
 */
export interface PaletteView {
  rows: ResolvedCommand[];
  note?: string;
  /** Section headings, by the id of the row each comes before. */
  headings: ReadonlyMap<string, string>;
}

export const moreWorkspacesID = 'palette:more-workspaces';
/** With nothing typed, the most never-opened found workspaces that fill a short Defined list. */
const foundFill = 3;

/**
 * Change workspace…: open workspaces, then definitions. With nothing typed, eight recently opened
 * definitions; while fewer show, up to three found workspaces never opened fill the list, in the
 * catalog's order, which ranks them by use.
 */
export function workspaceRows(
  commands: readonly ResolvedCommand[],
  choices: readonly WorkspaceChoice[],
  query: string,
  total: number,
  catalog: readonly WorkspaceDefinition[] = [],
): PaletteView {
  const byID = new Map(commands.map((command) => [command.id, command]));
  const searching = !!query.trim();
  const matching = choices.filter(
    (choice) => byID.has(choice.id) && (choice.kind === 'open' || searching || choice.recent > 0),
  );
  let remaining = searching ? 50 : 8;
  const selected = matching.filter((choice) => choice.kind === 'open' || remaining-- > 0);
  if (!searching && remaining > 0) {
    const order = new Map(catalog.map((definition, index) => [definition.key, index]));
    const rank = (choice: WorkspaceChoice) => order.get(choice.key) ?? catalog.length;
    selected.push(
      ...choices
        .filter(
          (choice) =>
            choice.kind === 'defined' &&
            choice.definition.source === 'found' &&
            choice.recent === 0 &&
            byID.has(choice.id),
        )
        .sort((a, b) => rank(a) - rank(b))
        .slice(0, Math.min(foundFill, remaining)),
    );
  }
  const rows = selected.flatMap((choice) => {
    const row = byID.get(choice.id)!;
    const related = row.relatedID && byID.get(row.relatedID);
    return related ? [row, related] : [row];
  });
  const firstDefined = rows.find((row) => row.id.startsWith('defined:'));
  const headings = new Map<string, string>();
  if (searching) {
    if (rows[0]) headings.set(rows[0].id, 'Workspaces');
  } else {
    if (rows[0]?.id.startsWith('workspace:')) headings.set(rows[0].id, 'Open');
    if (firstDefined) headings.set(firstDefined.id, 'Defined');
  }
  return {
    rows,
    headings,
    note: searching
      ? matching.length > selected.length
        ? tr('{value} more · keep typing', { value: matching.length - selected.length })
        : undefined
      : total
        ? tr('{count} · type to search', { count: plural(total, 'defined workspace') })
        : undefined,
  };
}

export function paletteRows(
  commands: readonly ResolvedCommand[],
  query: string,
  recent: readonly string[],
  choices?: readonly WorkspaceChoice[],
): PaletteView {
  const workspaceRow = (command: ResolvedCommand) =>
    command.id.startsWith('defined:') || command.id.startsWith('workspace:');
  const definitionSearch = query.trim().length >= 2;
  const ordinary = commands.filter(
    (command) =>
      !command.relatedOnly &&
      !command.id.startsWith('defined:') &&
      // Recent Files… lists them; here a name has to be typed
      (!!query.trim() || !command.id.startsWith(recentFilePrefix)) &&
      (choices === undefined || !definitionSearch || !workspaceRow(command)),
  );
  const view = basePaletteRows(ordinary, query, recent);
  if (!definitionSearch || !choices?.length) {
    const byID = new Map(commands.map((command) => [command.id, command]));
    return {
      ...view,
      rows: view.rows.flatMap((row) => {
        const related = row.relatedID && byID.get(row.relatedID);
        return related ? [row, related] : [row];
      }),
    };
  }
  const byID = new Map(commands.map((command) => [command.id, command]));
  // the loose search Change workspace… shows; ⌘K lists only rows the typing names by word starts
  const loose = choices.filter((choice) => byID.has(choice.id));
  const matching = loose.filter(
    (choice) => choice.kind === 'open' || anchoredDefinitionMatch(choice.definition, query),
  );
  const hasCommands = view.rows.some((row) => !row.setting && row.id !== moreSettingsID);
  const limit = hasCommands ? 4 : 8;
  const selected = matching.filter((choice, index) => index < limit || choice.kind === 'open');
  const rows = selected.flatMap((choice) => {
    const row = byID.get(choice.id)!;
    const related = row.relatedID && byID.get(row.relatedID);
    return related ? [row, related] : [row];
  });
  // a typo such as "veiwer" names no word start: when nothing else matches either, the loose
  // search is still one row away; beside matching commands, scattered letters stay unlisted
  const offerLoose =
    loose.length > selected.length &&
    (rows.length > 0 || !hasCommands) &&
    // separators alone name nothing, loosely or not
    /[\p{L}\p{N}]/u.test(query);
  if (!rows.length && !offerLoose) return view;
  const context = rows[0]?.context ?? byID.get(loose[0]!.id)!.context;
  const more: ResolvedCommand[] = offerLoose
    ? [
        {
          id: moreWorkspacesID,
          label: tr('All {count}', { count: plural(loose.length, 'Matching Workspace') }),
          group: 'Workspaces',
          icon: 'dock',
          aliases: [],
          primary: false,
          source: '',
          context,
        },
      ]
    : [];
  const headings = new Map(view.headings);
  headings.set((rows[0] ?? more[0]!).id, 'Workspaces');
  return { rows: [...view.rows, ...rows, ...more], headings };
}

/** History follows commands, with the same four/eight budget as matching settings. */
export function withFrequentFolders(
  view: PaletteView,
  folders: readonly ResolvedCommand[],
  identity: (path: string) => string = (path) => path,
): PaletteView {
  const places = new Set(
    view.rows
      .filter((row) => row.group === 'Places' || row.group === 'Open planes')
      .map((row) => row.detail && identity(row.detail)),
  );
  const shown = folders
    .filter((folder) => !(folder.detail && places.has(identity(folder.detail))))
    .slice(0, view.rows.length ? 4 : 8);
  const headings = new Map(view.headings);
  if (shown[0]) headings.set(shown[0].id, 'Frequent folders');
  return { rows: [...view.rows, ...shown], headings };
}

/** An explicitly named action wins over interpreting its remaining words as an argument. */
export function paletteSuggestions(
  commands: readonly ResolvedCommand[],
  suggestions: readonly ResolvedCommand[],
  query: string,
): ResolvedCommand[] {
  const named = (label: string) => normalize(label.replace(/[.…]+$/u, '').trim());
  const needle = named(query);
  if (!needle) return [...suggestions, ...commands];
  const exact = commands.filter((command) => named(command.label) === needle);
  const ids = new Set(exact.map((command) => command.id));
  return [...exact, ...suggestions, ...commands.filter((command) => !ids.has(command.id))];
}
/**
 * With nothing typed, the actions that fit the selection follow Recent under their own heading,
 * each with its reason; they leave their usual place, so no row shows twice.
 */
export function withSuggested(
  view: PaletteView,
  suggested: readonly Suggestion[],
  recent: readonly string[],
): PaletteView {
  const leading = view.rows.findIndex((row) => !recent.includes(row.id));
  const recentRows = leading < 0 ? view.rows : view.rows.slice(0, leading);
  const shown = new Set(recentRows.map((row) => row.id));
  const rows = suggested
    .filter((item) => !shown.has(item.command.id))
    .map((item) => ({ ...item.command, detail: item.reason, detailPath: undefined }));
  if (!rows.length) return view;
  const moved = new Set(rows.map((row) => row.id));
  const headings = new Map(view.headings);
  headings.set(rows[0]!.id, 'Suggested');
  return {
    rows: [
      ...recentRows,
      ...rows,
      ...view.rows.slice(recentRows.length).filter((row) => !moved.has(row.id)),
    ],
    headings,
  };
}
/** The most of a preview's own commands listed before anything is typed. */
const previewLimit = 6;
/**
 * With nothing typed, what the preview in view can do comes first, under its own heading: a
 * picture turns, a document turns its page. These rows leave their usual place, Recent's included.
 */
export function withPreview(
  view: PaletteView,
  commands: readonly ResolvedCommand[],
  recent: readonly string[],
): PaletteView {
  const own = commands.filter(isPreviewCommand);
  const rows = [
    ...own.filter((command) => command.primary),
    ...own.filter((command) => !command.primary),
  ].slice(0, previewLimit);
  if (!rows.length) return view;
  const moved = new Set(rows.map((row) => row.id));
  const rest = view.rows.filter((row) => !moved.has(row.id));
  const headings = new Map([...view.headings].filter(([id]) => !moved.has(id)));
  headings.set(rows[0]!.id, 'This preview');
  // Recent names itself
  if (rest[0] && !headings.has(rest[0].id) && !recent.includes(rest[0].id))
    headings.set(rest[0].id, 'Commands');
  return { rows: [...rows, ...rest], headings };
}
/** A remembered file's command: listed under Recent Files…, and in the palette once typed. */
export const recentFilePrefix = 'recent-file:';
/** The row that searches every matching setting. */
export const moreSettingsID = 'palette:more-settings';
/** A setting's choices folded into one row: choosing it lists them. */
export const choicesPrefix = 'palette:choices:';
/** Words of a setting's label that say what its command does, not what it is. */
const verbs = new Set(['turn', 'on', 'off', 'show', 'hide', 'change', 'this', 'workspace']);
const words = (text: string) =>
  normalize(text.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2'))
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
/** How far a match by English words stays behind every match in the person's own language. */
const englishBehind = 300;
/**
 * How well a setting matches: each word typed starts a word of its name, choice, label or
 * category. In the palette (`anchored`) one of them must be of its name or choice and not a verb,
 * so "turn" or "space" alone list nothing; its path matches a query with a dot.
 */
function settingScore(command: ResolvedCommand, needle: string, anchored: boolean): number {
  const { setting } = command;
  if (!setting || !needle) return 0;
  const path = command.id.replace(/^setting\./, '').toLowerCase();
  if (needle.includes('.')) return path.startsWith(needle) ? 1000 : path.includes(needle) ? 850 : 0;
  const own = { ...setting, category: command.detail };
  const score = wordsScore(own, command.label, needle, anchored);
  if (score || !setting.english) return score;
  // English words find it in every language, after what the person's own words find
  const english = wordsScore(setting.english, command.english ?? '', needle, anchored);
  return english && english - englishBehind;
}
function wordsScore(
  setting: SettingWords,
  shownLabel: string,
  needle: string,
  anchored: boolean,
): number {
  const named = [...words(setting.name), ...words(setting.choice ?? '')];
  const others = [...words(shownLabel), ...words(setting.category ?? '')];
  let anchor = !anchored;
  for (const term of words(needle)) {
    if (named.some((word) => !verbs.has(word) && word.startsWith(term))) anchor = true;
    else if (![...named, ...others].some((word) => word.startsWith(term))) return 0;
  }
  if (!anchor) return 0;
  const label = normalize(shownLabel);
  return label.startsWith(needle) ? 1000 : normalize(setting.name).startsWith(needle) ? 950 : 900;
}
interface Scored {
  command: ResolvedCommand;
  index: number;
  score: number;
}
const choiceKey = (command: ResolvedCommand) =>
  command.setting?.choice === undefined
    ? undefined
    : command.id.includes('=')
      ? command.id.split('=')[0]
      : command.setting.name;
/**
 * A setting's choices as one row with its current value, unless the query names the setting and a
 * colon ("Appearance:") or one of its choices ("appearance light"): those rows then.
 */
function foldChoices(items: readonly Scored[], needle: string): Scored[] {
  const terms = words(needle);
  const groups = new Map<string, Scored[]>();
  for (const item of items) {
    const key = choiceKey(item.command);
    if (key) groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const folded: Scored[] = [];
  for (const item of items) {
    const key = choiceKey(item.command);
    if (!key) {
      folded.push(item);
      continue;
    }
    const group = groups.get(key)!;
    if (group[0] !== item) continue;
    const picked = group.filter(
      ({ command, score }) =>
        score > 0 &&
        ((needle.includes(':') && normalize(command.label).startsWith(needle)) ||
          words(`${command.setting!.choice!} ${command.setting!.english?.choice ?? ''}`).some(
            (word) => terms.some((term) => word.startsWith(term)),
          )),
    );
    if (picked.length) {
      folded.push(...picked);
      continue;
    }
    const current = group.find(({ command }) => command.setting!.current) ?? item;
    const { name } = current.command.setting!;
    folded.push({
      index: item.index,
      score: Math.max(...group.map((member) => member.score)),
      command: {
        ...current.command,
        id: choicesPrefix + key,
        label: name,
        icon: 'settings',
        setting: {
          name,
          value: current.command.setting!.current ? current.command.setting!.choice : tr('Custom'),
        },
      },
    });
  }
  return folded;
}
function ranked(commands: readonly ResolvedCommand[], needle: string, anchored: boolean) {
  const items = foldChoices(
    commands.map((command, index) => ({
      command,
      index,
      score: settingScore(command, needle, anchored),
    })),
    needle,
  ).filter((item) => item.score > 0);
  // a setting's name and a colon is that setting's choices alone
  const named = needle.includes(':')
    ? items.filter((item) => normalize(item.command.label).startsWith(needle))
    : [];
  return (named.length ? named : items).sort((a, b) => b.score - a.score || a.index - b.index);
}
/**
 * The palette's rows: with no query the recent and primary commands, as before; with one, the
 * commands that match, and the settings whose names do: four after commands, eight alone, first
 * when one is the better match, the rest a row away. A workspace's own setting is listed when
 * "workspace" or "this" is typed.
 */
function basePaletteRows(
  commands: readonly ResolvedCommand[],
  query: string,
  recent: readonly string[],
): PaletteView {
  const needle = normalize(query.trim());
  if (!needle)
    return { rows: rankCommands(commands, query, recent, 'palette'), headings: new Map() };
  const workspace = words(needle).some((term) => term === 'this' || term === 'workspace');
  const settings =
    needle.length < 2
      ? []
      : ranked(
          commands.filter(
            (command) => command.setting && (workspace || !command.setting.workspace),
          ),
          needle,
          true,
        );
  const bestSetting = settings[0]?.score ?? 0;
  const named = commands.filter((command) => !command.setting);
  const plain = rankCommands(named, query, recent, 'palette', bestSetting);
  const limit = plain.length ? 4 : 8;
  const shown = settings.slice(0, limit).map((item) => sayingCategoryOnce(item.command));
  if (!shown.length) return { rows: plain, headings: new Map() };
  const more: ResolvedCommand[] =
    settings.length > limit
      ? [
          {
            id: moreSettingsID,
            label: tr('All {count}', { count: plural(settings.length, 'Matching Setting') }),
            group: 'Settings',
            icon: 'settings',
            aliases: [],
            primary: false,
            source: '',
            context: shown[0]!.context,
          },
        ]
      : [];
  const bestCommand = plain[0] ? commandScore(plain[0], needle, sharedAliases(named)) : 0;
  const first = bestSetting > bestCommand;
  const headings = new Map([[shown[0]!.id, 'Settings']]);
  if (first && plain[0]) headings.set(plain[0].id, 'Commands');
  return {
    rows: first ? [...shown, ...more, ...plain] : [...plain, ...shown, ...more],
    headings,
  };
}
/** The most unavailable commands the palette shows under the ones it can run. */
const unavailableLimit = 3;
/**
 * The commands not available here that what is typed names, with why, for the palette to show
 * greyed out: each word typed starts a word of the label or of one alias, as "laser" names "Check
 * laser job…". Only a command whose definition says why is shown, never a setting or a row the
 * palette already lists, and those named by label come first.
 */
export function unavailableRows(
  commands: readonly DiscoverableCommand[],
  query: string,
  shown: readonly ResolvedCommand[],
): DiscoverableCommand[] {
  const typed = words(query);
  // a letter or two names nearly everything
  if (typed.join('').length < 3) return [];
  const listed = new Set(shown.map((row) => row.id));
  const names = (text: string) => {
    const own = words(text);
    return typed.every((word) => own.some((part) => part.startsWith(word)));
  };
  const candidates = commands.filter(
    (command) =>
      !command.available &&
      !!command.reason &&
      !command.setting &&
      !command.id.startsWith('defined:') &&
      !listed.has(command.id),
  );
  const byLabel = candidates.filter((command) => names(command.label));
  const byAlias = candidates.filter(
    (command) => !byLabel.includes(command) && command.aliases.some(names),
  );
  return [...byLabel, ...byAlias].slice(0, unavailableLimit);
}
/** A setting's category under its name, unless the name starts with it: "Previews › Text size". */
const sayingCategoryOnce = (row: ResolvedCommand): ResolvedCommand =>
  row.detail && row.setting?.name.startsWith(row.detail + ' › ')
    ? { ...row, detail: undefined }
    : row;
/** An on/off setting by its name beside its switch: "Sort folders first", not "Turn off: …". */
const byName = (row: ResolvedCommand): ResolvedCommand =>
  typeof row.setting?.value === 'boolean'
    ? { ...row, label: (row.setting.workspace ? tr('This workspace › ') : '') + row.setting.name }
    : row;
/** The recent files alone, the latest first; typing narrows them by name, then by folder. */
export function recentFileRows(commands: readonly ResolvedCommand[], query: string): PaletteView {
  const files = commands.filter((command) => command.id.startsWith(recentFilePrefix));
  const needle = normalize(query.trim());
  if (!needle) return { rows: files, headings: new Map() };
  const rows = files
    .map((command, index) => ({
      command,
      index,
      score:
        scoreLabel(normalize(command.label), needle) ||
        (normalize(command.detail ?? '').includes(needle) ? 1 : 0),
    }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((item) => item.command);
  return { rows, headings: new Map() };
}
/**
 * The settings search: every setting under its category heading (the rows then without it), or
 * those whose words match, each with its category; on/off settings by their names.
 */
export function settingRows(commands: readonly ResolvedCommand[], query: string): PaletteView {
  const settings = commands.filter((command) => command.setting);
  const needle = normalize(query.trim());
  if (needle)
    return {
      rows: ranked(settings, needle, false).map((item) => sayingCategoryOnce(byName(item.command))),
      headings: new Map(),
    };
  const order = (command: ResolvedCommand) => {
    const index = categories.indexOf(command.detail ?? '');
    return index < 0 ? categories.length : index;
  };
  const rows = foldChoices(
    settings.map((command, index) => ({ command, index, score: 0 })),
    '',
  )
    .sort((a, b) => order(a.command) - order(b.command) || a.index - b.index)
    .map((item) => item.command);
  const headings = new Map<string, string>();
  rows.forEach((row, index) => {
    if (row.detail && row.detail !== rows[index - 1]?.detail) headings.set(row.id, row.detail);
  });
  return { rows: rows.map((row) => ({ ...byName(row), detail: undefined })), headings };
}

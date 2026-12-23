import { shortcutLabel } from '@/domain/preferences/shortcuts';
import type { FileEntry, FolderPane, OperationJob, SidebarSection } from '@/domain/contracts';
import type { ClipboardContent } from '@/domain/files/clipboard';
import type { IconName } from '@/renderer/ui/Icon';
import { inEnglish, isEnglish, tr } from '@/domain/language/text';
import { normalize, scoreLabel } from '@/domain/search/name-score';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { withAgentDispatch } from '@/renderer/app/agent-dispatch';
export { normalize } from '@/domain/search/name-score';

/** The source of Quick Preview's own commands. It stands over every plane, so its commands are
 * listed only for a request made from it (`CommandRequest.quick`). */
export const quickPreviewSource = 'quick-preview';
/** The source of the commands of a preview inside a folder's plane: its Columns or Gallery one. */
export const shownPreviewSource = (paneID: string) => `shown:${paneID}`;
/** Whether a command is a preview's own, for the file it shows. */
export const isPreviewCommand = (command: Pick<ResolvedCommand, 'id'>) =>
  command.id.startsWith('preview.');

export type CommandScope = 'window' | 'folder' | 'files' | 'preview' | 'sidebar' | 'workspace';
export type CommandInvocation = 'person' | 'custom-action';
export interface CommandContext {
  invocation?: CommandInvocation;
  modelRequest?: boolean;
  /** Desktop-issued dispatch ID echoed only for IPC calls started by an agent command. */
  agentDispatchID?: string;
  /** Wall-clock deadline after which an agent command must stop starting further steps. */
  agentDispatchDeadline?: number;
  scope: CommandScope;
  workspaceID: string;
  rootID?: string;
  paneID?: string;
  selection: readonly FileEntry[];
  /** The file a preview plane shows: its own context's, never another plane's. File tools act on
   * it when nothing is selected (target.ts `toolFiles`). */
  subject?: FileEntry;
  folder?: FolderPane;
  searchOpen?: boolean;
  directory?: string;
  resourceID?: string;
  path?: string;
  clipboard: ClipboardContent | null;
  jobs: readonly OperationJob[];
  sidebar?: { section: SidebarSection; path?: string; name?: string };
  /** The saved server of a row in the sidebar's Servers group: its ID. */
  server?: string;
  /** A lens group heading's menu: the group, or null for Unsorted. */
  lensGroup?: { id: string | null; label: string };
}
export interface CommandDefinition {
  badge?: string;
  id: string;
  /** Dynamic metadata may rely on when(). Discovery uses an ID label outside that context. */
  /** The English name, for a label that is put together already translated. */
  english?: string;
  label: string | ((context: CommandContext) => string);
  group: string;
  paletteFolder?: readonly string[];
  icon?: IconName;
  aliases?: readonly string[];
  shortcut?: string;
  detail?: string | ((context: CommandContext) => string);
  detailPath?: string;
  primary?: boolean | ((context: CommandContext) => boolean);
  remember?: boolean;
  relatedID?: string;
  relatedOnly?: boolean;
  /**
   * A Finder tag color, 1 to 7: a context menu shows the command as that color in one row above
   * its list, not as a row of its own, marked when `on` says the selection already has it.
   * Searching the menu and the palette list it by its label.
   */
  swatch?: { color: number; on(context: CommandContext): boolean };
  /** Custom actions cannot enter a flow reserved for a direct choice by the person. */
  humanOnly?: boolean;
  /** A setting's command: the palette lists it apart, by the setting's name, with its
   * value (on or off, or the current value) and whether it is a workspace's own. */
  setting?: CommandSetting;
  /** How a spoken request's plan says and runs it (command-line/spoken.ts). */
  spoken?: SpokenDefinition;
  /**
   * Works on a server location too. Every other command reads or changes files on this Mac, so
   * a plane showing a server folder never offers it (`contextFor`).
   */
  servers?: boolean;
  when(context: CommandContext): boolean;
  unavailable?: string | ((context: CommandContext) => string);
  run(context: CommandContext): void | Promise<void>;
}
/** A command in a spoken plan, beyond its label: "Check Job 1042, then prepare its cut sheets". */
export interface SpokenDefinition {
  /** What the plan says it does here: "check Job 1042". */
  phrase(context: CommandContext): string;
  /** What the plan says after a step it follows: "prepare its cut sheets". */
  follows?: string;
  /** What it acts on here, as a request names it: "Job 1042". A request naming another hears so. */
  subject?(context: CommandContext): string | undefined;
  /** Commands whose run makes it available: a plan may name it after one of them. */
  after?: readonly string[];
  /** Runs it for the plan, resolving once its work is done with what it did in words: a check,
   * once graded. Without it the plan runs `run`. */
  run?(
    context: CommandContext,
    progress: (text: string) => void,
    signal: AbortSignal,
  ): Promise<string | void>;
}
/** A setting's words, to find it by. */
export interface SettingWords {
  name: string;
  choice?: string;
  category?: string;
}
export interface CommandSetting {
  name: string;
  /** Its words in English, where Viewer speaks another language: they find it too. */
  english?: SettingWords;
  value?: boolean | string;
  workspace?: boolean;
  /** One of a setting's choices: its label, and whether it is the current one. */
  choice?: string;
  current?: boolean;
}
export interface CommandSource {
  context(): CommandContext;
  definitions(): readonly CommandDefinition[];
  valid?(invocation: CommandContext, live: CommandContext): boolean;
}
export interface CommandRequest {
  paneID?: string;
  scope?: CommandScope;
  context?: Partial<CommandContext>;
  sources?: readonly string[];
  global?: boolean;
  /** Asked from Quick Preview: its own commands, and those of no preview behind it. */
  quick?: boolean;
  ids?: readonly string[];
  /** False for a command the person did not choose, such as an agent's: it stays out of Recent
   * commands, where it ranked first in the palette. */
  remember?: boolean;
}
export interface ResolvedCommand {
  muted?: boolean;
  badge?: string;
  id: string;
  label: string;
  /** The English label where `label` is translated: typed lines and agents keep to it. */
  english?: string;
  group: string;
  paletteFolder?: readonly string[];
  icon?: IconName;
  shortcut?: string;
  aliases: readonly string[];
  detail?: string;
  detailPath?: string;
  relatedID?: string;
  relatedOnly?: boolean;
  swatch?: { color: number; on: boolean };
  primary: boolean;
  setting?: CommandSetting;
  spoken?: SpokenDefinition;
  source: string;
  context: CommandContext;
}
export interface DiscoverableCommand extends ResolvedCommand {
  available: boolean;
  unavailable?: string;
  /** Why it is unavailable here, when its definition says: the palette shows it, greyed out. */
  reason?: string;
}

function commandLabel(
  definition: CommandDefinition,
  context: CommandContext,
  available: boolean,
): string {
  if (typeof definition.label === 'string') return tr(definition.label);
  // a label that asks nothing of the context has its words anywhere
  if (available || definition.label.length === 0) return definition.label(context);
  return shortcutLabel(definition.id);
}

/** The name a typed line, a spoken plan or an agent knows a command by, in every language. */
export const commandName = (command: Pick<ResolvedCommand, 'label' | 'english'>): string =>
  command.english ?? command.label;

/** One action path for menus, shortcuts, toolbars and preview extensions. */
const serverPath = (path: string | undefined): boolean => !!path && hasRemoteLocationScheme(path);

/** Whether a context names a folder or an item on a server. */
export function namesServer(context: CommandContext): boolean {
  return (
    serverPath(context.directory) ||
    serverPath(context.path) ||
    serverPath(context.folder?.path) ||
    serverPath(context.subject?.path) ||
    serverPath(context.sidebar?.path) ||
    !!context.server ||
    context.selection.some((entry) => serverPath(entry.path))
  );
}

/**
 * The context a command gets, if it is offered at all. On a server location a plane's own commands
 * are those that say they work there; a command of the window is still offered, without the
 * location it could not use.
 */
export function contextFor(
  sourceID: string,
  definition: CommandDefinition,
  context: CommandContext,
): CommandContext | undefined {
  if (definition.servers || !namesServer(context)) {
    return context;
  }
  if (sourceID !== 'window') {
    return undefined;
  }
  return {
    ...context,
    selection: [],
    subject: undefined,
    folder: undefined,
    directory: undefined,
    path: undefined,
    resourceID: undefined,
    sidebar: serverPath(context.sidebar?.path) ? undefined : context.sidebar,
    server: undefined,
  };
}

export class CommandRegistry {
  private sources = new Map<string, CommandSource>();
  private listeners = new Set<() => void>();
  private revision = 0;
  private revisions = new Map<string, number>();
  private definitions = new Map<
    string,
    { revision: number; items: readonly CommandDefinition[] }
  >();
  private catalog(id: string, source: CommandSource) {
    const revision = this.revisions.get(id) || 0;
    const cached = this.definitions.get(id);
    if (cached?.revision === revision) return cached.items;
    const items = source.definitions();
    this.definitions.set(id, { revision, items });
    return items;
  }
  constructor(
    private chosen: (id: string, context: CommandContext) => void = () => {},
    private shortcut: (id: string) => string | undefined = () => undefined,
  ) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.revision;
  scopedSnapshot = (paneID: string) =>
    (this.revisions.get('window') || 0) +
    (this.revisions.get(`folder:${paneID}`) || 0) +
    (this.revisions.get(`preview:${paneID}`) || 0) +
    (this.revisions.get(shownPreviewSource(paneID)) || 0) +
    (this.revisions.get(quickPreviewSource) || 0) +
    (this.revisions.get(`collection:${paneID}`) || 0);
  private publish() {
    this.revision++;
    for (const listener of this.listeners) listener();
  }
  touch = (source = 'window') => {
    this.revisions.set(source, this.revision + 1);
    this.publish();
  };
  register(id: string, source: CommandSource): () => void {
    this.sources.set(id, source);
    this.touch(id);
    return () => {
      if (this.sources.get(id) !== source) return;
      this.sources.delete(id);
      this.definitions.delete(id);
      this.revisions.delete(id);
      this.publish();
    };
  }
  context(paneID?: string): CommandContext | undefined {
    return (
      this.sources.get(`folder:${paneID}`)?.context() ??
      this.sources.get(`preview:${paneID}`)?.context() ??
      this.sources.get(`collection:${paneID}`)?.context() ??
      this.sources.get('window')?.context()
    );
  }
  /** The file Quick Preview shows, once it is shown. */
  quickSubject(): FileEntry | undefined {
    return this.sources.get(quickPreviewSource)?.context().subject;
  }
  /** The sources in the order their commands are listed: over Quick Preview, its own first. */
  private ordered(request: CommandRequest): [string, CommandSource][] {
    const sources = [...this.sources];
    if (!request.quick) return sources;
    const own = ([id]: [string, CommandSource]) => (id === quickPreviewSource ? 0 : 1);
    return sources.sort((a, b) => own(a) - own(b));
  }
  /** Whether a request hears a source at all; each source's plane is checked after. */
  private asked(id: string, request: CommandRequest): boolean {
    if (request.sources) return request.sources.includes(id);
    if (id === quickPreviewSource) return !!request.quick;
    if (id === 'window') return request.global !== false;
    return !request.quick || !/^(?:preview|shown):/.test(id);
  }
  /** A command's label in a context, available there or not: which-key names every binding. */
  label(id: string, context: CommandContext): string | undefined {
    let fallback: string | undefined;
    for (const [sourceID, source] of this.sources)
      for (const definition of this.catalog(sourceID, source))
        if (definition.id === id) {
          const offered = contextFor(sourceID, definition, context);
          if (offered && definition.when(offered)) return commandLabel(definition, offered, true);
          fallback ??= commandLabel(definition, context, false);
        }
    return fallback;
  }
  /** Every command id the sources define, available or not: a line may name any. */
  ids(): string[] {
    const ids = new Set<string>();
    for (const [id, source] of this.sources)
      for (const definition of this.catalog(id, source)) ids.add(definition.id);
    return [...ids];
  }
  list(request: CommandRequest = {}): ResolvedCommand[] {
    return this.resolve(request, false);
  }
  /** Discovery uses the same definitions and captured target, including disabled actions. */
  discover(request: CommandRequest = {}): DiscoverableCommand[] {
    return this.resolve(request, true);
  }
  private resolve(request: CommandRequest, includeUnavailable: boolean): DiscoverableCommand[] {
    const commands: DiscoverableCommand[] = [];
    const indices = new Map<string, number>();
    const wanted = request.ids && new Set(request.ids);
    for (const [id, source] of this.ordered(request)) {
      if (!this.asked(id, request)) continue;
      // a source's context can hold its whole selection: read it once
      const live = source.context();
      const everywhere = id === 'window' || id === quickPreviewSource;
      if (!request.sources && !everywhere && live.paneID !== request.paneID) continue;
      const requested = {
        ...live,
        ...request.context,
        ...(request.scope ? { scope: request.scope } : {}),
      };
      for (const definition of this.catalog(id, source)) {
        if (wanted && !wanted.has(definition.id)) continue;
        const previous = indices.get(definition.id);
        if (previous !== undefined && commands[previous]?.available) continue;
        // a command for files on this Mac is not listed, even greyed out, on a server folder
        const context = contextFor(id, definition, requested);
        if (!context) continue;
        const available = definition.when(context);
        if (!available && (previous !== undefined || !includeUnavailable)) continue;
        const reason = available
          ? undefined
          : typeof definition.unavailable === 'function'
            ? definition.unavailable(context)
            : definition.unavailable;
        const label = commandLabel(definition, context, available);
        const english = isEnglish()
          ? label
          : (definition.english ?? inEnglish(() => commandLabel(definition, context, available)));
        const translated = english !== label;
        const command: DiscoverableCommand = {
          available,
          unavailable: available
            ? undefined
            : tr(reason ?? 'Unavailable for this selection and view.'),
          ...(reason ? { reason: tr(reason) } : {}),
          id: definition.id,
          label,
          ...(translated ? { english } : {}),
          detail:
            typeof definition.detail === 'function'
              ? available
                ? definition.detail(context)
                : undefined
              : definition.detail && tr(definition.detail),
          detailPath: definition.detailPath,
          group: definition.group,
          relatedID: definition.relatedID,
          relatedOnly: definition.relatedOnly,
          ...(definition.swatch
            ? {
                swatch: {
                  color: definition.swatch.color,
                  on: available && definition.swatch.on(context),
                },
              }
            : {}),
          paletteFolder: definition.paletteFolder,
          icon: definition.icon,
          badge: definition.badge,
          aliases: [...(translated ? [english] : []), ...(definition.aliases ?? [])],
          shortcut: this.shortcut(definition.id) ?? definition.shortcut,
          primary:
            typeof definition.primary === 'function'
              ? available && definition.primary(context)
              : !!definition.primary,
          ...(definition.setting ? { setting: definition.setting } : {}),
          ...(definition.spoken ? { spoken: definition.spoken } : {}),
          source: id,
          context,
        };
        if (previous === undefined) {
          indices.set(definition.id, commands.length);
          commands.push(command);
        } else commands[previous] = command;
      }
    }
    return commands;
  }
  /** The definition and live context a resolved command runs with, while it still may. */
  private runnable(command: ResolvedCommand) {
    const source = this.sources.get(command.source);
    if (!source) return undefined;
    const live = source.context();
    if (source.valid && !source.valid(command.context, live)) return undefined;
    const definition = this.catalog(command.source, source).find((item) => item.id === command.id);
    if (!definition) return undefined;
    // the plane may show a server folder by now: the gate is asked again with the live context
    const context = contextFor(command.source, definition, {
      ...live,
      ...command.context,
      folder: live.folder,
      clipboard: live.clipboard,
      jobs: live.jobs,
    });
    return context && definition.when(context) ? { definition, context } : undefined;
  }
  async run(command: ResolvedCommand, remember = true): Promise<boolean> {
    const runnable = this.runnable(command);
    if (!runnable) return false;
    const { definition, context } = runnable;
    await this.runDefinition(definition, context);
    if (remember && definition.remember !== false) this.chosen(definition.id, context);
    this.touch(command.source);
    return true;
  }
  /**
   * Runs a spoken plan's step, checked as `run` checks a command, and kept out of Recent commands:
   * its spoken run, when it has one, resolves once its work is done. False when it can no longer
   * run here.
   */
  async runSpoken(
    command: ResolvedCommand,
    progress: (text: string) => void,
    signal: AbortSignal,
  ): Promise<{ done?: string } | false> {
    const runnable = this.runnable(command);
    if (!runnable) return false;
    const { definition } = runnable;
    const context = { ...runnable.context, modelRequest: true };
    const done = definition.spoken?.run
      ? await definition.spoken.run(context, progress, signal)
      : await this.runDefinition(definition, context);
    this.touch(command.source);
    return typeof done === 'string' ? { done } : {};
  }
  async invoke(id: string, request: CommandRequest): Promise<boolean> {
    if (request.ids && !request.ids.includes(id)) return false;
    // evaluate only this command: a shortcut runs on every key press
    const command = this.list({ ...request, ids: [id] }).find((item) => item.id === id);
    return command ? this.run(command, request.remember !== false) : false;
  }
  private async runDefinition(
    definition: CommandDefinition,
    context: CommandContext,
  ): Promise<void> {
    if (context.invocation === 'custom-action' && definition.id.startsWith('custom.'))
      throw new Error(tr('Custom actions cannot call another custom action.'));
    if (definition.humanOnly && context.invocation === 'custom-action')
      throw new Error(tr('This action cannot run from a custom action. Choose it directly.'));
    if (context.agentDispatchDeadline !== undefined && Date.now() > context.agentDispatchDeadline)
      throw new Error(tr('The agent action timed out before finishing.'));
    await withAgentDispatch(context.agentDispatchID, () =>
      definition.run(
        definition.id.startsWith('custom.') ? { ...context, invocation: 'custom-action' } : context,
      ),
    );
  }
}

/** Rank lightweight filenames before constructing at most 150 executable commands. */
export function rankFiles(entries: readonly FileEntry[], query: string, limit = 150): FileEntry[] {
  const needle = normalize(query.trim());
  if (!needle) return entries.slice(0, limit);
  return entries
    .map((entry, index) => ({
      entry,
      index,
      score: Math.max(
        scoreLabel(normalize(entry.name), needle),
        'files'.startsWith(needle) ? 500 : 'files'.includes(needle) ? 400 : 0,
      ),
    }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((item) => item.entry);
}
const wordsOf = (text: string) => normalize(text).split(/[^\p{L}\p{N}%]+/u);
/**
 * Several words typed in any order, each starting a word of the command: of its label, or with
 * those of its aliases and group, as "image rotate" and "left rotate" name Rotate Left.
 */
function wordsScore(command: ResolvedCommand, needle: string): number {
  const typed = needle.split(/\s+/);
  if (typed.length < 2) return 0;
  const starts = (words: readonly string[]) =>
    typed.every((term) => words.some((word) => word.startsWith(term)));
  const label = wordsOf(command.label);
  if (starts(label)) return 880;
  return starts([
    ...label,
    ...command.aliases.flatMap(wordsOf),
    ...wordsOf(command.group),
    ...wordsOf(tr(command.group)),
  ])
    ? 700
    : 0;
}
/** What begins with a command's English name scores, where Viewer speaks another language: just
 * under a word of a name in the person's own. */
const englishScore = 890;
/** From this many commands on, an alias they all carry names none of them. */
const sharedBy = 4;
/** The aliases, normalized, that four commands or more carry, as `view` for each saved view. */
export function sharedAliases(commands: readonly ResolvedCommand[]): ReadonlySet<string> {
  const carriers = new Map<string, number>();
  for (const command of commands)
    for (const alias of new Set(command.aliases.map(normalize)))
      carriers.set(alias, (carriers.get(alias) ?? 0) + 1);
  return new Set([...carriers].filter(([, count]) => count >= sharedBy).map(([alias]) => alias));
}
/** A category's name, whole or begun: a command's group, or an alias its whole family carries. */
const categoryScore = (category: string, needle: string): number =>
  category.startsWith(needle) ? 500 : category.includes(needle) ? 400 : 0;
/** How well a command matches a normalized query: its label, aliases or group. */
export function commandScore(
  command: ResolvedCommand,
  needle: string,
  shared: ReadonlySet<string> = new Set(),
): number {
  const name = normalize(command.label);
  // its own name in full comes before another command that also goes by it
  if (name === needle) return 1200;
  const label = scoreLabel(name, needle);
  const alias = Math.max(
    0,
    ...command.aliases.map((alias) => {
      const value = normalize(alias);
      // "size" finds Sort by Size before the fifteen commands of a plane's size and place
      if (shared.has(value)) return categoryScore(value, needle);
      return value === needle
        ? 1100
        : value.startsWith(needle)
          ? // the English name finds it in every language, after names in the person's own
            alias === command.english
            ? englishScore
            : 950
          : scoreLabel(value, needle) * 0.5;
    }),
  );
  return Math.max(
    label,
    alias,
    wordsScore(command, needle),
    categoryScore(normalize(command.group), needle),
  );
}
/**
 * The least score a match needs beside the best one. A word that some command contains makes those
 * that only scatter its letters, or nearly spell it, noise: "Invert Selection" for "convert". One
 * that a word of a command begins with makes noise of the aliases that hide it inside a word:
 * "Lock", by "immutable", for "tab". Several words match across a label, so they keep every match.
 */
function leastScore(needle: string, best: number): number {
  if (/\s/.test(needle)) return 1;
  return best >= englishScore ? 401 : best >= 400 ? 100 : 1;
}
export function rankCommands(
  commands: readonly ResolvedCommand[],
  query: string,
  recent: readonly string[],
  mode: 'menu' | 'palette' = 'menu',
  /** The best score of what is listed beside these commands, such as a setting's. */
  bestBeside = 0,
): ResolvedCommand[] {
  const needle = normalize(query.trim());
  const recency = (id: string) => {
    const index = recent.indexOf(id);
    return index < 0 ? 1000 : index;
  };
  // of two that match alike, the one for the file in view comes first: Rotate Left before a
  // rotated copy, however recent that was
  const behind = (command: ResolvedCommand) => (isPreviewCommand(command) ? 0 : 1);
  if (!needle) {
    const recentRows = recent
      .flatMap((id) => commands.find((item) => item.id === id) ?? [])
      .slice(0, 2);
    const rest = commands.filter((item) => !recentRows.some((recent) => recent.id === item.id));
    return [
      ...recentRows,
      ...(mode === 'palette' ? rest.filter((item) => item.primary).slice(0, 10) : rest),
    ];
  }
  const shared = sharedAliases(commands);
  const scored = commands.map((command, index) => ({
    command,
    score: commandScore(command, needle, shared),
    index,
  }));
  const least = leastScore(
    needle,
    scored.reduce((best, item) => Math.max(best, item.score), bestBeside),
  );
  return scored
    .filter((item) => item.score >= least)
    .sort(
      (a, b) =>
        b.score - a.score ||
        behind(a.command) - behind(b.command) ||
        recency(a.command.id) - recency(b.command.id) ||
        a.index - b.index,
    )
    .map((item) => item.command);
}

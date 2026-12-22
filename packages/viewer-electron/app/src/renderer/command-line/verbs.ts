import { tr } from '@/domain/language/text';
import { commandName } from '@/renderer/commands/registry';
import { trashLocation, trashPersonOnly } from '@/domain/files/trash';
import { namedLayout } from '@/domain/workspaces/layout-templates';
import { inheritedWindowPreferences } from '@/renderer/state/effective-ui';
import { operationOutcome } from '@/renderer/operations/outcome';
import {
  matchesQuery,
  parseFileQuery,
  parsePattern,
  QueryError,
  type FileQuery,
} from '@/domain/search/query';
import { folderHandle } from '@/renderer/explorer/folder-handles';
import { browseSession, updateBrowseSession } from '@/renderer/workspace/sessions';
import { expandPath, type Step, type Word } from '@/domain/command-line/lex';
import type { BoundFlags, BoundStep } from '@/domain/command-line/verbs';
import { didYouMean, parseCommandLine } from '@/domain/command-line/verbs';
import { canonicalKey, keyGlyphs, rootKey } from '@/domain/preferences/keymap';
import type { SessionAlias, SessionBinding } from '@/domain/preferences/session-keys';
import { enterKeyMode, leaveKeyMode } from '@/renderer/keys/sequences';
import { effectiveKeymap, receiveSessionKeys } from '@/renderer/keys/session';
import { parseSet, settingInput, settingShortName, settingText } from '@/domain/command-line/set';
import { overridable } from '@/domain/preferences/overrides';
import { parentPath } from '@/domain/workspaces/planes';
import { normalizePreferences } from '@/domain/preferences/ui';
import { defaultSettings } from '@/domain/services';
import { settingValue, workspaceMayChange } from '@/domain/preferences/catalog';
import { tileLayouts } from '@/domain/workspaces/tiling';
import { closePlanes, otherPlanes, rootPlanes } from '@/renderer/commands/closing';
import { changeSetting, settingNow } from '@/renderer/commands/window-commands/settings';
import { savedText } from '@/renderer/commands/window-commands/text';
import { splitTile } from '@/renderer/commands/window-commands/tiling';
import { editingPlane } from '@/renderer/editing/planes';
import { saveAll, saveUnsaved } from '@/renderer/editing/unsaved';
import {
  activeWorkspace,
  addPane,
  addRootFolder,
  getState,
  navigate,
} from '@/renderer/state/store';
import { renameWorkspace, setWorkspaceOverride } from '@/renderer/state/workspaces';
import { Stopped, type LineHost } from './host';
import { taskLineDraft } from '@/domain/command-line/task';
import { sendWindowEvent } from '@/renderer/app/window-events';

export interface VerbInput extends BoundStep {
  step: Step;
  bang: boolean;
}
/** A verb's work: a message to show, or nothing; an Error says why it could not. */
export type VerbRun = (input: VerbInput, host: LineHost) => Promise<string | void>;

const places = (host: LineHost) => {
  const context = host.context();
  const home = getState().bootstrap.home;
  return {
    home,
    folder: context.directory || (context.path ? parentPath(context.path) : home),
    current: context.path || context.directory,
  };
};
const pathOf = (word: Word, host: LineHost) => expandPath(word, places(host));
function openTrashWord(word: Word | undefined, host: LineHost): Promise<void> | undefined {
  if (word?.text !== trashLocation) return;
  if (host.agent?.id || host.agent?.modelRequest) throw new Error(trashPersonOnly);
  const { paneID, workspaceID } = host.context();
  return host.workspace.openPath(trashLocation, { paneID, workspaceID });
}
const statPath = async (path: string) => {
  try {
    return await window.viewer.stat(path);
  } catch {
    throw new Error(tr('Nothing at {path}.', { path }));
  }
};
const activeID = (host: LineHost) => {
  const id = host.context().paneID;
  if (!id || !activeWorkspace().panes.some((pane) => pane.id === id))
    throw new Error(tr('No plane is active.'));
  return id;
};
const closing = async (done: Promise<boolean>) => {
  if (!(await done)) throw new Stopped();
};
const run = async (host: LineHost, id: string, why: string) => {
  if (!(await host.invoke(id, false))) throw new Error(why);
};
/** A workspace by its number from 1, its name, or the start of one name. */
function workspaceBy(text: string): string {
  const workspaces = getState().saved.workspaces;
  if (/^\d+$/.test(text)) {
    const found = workspaces[Number(text) - 1];
    if (!found) throw new Error(tr('There are {count} workspaces.', { count: workspaces.length }));
    return found.id;
  }
  const lower = text.toLowerCase();
  const exact = workspaces.find((space) => space.name.toLowerCase() === lower);
  if (exact) return exact.id;
  const starting = workspaces.filter((space) => space.name.toLowerCase().startsWith(lower));
  if (starting.length === 1) return starting[0]!.id;
  const meant = didYouMean(
    text,
    workspaces.map((space) => space.name),
  );
  throw new Error(
    starting.length
      ? tr('“{text}” starts {count} workspaces’ names.', { text, count: starting.length })
      : tr('No workspace “{text}”.{value}', {
          text,
          value: meant ? tr(' Did you mean {meant}?', { meant }) : '',
        }),
  );
}
/** A command of a family (`theme.`, `profile.`, `layout.`) by its id or its name. */
function familyCommand(host: LineHost, prefix: string, text: string, what: string): string {
  const context = host.context();
  const members = host.registry
    .list({ scope: 'window', paneID: context.paneID, context })
    .filter((command) => command.id.startsWith(prefix));
  const name = (label: string) => (/[“:]\s*(.+?)”?$/.exec(label)?.[1] ?? label).toLowerCase();
  const lower = text.toLowerCase();
  const found =
    members.find((command) => command.id.slice(prefix.length).toLowerCase() === lower) ??
    members.find((command) => name(commandName(command)) === lower) ??
    (() => {
      const starting = members.filter((command) => name(commandName(command)).startsWith(lower));
      return starting.length === 1 ? starting[0] : undefined;
    })();
  if (found) return found.id;
  const meant = didYouMean(
    lower,
    members.map((command) => name(commandName(command))),
  );
  throw new Error(
    tr('No {what} “{text}”.{value}', {
      what,
      text,
      value: meant ? tr(' Did you mean {meant}?', { meant }) : '',
    }),
  );
}
const defaultName = () => {
  const names = new Set(getState().saved.workspaces.map((space) => space.name));
  for (let index = names.size + 1; ; index++)
    if (!names.has(tr('Workspace {index}', { index }))) return tr('Workspace {index}', { index });
};
/** `:set` and `:setlocal`: vim's forms over the catalog, the workspace's own for `local`. */
async function setSettings(words: Word[], host: LineHost, local: boolean): Promise<string | void> {
  const messages: string[] = [];
  const home = getState().bootstrap.home;
  const defaults = { settings: defaultSettings(home), ui: normalizePreferences() };
  for (const operation of parseSet(words)) {
    const { definition } = operation;
    const path = definition.path;
    const name = settingShortName(path);
    if (local && !overridable(path))
      throw new Error(tr('{name} is not a workspace’s own; :set it for all.', { name }));
    const general = settingNow(path);
    const current = general;
    const inherited = settingValue(inheritedWindowPreferences(getState()), path);
    if (operation.op === 'show') {
      messages.push(settingText(definition, current));
      continue;
    }
    if (!local && !workspaceMayChange(path.split('.'))) {
      // what only Settings changes, Settings shows
      await window.viewer.openSettings(path);
      messages.push(tr('{name} changes in Settings.', { name }));
      continue;
    }
    let value: unknown;
    switch (operation.op) {
      case 'on':
      case 'off':
        value = operation.op === 'on';
        break;
      case 'toggle':
        value = !current;
        break;
      case 'add':
        value = settingInput(definition, String(Number(current) + operation.value));
        break;
      case 'default':
        value = local ? undefined : settingValue(defaults, path);
        break;
      case 'value':
        value =
          definition.kind === 'choice' && typeof current === 'number'
            ? Number(operation.value)
            : operation.value;
    }
    if (local)
      setWorkspaceOverride(
        path,
        value === undefined || JSON.stringify(value) === JSON.stringify(inherited)
          ? undefined
          : value,
      );
    else await changeSetting(path, value);
  }
  return messages.join('  ') || undefined;
}

/** Each verb's work, by its key in the domain table (domain/command-line/verbs.ts). */
export const verbRuns: Record<string, VerbRun> = {
  'task-new': async ({ step }, host) => {
    const draft = taskLineDraft(step.words, (word) => pathOf(word, host));
    sendWindowEvent('viewer:task-request', {
      ...draft,
      repo: draft.repo ?? places(host).folder,
      workspace: draft.workspace ?? activeWorkspace().id,
    });
  },
  quit: async ({ bang }, host) => closing(closePlanes(host.workspace, [activeID(host)], bang)),
  qall: async ({ bang }, host) =>
    closing(closePlanes(host.workspace, rootPlanes(host.workspace), bang)),
  only: async ({ bang }, host) => {
    const others = otherPlanes(host.workspace, activeID(host));
    if (others.length) await closing(closePlanes(host.workspace, others, bang));
  },
  write: async ({ args }, host) => {
    const plane = editingPlane(activeID(host));
    if (args[0]) {
      if (!plane?.saveAs) throw new Error(tr('This plane has no text to save.'));
      if (!(await plane.saveAs(pathOf(args[0], host)))) throw new Stopped();
      return;
    }
    if (!plane?.save) throw new Error(tr('This plane is not being edited.'));
    if (!(await plane.save())) throw new Stopped();
  },
  wall: async () => savedText(await saveAll()),
  wq: async (input, host) => {
    await verbRuns.write!({ ...input, args: [] }, host);
    await verbRuns.quit!({ ...input, bang: false }, host);
  },
  xit: async (input, host) => {
    if (!(await saveUnsaved(activeID(host)))) throw new Stopped();
    await verbRuns.quit!({ ...input, bang: false }, host);
  },
  edit: async ({ args }, host) => {
    const trash = openTrashWord(args[0], host);
    if (trash) return trash;
    const entry = await statPath(pathOf(args[0]!, host));
    const context = host.context();
    await host.workspace.openPath(entry.path, {
      paneID: context.paneID,
      workspaceID: context.workspaceID,
      edit: true,
      activate: true,
    });
  },
  cd: async ({ args }, host) => {
    const trash = openTrashWord(args[0], host);
    if (trash) return trash;
    const pane = activeWorkspace().panes.find((item) => item.id === host.context().paneID);
    if (pane?.type !== 'folder') throw new Error(tr(':cd needs a files plane.'));
    const entry = await statPath(args[0] ? pathOf(args[0], host) : getState().bootstrap.home);
    if (!entry.directory) throw new Error(tr('{path} is not a folder.', { path: entry.path }));
    navigate(pane.id, entry.path);
  },
  pwd: async (_input, host) => places(host).folder,
  split: async ({ args }, host) => split(host, 'down', args[0]),
  vsplit: async ({ args }, host) => split(host, 'right', args[0]),
  'split-window': async ({ flags }, host) =>
    split(host, flags.h ? 'right' : 'down', typeof flags.c === 'object' ? flags.c : undefined),
  mkdir: async ({ args }, host) => create(host, 'mkdir', args[0]!.text),
  touch: async ({ args }, host) => create(host, 'mkfile', args[0]!.text),
  mv: async ({ args }, host) => {
    const selection = host.context().selection;
    if (selection.length !== 1) throw new Error(tr('Select one item to rename.'));
    if (args[0]!.text.includes('/')) throw new Error(tr('A name, not a path.'));
    await operationOutcome(
      await window.viewer.operate({
        kind: 'rename',
        name: args[0]!.text,
        sources: [selection[0]!.path],
      }),
    );
  },
  // the file query language (domain/search/query.ts), in the files plane's filter row
  filter: async ({ step }, host) => {
    const text = step.rest?.text ?? '';
    if (text) readQuery(text);
    const pane = activeWorkspace().panes.find((item) => item.id === host.context().paneID);
    if (pane?.type !== 'folder') throw new Error(tr(':filter needs a files plane.'));
    browseSession(pane.id, pane.path);
    updateBrowseSession(pane.id, pane.path, { query: text, searchOpen: !!text, subtree: false });
  },
  find: async ({ step }, host) => {
    const text = step.rest?.text ?? '';
    if (!text) throw new Error(tr(':find needs a query.'));
    readQuery(text);
    host.workspace.newSearch(text, undefined, places(host).folder, true, false);
  },
  // a commander's select by pattern: globs or a query, added or taken out
  select: async ({ step }, host) => choose(host, step.rest?.text ?? '', true),
  deselect: async ({ step }, host) => choose(host, step.rest?.text ?? '', false),
  // the Trash command itself: its confirmation, as Settings has it; `!` is not taken
  trash: async (_input, host) => run(host, 'trash', tr('Select something to move to the Trash.')),
  tabnew: async ({ flags, args }, host) =>
    host.newWorkspace((typeof flags.n === 'string' ? flags.n : args[0]?.text) || defaultName()),
  tabnext: async ({ args }, host) => {
    if (args[0]) await host.switchWorkspace(workspaceBy(args[0].text));
    else await run(host, 'next-workspace', tr('There is no other workspace.'));
  },
  tabprevious: async (_input, host) =>
    run(host, 'previous-workspace', tr('There is no other workspace.')),
  'select-window': async ({ flags }, host) => {
    if (typeof flags.t !== 'string') throw new Error(tr('select-window needs -t and a name.'));
    await host.switchWorkspace(workspaceBy(flags.t));
  },
  tabclose: async (_input, host) => run(host, 'delete-workspace', tr('This workspace stays.')),
  'rename-window': async ({ args }) => renameWorkspace(args[0]!.text),
  set: async ({ args }, host) => {
    if (!args.length) {
      host.palette('settings');
      return;
    }
    return setSettings(args, host, false);
  },
  setlocal: async ({ args }, host) => setSettings(args, host, true),
  colorscheme: async ({ args }, host) =>
    run(host, familyCommand(host, 'theme.', args[0]!.text, 'theme'), tr('That theme is not here.')),
  profile: async ({ args }, host) =>
    run(
      host,
      familyCommand(host, 'profile.', args[0]!.text, 'profile'),
      tr('That profile is not available.'),
    ),
  layout: async ({ args }, host) => {
    const name = args[0]!.text;
    if ((tileLayouts as readonly string[]).includes(name)) {
      if (!activeWorkspace().tiling) await run(host, 'tile-visible', tr('Nothing to tile.'));
      await run(host, `tile-layout-${name}`, tr('Nothing is tiled.'));
      return;
    }
    const layouts = getState().settings.settings.layouts;
    const layout = namedLayout(layouts, name);
    if (!layout) {
      const meant = didYouMean(
        name,
        layouts.map((item) => item.name),
      );
      throw new Error(
        tr('No layout “{name}”.{value}', {
          name,
          value: meant ? tr(' Did you mean {meant}?', { meant }) : '',
        }),
      );
    }
    await run(host, 'layout.' + layout.id, tr('That layout cannot open.'));
  },
  'select-pane': async ({ flags }, host) => {
    const direction = (['L', 'R', 'U', 'D'] as const).find((letter) => flags[letter]);
    if (!direction) throw new Error(tr('select-pane needs -L, -R, -U or -D.'));
    const id = { L: 'focus-left', R: 'focus-right', U: 'focus-up', D: 'focus-down' }[direction];
    await run(host, id, tr('No plane that way.'));
  },
  'resize-pane': async ({ flags, args }, host) => {
    const direction = flags.L
      ? 'left'
      : flags.R
        ? 'right'
        : flags.U
          ? 'up'
          : flags.D
            ? 'down'
            : undefined;
    if (!direction) throw new Error(tr('resize-pane needs -L, -R, -U or -D.'));
    const steps = Number(args[0]?.text ?? 1);
    if (!Number.isInteger(steps) || steps < 1 || steps > 12)
      throw new Error(tr('resize-pane takes 1 to 12 steps.'));
    for (let step = 0; step < steps; step++)
      await run(host, `tile-resize-${direction}`, tr('Nothing is tiled.'));
  },
  'display-panes': async (_input, host) => run(host, 'plane-hints', tr('No planes in view.')),
  'command-prompt': async (_input, host) => host.palette('line'),
  help: async ({ args }, host) => host.palette('line', args[0] ? `help ${args[0].text}` : 'help'),
  history: async (_input, host) => host.palette('line'),
  mode: async ({ flags, args }) => {
    const name = typeof flags.T === 'string' ? flags.T : args[0]?.text;
    if (!name) {
      leaveKeyMode();
      return;
    }
    if (enterKeyMode(name)) return;
    const meant = didYouMean(name, Object.keys(effectiveKeymap().modes));
    throw new Error(
      tr('No mode “{name}”.{value}', {
        name,
        value: meant ? tr(' Did you mean {meant}?', { meant }) : '',
      }),
    );
  },
  bind: async ({ step, flags, args }) => {
    const [keysWord] = args;
    if (!keysWord || !step.rest) throw new Error(tr(':bind needs keys, then a line.'));
    const { table, keys } = bindingPlace(flags, keysWord);
    if (flags.r && (table !== 'prefix' || keys.length !== 1))
      throw new Error(tr('-r is for one prefix key.'));
    const line = step.rest.text.slice(keysWord.end - step.rest.at).trim();
    if (!line) throw new Error(tr(':bind needs a line after the keys.'));
    parseCommandLine(line);
    await changeSession({ table, keys, line, ...(flags.r ? { repeat: true } : {}) });
    return tr('{map} runs “{line}” this session; Settings → Shortcuts keeps it.', {
      map: keys.map(keyGlyphs).join(' '),
      line,
    });
  },
  unbind: async ({ flags, args }) => {
    const { table, keys } = bindingPlace(flags, args[0]!);
    await changeSession({ table, keys, line: null });
    return tr('{map} unbound this session.', { map: keys.map(keyGlyphs).join(' ') });
  },
  alias: async ({ step, args }) => {
    const [nameWord] = args;
    if (!nameWord || !step.rest) throw new Error(tr(':command needs a Name, then a line.'));
    if (!/^[A-Z][A-Za-z0-9]{0,30}$/.test(nameWord.text))
      throw new Error(tr('A command’s name starts with a capital: Dev, OpenDocs.'));
    const line = step.rest.text.slice(nameWord.end - step.rest.at).trim();
    if (!line) throw new Error(tr(':command {text} needs a line.', { text: nameWord.text }));
    parseCommandLine(line);
    await changeAliases({ name: nameWord.text, line });
    return tr(':{text} runs “{line}” this session; Settings → Shortcuts keeps it.', {
      text: nameWord.text,
      line,
    });
  },
  unalias: async ({ args }) => {
    await changeAliases({ name: args[0]!.text, line: null });
    return tr(':{text} forgotten this session.', { text: args[0]!.text });
  },
  // tmux's send-keys: words as text, key names as keys, into the active terminal plane
  'send-keys': async ({ args }, host) => {
    const pane = activeWorkspace().panes.find((item) => item.id === host.context().paneID);
    if (pane?.type !== 'terminal') throw new Error(tr(':send-keys types into a terminal plane.'));
    await window.viewer.terminalWrite(pane.id, args.map((word) => terminalInput(word)).join(''));
  },
};
/** The files plane's items matching a pattern, added to its selection or taken out. */
async function choose(host: LineHost, text: string, adding: boolean): Promise<string> {
  const verb = adding ? 'select' : 'deselect';
  if (!text) throw new Error(tr(':{verb} needs a pattern: *.md, or a query.', { verb }));
  const handle = folderHandle(host.context().paneID);
  if (!handle) throw new Error(tr(':{verb} works in a files plane.', { verb }));
  let query: FileQuery;
  try {
    query = parsePattern(text);
  } catch (error) {
    throw error instanceof QueryError ? new Error(error.message) : error;
  }
  const tagged = new Map<string, Set<string>>();
  for (const tag of query.tags)
    tagged.set(
      tag,
      new Set((await window.viewer.taggedFiles(tag, [handle.path()])).map((entry) => entry.path)),
    );
  const matching = handle
    .entries()
    .filter((entry) => matchesQuery(query, entry, { tagged: (tag) => tagged.get(tag) }));
  const chosen = new Set(handle.selected().map((entry) => entry.path));
  for (const entry of matching)
    if (adding) chosen.add(entry.path);
    else chosen.delete(entry.path);
  handle.select(handle.entries().filter((entry) => chosen.has(entry.path)));
  return `${matching.length} matching; ${chosen.size} selected.`;
}
/** A query that does not read, said as the line's error. */
function readQuery(text: string): void {
  try {
    parseFileQuery(text);
  } catch (error) {
    throw error instanceof QueryError ? new Error(error.message) : error;
  }
}
/** Where `:bind` and `:unbind` put keys: the prefix's table, the root (-n) or a mode's (-T). */
function bindingPlace(flags: BoundFlags, word: Word) {
  const table = flags.n ? 'root' : typeof flags.T === 'string' ? flags.T : 'prefix';
  if (!/^(prefix|root|[a-z][a-z0-9-]{0,30})$/.test(table))
    throw new Error(tr('A mode’s name is lowercase: resize, panes.'));
  const keys = word.text
    .split(/\s+/)
    .filter(Boolean)
    .map((written) => {
      const key = canonicalKey(written);
      if (!key) throw new Error(tr('“{written}” is not a key.', { written }));
      return key;
    });
  if (!keys.length || keys.length > 4) throw new Error(tr('One to four keys, in turn.'));
  if (table === 'root' && !rootKey(keys[0]!))
    throw new Error(tr('A key without the prefix needs ⌃, ⌥ or ⌘, or is an F-key.'));
  return { table, keys };
}
/** One more named line of this session's. */
async function changeAliases(alias: SessionAlias): Promise<void> {
  const session = await window.viewer.sessionKeys();
  receiveSessionKeys(
    await window.viewer.sessionKeysSet({ ...session, aliases: [...session.aliases, alias] }),
  );
}
const keyInput: Readonly<Record<string, string>> = {
  Enter: '\r',
  Tab: '\t',
  Escape: '\x1b',
  Space: ' ',
  Backspace: '\x7f',
  Delete: '\x1b[3~',
  Up: '\x1b[A',
  Down: '\x1b[B',
  Right: '\x1b[C',
  Left: '\x1b[D',
  Home: '\x1b[H',
  End: '\x1b[F',
};
/** A send-keys word as a terminal reads it: a key name (Enter, C-c, M-x) as that key, else text. */
function terminalInput(word: Word): string {
  if (word.quoted) return word.text;
  const key = /^[A-Z]|^[CM]-|^<.+>$/.test(word.text) ? canonicalKey(word.text) : undefined;
  if (!key) return word.text;
  if (keyInput[key]) return keyInput[key]!;
  const control = /^Ctrl\+([a-z@\[\]\\^_])$/.exec(key);
  if (control) return String.fromCharCode(control[1]!.toUpperCase().charCodeAt(0) - 64);
  const meta = /^Alt\+(.)$/.exec(key);
  if (meta) return '\x1b' + meta[1];
  return word.text;
}
/** One more binding of this session's, kept by the main process until quit. */
async function changeSession(binding: SessionBinding): Promise<void> {
  const session = await window.viewer.sessionKeys();
  receiveSessionKeys(
    await window.viewer.sessionKeysSet({ ...session, bindings: [...session.bindings, binding] }),
  );
}
async function split(host: LineHost, direction: 'right' | 'down', word?: Word): Promise<void> {
  const trash = openTrashWord(word, host);
  if (trash) return trash;
  let add: (() => string | undefined) | undefined;
  if (word) {
    const entry = await statPath(pathOf(word, host));
    add = () =>
      entry.directory
        ? addRootFolder({ path: entry.path, workspaceID: activeWorkspace().id })?.id
        : addPane(entry.path, 'preview', true).id;
  }
  if (!splitTile(host.workspace, direction, add)) throw new Error(tr('No plane to split.'));
}
async function create(host: LineHost, kind: 'mkdir' | 'mkfile', name: string): Promise<void> {
  const destination = host.context().directory;
  if (!destination)
    throw new Error(
      tr(':{value} needs a files plane.', { value: kind === 'mkdir' ? 'mkdir' : 'touch' }),
    );
  if (name.includes('/')) throw new Error(tr('A name, not a path.'));
  await operationOutcome(await window.viewer.operate({ kind, name, sources: [], destination }));
}

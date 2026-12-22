import { tr, trMessage } from '@/domain/language/text';
import { knownFolderIdentity } from '@/renderer/explorer/folder-availability';
import { rankWorkspaceChoices, searchableDefinition } from '@/domain/workspaces/definitions/query';
import { errorText } from '@/renderer/ui/error-text';
import { trashLocation } from '@/domain/files/trash';
import { homeText, pathInputText } from '@/domain/files/path-label';
import { matchesQuery, topWords, withoutTopWords } from '@/domain/search/query';
import { savedSearchProblem, searchName, searchNameLength } from '@/domain/search/saved';
import { useFileQuery } from '@/renderer/explorer/useFileQuery';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { CommandResults } from './CommandResults';
import { useCommands, useCommandRevision, useCommandSource } from './context';
import { quickPreviewRequest, runOverQuickPreview } from './quick-preview';
import {
  isPreviewCommand,
  rankFiles,
  type CommandContext,
  type CommandDefinition,
  type ResolvedCommand,
} from './registry';
import { parentPath } from './folder';
import {
  activeWorkspace,
  copyText,
  getState,
  noteFirstRunStep,
  report,
  useViewer,
} from '@/renderer/state/store';
import { Dialog, IconButton, NameDialog, PathField } from '@/renderer/ui/primitives';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { FileName } from '@/renderer/ui/FileName';
import { useFolder } from '@/renderer/explorer/useFolder';
import { useSearch } from '@/renderer/explorer/useSearch';
import { useIndexedSearch } from '@/renderer/explorer/useIndexedSearch';
import { useWorkspace } from '@/renderer/workspace/context';
import { focusPlane } from '@/renderer/workspace/sessions';
import type { FileEntry } from '@/domain/contracts';
import { calculate, paletteIntent, smartRowID } from './smart-palette';
import { useFolderSuggestions } from '@/renderer/explorer/useFolderSuggestions';
import { LineFinder } from '@/renderer/command-line/LineFinder';
import { PromptFinder } from '@/renderer/command-line/PromptFinder';
import { QuickCommand } from '@/renderer/terminals/QuickCommand';
import { lineHint } from '@/renderer/command-line/hints';
import { escapeWord, quoteWord } from '@/domain/command-line/lex';
import type { LineHost } from '@/renderer/command-line/host';
import {
  choicesPrefix,
  moreSettingsID,
  moreWorkspacesID,
  workspaceRows,
  paletteRows,
  paletteSuggestions,
  recentFileRows,
  settingRows,
  unavailableRows,
  withPreview,
  withSuggested,
  withFrequentFolders,
} from './palette-sections';
import { palettePrefixes, type PaletteMode } from './palette-modes';
import { clearRecentCommands } from './history';
import { clearRecentFiles } from '@/renderer/state/recent-files';
import { commandFolders } from './folders';
import { toolFiles } from './target';
import { paletteSuggested } from './suggestions';
import { offerToForgetFolder } from '@/renderer/state/places';
import { useShortcutGlyphs } from '@/renderer/keys/hints';
import { useWorkspaceOffer } from '@/renderer/workspace/workspace-offer';

/**
 * A command chosen in the palette acts on the workspace, so focus returns there, not to the title
 * bar button that opened the palette. A command that moved focus itself keeps it.
 *
 * Both are read a frame after the command returns. A command can activate its plane then: Open in
 * another plane reveals the file before it opens the plane. Focusing the plane that was active
 * before made it active again, because a plane's explorer takes the active plane when focused.
 * A field that takes the keys after that, as Search does, keeps them too. A dialog the command
 * opened has them until it closes: only then do they return.
 */
function returnToWorkspace(): void {
  requestAnimationFrame(() => {
    if (getState().quickPreview) return;
    const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
    if (dialog) return dialog.addEventListener('close', returnToWorkspace, { once: true });
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest('.app-titlebar')) return;
    const pane = getState().activePane;
    if (pane) focusPlane(pane, true);
  });
}

export function CommandPalette({
  mode,
  onMode,
  onClose,
  initialQuery = '',
  line,
  onManageDefinitions,
  onDelegate,
}: {
  mode: PaletteMode;
  onMode(mode: PaletteMode): void;
  onClose(): void;
  onManageDefinitions?(): void;
  onDelegate?(directory: string, goal: string): void;
  /** Text the palette opens with (`:help` opens the command line at `help`). */
  initialQuery?: string;
  /** The command line: what a line runs against, and running one (App closes the palette first). */
  line?: { host: LineHost; run(text: string, model?: boolean): void };
}) {
  const registry = useCommands();
  // the first-run tips name ⌘K: the palette's actions, seen once, take that step off them
  useEffect(() => {
    if (mode === 'commands') noteFirstRunStep('palette');
  }, [mode]);
  // what was typed, carried into the mode it chose: `,wrap` searches the settings for "wrap"
  const [carried, setCarried] = useState(initialQuery);
  const change = (next: PaletteMode, query = '') => {
    setCarried(query);
    onMode(next);
  };
  useCommandRevision();
  const activePane = useViewer((state) => state.activePane);
  // over Quick Preview, the palette is for the file it shows, in the plane it came from
  const over = quickPreviewRequest(registry);
  const active = over?.paneID ?? activePane;
  const context = { ...registry.context(active)!, ...over?.context };
  const directory =
    context.directory || (context.path ? parentPath(context.path) : getState().bootstrap.home);
  return (
    <Dialog
      title={
        mode === 'files'
          ? tr('Find File')
          : mode === 'recent-files'
            ? tr('Recent Files')
            : mode === 'workspaces'
              ? tr('Change Workspace')
              : mode === 'settings'
                ? tr('Settings')
                : mode === 'line'
                  ? tr('Command Line')
                  : mode === 'shell'
                    ? tr('Quick Command')
                    : mode === 'prompt'
                      ? tr('Ask in Words')
                      : tr('Commands')
      }
      onClose={onClose}
      className="command-palette"
      closeOnBackdrop
    >
      {mode === 'shell' ? (
        <QuickCommand
          context={context}
          initialQuery={carried}
          onBack={() => change('commands')}
          onClose={onClose}
        />
      ) : mode === 'prompt' && line ? (
        <PromptFinder
          host={line.host}
          initialQuery={carried}
          onRun={(text) => line.run(text, true)}
          onEdit={(text) => change('line', text)}
          onBack={() => change('commands')}
          onChat={(text) => {
            const paths = context.selection.length
              ? context.selection.map((file) => file.path)
              : [directory];
            onClose();
            void line.host.workspace.newChat(paths, text).catch(report);
          }}
        />
      ) : mode === 'line' && line ? (
        <LineFinder
          host={line.host}
          initialQuery={carried}
          onRun={line.run}
          onBack={() => change('commands')}
        />
      ) : mode === 'files' ? (
        <FileFinder
          key={`${context.workspaceID}:${active}:${directory}`}
          context={context}
          directory={directory}
          onCommands={() => change('commands')}
          onClose={onClose}
        />
      ) : (
        <CommandFinder
          key={mode}
          context={context}
          active={active}
          previewed={over && context.selection[0]}
          directory={directory}
          onClose={onClose}
          mode={mode === 'line' || mode === 'prompt' ? 'commands' : mode}
          initialQuery={carried}
          onMode={change}
          onManageDefinitions={onManageDefinitions}
          onDelegate={onDelegate}
        />
      )}
    </Dialog>
  );
}

function CommandFinder({
  context,
  active,
  previewed,
  directory,
  onClose,
  mode,
  initialQuery,
  onMode,
  onManageDefinitions,
  onDelegate,
}: {
  context: CommandContext;
  active: string;
  /** The file Quick Preview shows, when the palette opened over it. */
  previewed?: FileEntry;
  directory: string;
  onClose(): void;
  mode: Exclude<PaletteMode, 'files'>;
  initialQuery: string;
  onMode(mode: PaletteMode, query?: string): void;
  onManageDefinitions?(): void;
  onDelegate?(directory: string, goal: string): void;
}) {
  const registry = useCommands();
  useCommandRevision();
  const recent = useViewer((state) => state.saved.ui.recentCommands);
  const settingsKey = useShortcutGlyphs('settings');
  const openWorkspaces = useViewer((state) => state.saved.workspaces);
  const definitions = useViewer((state) => state.bootstrap.definitions);
  const hasDefinitions = !!definitions;
  const visits = useViewer((state) => state.saved.workspaceVisits);
  const [query, setQuery] = useState(initialQuery);
  useEffect(() => {
    if (!hasDefinitions || (mode !== 'workspaces' && mode !== 'commands')) return;
    const timer = setTimeout(
      () => {
        void window.viewer
          .workspaceDefinitionFile({
            kind: 'catalog',
            query,
            limit: mode === 'commands' ? (query.trim().length >= 2 ? 8 : 0) : 50,
          })
          .catch(() => {});
      },
      query === initialQuery ? 0 : 150,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [hasDefinitions, mode, query, initialQuery]);
  useEffect(
    () => () => {
      if (hasDefinitions && (mode === 'workspaces' || mode === 'commands'))
        void window.viewer
          .workspaceDefinitionFile({ kind: 'catalog', query: '', limit: 0 })
          .catch(() => {});
    },
    [hasDefinitions, mode],
  );
  const [folder, setFolder] = useState<string[]>([]);
  const workspaces = mode === 'workspaces';
  const settings = mode === 'settings';
  const recentFiles = mode === 'recent-files';
  const nested = workspaces || settings || recentFiles;
  const onCommands = () => onMode('commands');
  const smart = useSmartRows(nested || folder.length ? '' : query, context, directory, onDelegate);
  // Listing evaluates every command. The window's and this plane's commands change with their
  // revision; the palette's own rows, re-registered on every keystroke, do not count.
  const scoped = useSyncExternalStore(registry.subscribe, () => registry.scopedSnapshot(active));
  const quick = !!previewed;
  const commands = useMemo(
    () =>
      registry
        .list({ paneID: active, scope: 'window', context, quick })
        // the smart rows' own source shares the plane: listed once, above
        .filter((command) => !command.id.startsWith('smart:'))
        // it is open already
        .filter((command) => !quick || command.id !== 'quick-preview'),
    // `context` is a new object each render, read afresh whenever the revision changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [registry, active, scoped, quick],
  );
  const workspaceChoices = useMemo(
    () => rankWorkspaceChoices(openWorkspaces, definitions?.definitions ?? [], query, visits),
    [openWorkspaces, definitions, query, visits],
  );
  // the folder in view's workspace, as its folder card offers it
  const offer = useWorkspaceOffer(
    context.directory || (context.path ? parentPath(context.path) : undefined),
  );
  // settings apart (palette-sections.ts): their own section, or `,` for them alone
  const commandView = workspaces
    ? workspaceRows(
        commands,
        workspaceChoices,
        query,
        definitions?.definitions.filter(searchableDefinition).length ?? 0,
        definitions?.definitions,
      )
    : recentFiles
      ? recentFileRows(commands, query)
      : settings
        ? settingRows(commands, query)
        : !query.trim()
          ? withPreview(
              withSuggested(
                paletteRows(commands, query, recent, workspaceChoices),
                paletteSuggested(commands, toolFiles(context), offer),
                recent,
              ),
              commands,
              recent,
            )
          : paletteRows(commands, query, recent, workspaceChoices);
  const projectManagerOfferID = 'palette:project-manager';
  if (workspaces && onManageDefinitions && definitions?.projectManager.state === 'undecided') {
    commandView.rows.push({
      id: projectManagerOfferID,
      label: 'Use VS Code Project Manager’s Projects…',
      group: 'Workspaces',
      icon: 'dock',
      aliases: [],
      primary: false,
      muted: true,
      source: '',
      context,
    });
    if (![...commandView.headings.values()].includes('Defined'))
      commandView.headings = new Map([...commandView.headings, [projectManagerOfferID, 'Defined']]);
  }
  const view = withFrequentFolders(
    commandView,
    smart.filter((row) => row.group === 'Frequent folders'),
    knownFolderIdentity,
  );
  const folderView = commandFolders(
    commands,
    paletteSuggestions(
      view.rows,
      smart.filter((row) => row.group !== 'Frequent folders'),
      query,
    ),
    folder,
    query,
  );
  const rows = folderView.rows;
  // what typing names that cannot run here, greyed out with why; asking every command why waits
  // for a query
  const typed = mode === 'commands' && !folder.length && !!query.trim();
  const discovered = useMemo(
    () =>
      typed
        ? registry
            .discover({ paneID: active, scope: 'window', context, quick })
            .filter((command) => !command.id.startsWith('smart:'))
        : [],
    // `context` is a new object each render, read afresh whenever the revision changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [registry, active, scoped, typed, quick],
  );
  const unavailable = typed ? unavailableRows(discovered, query, rows) : [];
  const back = () => {
    setFolder(folder.slice(0, -1));
    setQuery('');
  };
  return (
    <>
      <CommandResults
        query={query}
        onQuery={(text) => {
          if (mode === 'commands' && text.startsWith(palettePrefixes.settings))
            onMode('settings', text.slice(palettePrefixes.settings.length).trimStart());
          else if (mode === 'commands' && text.startsWith(palettePrefixes.line))
            onMode('line', text.slice(palettePrefixes.line.length));
          else if (mode === 'commands' && text.startsWith(palettePrefixes.prompt))
            onMode('prompt', text.slice(palettePrefixes.prompt.length).trimStart());
          else if (mode === 'commands' && text.startsWith(palettePrefixes.shell))
            onMode('shell', text.slice(palettePrefixes.shell.length).replace(/^ /, ''));
          else setQuery(text);
        }}
        rows={rows}
        footer={commandView.note}
        unavailable={unavailable}
        headings={view.headings}
        hint={workspaces ? undefined : lineHint}
        onClose={folder.length ? back : nested ? onCommands : onClose}
        onEmptyBackspace={folder.length ? back : nested ? onCommands : undefined}
        label={
          folder.length
            ? tr('Search {folder}', { folder: folder.join(' / ') })
            : workspaces
              ? tr('Search workspaces')
              : recentFiles
                ? tr('Search recent files')
                : settings
                  ? tr('Search settings')
                  : tr('Search commands')
        }
        placeholder={
          workspaces
            ? tr('Type a workspace name…')
            : recentFiles
              ? tr('Type a file name…')
              : settings
                ? tr('Search settings…')
                : tr('Search commands, workspaces and places…')
        }
        empty={
          workspaces
            ? query.trim()
              ? tr('No workspace named “{query}”.', { query: query.trim() })
              : tr('Type a workspace name.')
            : recentFiles
              ? query.trim()
                ? tr('No recent file by that name.')
                : tr('No recent files.')
              : settings
                ? tr('No matching settings')
                : undefined
        }
        leading={
          nested || folder.length ? (
            <IconButton
              icon="left"
              label={folder.length ? tr('Back to parent folder') : tr('Back to commands')}
              onClick={folder.length ? back : onCommands}
            />
          ) : undefined
        }
        recent={
          settings || recentFiles
            ? []
            : recent
                .filter((id) => rows.some((row) => row.id === id && !isPreviewCommand(row)))
                .slice(0, 2)
        }
        onClearRecent={!settings && !recentFiles && recent.length ? clearRecentCommands : undefined}
        clearRecentLabel={tr('Clear recent commands')}
        onSelect={(command) => {
          if (command.id === projectManagerOfferID) {
            onClose();
            onManageDefinitions?.();
            return;
          }
          const next = folderView.folders.get(command.id);
          if (next) {
            setFolder(next);
            setQuery('');
            return;
          }
          if (command.id === moreSettingsID) {
            onMode('settings', query);
            return;
          }
          if (command.id === moreWorkspacesID) {
            onMode('workspaces', query);
            return;
          }
          // a setting's choices, folded into one row: listed by its name and a colon
          if (command.id.startsWith(choicesPrefix)) {
            const named = `${command.setting!.name}: `;
            if (settings) setQuery(named);
            else onMode('settings', named);
            return;
          }
          // a smart row's source ends with the palette: it runs first, as a found file's does
          if (command.id.startsWith('smart:')) {
            void registry.run(command).catch(report);
            onClose();
            return;
          }
          onClose();
          requestAnimationFrame(() => {
            if (previewed) runOverQuickPreview(registry, command);
            else void registry.run(command).then(returnToWorkspace, report);
          });
        }}
      />
      <div className="palette-context">
        {workspaces ? (
          <span>{tr('Current workspace: {name}', { name: activeWorkspace().name })}</span>
        ) : settings ? (
          <span>{settingsKey ? tr('{settingsKey} opens Settings', { settingsKey }) : ''}</span>
        ) : recentFiles ? (
          <>
            <span className="palette-note">
              {tr('Files you opened or saved, kept on this Mac')}
            </span>
            <button
              type="button"
              onClick={() => {
                onClose();
                clearRecentFiles();
              }}
            >
              {tr('Clear Recent Files')}
            </button>
          </>
        ) : (
          <>
            {previewed ? (
              <div className="palette-path">
                <FileName className="palette-previewed" name={previewed.name} />
              </div>
            ) : (
              <PalettePath directory={directory} selected={context.selection.length} />
            )}
            <span className="palette-hint">
              <kbd>{palettePrefixes.shell}</kbd> {tr('shell ·')}{' '}
              <kbd>{palettePrefixes.settings}</kbd> {tr('settings')}
            </span>
          </>
        )}
      </div>
    </>
  );
}

function PalettePath({ directory, selected }: { directory: string; selected: number }) {
  return (
    <div className="palette-path">
      {selected > 0 && <span>{tr('{selected} selected ·', { selected })}</span>}
      <PathField path={directory} layout="line" />
    </div>
  );
}

/**
 * Typed paths, calculations and command arguments take priority. Frequent folders follow
 * commands so learned destinations cannot push a matching action out of reach.
 */
function useSmartRows(
  query: string,
  context: CommandContext,
  directory: string,
  onDelegate?: (directory: string, goal: string) => void,
): ResolvedCommand[] {
  const registry = useCommands();
  const workspace = useWorkspace();
  const home = getState().bootstrap.home;
  const intent = useMemo(() => paletteIntent(query, home, directory), [query, home, directory]);
  const folderQuery = intent?.kind === 'jump' ? intent.text : !intent ? query : '';
  const folders = useFolderSuggestions(
    folderQuery,
    (!intent || intent.kind === 'jump') && !!folderQuery.trim(),
    intent?.kind === 'jump' ? 'jump' : 'habit',
  );
  const [listing, setListing] = useState<{ directory: string; entries: FileEntry[] }>();
  const listed = intent?.kind === 'path' ? intent.directory : '';
  useEffect(() => {
    if (!listed) return;
    let live = true;
    const timer = setTimeout(() => {
      void window.viewer
        .list(listed)
        .then((result) => {
          if (live) setListing({ directory: listed, entries: result.entries });
        })
        .catch(() => {
          if (live) setListing({ directory: listed, entries: [] });
        });
    }, 80);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [listed]);
  const open =
    (path: string, folderOnly = false) =>
    async (invocation: CommandContext) => {
      const target = {
        paneID: context.paneID,
        workspaceID: context.workspaceID,
        modelRequest: invocation.modelRequest,
      };
      if (!folderOnly || path === trashLocation) return workspace.openPath(path, target);
      let entry: FileEntry;
      try {
        entry = await window.viewer.stat(path);
        if (!entry.directory) throw new Error(tr('This folder was moved or deleted.'));
      } catch (error) {
        const missing = /^(?:ENOENT|ENOTDIR|ENODEV|ENXIO)|^This folder was moved or deleted\./.test(
          errorText(error),
        );
        if (!missing) throw error;
        offerToForgetFolder(path);
        return;
      }
      if (activeWorkspace().id !== context.workspaceID) return;
      await workspace.openPath(entry.path, target);
    };
  const sourceID = useMemo(() => `smart:${crypto.randomUUID()}`, []);
  const row = (
    id: string,
    definition: Omit<CommandDefinition, 'id' | 'when' | 'remember' | 'primary'>,
  ): CommandDefinition => ({
    ...definition,
    id: smartRowID(id),
    primary: true,
    remember: false,
    when: () => true,
  });
  const definitions: CommandDefinition[] = (() => {
    if (!intent || intent.kind === 'jump')
      return folders.paths.map((path) =>
        row(`folder:${path}`, {
          label: path.split('/').pop() || path,
          detail: path,
          group: intent?.kind === 'jump' ? 'Go' : 'Frequent folders',
          icon: 'folder',
          run: open(path, true),
        }),
      );
    if (intent.kind === 'calc') {
      const value = calculate(intent.expression);
      if (value === undefined) return [];
      const text = Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(12)));
      return [
        row('calc', {
          label: `= ${text}`,
          detail: tr('Copy the result'),
          group: 'Calculator',
          icon: 'copy',
          run: () => copyText(text),
        }),
      ];
    }
    if (intent.kind === 'path') {
      const entries = listing?.directory === intent.directory ? listing.entries : [];
      const hidden = intent.partial.startsWith('.');
      return [
        ...(intent.partial
          ? []
          : [
              row(`path:${intent.directory}`, {
                label: intent.directory,
                detail: tr('Open this folder'),
                group: 'Go',
                icon: 'folder',
                run: open(intent.directory),
              }),
            ]),
        ...rankFiles(
          entries.filter((entry) => hidden || !entry.name.startsWith('.')),
          intent.partial,
          12,
        ).map((entry) =>
          row(`path:${entry.path}`, {
            label: entry.name,
            detail: entry.parent,
            group: 'Go',
            icon: entry.directory ? 'folder' : 'file',
            run: open(entry.path),
          }),
        ),
      ];
    }
    const name = intent.text;
    const selected = context.selection;
    if (intent.command === 'delegate') {
      if (!onDelegate || !directory || name.length > 12000) return [];
      return [
        row('delegate', {
          label: 'Review Assignments…',
          detail: homeText(directory, home),
          group: 'Workspace',
          icon: 'tasks',
          humanOnly: true,
          run: () => onDelegate(directory, name),
        }),
      ];
    }
    if (intent.command === 'go-to')
      return [
        row('go', {
          label: tr('Go to {homeText}', { homeText: homeText(name, home) }),
          // Quoted words suppress tilde expansion in the command line.
          detail: `:e ${escapeWord(pathInputText(name, home))}`,
          group: 'Go',
          icon: 'folder',
          run: open(name),
        }),
      ];
    if (intent.command === 'rename')
      return selected.length === 1
        ? [
            row('rename', {
              label: tr('Rename “{name}” to “{name2}”', { name: selected[0]!.name, name2: name }),
              detail: tr(':mv {quoteWord}', { quoteWord: quoteWord(name) }),
              group: 'Files',
              icon: 'rename',
              run: async () => {
                await window.viewer.operate({ kind: 'rename', name, sources: [selected[0]!.path] });
              },
            }),
          ]
        : [];
    if (!context.directory) return [];
    const kind = intent.command === 'new-folder' ? 'mkdir' : 'mkfile';
    return [
      row(intent.command, {
        label: `${kind === 'mkdir' ? tr('New Folder') : tr('New File')} “${name}”`,
        detail: `:${kind === 'mkdir' ? 'mkdir' : 'touch'} ${quoteWord(name)} · ${homeText(context.directory, home)}`,
        group: 'Files',
        icon: kind === 'mkdir' ? 'folder' : 'file',
        run: async () => {
          await window.viewer.operate({ kind, name, sources: [], destination: context.directory });
        },
      }),
    ];
  })();
  useCommandSource(
    sourceID,
    {
      context: () => context,
      definitions: () => definitions,
      valid: (invocation) => invocation.workspaceID === activeWorkspace().id,
    },
    // the palette's context is a new object each render: republishing on it never settled
    [intent, listing, folders.paths],
  );
  return definitions.length ? registry.list({ sources: [sourceID] }) : [];
}

/** File listing, watches and recursive search exist only while the file finder is open. */
function FileFinder({
  context,
  directory,
  onCommands,
  onClose,
}: {
  context: CommandContext;
  directory: string;
  onCommands(): void;
  onClose(): void;
}) {
  const registry = useCommands();
  const workspace = useWorkspace();
  useCommandRevision();
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'folder' | 'subfolders' | 'all'>('folder');
  const subtree = scope === 'subfolders';
  const [saving, setSaving] = useState(false);
  const [content, setContent] = useState(false);
  const indexedMode = scope === 'all' || content;
  const contentRoots = useViewer((state) => state.settings.settings.search.contentRoots);
  const indexed = useIndexedSearch(
    query,
    scope === 'all' ? undefined : directory,
    indexedMode,
    context.folder?.showHidden || false,
    0,
    content,
    scope !== 'folder',
  );
  const listing = useFolder(directory);
  const search = useSearch(
    directory,
    query,
    subtree && !content,
    context.folder?.showHidden || false,
  );
  const sourceID = useMemo(() => `finder:${crypto.randomUUID()}`, []);
  // the file query language here too: terms filter, the words rank the names
  const finderQuery = useFileQuery(query, directory);
  const matches = useMemo(() => {
    if (indexedMode) return indexed.result?.entries || [];
    if (subtree && query.trim()) return search.entries;
    const terms = withoutTopWords(finderQuery.query);
    return rankFiles(
      listing.entries.filter(
        (entry) =>
          (context.folder?.showHidden || !entry.hidden) &&
          (!terms.root || matchesQuery(terms, entry, finderQuery.facts)),
      ),
      terms.root ? topWords(finderQuery.query).join(' ') : query,
    );
  }, [
    listing.entries,
    search.entries,
    indexed.result,
    indexedMode,
    subtree,
    query,
    finderQuery,
    context.folder?.showHidden,
  ]);
  const fileCommands: CommandDefinition[] = matches.map((entry) => ({
    id: `find-result:${entry.path}`,
    label: entry.name,
    group: 'Files',
    icon: entry.directory ? 'folder' : 'file',
    detail: entry.parent === directory ? undefined : entry.parent,
    primary: true,
    remember: false,
    when: () => true,
    run: async () => {
      const resolved = await window.viewer.stat(entry.path);
      if (activeWorkspace().id !== context.workspaceID) return;
      await workspace.openPath(resolved.path, {
        paneID: context.paneID,
        workspaceID: context.workspaceID,
      });
    },
  }));
  useCommandSource(
    sourceID,
    {
      context: () => context,
      definitions: () => fileCommands,
      valid: (invocation) => invocation.workspaceID === activeWorkspace().id,
    },
    [matches],
  );
  const rows = registry.list({ sources: [sourceID] });
  const select = (command: ResolvedCommand) => {
    // Capture its handler before close releases the ephemeral source.
    void registry.run(command).catch(report);
    onClose();
  };
  return (
    <>
      <CommandResults
        query={query}
        onQuery={setQuery}
        rows={rows}
        onSelect={select}
        onClose={onClose}
        label={tr('Find file by name')}
        listLabel="Files"
        empty={
          (indexedMode ? indexed.running : subtree ? search.running : listing.loading)
            ? tr('Searching…')
            : tr('No matching files')
        }
        placeholder={content ? tr('Find in indexed document text…') : tr('Find by filename…')}
        leading={<IconButton icon="left" label={tr('Back to commands')} onClick={onCommands} />}
      />
      <div className="palette-context">
        <PalettePath directory={directory} selected={context.selection.length} />
        <ChoiceButton
          label={tr('Search scope')}
          value={scope}
          choices={[
            { value: 'folder', label: tr('This Folder') },
            { value: 'subfolders', label: tr('Subfolders') },
            { value: 'all', label: tr('Indexed Locations') },
          ]}
          onChoose={(value) => setScope(value as typeof scope)}
        />
        <label className="search-content-option">
          <input
            type="checkbox"
            checked={content}
            onChange={(event) => setContent(event.target.checked)}
          />
          {tr('Document text')}
        </label>
        <button
          disabled={!query.trim()}
          onClick={() => {
            workspace.newSearch(
              query,
              undefined,
              scope === 'all' ? undefined : directory,
              scope !== 'folder',
              content,
            );
            onClose();
          }}
        >
          {tr('Open Results')}
        </button>
        <button disabled={!query.trim()} onClick={() => setSaving(true)}>
          {tr('Save Search…')}
        </button>
        {search.running && (
          <IconButton icon="stop" label={tr('Cancel search')} onClick={search.cancel} />
        )}
      </div>
      {content && !contentRoots.length && (
        <p className="inline-warning">
          {tr('Document text isn’t indexed. Turn it on for a location in Settings → Search.')}
        </p>
      )}
      {content && indexed.result?.indexed === false && (
        <p className="inline-warning">{tr('This folder is outside the indexed locations.')}</p>
      )}
      {/* its line stays while nothing is searching, so the palette keeps its height as results
          arrive */}
      <p
        className="inline-warning palette-searching"
        role="status"
        data-active={!!(indexed.result?.status.running || search.running)}
      >
        {indexed.result?.status.running || search.running ? tr('Still searching…') : ''}
      </p>
      {indexed.error && indexedMode && (
        <p className="inline-warning" role="alert">
          {trMessage(indexed.error)}
        </p>
      )}
      {saving && (
        <NameDialog
          title={tr('Save Search')}
          action={tr('Save')}
          initial={searchName(query)}
          maxLength={searchNameLength}
          onClose={() => setSaving(false)}
          onSubmit={async (name) => {
            const state = getState();
            const problem = savedSearchProblem(query, state.settings.settings.savedSearches.length);
            if (problem) throw new Error(problem);
            await window.viewer.settingsPatch(
              [
                {
                  path: 'settings.savedSearches',
                  value: [
                    ...state.settings.settings.savedSearches,
                    {
                      id: crypto.randomUUID(),
                      name,
                      query,
                      root: scope === 'all' ? undefined : directory,
                      recursive: scope !== 'folder',
                      content,
                    },
                  ],
                },
              ],
              state.settings.revision,
            );
          }}
        />
      )}
      {listing.error && (
        <p className="inline-warning" role="alert">
          {trMessage(listing.error)}
        </p>
      )}
    </>
  );
}

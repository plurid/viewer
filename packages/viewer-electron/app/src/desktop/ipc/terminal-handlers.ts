import type { DefinitionCommands } from '@/desktop/workspaces/definition-commands';
import type { DeclaredCommands } from '@/desktop/terminals/declared-commands';
import type { DeclaredStarts } from '@/desktop/terminals/declared-starts';
import { randomUUID } from 'node:crypto';
import type { CustomAction } from '@/domain/automation/actions';
import type { ApiHandlers } from './schemas';
import type { Terminals } from '@/desktop/terminals/terminals';
import type { ExternalTerminals } from '@/desktop/terminals/terminal-launch';
import type { Executions } from '@/desktop/actions/executions';
import type { GitActions } from '@/desktop/comparison/git-actions';
import type { GitTargetWindow } from '@/desktop/comparison/git-target';
import { bindManualTarget } from '@/desktop/actions/manual-target';
import type { JournalActivity } from '@/desktop/journal/activity';
import type { FileAccess } from '@/desktop/files/file-access';
import type { SettingsService } from '@/desktop/preferences/settings';

type TerminalHandlers = Pick<
  ApiHandlers,
  | 'terminalApplication'
  | 'terminalExternal'
  | 'terminalStart'
  | 'terminalStartAll'
  | 'terminalRunning'
  | 'terminalStatus'
  | 'terminalDefinitionCommand'
  | 'terminalCount'
  | 'terminalWrite'
  | 'terminalResize'
  | 'terminalAck'
  | 'terminalClose'
  | 'customExecute'
  | 'runCommand'
  | 'declaredCommands'
  | 'terminalDeclaredCommand'
  | 'terminalDeclaredStart'
  | 'commandDraft'
  | 'executionList'
  | 'executionCancel'
>;
interface TerminalPorts {
  home: string;
  declaredCommands: Pick<DeclaredCommands, 'list' | 'record' | 'revision'>;
  declaredStarts: Pick<DeclaredStarts, 'start' | 'inspect'>;
  definitionCommands: Pick<DefinitionCommands, 'start' | 'startAll' | 'inspect' | 'pending'>;
  terminals: Pick<
    Terminals,
    'start' | 'write' | 'resize' | 'ack' | 'stop' | 'running' | 'count' | 'status' | 'onServer'
  >;
  external: Pick<ExternalTerminals, 'application' | 'open'>;
  executions: Pick<Executions, 'start' | 'startManual' | 'list' | 'cancel'>;
  gitActions: Pick<GitActions, 'stop'>;
  activity: Pick<JournalActivity, 'cancelGit'>;
  fileAccess: Pick<FileAccess, 'require'>;
  settings: Pick<SettingsService, 'snapshot'>;
  isAgent(owner: number): boolean;
  gitWindow(owner: number): GitTargetWindow | undefined;
  isViewer(owner: number): boolean;
  isSettings(owner: number): boolean;
  originID(owner: number): string | undefined;
  openSettings(focus: string): Promise<void>;
}

/** Programs run only on the person's request. A command a workspace drafts is reviewed and saved
 * in Settings, which takes the draft once. */
export function createTerminalHandlers(ports: TerminalPorts): TerminalHandlers {
  let pendingDraft: CustomAction | undefined;
  const requirePerson = (owner: number) => {
    if (ports.isAgent(owner) || !ports.isViewer(owner))
      throw new Error('Declared commands require a person in a workspace window.');
  };
  return {
    terminalApplication: () => ports.external.application(),
    terminalExternal: async ([cwd, tmux]) => {
      await ports.fileAccess.require([cwd]);
      return ports.external.open(cwd, tmux);
    },
    terminalStart: ([request, reference], owner) =>
      reference
        ? ports.definitionCommands.start(owner, request, reference)
        : ports.terminals.start(request, owner),
    terminalStartAll: ([items], owner) => ports.definitionCommands.startAll(owner, items),
    terminalRunning: ([request], owner) => ports.terminals.running(request, owner, false),
    terminalStatus: async ([request, wait], owner) =>
      (await ports.definitionCommands.pending(request, owner, wait)) ??
      ports.terminals.status(request, owner, wait),
    terminalDefinitionCommand: ([request, reference], owner) =>
      ports.definitionCommands.inspect(owner, request, reference),
    terminalCount: ([workspaceID], owner) => ports.terminals.count(workspaceID, owner),
    terminalWrite: async ([id, data], owner) => {
      // what reaches a shell on a server is typed by the person, never sent by an agent's command
      if (ports.isAgent(owner) && ports.terminals.onServer(id))
        throw new Error('Terminal is no longer available.');
      return ports.terminals.write(id, data, owner);
    },
    terminalResize: ([id, cols, rows], owner) => ports.terminals.resize(id, cols, rows, owner),
    terminalAck: ([id, bytes], owner) => ports.terminals.ack(id, bytes, owner),
    terminalClose: ([id], owner) => {
      ports.gitActions.stop(id, owner);
      ports.terminals.stop(id, owner);
      ports.activity.cancelGit(id, ports.originID(owner));
    },
    customExecute: async ([actionID, target, values, expectedAction], owner) => {
      // never on an agent's request: its approval was for a recipe or a command, not a program
      if (ports.isAgent(owner)) throw new Error('Agents cannot run programs or shell scripts.');
      return ports.executions.start(actionID, target, values, owner, expectedAction);
    },
    runCommand: async ([script, input], owner) => {
      if (ports.isAgent(owner)) throw new Error('Agents cannot run shell commands.');
      if (!ports.isViewer(owner)) throw new Error('Run commands from a workspace window.');
      const target = await bindManualTarget(input, ports.gitWindow(owner), ports.home);
      requirePerson(owner);
      const revision = ports.declaredCommands.revision;
      const receipt = await ports.executions.startManual(script, target, owner);
      if (!ports.isAgent(owner) && ports.isViewer(owner)) {
        // Reference persistence must not turn an already-started command into an apparent failure.
        void ports.declaredCommands.record(target.directory, script, revision).catch(() => {});
      }
      return receipt;
    },
    declaredCommands: async ([directory], owner) => {
      requirePerson(owner);
      const value = await ports.declaredCommands.list(directory);
      requirePerson(owner);
      return value;
    },
    terminalDeclaredCommand: ([request, reference], owner) => {
      requirePerson(owner);
      return ports.declaredStarts.inspect(owner, request, reference);
    },
    terminalDeclaredStart: ([request, reference], owner) => {
      requirePerson(owner);
      return ports.declaredStarts.start(owner, request, reference);
    },
    commandDraft: async ([request], owner) => {
      if (request) {
        if (!ports.isViewer(owner))
          throw new Error('Create a command draft from a workspace window.');
        const settings = ports.settings.snapshot().settings;
        const profile = settings.terminals.profiles.find(
          (item) => item.id === settings.terminals.profileID,
        );
        pendingDraft = {
          id: randomUUID(),
          name: request.name,
          aliases: [],
          icon: 'terminal',
          shortcut: '',
          order: settings.customActions.length,
          pinned: false,
          when: { target: 'any', extensions: [], min: 0, max: 2000 },
          executor: {
            kind: 'shell',
            executable: profile?.executable || process.env.SHELL || '/bin/sh',
            script: request.script,
            perItem: false,
          },
        };
        await ports.openSettings('settings.customActions');
        return;
      }
      if (!ports.isSettings(owner)) throw new Error('Review command drafts in Settings.');
      const draft = pendingDraft;
      pendingDraft = undefined;
      return draft;
    },
    executionList: (_args, owner) => ports.executions.list(owner),
    executionCancel: ([id], owner) => ports.executions.cancel(id, owner),
  };
}

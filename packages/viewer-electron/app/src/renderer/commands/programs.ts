import { tr } from '@/domain/language/text';
import { effectiveWindowSettings } from '@/renderer/state/effective-ui';
import { parseCommandLine, plainCommandID, resolveName } from '@/domain/command-line/verbs';
import { modelLineCommandProblem } from '@/domain/agents/safety';
import { sameJSON } from '@/domain/json';
import { withArguments } from '@/domain/command-line/lex';
import type { CommandContext, CommandDefinition } from './registry';
import {
  actionAvailable,
  actionInputs,
  terminalDirectory,
  workflowProgram,
} from '@/domain/automation/actions';
import { requestParameters } from './ActionParameters';
import { executeAction } from './execute-action';
import { activeWorkspace, getState } from '@/renderer/state/store';
import { newPlaneFolder } from '@/domain/services';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import type { WorkspaceController } from '@/renderer/workspace/context';
import { requestAction } from '@/renderer/actions/commands';
import type { IconName } from '@/renderer/ui/Icon';
import { captureTarget, toolFiles } from './target';
import { localServerCommands } from '@/renderer/local-servers/commands';
import { codeCommands } from '@/renderer/codes/commands';
import { layoutCommands } from '@/renderer/layout/commands';
import { checkCommands, checkResultCommands } from '@/renderer/fabrication/commands';
import { editableMedia } from '@/domain/operations/transforms';
import { transformableImage } from '@/domain/operations/image-conversions';
import { optimizable } from '@/domain/operations/optimization';
import type { FileEntry } from '@/domain/contracts';
import {
  exportPresetCatalog,
  exportPresetAvailable,
  type ImageExportPreset,
  type PDFExportPreset,
} from '@/domain/operations/export-presets';
import { sendWindowEvent } from '@/renderer/app/window-events';
import { withAgentDispatch } from '@/renderer/app/agent-dispatch';
import { runLine } from '@/renderer/command-line/run';
import type { LineDispatch, LineHost } from '@/renderer/command-line/host';
export { captureTarget } from './target';
export interface ProgramTools {
  showTasks?(target?: ReturnType<typeof captureTarget>): void;
  branchTask?(target: ReturnType<typeof captureTarget>): void;
  showNotes?(): void;
  showAgentSessions?(directory?: string): void;
  observe?(directory: string): void;
  showWork?(directory: string, runs: boolean): void;
  previewCompatibility?(target: ReturnType<typeof captureTarget>): void;
  runCommand?(target: ReturnType<typeof captureTarget>): void;
  showServers?(): void;
  newBrowser?(paneID?: string): void;
  imageTools?(files: FileEntry[], paneID?: string, preset?: ImageExportPreset): void;
  optimizeFiles?(files: FileEntry[], paneID?: string, preset?: PDFExportPreset): void;
  pdfTools?(files: FileEntry[], paneID?: string): void;
}
export function programCommands(
  workspace: WorkspaceController,
  /** `false` when no command of that ID is available here. */
  invoke: (id: string, context: CommandContext) => Promise<boolean | void>,
  terminalName?: string,
  /** The context as it is now: a sequence's later steps act where the earlier ones left it. */
  live?: () => CommandContext,
  /** A step with words (`vs ~/Documents`), run by the command line. */
  lineHost?: () => LineHost | null,
  tools: ProgramTools = {},
): CommandDefinition[] {
  const { showServers, newBrowser, imageTools, optimizeFiles, pdfTools } = tools;
  const agentDispatch = (context: CommandContext): LineDispatch | undefined =>
    context.agentDispatchID || context.agentDispatchDeadline !== undefined
      ? {
          ...(context.agentDispatchID ? { id: context.agentDispatchID } : {}),
          ...(context.agentDispatchDeadline !== undefined
            ? { deadline: context.agentDispatchDeadline }
            : {}),
        }
      : undefined;
  const customInvoke = (id: string, context: CommandContext) => {
    if (id === 'network-sharing')
      throw new Error(tr('Network sharing cannot run from a custom action. Choose it directly.'));
    return invoke(id, { ...context, invocation: 'custom-action' });
  };
  const customLine = async (text: string, context: CommandContext) => {
    for (const step of parseCommandLine(text)) {
      const name = resolveName(step.name);
      if (name.kind === 'user' || (name.kind === 'id' && name.id.startsWith('custom.')))
        throw new Error(tr('A custom action cannot call another custom action or named command.'));
      if (name.kind === 'id' && name.id === 'network-sharing')
        throw new Error(tr('Network sharing cannot run from a custom action. Choose it directly.'));
    }
    const host = lineHost?.();
    if (!host) return { ok: false, message: tr('Command line unavailable.') };
    return runLine(
      text,
      { ...host, agent: agentDispatch(context), invocation: 'custom-action' },
      context.modelRequest,
    );
  };
  const folder = (context: CommandContext) => !!context.directory || !!context.folder;
  const branchTasksAvailable = () =>
    !!tools.branchTask && getState().bootstrap.gitActionsAvailable !== false;
  const target = (context: CommandContext) => {
    const captured = captureTarget(context, workspace);
    return { ...captured, directory: terminalDirectory(captured.directory, captured.selection) };
  };
  return [
    {
      id: 'preview-compatibility',
      label: 'Preview Compatibility…',
      group: 'Files',
      icon: 'file',
      humanOnly: true,
      aliases: [
        'supported extensions',
        'format coverage',
        'unsupported files',
        'file types',
        'what can i preview',
      ],
      detail: tr('Check which previews are available for this folder or selection.'),
      when: (context) =>
        !!tools.previewCompatibility &&
        (context.scope === 'folder' ||
          context.scope === 'files' ||
          context.scope === 'preview' ||
          context.scope === 'window') &&
        folder(context),
      run: (context) =>
        tools.previewCompatibility?.(
          captureTarget({ ...context, selection: toolFiles(context) }, workspace),
        ),
    },
    {
      id: 'inspect-window',
      label: 'Inspect Window…',
      group: 'Workspace',
      icon: 'eye',
      humanOnly: true,
      aliases: [
        'watch a window',
        'select a region',
        'observe an app',
        'screenshot',
        'window watch',
        'watch for text',
        'screen capture',
      ],
      detail: tr('Choose a region of another app to inspect or watch.'),
      when: () => !!tools.observe && getState().bootstrap.platform === 'darwin',
      run: (context) =>
        tools.observe?.(
          context.directory ||
            context.folder?.path ||
            context.subject?.parent ||
            getState().bootstrap.home,
        ),
    },
    {
      id: 'delegate-work',
      label: 'Delegate Work…',
      group: 'Workspace',
      icon: 'tasks',
      humanOnly: true,
      aliases: [
        'ask agents',
        'start a batch',
        'assign a reviewer',
        'agent coordinator',
        'project notes',
      ],
      detail: tr('Prepare a brief and choose who works on it.'),
      when: (context) => !!tools.showWork && folder(context),
      run: (context) => tools.showWork?.(context.directory || context.folder?.path || '', false),
    },
    {
      id: 'agent-runs',
      label: 'Agent Runs…',
      group: 'Workspace',
      icon: 'tasks',
      humanOnly: true,
      aliases: [
        'stop a batch',
        'agent progress',
        'running agents',
        'finish this batch',
        'finish this batch and stop',
        'agent usage',
        'quota remaining',
        'retry unfinished',
      ],
      when: () => !!tools.showWork,
      run: (context) => tools.showWork?.(context.directory || context.folder?.path || '', true),
    },
    {
      id: 'where-are-we',
      humanOnly: true,
      label: 'Where Are We?',
      group: 'Workspace',
      icon: 'tasks',
      aliases: [
        'all projects',
        'agent overview',
        'where are we with everything',
        'where are we with everything?',
        'what needs my attention',
        'status across projects',
        'project history',
        'Claude Code',
        'Codex',
        'Antigravity',
        'agy',
      ],
      when: () => !!tools.showAgentSessions,
      run: () => tools.showAgentSessions?.(),
    },
    {
      id: 'agent-sessions',
      humanOnly: true,
      label: 'Agent Sessions…',
      group: 'Workspace',
      icon: 'command',
      aliases: ['agent conversations', 'codex sessions', 'claude sessions'],
      when: () => !!tools.showAgentSessions,
      run: (context) => tools.showAgentSessions?.(context.directory),
    },
    {
      id: 'new-task-from-branch',
      label: 'New Task from Branch…',
      group: 'Workspace',
      icon: 'folder',
      aliases: ['branch task', 'task worktree', 'new development task'],
      when: (context) => branchTasksAvailable() && !!context.folder && folder(context),
      run: (context) => {
        if (branchTasksAvailable()) tools.branchTask?.(target(context));
      },
    },
    {
      id: 'open-tasks',
      label: 'Tasks…',
      group: 'Workspace',
      icon: 'tasks',
      aliases: ['task areas', 'task context', 'command history'],
      when: () => !!tools.showTasks,
      run: () => tools.showTasks?.(),
    },
    {
      id: 'new-task-area',
      label: 'New Task Area…',
      group: 'Workspace',
      icon: 'tasks',
      aliases: ['task', 'branch workspace', 'task context'],
      when: (context) => !!tools.showTasks && !!context.folder && folder(context),
      run: (context) => tools.showTasks?.(target(context)),
    },
    ...(['note', 'checklist'] as const).map((kind): CommandDefinition => ({
      id: 'new-' + kind + '-plane',
      label: kind === 'note' ? tr('New Note Plane') : tr('New Checklist Plane'),
      group: 'Text',
      icon: kind === 'note' ? 'text' : 'check',
      aliases: [kind, 'markdown'],
      when: () => activeWorkspace().panes.length < 200,
      run: (context) => workspace.newNote(kind, context.directory, context.paneID),
    })),
    {
      id: 'open-notes',
      label: 'Notes…',
      group: 'Text',
      icon: 'text',
      aliases: ['saved notes', 'checklists', 'reopen note'],
      when: () => !!tools.showNotes,
      run: () => tools.showNotes?.(),
    },
    ...localServerCommands(workspace, showServers),
    ...exportPresetCatalog.map((preset): CommandDefinition => ({
      id: preset.id,
      label: preset.name,
      group: 'Export',
      icon: preset.kind === 'image' ? 'image' : preset.kind === 'pdf' ? 'pdf' : 'audio',
      aliases: [preset.description, 'export preset'],
      when: (context) =>
        exportPresetAvailable(preset, toolFiles(context)) &&
        (preset.kind === 'image' ? !!imageTools : preset.kind === 'pdf' ? !!optimizeFiles : true),
      run: (context) => {
        const files = structuredClone(toolFiles(context));
        if (preset.kind === 'image') return imageTools?.(files, context.paneID, preset.preset);
        if (preset.kind === 'pdf') return optimizeFiles?.(files, context.paneID, preset.preset);
        return workspace.openMedia(
          files.map((file) => file.path),
          context.paneID,
          true,
          'extract-audio',
        );
      },
    })),
    {
      id: 'pdf-tools',
      label: 'PDF Tools…',
      group: 'Files',
      icon: 'file',
      aliases: ['merge pdf', 'split pdf', 'extract pages', 'rotate pages', 'reorder pages'],
      when: (context) => {
        const files = toolFiles(context);
        return (
          !!pdfTools &&
          files.length > 0 &&
          files.length <= 16 &&
          files.every((file) => file.kind === 'file' && file.extension.toLowerCase() === 'pdf')
        );
      },
      run: (context) => pdfTools?.(structuredClone(toolFiles(context)), context.paneID),
    },
    {
      id: 'optimize-files',
      label: 'Optimize…',
      group: 'Files',
      icon: 'archive',
      primary: true,
      aliases: [
        'minify',
        'reduce file size',
        'compress pdf',
        'optimize images',
        'minimize',
        'shrink',
      ],
      when: (context) => {
        const files = toolFiles(context);
        return (
          !!optimizeFiles && files.length > 0 && files.length <= 1000 && files.every(optimizable)
        );
      },
      run: (context) => optimizeFiles?.(structuredClone(toolFiles(context)), context.paneID),
    },
    {
      id: 'edit-media',
      label: 'Edit Media…',
      group: 'Files',
      icon: 'video',
      aliases: ['trim', 'join clips', 'extract audio', 'mute video', 'mix audio', 'media editor'],
      when: (context) => {
        const files = toolFiles(context);
        return files.length > 0 && files.length <= 16 && files.every(editableMedia);
      },
      run: (context) =>
        workspace.openMedia(
          toolFiles(context).map((file) => file.path),
          context.paneID,
        ),
    },
    ...layoutCommands(workspace),
    ...codeCommands(workspace),
    ...checkCommands(workspace),
    ...checkResultCommands(workspace),
    {
      id: 'image-tools',
      label: 'Image Tools…',
      group: 'Images',
      icon: 'image',
      aliases: ['webp', 'avif', 'resize', 'crop', 'convert images', 'quality'],
      when: (context) => {
        const files = toolFiles(context);
        return (
          !!imageTools &&
          files.length > 0 &&
          files.length <= 1000 &&
          files.every((file) => file.kind === 'file' && transformableImage(file))
        );
      },
      run: (context) => imageTools?.(structuredClone(toolFiles(context)), context.paneID),
    },
    {
      id: 'open-browser-plane',
      label: 'Open Web Page…',
      group: 'Workspace',
      icon: 'external',
      aliases: ['browser', 'website', 'url', 'web page'],
      when: () => !!newBrowser,
      run: (context) => newBrowser?.(context.paneID),
    },
    {
      id: 'command-progress',
      label: 'Command Progress',
      group: 'Terminal',
      icon: 'list',
      aliases: ['running commands', 'command output', 'background commands'],
      when: () => true,
      run: () => {
        sendWindowEvent('viewer:command-progress');
      },
    },
    {
      id: 'run-command',
      label: 'Run Command…',
      group: 'Terminal',
      icon: 'command',
      aliases: ['shell command', 'run in folder', 'execute', 'git init'],
      when: (context) => folder(context) && !!context.folder && !!tools.runCommand,
      run: (context) => tools.runCommand?.({ ...target(context), selection: [] }),
    },
    {
      id: 'open-terminal',
      label: () =>
        terminalName ? tr('Open in {terminalName}', { terminalName }) : tr('Open Terminal'),
      group: 'Terminal',
      icon: 'terminal',
      aliases: ['ot', 'terminal', 'iterm', 'shell'],
      when: folder,
      run: (context) => window.viewer.terminalExternal(target(context).directory, false),
    },
    {
      id: 'open-tmux',
      label: 'Open in tmux',
      group: 'Terminal',
      icon: 'terminal',
      aliases: ['tm', 'tmux', 'window'],
      when: folder,
      run: (context) => window.viewer.terminalExternal(target(context).directory, true),
    },
    {
      id: 'open-terminal-plane',
      label: 'Open Terminal Plane',
      group: 'Terminal',
      icon: 'terminal',
      primary: true,
      aliases: ['tp', 'terminal plane', 'shell plane'],
      when: folder,
      run: (context) => workspace.newTerminal(target(context)),
    },
    {
      id: 'new-terminal-plane',
      label: 'New Terminal Plane',
      group: 'Terminal',
      icon: 'terminal',
      aliases: ['nt', 'root terminal', 'new terminal', 'terminal', 'shell'],
      // a root plane of its own, from anywhere: Open terminal plane links one to a folder
      when: () => true,
      run: (context) => {
        const space = activeWorkspace();
        const owner = space.panes.find(
          (pane) => pane.id === (context.paneID || getState().activePane),
        );
        const current =
          context.directory ||
          context.folder?.path ||
          (owner?.type === 'folder' || owner?.type === 'terminal' ? owner.path : undefined);
        // a shell of this Mac: a server folder in front is no place for it (ADR 0023)
        const local = current && !hasRemoteLocationScheme(current) ? current : undefined;
        workspace.newTerminal({
          workspaceID: context.workspaceID || space.id,
          rootID: '',
          paneID: '',
          // where new planes start: Settings → Browsing
          directory: newPlaneFolder(
            effectiveWindowSettings(getState()).browsing,
            getState().bootstrap.home,
            local,
            space.panes.length === 0,
          ),
          selection: [],
        });
      },
    },
    {
      id: 'open-config',
      label: 'Open Configuration File',
      group: 'App',
      icon: 'settings',
      aliases: ['config', 'jsonc', 'oc'],
      when: () => true,
      run: () => window.viewer.configOpen(),
    },
    ...getState()
      .settings.settings.customActions.toSorted((a, b) => a.order - b.order)
      .map((action): CommandDefinition => ({
        id: 'custom.' + action.id,
        label: action.name,
        group: 'Actions',
        paletteFolder: action.folder,
        icon: (['terminal', 'command', 'rename', 'folder', 'external', 'code', 'copy'].includes(
          action.icon,
        )
          ? action.icon
          : 'command') as IconName,
        aliases: [...action.aliases, ...(action.folder ?? [])],
        shortcut: action.shortcut,
        primary: action.pinned,
        // a sequence runs anywhere a command can; the others act on a folder's selection
        when: (context) =>
          action.executor.kind === 'sequence' &&
          !folder(context) &&
          !action.when.directories?.length
            ? true
            : folder(context) && actionAvailable(action, captureTarget(context, workspace)),
        run: async (context) => {
          const executor = action.executor;
          const settings = getState().settings.settings;
          const current = settings.customActions.find(({ id }) => id === action.id);
          if (!current || (current !== action && !sameJSON(executor, current.executor)))
            throw new Error(tr('This custom action changed. Choose it again.'));
          if (context.modelRequest) {
            const reason = modelLineCommandProblem(
              'custom.' + action.id,
              settings.customActions,
              settings.layouts,
            );
            if (reason)
              throw new Error(
                tr('This request cannot run the command because {reason}.', { reason }),
              );
          }
          if (executor.kind === 'workflow') {
            if (context.agentDispatchID || context.agentDispatchDeadline !== undefined)
              throw new Error(tr('Only the person can run a workflow command.'));
            const actions = structuredClone(getState().settings.settings.customActions);
            const captured = captureTarget(context, workspace);
            const values = await requestParameters(action.name, actionInputs(action, actions));
            if (!values) return;
            for (const [index, step] of executor.steps.entries()) {
              try {
                if (activeWorkspace().id !== captured.workspaceID)
                  throw new Error(tr('The workspace changed. The workflow stopped.'));
                if (
                  !activeWorkspace().panes.some(
                    (pane) => pane.id === captured.paneID && pane.path === captured.panePath,
                  )
                )
                  throw new Error(
                    tr('The plane this started from changed, so the workflow stopped.'),
                  );
                if (step.kind === 'action') {
                  const child = workflowProgram(actions, step.actionID);
                  const currentChild = workflowProgram(
                    getState().settings.settings.customActions,
                    step.actionID,
                  );
                  if (!sameJSON(child, currentChild))
                    throw new Error(tr('The command changed. Run the workflow again.'));
                  if (!actionAvailable(child, captured))
                    throw new Error(
                      tr('This command doesn’t apply to the folder the workflow started in.'),
                    );
                  await executeAction(child, captured, values);
                } else {
                  const result = await customLine(step.line, context);
                  if (!result.ok) throw new Error(result.message || tr('Command did not finish.'));
                }
              } catch (error) {
                throw new Error(
                  tr('{name} stopped at step {value}: {value2}', {
                    name: action.name,
                    value: index + 1,
                    value2: error instanceof Error ? error.message : String(error),
                  }),
                );
              }
            }
            return;
          }
          if (executor.kind === 'sequence') {
            for (const [index, command] of executor.commands.entries()) {
              if (
                context.agentDispatchDeadline !== undefined &&
                Date.now() > context.agentDispatchDeadline
              )
                throw new Error(tr('The agent action timed out before finishing.'));
              if (command.startsWith('custom.'))
                throw new Error(tr('Custom actions cannot call another custom action.'));
              if (!plainCommandID(command)) {
                // run from a menu or a key, a named sequence has no words: $1… are empty
                const text = withArguments(command, [], executor.command ?? action.name);
                const result = await customLine(text, context);
                if (!result.ok)
                  throw new Error(
                    tr('“{name}” stopped at “{command}”{value}', {
                      name: action.name,
                      command,
                      value: result.message ? `: ${result.message}` : '.',
                    }),
                  );
                continue;
              }
              const step = index ? (live?.() ?? context) : context;
              const tagged =
                context.agentDispatchID ||
                context.agentDispatchDeadline !== undefined ||
                context.modelRequest
                  ? {
                      ...step,
                      ...(context.modelRequest ? { modelRequest: true } : {}),
                      ...(context.agentDispatchID
                        ? { agentDispatchID: context.agentDispatchID }
                        : {}),
                      ...(context.agentDispatchDeadline !== undefined
                        ? { agentDispatchDeadline: context.agentDispatchDeadline }
                        : {}),
                    }
                  : step;
              if ((await customInvoke(command, tagged)) === false)
                throw new Error(
                  tr('“{name}” stopped at “{command}”, which is not a command available here.', {
                    name: action.name,
                    command,
                  }),
                );
            }
            return;
          }
          if (executor.kind === 'builtin') {
            if (executor.command.startsWith('custom.'))
              throw new Error(tr('Custom actions cannot call another custom action.'));
            // an unknown or unavailable command did nothing, silently
            if ((await customInvoke(executor.command, context)) === false)
              throw new Error(
                tr('“{name}” runs “{command}”, which is not a command available here.', {
                  name: action.name,
                  command: executor.command,
                }),
              );
          } else if (executor.kind === 'recipe') {
            // it opened Run action with no recipe, whose Create did nothing
            if (!getState().settings.settings.recipes.some(({ id }) => id === executor.recipeID))
              throw new Error(
                tr(
                  'The recipe of “{name}” no longer exists. Choose another in Settings → Actions.',
                  { name: action.name },
                ),
              );
            requestAction(executor.recipeID, context);
          } else if (executor.kind === 'terminal')
            workspace.newTerminal(target(context), executor.profileID);
          else {
            const captured = captureTarget(context, workspace);
            const selected = structuredClone(action);
            const values = await requestParameters(selected.name, actionInputs(selected, []));
            if (values)
              await withAgentDispatch(context.agentDispatchID, () =>
                executeAction(selected, captured, values),
              );
          }
        },
      })),
  ];
}

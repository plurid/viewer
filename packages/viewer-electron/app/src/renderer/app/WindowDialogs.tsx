import { tr } from '@/domain/language/text';
import { Suspense, useRef, useState } from 'react';
import { lazyComponent } from '@/renderer/ui/lazy';
import type { CommandRequest } from '@/renderer/commands/registry';
import type { CapturedTarget, CustomAction } from '@/domain/automation/actions';
import { ActionParameters } from '@/renderer/commands/ActionParameters';
import type { FileEntry } from '@/domain/contracts';
import { plural } from '@/domain/plural';
import type { ImageExportPreset, PDFExportPreset } from '@/domain/operations/export-presets';
import type { WorkspaceController } from '@/renderer/workspace/context';
import type { TaskWorkflowDraft } from '@/domain/command-line/task';
import { Dialog, NameDialog } from '@/renderer/ui/primitives';
import { GoToFolderDialog } from '@/renderer/explorer/GoToFolderDialog';
import {
  captureCurrentLayout,
  saveLayoutTemplate,
} from '@/renderer/commands/window-commands/templates';
import { captureProfile, saveProfile } from '@/renderer/commands/window-commands/profiles';
import { commandName } from '@/renderer/command-line/names';
import { userCommands } from '@/renderer/command-line/run';
import {
  announce,
  deleteWorkspace,
  getState,
  newWorkspace,
  receiveSettings,
  renameShortcut,
  renameWorkspace,
  report,
  saveCollection,
  switchWorkspace,
  useViewer,
} from '@/renderer/state/store';
import { slugID } from '@/domain/ids';
import { DefinitionDialog } from '@/renderer/ui/workspace/DefinitionDialog';
import type { DefinitionDialogKind } from '@/renderer/ui/workspace/DefinitionDialog';
import type { WorkspaceTab } from '@/renderer/ui/workspace/WorkspacesDialog';
import { connectToServer } from '@/renderer/remote/connect';
import { importFolder } from '@/renderer/cameras/import-folder';
import { showInFolder } from '@/renderer/workspace/show-in-folder';

// each dialog's code loads the first time it opens
const BackupDialog = lazyComponent(() =>
  import('@/renderer/persistence/BackupDialog').then((module) => module.BackupDialog),
);
const CameraImport = lazyComponent(() =>
  import('@/renderer/cameras/CameraImport').then((module) => module.CameraImport),
);
const CapabilitiesDialog = lazyComponent(() =>
  import('@/renderer/commands/CapabilitiesDialog').then((module) => module.CapabilitiesDialog),
);
const CommitDialog = lazyComponent(() =>
  import('@/renderer/git/CommitDialog').then((module) => module.CommitDialog),
);
const WorktreesDialog = lazyComponent(() =>
  import('@/renderer/git/worktrees/WorktreesDialog').then((module) => module.WorktreesDialog),
);
const PreviewCompatibility = lazyComponent(() =>
  import('@/renderer/previews/PreviewCompatibility').then((module) => module.PreviewCompatibility),
);
const WorkDialog = lazyComponent(() =>
  import('@/renderer/agents/WorkDialog').then((module) => module.WorkDialog),
);
const SessionsDialog = lazyComponent(() =>
  import('@/renderer/chat/SessionsDialog').then((module) => module.SessionsDialog),
);
const ServersDialog = lazyComponent(() =>
  import('@/renderer/local-servers/ServersDialog').then((module) => module.ServersDialog),
);
const ObservationDialog = lazyComponent(() =>
  import('@/renderer/agents/ObservationDialog').then((module) => module.ObservationDialog),
);
const RunCommandDialog = lazyComponent(() =>
  import('@/renderer/terminals/RunCommandDialog').then((module) => module.RunCommandDialog),
);
const NotesDialog = lazyComponent(() =>
  import('@/renderer/notes/NotesDialog').then((module) => module.NotesDialog),
);
const ImageToolsDialog = lazyComponent(() =>
  import('@/renderer/media/ImageToolsDialog').then((module) => module.ImageToolsDialog),
);
const OptimizeDialog = lazyComponent(() =>
  import('@/renderer/media/OptimizeDialog').then((module) => module.OptimizeDialog),
);
const PDFToolsDialog = lazyComponent(() =>
  import('@/renderer/pdf-tools/PDFToolsDialog').then((module) => module.PDFToolsDialog),
);
const TaskRequestDialog = lazyComponent(() =>
  import('@/renderer/tasks/TaskRequestDialog').then((module) => module.TaskRequestDialog),
);
const WorkspaceBackgroundDialog = lazyComponent(() =>
  import('@/renderer/ui/workspace/WorkspaceBackgroundDialog').then(
    (module) => module.WorkspaceBackgroundDialog,
  ),
);
const ViewsDialog = lazyComponent(() =>
  import('@/renderer/ui/workspace/ViewsDialog').then((module) => module.ViewsDialog),
);
const WorkspacesDialog = lazyComponent(() =>
  import('@/renderer/ui/workspace/WorkspacesDialog').then((module) => module.WorkspacesDialog),
);
const TasksDialog = lazyComponent(() =>
  import('@/renderer/tasks/TasksDialog').then((module) => module.TasksDialog),
);
export type WindowDialog =
  | { type: 'task-request'; id: string; draft: TaskWorkflowDraft }
  | { type: 'backup' }
  | { type: 'capabilities'; request: CommandRequest }
  | { type: 'tasks'; target?: CapturedTarget }
  | { type: 'notes' }
  | { type: 'observation'; directory: string }
  | { type: 'agent-work'; directory: string; runs: boolean; goal?: string }
  | { type: 'agent-sessions'; directory?: string }
  | { type: 'preview-compatibility'; target: CapturedTarget }
  | { type: 'run-command'; target: CapturedTarget }
  | { type: 'servers' }
  | { type: 'browser'; paneID?: string }
  | { type: 'image-tools'; files: FileEntry[]; paneID?: string; preset?: ImageExportPreset }
  | { type: 'optimize'; files: FileEntry[]; paneID?: string; preset?: PDFExportPreset }
  | { type: 'pdf-tools'; files: FileEntry[]; paneID?: string }
  | {
      type: 'workspace';
      kind: 'new' | 'rename' | 'delete' | 'background' | 'manage' | DefinitionDialogKind;
      id: string;
      returnToManager?: boolean;
      tab?: WorkspaceTab;
    }
  | { type: 'view'; kind: 'save' | 'manage' }
  | { type: 'profile' | 'template' | 'go-to' | 'connect' | 'tag' }
  | { type: 'camera'; folder: string | undefined }
  | { type: 'macro'; commands: string[] }
  | { type: 'git-commit'; id: string; target: CapturedTarget }
  | { type: 'git-worktrees'; id: string; target: CapturedTarget }
  | { type: 'branch-task'; id: string; target: CapturedTarget }
  | { type: 'shortcut'; path: string; name: string };

/** Window-level dialogs have one owner; opening another replaces the previous request. */
export function WindowDialogs({
  dialog,
  onChange,
  onClose: closeRequest,
  workspace: controller,
  transitionWorkspace,
}: {
  dialog: WindowDialog | undefined;
  onChange(request: WindowDialog): void;
  onClose(request: WindowDialog | undefined): void;
  workspace: WorkspaceController;
  transitionWorkspace(change: () => Promise<void>): Promise<void>;
}) {
  const onClose = () => closeRequest(dialog);

  const [busy, setBusy] = useState(false);
  const workspaceDialog = dialog?.type === 'workspace' ? dialog : undefined;
  const targetWorkspace = useViewer((state) =>
    state.saved.workspaces.find((item) => item.id === workspaceDialog?.id),
  );
  const viewDialog = dialog?.type === 'view' ? dialog.kind : undefined;
  const profileDialog = dialog?.type === 'profile';
  const templateDialog = dialog?.type === 'template';
  const macroDraft = dialog?.type === 'macro' ? dialog.commands : undefined;
  const shortcutDialog = dialog?.type === 'shortcut' ? dialog : undefined;
  const goTo = dialog?.type === 'go-to';
  const connecting = dialog?.type === 'connect';
  // a WebDAV mount in progress ends when its Connect dialog closes
  const connectAttempt = useRef<AbortController | undefined>(undefined);
  const tagging = dialog?.type === 'tag';
  return (
    <>
      <ActionParameters />
      {/* a dialog's code loads as it first opens; nothing else waits for it */}
      <Suspense fallback={null}>
        {dialog?.type === 'task-request' && (
          <TaskRequestDialog
            key={dialog.id}
            initial={dialog.draft}
            onClose={onClose}
            openFolder={async (path) => {
              await controller.openPath(path);
            }}
          />
        )}
        {dialog?.type === 'backup' && (
          <BackupDialog workspace={controller} transition={transitionWorkspace} onClose={onClose} />
        )}
        {dialog?.type === 'capabilities' && (
          <CapabilitiesDialog request={dialog.request} onClose={onClose} />
        )}
        {dialog?.type === 'preview-compatibility' && (
          <PreviewCompatibility
            directory={dialog.target.directory}
            selection={dialog.target.selection}
            onClose={onClose}
          />
        )}
        {dialog?.type === 'observation' && (
          <ObservationDialog directory={dialog.directory} onClose={onClose} />
        )}
        {dialog?.type === 'agent-work' && (
          <WorkDialog
            directory={dialog.directory}
            runs={dialog.runs}
            goal={dialog.goal}
            suggest={!!dialog.goal}
            onClose={onClose}
          />
        )}
        {dialog?.type === 'agent-sessions' && (
          <SessionsDialog directory={dialog.directory} onClose={onClose} />
        )}
        {dialog?.type === 'notes' && <NotesDialog workspace={controller} onClose={onClose} />}
        {dialog?.type === 'tasks' && (
          <TasksDialog workspace={controller} target={dialog.target} onClose={onClose} />
        )}
        {dialog?.type === 'run-command' && (
          <RunCommandDialog target={dialog.target} onClose={onClose} />
        )}
        {dialog?.type === 'servers' && <ServersDialog workspace={controller} onClose={onClose} />}
        {dialog?.type === 'optimize' && (
          <OptimizeDialog
            key={JSON.stringify([dialog.files.map((file) => file.path), dialog.preset])}
            initial={dialog.preset}
            files={dialog.files}
            paneID={dialog.paneID}
            onClose={onClose}
          />
        )}
        {dialog?.type === 'pdf-tools' && (
          <PDFToolsDialog files={dialog.files} paneID={dialog.paneID} onClose={onClose} />
        )}
        {dialog?.type === 'image-tools' && (
          <ImageToolsDialog
            key={JSON.stringify([dialog.files.map((file) => file.path), dialog.preset])}
            initial={dialog.preset}
            files={dialog.files}
            paneID={dialog.paneID}
            onClose={onClose}
          />
        )}
        {dialog?.type === 'browser' && (
          <NameDialog
            title={tr('Open Web Page')}
            label={tr('Web address')}
            maxLength={8192}
            action={tr('Open')}
            onClose={onClose}
            onSubmit={(address) => {
              controller.openBrowser(address, dialog.paneID);
              onClose();
            }}
          />
        )}
        {(dialog?.type === 'git-worktrees' || dialog?.type === 'branch-task') && (
          <WorktreesDialog
            key={dialog.id}
            target={dialog.target}
            taskMode={dialog.type === 'branch-task'}
            workspace={controller}
            onClose={onClose}
          />
        )}
        {dialog?.type === 'git-commit' && (
          <CommitDialog
            key={dialog.id}
            directory={dialog.target.directory}
            onClose={onClose}
            onSubmit={(message) =>
              controller.newGitAction(dialog.target, { kind: 'commit', message })
            }
          />
        )}
        {workspaceDialog?.kind === 'background' && (
          <WorkspaceBackgroundDialog onClose={() => onClose()} />
        )}
        {workspaceDialog?.kind === 'manage' && (
          <WorkspacesDialog
            key={workspaceDialog.tab ?? 'open'}
            initialTab={workspaceDialog.tab}
            onClose={onClose}
            onOpen={(id) => transitionWorkspace(() => switchWorkspace(id))}
            onAction={(kind, id) => {
              const show = () => onChange({ type: 'workspace', kind, id, returnToManager: true });
              if (kind === 'reset' && id !== getState().saved.activeWorkspace)
                void transitionWorkspace(() => switchWorkspace(id))
                  .then(show)
                  .catch(report);
              else show();
            }}
          />
        )}
        {workspaceDialog &&
          targetWorkspace &&
          ['close', 'reset', 'save', 'save-as'].includes(workspaceDialog.kind) && (
            <DefinitionDialog
              key={workspaceDialog.kind + ':' + workspaceDialog.id}
              kind={workspaceDialog.kind as DefinitionDialogKind}
              workspace={targetWorkspace}
              controller={controller}
              onClose={() => onClose()}
            />
          )}
        {workspaceDialog &&
          !['close', 'reset', 'save', 'save-as'].includes(workspaceDialog.kind) &&
          workspaceDialog.kind !== 'delete' &&
          workspaceDialog.kind !== 'manage' &&
          workspaceDialog.kind !== 'background' && (
            <NameDialog
              title={workspaceDialog.kind === 'new' ? tr('New Workspace') : tr('Rename Workspace')}
              maxLength={100}
              initial={workspaceDialog.kind === 'rename' ? targetWorkspace?.name : ''}
              action={workspaceDialog.kind === 'new' ? tr('Create') : tr('Rename')}
              onClose={() => onClose()}
              onSubmit={async (name) => {
                name = name.trim();
                if (!name) throw new Error(tr('Enter a workspace name.'));
                if (workspaceDialog.kind === 'new') {
                  await transitionWorkspace(() => newWorkspace(name));
                } else if (targetWorkspace) renameWorkspace(name, targetWorkspace.id);
              }}
            />
          )}
        {workspaceDialog?.kind === 'delete' && targetWorkspace && (
          <Dialog
            title={tr('Delete workspace?')}
            onClose={() => {
              if (!busy) onClose();
            }}
          >
            <div className="dialog-copy">
              <p>
                {tr('Delete “{name}” and its {count}?', {
                  name: targetWorkspace.name,
                  count: plural(targetWorkspace.panes.length, 'open plane'),
                })}
              </p>
              <p>{tr('You can undo this while this window stays open.')}</p>
            </div>
            <footer>
              <button disabled={busy} onClick={() => onClose()}>
                {tr('Cancel')}
              </button>
              <button
                className="danger"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void transitionWorkspace(() => deleteWorkspace(targetWorkspace.id))
                    .then(() => onClose())
                    .catch(report)
                    .finally(() => setBusy(false));
                }}
              >
                {tr('Delete Workspace')}
              </button>
            </footer>
          </Dialog>
        )}
        {viewDialog === 'save' && (
          <NameDialog
            title={tr('Save View')}
            label={tr('View name')}
            maxLength={100}
            action={tr('Save')}
            onClose={() => onClose()}
            onSubmit={(name) => {
              name = name.trim();
              if (!name) throw new Error(tr('Enter a name for the view.'));
              controller.saveBookmark(name);
              onClose();
            }}
          />
        )}
        {profileDialog && (
          <NameDialog
            title={tr('Save Profile As')}
            label={tr('Profile name')}
            maxLength={100}
            action={tr('Save')}
            onClose={() => onClose()}
            onSubmit={async (name) => {
              name = name.trim();
              if (!name) throw new Error(tr('Enter a name for the profile.'));
              await saveProfile(captureProfile(name));
              onClose();
            }}
          />
        )}
        {templateDialog && (
          <NameDialog
            title={tr('Save Layout as Template')}
            label={tr('Layout name')}
            maxLength={100}
            action={tr('Save')}
            onClose={() => onClose()}
            onSubmit={async (name) => {
              name = name.trim();
              if (!name) throw new Error(tr('Enter a name for the layout.'));
              await saveLayoutTemplate(captureCurrentLayout(name));
              onClose();
            }}
          />
        )}
        {viewDialog === 'manage' && (
          <ViewsDialog workspace={controller} onClose={() => onClose()} />
        )}
        {macroDraft && (
          <NameDialog
            title={tr('Save Macro')}
            label={tr('Macro name')}
            initial={tr('Macro')}
            maxLength={100}
            action={tr('Save')}
            onClose={() => onClose()}
            onSubmit={async (name) => {
              name = name.trim();
              if (!name) throw new Error(tr('Enter a name for the macro.'));
              const actions = getState().settings.settings.customActions;
              const command = commandName(name);
              // a command sequence: it can be given a shortcut or a prefix key in Settings
              const action: CustomAction = {
                id: slugID(
                  `macro ${name}`,
                  'macro',
                  actions.map((item) => item.id),
                ),
                name,
                aliases: ['macro'],
                icon: 'command',
                shortcut: '',
                order: actions.length,
                pinned: false,
                when: { target: 'any', extensions: [], min: 0, max: 10000 },
                // its name as a command too, `:OpenDocs`, when no other has it
                executor: {
                  kind: 'sequence',
                  commands: macroDraft,
                  ...(command && !userCommands().has(command) ? { command } : {}),
                },
              };
              receiveSettings(
                await window.viewer.settingsPatch(
                  [{ path: 'settings.customActions', value: [...actions, action] }],
                  getState().settings.revision,
                ),
              );
              onClose();
              const kept = action.executor.kind === 'sequence' && action.executor.command;
              announce(
                kept
                  ? tr('Saved “{name}”; run it with :{kept}.', { name, kept })
                  : tr('Saved “{name}”.', { name }),
              );
            }}
          />
        )}
        {shortcutDialog && (
          <NameDialog
            title={tr('Rename Shortcut')}
            initial={shortcutDialog.name}
            maxLength={200}
            action={tr('Rename')}
            onClose={() => onClose()}
            onSubmit={(name) => renameShortcut(shortcutDialog.path, name)}
          />
        )}
        {goTo && (
          <GoToFolderDialog onClose={onClose} onOpen={(path) => controller.openPath(path)} />
        )}
        {dialog?.type === 'camera' && (
          <CameraImport
            folder={importFolder(dialog.folder)}
            onShow={(paths) => showInFolder(paths, controller).catch(report)}
            onClose={onClose}
          />
        )}
        {connecting && (
          <NameDialog
            title={tr('Connect to Server')}
            label={tr('Server address')}
            maxLength={2048}
            initial="smb://"
            selection="end"
            action={tr('Connect')}
            onClose={() => {
              connectAttempt.current?.abort();
              onClose();
            }}
            onSubmit={(address) => {
              const attempt = new AbortController();
              connectAttempt.current = attempt;
              return connectToServer(address, controller, attempt.signal);
            }}
          />
        )}
        {tagging && (
          <NameDialog
            title={tr('Find Files with Tag')}
            label={tr('Tag')}
            action={tr('Find')}
            onClose={() => onClose()}
            onSubmit={async (name) => {
              const tag = name.trim();
              const roots = getState().settings.settings.search.roots;
              const sources = roots.length ? roots : [getState().bootstrap.home];
              // Spotlight is asked first, so an unusable tag or build reports here.
              await window.viewer.taggedFiles(tag, sources);
              const id = crypto.randomUUID();
              saveCollection({ id, name: tag, kind: 'tag', tag, sources });
              controller.openCollection(id);
            }}
          />
        )}
      </Suspense>
    </>
  );
}

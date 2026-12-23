import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { DesktopEvent } from '@/domain/contracts';
import type { WatchSummary } from '@/domain/agents/observation';
import type { LaunchRequest } from '@/domain/workspaces/launch';
import { failedFlush } from '@/domain/persistence/flush';
import { invalidateFolderSizes, receiveFolderSize } from '@/renderer/explorer/sizes';
import { invalidateThumbnails } from '@/renderer/explorer/thumbnail-cache';
import { receiveSessionKeys } from '@/renderer/keys/session';
import { prepareNoteTrash } from '@/renderer/notes/sessions';
import { previewDocuments } from '@/renderer/previews/document-cache';
import { receiveDefinitions } from '@/renderer/state/definitions';
import { flushWindowDocuments, flushWorkspace } from '@/renderer/state/persistence';
import { requestRefresh } from '@/renderer/state/refresh';
import {
  flushState,
  receiveFileChanges,
  receiveJob,
  receiveProgress,
  receiveSettings,
  refreshClipboard,
  report,
  setJobs,
} from '@/renderer/state/store';
import { receiveWorkspaces } from '@/renderer/state/workspaces';
import { receiveTerminalAuthority } from '@/renderer/terminals/start-authority';
import { openAgentTask, runAgentCommand } from './agent-events';
import type { AgentEventHost } from './agent-events';
import { noteTrashFinished } from './note-trash';
import type { WindowInvoke } from './useWindowKeys';
import type { WindowDialog } from './WindowDialogs';

type FlushEvent = Extract<DesktopEvent, { type: 'flush' | 'flush-documents' | 'flush-workspace' }>;

export interface DesktopEventHost extends AgentEventHost {
  /** The window's command runner of the moment. */
  invoke: RefObject<WindowInvoke>;
  handleLaunch(request: LaunchRequest): Promise<void>;
  showDialog(dialog: WindowDialog): void;
  setObservation(watch: WatchSummary | undefined): void;
  setActiveRuns(count: number): void;
}

/** Answers a flush the desktop waits for before it closes the window or moves files. */
function flush(event: FlushEvent): void {
  const saved =
    event.type === 'flush-documents'
      ? flushWindowDocuments()
      : event.type === 'flush-workspace'
        ? flushWorkspace()
        : flushState();
  void saved
    .then(
      () => window.viewer.flushed(event.token, { ok: true }),
      (error) => {
        report(error);
        return window.viewer.flushed(event.token, failedFlush(error));
      },
    )
    .catch(report);
}

/** The job list, read again after an event it did not know: one read at a time, then the last. */
function jobSynchronizer(): () => void {
  let syncing: Promise<void> | undefined;
  let again = false;
  const synchronize = () => {
    if (syncing) {
      again = true;
      return;
    }
    syncing = window.viewer
      .jobs()
      .then(setJobs)
      .catch(report)
      .finally(() => {
        syncing = undefined;
        if (!again) return;
        again = false;
        synchronize();
      });
  };
  return synchronize;
}

/** Everything the desktop tells this window, from its first render until it closes. */
export function useDesktopEvents({
  controller,
  registry,
  switchTo,
  windowContext,
  invoke,
  handleLaunch,
  showDialog,
  setObservation,
  setActiveRuns,
}: DesktopEventHost): void {
  useEffect(() => {
    const synchronizeJobs = jobSynchronizer();
    const host: AgentEventHost = { controller, registry, switchTo, windowContext };
    const receive = (event: DesktopEvent) => {
      switch (event.type) {
        case 'observation':
          setObservation(event.watch);
          break;
        case 'agent-work':
          setActiveRuns(event.active);
          break;
        case 'agent-notice-opened':
          showDialog(
            event.runs
              ? { type: 'agent-work', directory: event.directory, runs: true }
              : { type: 'agent-sessions', directory: event.directory },
          );
          break;
        case 'service-error':
          report(event.message);
          break;
        case 'folder-size':
          receiveFolderSize(event.task);
          break;
        case 'folder-changed':
          invalidateFolderSizes(event.path);
          break;
        case 'file-access':
          previewDocuments.invalidate(event.path);
          invalidateThumbnails(event.path);
          invalidateFolderSizes(event.path);
          requestRefresh();
          break;
        case 'settings':
          receiveSettings(event.snapshot);
          break;
        case 'session-keys':
          receiveSessionKeys(event.session);
          break;
        case 'workspaces':
          receiveWorkspaces(
            event.state,
            event.visitSaveID,
            event.folderHistoryRevision,
            event.folderClearRevision,
            event.folderAliases,
            event.checkedFolders,
            event.folderClearID,
          );
          break;
        case 'workspace-definitions':
          receiveDefinitions(event.catalog);
          break;
        case 'terminal-authority':
          receiveTerminalAuthority(event.agentDriven);
          break;
        case 'launch':
          void handleLaunch(event.request).catch(report);
          break;
        case 'file-changes':
          receiveFileChanges(event.changes, event.folderHistoryRevision);
          for (const change of event.changes) {
            invalidateFolderSizes(change.source);
            invalidateFolderSizes(change.destination);
          }
          break;
        case 'job':
          receiveJob(event.job);
          break;
        case 'job-progress':
          if (!receiveProgress(event.progress)) synchronizeJobs();
          break;
        case 'open':
          for (const path of event.paths) void controller.openPath(path).catch(report);
          break;
        case 'prepare-note-trash':
          void prepareNoteTrash(event.id)
            .then(
              () => window.viewer.flushed(event.token, { ok: true }),
              (error) => window.viewer.flushed(event.token, failedFlush(error)),
            )
            .catch(report);
          break;
        case 'note-trash-finished':
          noteTrashFinished(event.id, event.trashed, controller);
          break;
        case 'flush':
        case 'flush-documents':
        case 'flush-workspace':
          flush(event);
          break;
        case 'agent-task':
          openAgentTask(event, host);
          break;
        case 'agent-command':
          runAgentCommand(event, host);
          break;
        case 'command':
          void invoke.current(event.command).catch(report);
          break;
        // the rest belong to one plane, panel or dialog, which listens for its own
        default:
          break;
      }
    };
    // the session's :bind and :alias, as the main process holds them
    void window.viewer.sessionKeys?.().then(receiveSessionKeys).catch(report);
    const remove = window.viewer.onEvent(receive);
    synchronizeJobs();
    const focus = () => {
      void refreshClipboard(true);
    };
    window.addEventListener('focus', focus);
    focus();
    return () => {
      remove();
      window.removeEventListener('focus', focus);
    };
  }, [
    controller,
    registry,
    switchTo,
    handleLaunch,
    windowContext,
    invoke,
    showDialog,
    setObservation,
    setActiveRuns,
  ]);
}

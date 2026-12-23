import type { BrowserWindow } from 'electron';
import type { AgentDispatches } from './agent-dispatch';
import type { WindowFlushRequests } from './flush-requests';
import type { RendererStop } from './window-health';
import type { WindowRecords, WindowRole } from './window-records';

/** A service that holds work, handles or listeners for a window. */
interface OwnerService {
  stopOwner(owner: number): unknown;
}
interface AsyncOwnerService {
  stopOwner(owner: number): Promise<unknown>;
}
interface VisitedService {
  ownerClosed(owner: number): unknown;
}
/** Everything a window's end reaches. */
export interface WindowServices {
  /** Absent in a build without server connections, and without cameras. */
  servers?: OwnerService;
  cameras?: OwnerService;
  observation: VisitedService;
  agentWork: VisitedService;
  speech: OwnerService & { dictating(owner: number): boolean; stopRecording(owner: number): void };
  fabrication: OwnerService;
  backups: OwnerService;
  browsers: OwnerService;
  mediaDocuments: OwnerService;
  optimizationReviews: AsyncOwnerService;
  chats: { retain(owner: number, conversations: ReadonlySet<string>): void };
  canvases: { release(owner: number): void };
  gitActions: OwnerService;
  worktrees: OwnerService;
  agentTaskWorkflows: OwnerService;
  taskRequests: OwnerService;
  personTaskWorkflows: OwnerService;
  gitReviews: OwnerService;
  terminals: OwnerService;
  executions: OwnerService;
  watchers: AsyncOwnerService;
  comparisonSources: OwnerService;
  webPreviews: AsyncOwnerService;
  checksums: { release(owner: number): unknown };
  downloads: { release(owner: number): unknown };
  /** The previews the window holds. */
  previews: OwnerService;
}
interface LifetimePorts {
  records: Pick<
    WindowRecords,
    'add' | 'get' | 'remove' | 'replaceFront' | 'select' | 'setSettingsReady'
  >;
  dispatches: Pick<AgentDispatches, 'ownerClosed'>;
  flushes: Pick<WindowFlushRequests, 'released' | 'disconnected'>;
  services: WindowServices;
  /** The window's workspace is free once it has closed; not at Quit, which keeps what was open. */
  workspaceClosed(owner: number): void;
  lastWorkspaceClosed(): void;
  diagnoseFailure(error: unknown): void;
}

/**
 * What a window's renderer holds, and when it lets go: as the page reloads or stops, and as the
 * window closes. Every service that keeps something for a window is stopped here.
 */
export class WindowLifetime {
  constructor(private readonly ports: LifetimePorts) {}

  attach(window: BrowserWindow, role: WindowRole, workspaceID?: string): void {
    const owner = window.webContents.id;
    const { records, services } = this.ports;
    records.add(window, role, workspaceID);
    window.on('focus', () => {
      if (role === 'viewer') records.select(owner);
    });
    window.on('blur', () => {
      // a recording ends when its window is left; a live transcript listens on beside other apps
      if (services.speech.dictating(owner)) services.speech.stopRecording(owner);
    });
    window.webContents.on('render-process-gone', () => this.reloaded(owner));
    window.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) this.reloaded(owner);
    });
    window.on('closed', () => this.closed(owner, window));
  }

  /**
   * A window whose renderer is gone, or hung past its grace (window-health.ts). Its last save is
   * what it has: pending saves end, and closing it or Quit no longer waits for an answer. A gone
   * renderer publishes its commands again once reloaded.
   */
  stopped(window: BrowserWindow, stop: RendererStop): void {
    if (window.isDestroyed()) return;
    const owner = window.webContents.id;
    const record = this.ports.records.get(owner);
    if (!record) return;
    record.stopped = true;
    this.stopVisits(owner);
    if (stop === 'gone') record.ready = false;
    this.ports.flushes.released(owner);
  }
  /** The window's renderer answers again: recovered, or reloaded. */
  resumed(window: BrowserWindow): void {
    if (window.isDestroyed()) return;
    const record = this.ports.records.get(window.webContents.id);
    if (record) record.stopped = false;
  }

  private reloaded(owner: number): void {
    const { records, services } = this.ports;
    records.setSettingsReady(owner, false);
    services.speech.stopOwner(owner);
    services.fabrication.stopOwner(owner);
    this.stopVisits(owner);
    services.taskRequests.stopOwner(owner);
    services.personTaskWorkflows.stopOwner(owner);
    this.stopLater(services.watchers, owner);
    services.comparisonSources.stopOwner(owner);
    services.previews.stopOwner(owner);
  }
  private closed(owner: number, window: BrowserWindow): void {
    const { records, services } = this.ports;
    this.stopVisits(owner);
    services.speech.stopOwner(owner);
    services.fabrication.stopOwner(owner);
    services.backups.stopOwner(owner);
    services.browsers.stopOwner(owner);
    services.mediaDocuments.stopOwner(owner);
    this.stopLater(services.optimizationReviews, owner);
    this.ports.flushes.disconnected(owner);
    services.chats.retain(owner, new Set());
    services.canvases.release(owner);
    services.gitActions.stopOwner(owner);
    services.worktrees.stopOwner(owner);
    services.agentTaskWorkflows.stopOwner(owner);
    services.taskRequests.stopOwner(owner);
    services.personTaskWorkflows.stopOwner(owner);
    services.gitReviews.stopOwner(owner);
    services.terminals.stopOwner(owner);
    services.executions.stopOwner(owner);
    this.stopLater(services.watchers, owner);
    services.comparisonSources.stopOwner(owner);
    services.previews.stopOwner(owner);
    this.stopLater(services.webPreviews, owner);
    this.ports.dispatches.ownerClosed(owner);
    services.checksums.release(owner);
    services.downloads.release(owner);
    records.remove(owner);
    this.ports.workspaceClosed(owner);
    if (records.replaceFront(window)) this.ports.lastWorkspaceClosed();
  }
  /** Ends what a window looks at beyond this Mac's files: servers, cameras, watched windows. */
  private stopVisits(owner: number): void {
    const { services } = this.ports;
    services.servers?.stopOwner(owner);
    services.cameras?.stopOwner(owner);
    services.observation.ownerClosed(owner);
    services.agentWork.ownerClosed(owner);
  }
  private stopLater(service: AsyncOwnerService, owner: number): void {
    void service.stopOwner(owner).catch((error) => this.ports.diagnoseFailure(error));
  }
}

import { randomUUID } from 'node:crypto';
import type { BrowserWindow } from 'electron';
import type { CapturedTarget } from '@/domain/automation/actions';
import type { AgentWorkspaceSnapshot, CommandDescriptor } from '@/domain/agents/requests';
import type { DesktopEvent, Workspace } from '@/domain/contracts';
import type { ActionContext } from '@/domain/services';
import type { LaunchRequest } from '@/domain/workspaces/launch';
import type { GitTargetWindow } from '@/desktop/comparison/git-target';
import { absolute } from '@/desktop/files/filesystem';
import { sendEvent } from '@/desktop/ipc/events';
import type { WorkspaceSessions } from './workspace-sessions';

export type WindowRole = 'viewer' | 'settings';
export interface CommandCatalog {
  target: CapturedTarget;
  commands: CommandDescriptor[];
}

/** One renderer window, and what it has told the desktop. */
export interface WindowRecord {
  window: BrowserWindow;
  originID: string;
  role: WindowRole;
  workspaceID?: string;
  ready?: boolean;
  /** Its renderer crashed or stopped answering: it saves nothing more until it answers again. */
  stopped?: boolean;
  paths: string[];
  launches: LaunchRequest[];
  catalog?: CommandCatalog;
  workspaceCatalog?: AgentWorkspaceSnapshot;
  planeOwners?: Record<string, string>;
  context?: ActionContext;
}
/** What a workspace window publishes once its renderer can run commands. */
export interface WindowPublication {
  target: CapturedTarget;
  commands: CommandDescriptor[];
  workspaces?: AgentWorkspaceSnapshot;
  planeOwners?: Record<string, string>;
}
interface RecordPorts {
  sessions: Pick<WorkspaceSessions, 'owner' | 'focus' | 'snapshot' | 'reserve'>;
  workspaceChanged?(window: BrowserWindow, workspaceID: string): void;
}

/**
 * The open windows, which workspace window is in front, and the files and launches that wait for a
 * window to be ready. An owner is a window's `webContents.id`.
 */
export class WindowRecords {
  private readonly records = new Map<number, WindowRecord>();
  private frontWindow?: BrowserWindow;
  /** What the selected window published. A new window is in front before it is selected, so until
   * then this is still the previous window's. */
  private selected: Pick<WindowRecord, 'catalog' | 'workspaceCatalog' | 'context'> = {};
  /** Files opened while no workspace window was. */
  private readonly unopened: string[] = [];

  constructor(private readonly ports: RecordPorts) {}

  /** The workspace window used last. */
  get front(): BrowserWindow | undefined {
    return this.frontWindow;
  }
  get commandCatalog(): CommandCatalog | undefined {
    return this.selected.catalog;
  }
  get workspaceCatalog(): AgentWorkspaceSnapshot | undefined {
    return this.selected.workspaceCatalog;
  }
  /** The selected window's context, while the front window is open. */
  get context(): ActionContext | undefined {
    return this.frontWindow && !this.frontWindow.isDestroyed() ? this.selected.context : undefined;
  }

  add(window: BrowserWindow, role: WindowRole, workspaceID?: string): void {
    const owner = window.webContents.id;
    if (role === 'viewer' && workspaceID) this.ports.sessions.reserve(owner, workspaceID);
    this.records.set(owner, {
      window,
      originID: randomUUID(),
      role,
      workspaceID,
      paths: [],
      launches: [],
    });
    if (role === 'viewer') this.frontWindow = window;
  }
  remove(owner: number): void {
    this.records.delete(owner);
  }
  /**
   * Puts another workspace window in front once `window`, already removed, has closed. True when it
   * was in front and no other is left.
   */
  replaceFront(window: BrowserWindow): boolean {
    if (this.frontWindow !== window) return false;
    this.frontWindow = undefined;
    this.selected = {};
    const remaining = [...this.records.entries()].find(([, value]) => value.role === 'viewer');
    if (!remaining) return true;
    this.select(remaining[0]);
    return false;
  }
  select(owner: number): void {
    const record = this.records.get(owner);
    if (!record || record.role !== 'viewer') return;
    this.frontWindow = record.window;
    this.selected = {
      catalog: record.catalog,
      workspaceCatalog: record.workspaceCatalog,
      context: record.context,
    };
    this.ports.sessions.focus(owner);
  }
  /** Selects `owner` again if its window is in front, for what it has published since. */
  refreshFront(owner: number): void {
    if (this.isFront(owner)) this.select(owner);
  }

  get(owner: number): WindowRecord | undefined {
    return this.records.get(owner);
  }
  window(owner: number): BrowserWindow | undefined {
    return this.records.get(owner)?.window;
  }
  /** The record of a window that is still open: an await can outlive the window that asked. */
  require(owner: number): WindowRecord {
    const record = this.records.get(owner);
    if (!record || record.window.isDestroyed())
      throw new Error('The window closed before Viewer could finish.');
    return record;
  }
  requireWindow(owner: number): BrowserWindow {
    return this.require(owner).window;
  }
  hasRole(owner: number, role: WindowRole): boolean {
    return this.records.get(owner)?.role === role;
  }
  isOpen(owner: number): boolean {
    const record = this.records.get(owner);
    return !!record && !record.window.isDestroyed();
  }
  /** Open, in this role, and its renderer still answers. */
  isLive(owner: number, role: WindowRole): boolean {
    return this.isOpen(owner) && this.hasRole(owner, role) && !this.records.get(owner)?.stopped;
  }
  /** Workspace windows whose renderer has published its commands, and so answers a flush. */
  readyWindows(): BrowserWindow[] {
    return [...this.records.values()]
      .filter((item) => item.role === 'viewer' && item.ready && !item.stopped)
      .map(({ window }) => window);
  }
  settingsWindows(): BrowserWindow[] {
    return [...this.records.values()]
      .filter((item) => item.role === 'settings')
      .map(({ window }) => window);
  }
  focusedWindow(role?: WindowRole): BrowserWindow | undefined {
    return [...this.records.values()].find(
      (item) =>
        (!role || item.role === role) && !item.window.isDestroyed() && item.window.isFocused(),
    )?.window;
  }

  assignWorkspace(owner: number, workspaceID: string): void {
    const record = this.records.get(owner);
    if (!record || record.role !== 'viewer' || record.workspaceID === workspaceID) return;
    record.workspaceID = workspaceID;
    this.ports.workspaceChanged?.(record.window, workspaceID);
  }
  forWorkspace(workspaceID: string): BrowserWindow | undefined {
    const owner = this.ports.sessions.owner(workspaceID);
    return owner === undefined ? undefined : this.window(owner);
  }
  /** The workspace window `workspaceID` belongs to now, still open. */
  ownsWorkspace(owner: number, workspaceID: string): boolean {
    const record = this.records.get(owner);
    return (
      !!record &&
      record.role === 'viewer' &&
      !record.window.isDestroyed() &&
      record.workspaceID === workspaceID &&
      this.ports.sessions.owner(workspaceID) === owner
    );
  }
  /** The workspace a window shows, as the desktop's own saved state has it, for the services that
   * start a terminal with a command: a plane is found there, not in a request. */
  savedWorkspace(owner: number): { workspaceID: string; workspaces: Workspace[] } | undefined {
    const workspaceID = this.records.get(owner)?.workspaceID;
    if (!workspaceID || !this.ownsWorkspace(owner, workspaceID)) return;
    return { workspaceID, workspaces: this.ports.sessions.snapshot()?.workspaces ?? [] };
  }
  /** What a captured target is checked against. */
  target(owner: number): GitTargetWindow | undefined {
    const record = this.records.get(owner);
    if (!record || record.role !== 'viewer') return;
    const current = record.catalog?.target.workspaceID === record.workspaceID;
    return {
      originID: record.originID,
      workspaceID: record.workspaceID,
      alive:
        !record.window.isDestroyed() &&
        !!record.workspaceID &&
        this.ports.sessions.owner(record.workspaceID) === owner,
      workspaces: current ? record.workspaceCatalog : undefined,
      owners: current ? record.planeOwners : undefined,
    };
  }

  send(owner: number, event: DesktopEvent): void {
    const window = this.window(owner);
    if (window && !window.isDestroyed()) sendEvent(window.webContents, event);
  }
  /** Sends only to a window whose renderer has started and still answers. */
  sendReady(owner: number, event: DesktopEvent): void {
    const record = this.records.get(owner);
    if (record?.ready && !record.stopped) this.send(owner, event);
  }
  /** Sends to every open window `takes` lets through. */
  broadcast(event: DesktopEvent, takes: (owner: number, role: WindowRole) => boolean): void {
    for (const [owner, { window, role }] of this.records)
      if (!window.isDestroyed() && takes(owner, role)) sendEvent(window.webContents, event);
  }
  /** Sends a menu command only to the focused workspace window, falling back only when no window has focus. */
  sendCommand(command: string, target?: BrowserWindow): void {
    const candidate = target ?? this.frontWindow;
    if (!candidate || candidate.isDestroyed()) return;
    const record = this.records.get(candidate.webContents.id);
    if (!record || record.role !== 'viewer') return;
    sendEvent(record.window.webContents, { type: 'command', command });
  }

  /** Opens in the front window, or in the first one to open. */
  open(paths: string[]): void {
    const normalized = paths.map(absolute);
    if (this.frontWindow) this.openIn(this.frontWindow.webContents.id, normalized);
    else this.unopened.push(...normalized);
  }
  openIn(owner: number, paths: string[]): void {
    const record = this.records.get(owner);
    if (!record || record.role !== 'viewer') return;
    if (record.ready) sendEvent(record.window.webContents, { type: 'open', paths });
    else record.paths.push(...paths);
  }
  launchIn(owner: number, request: LaunchRequest): void {
    const record = this.records.get(owner);
    if (!record || record.role !== 'viewer') throw new Error('The target window closed.');
    if (record.ready) sendEvent(record.window.webContents, { type: 'launch', request });
    else record.launches.push(request);
  }
  /** What a starting window opens with, handed over once. */
  takeWaiting(owner: number): { paths: string[]; launches: LaunchRequest[] } {
    const record = this.require(owner);
    return {
      paths: [...record.paths.splice(0), ...this.unopened.splice(0)],
      launches: record.launches.splice(0),
    };
  }

  /** A workspace window is ready once it publishes its commands: what waited for it goes to it. */
  publish(owner: number, publication: WindowPublication): void {
    const record = this.require(owner);
    record.catalog = {
      target: { ...publication.target, originID: record.originID },
      commands: publication.commands,
    };
    record.workspaceCatalog = publication.workspaces;
    record.planeOwners = publication.planeOwners;
    record.ready = true;
    const paths = [
      ...record.paths.splice(0),
      ...(this.isFront(owner) ? this.unopened.splice(0) : []),
    ];
    if (paths.length) sendEvent(record.window.webContents, { type: 'open', paths });
    for (const request of record.launches.splice(0))
      sendEvent(record.window.webContents, { type: 'launch', request });
    this.refreshFront(owner);
  }
  publishContext(owner: number, context: ActionContext): void {
    this.require(owner).context = context;
    if (this.isFront(owner)) this.selected.context = context;
  }
  /** Settings is ready once it has read its settings, and not while it reloads. */
  setSettingsReady(owner: number, ready: boolean): void {
    const record = this.records.get(owner);
    if (record?.role === 'settings') record.ready = ready;
  }

  private isFront(owner: number): boolean {
    return this.frontWindow?.webContents.id === owner;
  }
}

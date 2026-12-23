import { EventEmitter } from 'node:events';
import { vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import type { DesktopEvent } from '@/domain/contracts';
import { AgentDispatches } from '@/desktop/windows/agent-dispatch';
import type { WindowLifetime, WindowServices } from '@/desktop/windows/window-lifetime';
import { WindowRecords } from '@/desktop/windows/window-records';

/** A window whose events a test emits and whose messages it reads. */
export function stubWindow(id: number, onSend?: (event: DesktopEvent) => void) {
  const sent: DesktopEvent[] = [];
  const contents = Object.assign(new EventEmitter(), {
    id,
    isDestroyed: () => false,
    send: vi.fn((_channel: string, event: DesktopEvent) => {
      sent.push(event);
      onSend?.(event);
    }),
  });
  const window = Object.assign(new EventEmitter(), {
    webContents: contents,
    isDestroyed: vi.fn(() => false),
  });
  return { window: window as unknown as BrowserWindow & EventEmitter, contents, sent };
}

type Sessions = ConstructorParameters<typeof WindowRecords>[0]['sessions'];

const noSessions = (): Sessions => ({
  owner: () => undefined,
  focus: vi.fn(),
  snapshot: () => undefined,
  reserve: vi.fn(),
});

/** The desktop's own window records and agent dispatches, over windows a test makes. */
export function windowRecords(sessions: Sessions = noSessions()) {
  const records = new WindowRecords({ sessions });
  const dispatches = new AgentDispatches({ records, sessions, customActions: () => [] });
  return { records, dispatches };
}

/** A stand-in for every service a window's end reaches, each with a mock to check. */
export function windowServices() {
  const owner = () => ({ stopOwner: vi.fn() });
  const pending = () => ({ stopOwner: vi.fn(async () => {}) });
  return {
    servers: owner(),
    cameras: owner(),
    observation: { ownerClosed: vi.fn() },
    agentWork: { ownerClosed: vi.fn() },
    speech: { ...owner(), dictating: vi.fn(() => false), stopRecording: vi.fn() },
    fabrication: owner(),
    backups: owner(),
    browsers: owner(),
    mediaDocuments: owner(),
    optimizationReviews: pending(),
    chats: { retain: vi.fn() },
    canvases: { release: vi.fn() },
    gitActions: owner(),
    worktrees: owner(),
    agentTaskWorkflows: owner(),
    taskRequests: owner(),
    personTaskWorkflows: owner(),
    gitReviews: owner(),
    terminals: owner(),
    executions: owner(),
    watchers: pending(),
    comparisonSources: owner(),
    webPreviews: pending(),
    checksums: { release: vi.fn() },
    downloads: { release: vi.fn() },
    previews: owner(),
  } satisfies WindowServices;
}

export function lifetimePorts(windows: ReturnType<typeof windowRecords>): ConstructorParameters<
  typeof WindowLifetime
>[0] & {
  services: ReturnType<typeof windowServices>;
} {
  return {
    ...windows,
    flushes: { released: vi.fn(), disconnected: vi.fn() },
    services: windowServices(),
    workspaceClosed: vi.fn(),
    lastWorkspaceClosed: vi.fn(),
    diagnoseFailure: vi.fn(),
  };
}

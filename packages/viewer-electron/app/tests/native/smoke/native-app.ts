/** The running app as macOS sees it: its windows, whether it is active, and its file worker. */
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { OwnedLaunch } from '@tests/native/runtime/owned-application';

export const execNative = promisify(execFile);

export interface DebugTarget {
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

export type Until = <T>(
  read: () => Promise<T>,
  accepts: (value: T) => boolean,
  label: string,
  timeout?: number,
) => Promise<T>;

/** Waits for what `read` answers, and stops at once when the app is gone. */
export function untilWhileRunning(app: OwnedLaunch): Until {
  return async (read, accepts, label, timeout = 20_000) => {
    const deadline = Date.now() + timeout;
    let last: unknown;
    while (Date.now() < deadline) {
      try {
        const value = await read();
        last = value;
        if (accepts(value)) return value;
      } catch (error) {
        if (error instanceof Error && error.message.includes('SyntaxError')) throw error;
        last = error;
      }
      const ended = app.child.exitCode ?? app.child.signalCode;
      if (ended !== null)
        throw new Error(`Viewer exited unexpectedly (${ended}): ${app.output().slice(-3000)}`);
      await delay(100);
    }
    const observed =
      typeof last === 'object' && !(last instanceof Error) ? JSON.stringify(last) : String(last);
    throw new Error(`Timed out: ${label}. Last observation: ${observed.slice(0, 2000)}`);
  };
}

export async function debugTargets(app: OwnedLaunch): Promise<DebugTarget[]> {
  const response = await fetch(`${app.debuggerOrigin}/json/list`);
  return (await response.json()) as DebugTarget[];
}

/** Activates this process by its id: Launch Services can select a person's already running Viewer
 * instead, leaving this disposable instance's native paint loop suspended. */
export function activateApp(app: OwnedLaunch): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    const activation = spawn('osascript', [
      '-l',
      'JavaScript',
      '-e',
      `ObjC.import('AppKit'); if (!$.NSRunningApplication.runningApplicationWithProcessIdentifier(${app.child.pid}).activateWithOptions(2)) throw new Error('Activation failed');`,
    ]);
    activation.once('error', reject);
    activation.once('exit', (code) => resolve(code === 0));
  });
}

/** Whether the app is active and its Dock policy; the policy is null until macOS lists it. */
async function activation(app: OwnedLaunch): Promise<{ active: boolean; policy: number | null }> {
  const { stdout } = await execNative(
    'osascript',
    [
      '-l',
      'JavaScript',
      '-e',
      `ObjC.import('AppKit');const instance=$.NSRunningApplication.runningApplicationWithProcessIdentifier(${app.child.pid});JSON.stringify({active:Boolean(instance.active),policy:Number(instance.activationPolicy)});`,
    ],
    { timeout: 5000 },
  );
  return JSON.parse(stdout.trim());
}

/** A hidden test app is never active and stays out of the Dock. macOS can take a moment to list a
 * new process on a busy Mac, so an unlisted one is asked about again. */
export async function assertInBackground(app: OwnedLaunch, until: Until): Promise<void> {
  const state = await until(
    () => activation(app),
    ({ active, policy }) => active || policy !== null,
    'macOS lists the test app',
    5000,
  );
  assert.deepEqual(state, { active: false, policy: 1 });
}

/** The process id of the app's own file-services worker, when it runs as a utility process. */
export async function fileServicesWorker(app: OwnedLaunch): Promise<number | undefined> {
  const { stdout } = await execNative('/bin/ps', ['-axo', 'pid=,ppid=,command=']);
  const worker = stdout
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/))
    .find(
      (match) =>
        match &&
        Number(match[2]) === app.child.pid &&
        match[3].includes('--utility-sub-type=node.mojom.NodeService'),
    );
  return worker ? Number(worker[1]) : undefined;
}

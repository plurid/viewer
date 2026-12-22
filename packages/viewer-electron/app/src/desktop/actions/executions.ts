import { isDeepStrictEqual } from 'node:util';
import { sameJSON } from '@/domain/json';
import { sameCapturedItem } from '@/domain/files/entries';
import { itemIdentity } from '@/domain/files/item-identity';
import { sameItem } from '@/desktop/files/item-identity';
import { stat } from '@/desktop/files/stats';
import { spawn, type ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  CapturedTarget,
  CustomAction,
  ExecutionTask,
  TerminalProfile,
  ActionValues,
} from '@/domain/automation/actions';
import { actionArguments, actionAvailable, actionValues } from '@/domain/automation/actions';
import type { ApplicationSettings } from '@/domain/services';
import { entry, absolute } from '@/desktop/files/filesystem';
import { executablePath } from '@/desktop/terminals/terminal-launch';
import { manualCommandLimit } from '@/domain/automation/receipts';
import { childEnvironment, shellExecutable } from '@/desktop/terminals/process-environment';
import { errorMessage } from '@/domain/errors';
import { containsPath } from '@/desktop/files/containment';
import type { RunTerminalCommand } from '@/desktop/terminals/terminal-commands';
/** Keeps the last `limit` bytes on a UTF-8 code-point boundary so truncation never emits U+FFFD. */
function tailUtf8(bytes: Buffer, limit: number): string {
  if (bytes.length <= limit) return bytes.toString('utf8');
  let start = bytes.length - limit;
  while (start < bytes.length && (bytes[start]! & 0xc0) === 0x80) start++;
  return bytes.subarray(start).toString('utf8');
}
/** Commands running or starting at once. */
const commandLimit = 20;
const configuredShells = new Set(['zsh', 'bash', 'fish']);

/** Startup follows the selected shell; interactive startup also needs a controlling terminal. */
function commandArguments(
  executable: string,
  profile: TerminalProfile,
  script: string,
  startup: ApplicationSettings['terminals']['commandStartup'],
): { args: string[]; terminal: boolean } {
  let explicitMode: boolean | undefined;
  for (const arg of profile.args) {
    if (arg === '--interactive') explicitMode = true;
    else if (/^[+-][a-zA-Z]*i[a-zA-Z]*$/.test(arg)) explicitMode = arg.startsWith('-');
  }
  const interactive =
    startup !== 'profile' &&
    configuredShells.has(path.basename(executable).replace(/\.exe$/i, '')) &&
    explicitMode === undefined;
  return {
    args: [...profile.args, ...(interactive ? ['-i'] : []), '-c', script, 'viewer-command'],
    terminal: interactive || explicitMode === true,
  };
}

/** User-authored executables are subprocesses. Only the explicit shell executor interprets code. */
export class Executions {
  private tasks = new Map<string, ExecutionTask>();
  private children = new Map<string, ChildProcess>();
  private terminalControllers = new Map<string, AbortController>();
  private work = new Map<string, Promise<void>>();
  private targets = new Map<string, CapturedTarget>();
  private killTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private closed = false;
  private owners = new Map<string, number>();
  private preparing = new Set<{
    target: CapturedTarget;
    owner?: number;
    cancelled: boolean;
    promise: Promise<string>;
  }>();
  constructor(
    private settings: () => ApplicationSettings,
    private emit: (task: ExecutionTask, owner?: number) => void,
    private access: (files: readonly string[]) => Promise<void> = async () => {},
    /** Native first-run confirmation of each exact executor; without it nothing runs. */
    private confirm: (action: CustomAction) => Promise<void> = async () => {
      throw new Error('Viewer couldn’t ask you to confirm, so nothing ran.');
    },
    private confirmProfile: (profile: TerminalProfile) => Promise<void> = async (profile) => {
      if (profile.executable || profile.args.join(' ') !== '-l' || Object.keys(profile.env).length)
        throw new Error('Viewer couldn’t ask you to confirm the shell profile, so nothing ran.');
    },
    private validateManual: (
      owner: number,
      target: CapturedTarget,
    ) => Promise<void> = async () => {},
    private runTerminal?: RunTerminalCommand,
  ) {}
  list(owner?: number): ExecutionTask[] {
    return [...this.tasks.values()].filter(
      (task) =>
        owner === undefined || !this.owners.has(task.id) || this.owners.get(task.id) === owner,
    );
  }
  start(
    actionID: string,
    target: CapturedTarget,
    values: ActionValues = {},
    owner?: number,
    expectedAction?: CustomAction,
  ): Promise<string> {
    return this.enqueue(actionID, target, undefined, values, owner, expectedAction);
  }
  /** Only the window's manual command form calls this. No configuration or agent
   * request supplies an executor, environment or an approval override. */
  startManual(script: string, target: CapturedTarget, owner: number): Promise<string> {
    if (!script.trim() || script.includes('\0') || script.length > manualCommandLimit)
      return Promise.reject(
        new Error('Enter a command of at most 16,000 characters without null characters.'),
      );
    return this.enqueue('', target, { script, owner });
  }
  private enqueue(
    actionID: string,
    target: CapturedTarget,
    manual?: { script: string; owner: number },
    values: ActionValues = {},
    owner = manual?.owner,
    expectedAction?: CustomAction,
  ): Promise<string> {
    if (this.closed) return Promise.reject(new Error('Custom commands have closed.'));
    // counted before the first wait: checked after one, a burst of 21 starts saw 21 and refused all
    const running = [...this.tasks.values()].filter((task) => task.status === 'running').length;
    if (this.preparing.size + running >= commandLimit)
      return Promise.reject(
        new Error('Wait for an action to finish or cancel one before starting another.'),
      );
    const ticket = { target, owner, cancelled: false, promise: Promise.resolve('') };
    this.preparing.add(ticket);
    ticket.promise = this.prepare(
      actionID,
      target,
      () => ticket.cancelled,
      manual,
      values,
      owner,
      expectedAction,
    ).finally(() => this.preparing.delete(ticket));
    return ticket.promise;
  }
  private async prepare(
    actionID: string,
    target: CapturedTarget,
    cancelled: () => boolean,
    manual?: { script: string; owner: number },
    supplied: ActionValues = {},
    owner = manual?.owner,
    expectedAction?: CustomAction,
  ): Promise<string> {
    if (this.closed) throw new Error('Custom commands have closed.');
    await this.access([target.directory, ...target.selection.map((file) => file.path)]);
    const settings = this.settings();
    const profile = manual
      ? settings.terminals.profiles.find((profile) => profile.id === settings.terminals.profileID)
      : undefined;
    if (manual && !profile)
      throw new Error('Choose an available shell profile in Settings → Terminals.');
    const action: CustomAction | undefined = manual
      ? {
          id: '@manual',
          name: 'Run command',
          aliases: [],
          icon: 'terminal',
          shortcut: '',
          order: 0,
          pinned: false,
          when: { target: 'any', extensions: [], min: 0, max: 2000 },
          executor: {
            kind: 'shell',
            executable: shellExecutable(profile!),
            script: manual.script,
            perItem: false,
          },
        }
      : structuredClone(settings.customActions.find((action) => action.id === actionID));
    // The renderer may still show an older definition after the desktop has approved a replacement.
    if (expectedAction && !isDeepStrictEqual(action, expectedAction))
      throw new Error('The command changed. Choose it again.');
    if (!action || !actionAvailable(action, target))
      throw new Error('This action doesn’t apply to the selected items.');
    const values = actionValues(action.inputs ?? [], supplied);
    const executor = action.executor;
    if (executor.kind !== 'executable' && executor.kind !== 'shell')
      throw new Error('This action must run through the command registry.');
    const cwd = await fs.realpath(absolute(target.directory));
    const original = await stat(cwd);
    if (!original.isDirectory()) throw new Error('The action’s folder was moved or deleted.');
    for (const file of target.selection)
      if (!sameCapturedItem(await entry(file.path), file))
        throw new Error(`Selection changed: ${file.name}. Review the action again.`);
    const checkDefinition = () => {
      if (manual) return;
      const latest = this.settings().customActions.find((item) => item.id === actionID);
      const unchanged = expectedAction
        ? isDeepStrictEqual(latest, action)
        : sameJSON(latest?.executor, executor) && sameJSON(latest?.inputs, action.inputs);
      if (!latest || !unchanged || !actionAvailable(latest, target))
        throw new Error('The command changed. Choose it again.');
    };
    checkDefinition();
    if (profile) await this.confirmProfile(profile);
    else await this.confirm(action);
    if (this.closed || cancelled()) throw new Error('The command was canceled before it started.');
    const executable = await executablePath(executor.executable);
    await this.access([target.directory, cwd, ...target.selection.map((file) => file.path)]);
    if (manual) await this.validateManual(manual.owner, target);
    const current = await stat(cwd);
    if ((await fs.realpath(absolute(target.directory))) !== cwd || !sameItem(current, original))
      throw new Error('The command folder changed before launch. Choose the command again.');
    if (this.closed || cancelled())
      throw new Error('The command was canceled before it started because folder access changed.');
    checkDefinition();
    const items = executor.perItem ? target.selection : [undefined];
    if (executor.perItem && !items.length) throw new Error('Select files for per-item execution.');
    const task: ExecutionTask = {
      id: randomUUID(),
      title: manual ? manual.script.trim().split('\n')[0]!.slice(0, 100) : action.name,
      status: 'running',
      output: '',
      directory: cwd,
      started: Date.now(),
      workspaceID: target.workspaceID,
      paneID: target.paneID,
      ...(manual ? { command: manual.script, folderIdentity: itemIdentity(original) } : {}),
    };
    this.tasks.set(task.id, task);
    if (owner !== undefined) this.owners.set(task.id, owner);
    while (this.tasks.size > 100) {
      const removable = [...this.tasks].find(([, task]) => task.status !== 'running');
      if (!removable) break;
      this.tasks.delete(removable[0]);
      this.owners.delete(removable[0]);
    }
    this.emit(task, owner);
    this.targets.set(task.id, target);
    const isCancelled = () => this.closed || cancelled() || task.status === 'cancelled';
    const work = (async () => {
      try {
        for (const item of items) {
          if (isCancelled()) break;
          await this.access([
            target.directory,
            cwd,
            ...(item ? [item.path] : target.selection.map((file) => file.path)),
          ]);
          if (isCancelled()) break;
          checkDefinition();
          const launch =
            manual && profile
              ? commandArguments(
                  executable,
                  profile,
                  manual.script,
                  settings.terminals.commandStartup,
                )
              : undefined;
          const args =
            launch?.args ??
            (executor.kind === 'executable'
              ? actionArguments(executor.args, target, item, values)
              : [
                  '-c',
                  executor.script,
                  'viewer-action',
                  ...actionArguments(['{directory}', '{paths}'], target, item),
                ]);
          const env = childEnvironment({
            ...profile?.env,
            ...Object.fromEntries(
              Object.entries(values).map(([name, value]) => [
                'VIEWER_INPUT_' + name.toUpperCase(),
                value,
              ]),
            ),
          });
          let timer: ReturnType<typeof setTimeout> | undefined;
          const output = (data: string) => {
            const bytes = Buffer.from(task.output + data);
            task.truncated ||= bytes.length > 256 * 1024;
            task.output = tailUtf8(bytes, 256 * 1024);
            timer ??= setTimeout(() => {
              timer = undefined;
              this.emit({ ...task }, owner);
            }, 80);
          };
          try {
            if (launch?.terminal) {
              if (!this.runTerminal || owner === undefined)
                throw new Error('The command’s terminal has closed. Run the command again.');
              const controller = new AbortController();
              this.terminalControllers.set(task.id, controller);
              try {
                task.exitCode = await this.runTerminal(
                  {
                    id: task.id,
                    owner,
                    workspaceID: target.workspaceID,
                    rootID: target.rootID,
                    executable,
                    args,
                    env,
                    cwd,
                  },
                  controller.signal,
                  output,
                );
                if (task.exitCode !== 0 && task.status !== 'cancelled')
                  throw new Error(`Command exited with status ${task.exitCode}.`);
              } finally {
                this.terminalControllers.delete(task.id);
              }
            } else
              await new Promise<void>((resolve, reject) => {
                const child = spawn(executable, args, {
                  cwd,
                  env,
                  shell: false,
                  detached: process.platform !== 'win32',
                  stdio: ['ignore', 'pipe', 'pipe'],
                });
                this.children.set(task.id, child);
                const stdoutDecoder = new StringDecoder('utf8');
                const stderrDecoder = new StringDecoder('utf8');
                let settled = false;
                let exitTimer: ReturnType<typeof setTimeout> | undefined;
                let exited: { code: number | null; signal: NodeJS.Signals | null } | undefined;
                const settle = (code: number | null, signal: NodeJS.Signals | null) => {
                  if (settled) return;
                  settled = true;
                  clearTimeout(exitTimer);
                  clearTimeout(this.killTimers.get(task.id));
                  this.killTimers.delete(task.id);
                  this.children.delete(task.id);
                  const tailOut = stdoutDecoder.end();
                  const tailErr = stderrDecoder.end();
                  if (tailOut) output(tailOut);
                  if (tailErr) output(tailErr);
                  task.exitCode = code ?? undefined;
                  if ((code !== 0 || signal) && task.status !== 'cancelled')
                    reject(
                      new Error(
                        `Command exited with ${signal ? `signal ${signal}` : `status ${code}`}.`,
                      ),
                    );
                  else resolve();
                };
                child.stdout?.on('data', (data: Buffer) => {
                  const text = stdoutDecoder.write(data);
                  if (text) output(text);
                });
                child.stderr?.on('data', (data: Buffer) => {
                  const text = stderrDecoder.write(data);
                  if (text) output(text);
                });
                child.on('error', (error) => {
                  if (settled) return;
                  settled = true;
                  clearTimeout(exitTimer);
                  clearTimeout(this.killTimers.get(task.id));
                  this.killTimers.delete(task.id);
                  this.children.delete(task.id);
                  reject(error);
                });
                child.on('exit', (code, signal) => {
                  exited = { code, signal };
                  // Detached grandchildren in another session can keep inherited stdio pipes open
                  // after the command exits; drain briefly then release the pipes so Quit finishes.
                  exitTimer = setTimeout(() => {
                    if (settled) return;
                    child.stdout?.destroy();
                    child.stderr?.destroy();
                    settle(code, signal);
                  }, 250);
                  exitTimer.unref();
                });
                child.on('close', (code, signal) =>
                  settle(code ?? exited?.code ?? null, signal ?? exited?.signal ?? null),
                );
              });
          } finally {
            clearTimeout(timer);
          }
        }
        if (task.status !== 'cancelled') task.status = 'completed';
      } catch (error) {
        if (task.status !== 'cancelled') {
          task.status = 'failed';
          task.error = errorMessage(error);
        }
      }
      task.ended = Date.now();
      this.emit({ ...task }, owner);
    })().finally(() => {
      this.work.delete(task.id);
      this.targets.delete(task.id);
    });
    this.work.set(task.id, work);
    return task.id;
  }
  cancel(id: string, owner?: number): void {
    if (owner !== undefined && this.owners.has(id) && this.owners.get(id) !== owner)
      throw new Error('This command belongs to another window.');
    const task = this.tasks.get(id);
    if (!task || task.status !== 'running') return;
    task.status = 'cancelled';
    const terminal = this.terminalControllers.get(id);
    if (terminal) {
      terminal.abort();
      this.emit({ ...task }, this.owners.get(id));
      return;
    }
    const child = this.children.get(id);
    if (child && (child.exitCode !== null || child.signalCode !== null)) {
      child.stdout?.destroy();
      child.stderr?.destroy();
      this.emit({ ...task }, this.owners.get(id));
      return;
    }
    try {
      if (
        child?.pid &&
        child.exitCode === null &&
        child.signalCode === null &&
        process.platform !== 'win32'
      )
        process.kill(-child.pid, 'SIGTERM');
      else child?.kill();
    } catch {
      /* already stopped */
    }
    const timer = setTimeout(() => {
      try {
        if (child?.pid && this.children.get(id) === child && process.platform !== 'win32')
          process.kill(-child.pid, 'SIGKILL');
        else child?.kill('SIGKILL');
      } catch {
        /* already stopped */
      }
      child?.stdout?.destroy();
      child?.stderr?.destroy();
    }, 1500);
    this.killTimers.set(id, timer);
    timer.unref();
    this.emit({ ...task }, this.owners.get(id));
  }
  stopOwner(owner: number): void {
    for (const ticket of this.preparing) if (ticket.owner === owner) ticket.cancelled = true;
    for (const [id, taskOwner] of this.owners) if (taskOwner === owner) this.cancel(id, owner);
  }
  async quiesce(root: string): Promise<void> {
    const related = (file: string) => containsPath(root, file);
    const work: Promise<void>[] = [];
    for (const ticket of this.preparing)
      if (
        related(ticket.target.directory) ||
        ticket.target.selection.some((file) => related(file.path))
      ) {
        ticket.cancelled = true;
        work.push(
          ticket.promise.then(
            () => {},
            () => {},
          ),
        );
      }
    for (const [id, target] of this.targets)
      if (related(target.directory) || target.selection.some((file) => related(file.path))) {
        this.cancel(id);
        const pending = this.work.get(id);
        if (pending) work.push(pending);
      }
    await Promise.allSettled(work);
  }
  async close(): Promise<void> {
    this.closed = true;
    for (const ticket of this.preparing) ticket.cancelled = true;
    for (const task of this.tasks.values()) this.cancel(task.id);
    await Promise.allSettled(this.work.values());
    await Promise.allSettled([...this.preparing].map((ticket) => ticket.promise));
  }
}

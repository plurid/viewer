import fs from 'node:fs/promises';
import { launchWorker, type OwnedWorker } from '@/desktop/workers/utility-client';
import type { TerminalEvent, TerminalProfile, TerminalStart } from '@/domain/automation/actions';
import type { ApplicationSettings } from '@/domain/services';
import { terminalReadCharacters } from '@/domain/agents/requests';
import { absolute } from '@/desktop/files/filesystem';
import { executablePath } from './terminal-launch';
import { terminateTerminalGroup } from './terminal-groups';
import { childEnvironment, shellExecutable, terminalLocale } from './process-environment';
import { errorMessage } from '@/domain/errors';
import {
  gitTerminalProfileID,
  readOnlyGitAction,
  type GitActionKind,
} from '@/domain/comparison/git-actions';
import type { GitTerminalLaunch } from '@/desktop/comparison/git-actions';
import type { TerminalWorkerReply, TerminalWorkerRequest } from './terminal-protocol';
import { validInitialInput } from './terminal-protocol';
import { terminalConfirmation } from '@/desktop/actions/execution-confirmations';
import { containsPath } from '@/desktop/files/containment';
import { TerminalCommands, type RunTerminalCommand } from './terminal-commands';
import type { TerminalStatus } from '@/domain/terminals/status';
import { assertLocalPath } from '@/desktop/files/local-path';
import { hasRemoteLocationScheme } from '@/domain/remote/location';

export interface TerminalStartOptions {
  initialInput?: string;
  approvedProfile?: TerminalProfile;
  approvedCwd?: string;
  validate?(): void;
}

interface PendingTerminal {
  owner: number;
  request: TerminalStart;
  cancelled: boolean;
  git?: GitActionKind;
  promise: Promise<void>;
  initialInput?: string;
}

interface TerminalSession {
  owner: number;
  request: TerminalStart;
  output: string;
  cwd: string;
  git?: GitActionKind;
  initialInput?: string;
  /** A person's shell on a server: none of it is kept, and an agent is told nothing of it. */
  server?: ServerTerminalProgram;
}

/**
 * A terminal on a server, as `RemoteTerminals` hands it over once it holds the connection: the one
 * ssh command it runs, and what its end means. `request.cwd` is the server location.
 */
export interface ServerTerminalProgram {
  request: TerminalStart;
  connection: string;
  executable: string;
  args: string[];
  env: Record<string, string>;
  /**
   * Called once when the session ends, whatever ended it: the hold on the connection goes. `stopped`
   * when Viewer ended it (its plane closed, Disconnect, Quit). The answer is what the plane hears in
   * place of a plain exit.
   */
  ended(event: TerminalEvent | undefined, stopped: boolean): Promise<TerminalEvent | undefined>;
}

export class Terminals {
  private commands = new TerminalCommands((message) => {
    const worker = message.kind === 'start' ? this.ensureWorker() : this.worker;
    if (!worker) throw new Error('This terminal has closed. Open a new terminal plane.');
    worker.postMessage(message);
  });
  private closed = false;
  private worker?: OwnedWorker<TerminalWorkerReply>;
  private groups = new Map<string, number>();
  /** Keep a repository reserved until all descendants are confirmed stopped, even after exit. */
  private gitMutations = new Map<string, string>();
  private cleanup = new Set<Promise<void>>();
  private failedCleanup = new Map<string, { cwd: string; error: Error }>();
  private pending = new Map<string, PendingTerminal>();
  private sessions = new Map<string, TerminalSession>();
  /** Terminals on servers until they are reaped, stopping ones included. */
  private servers = new Map<string, ServerTerminalProgram>();
  private stopping = new Map<
    string,
    {
      promise: Promise<void>;
      finish(): void;
      fail(error: Error): void;
      timer: ReturnType<typeof setTimeout>;
      cwd: string;
    }
  >();
  constructor(
    private workerPath: string,
    private settings: () => ApplicationSettings,
    private emit: (owner: number, event: TerminalEvent) => void,
    private access: (files: readonly string[]) => Promise<void> = async () => {},
    /** Resolves once the person has confirmed this exact profile, or it needs no confirmation. */
    private confirm: (profile: TerminalProfile) => Promise<void> = async () => {},
  ) {}
  profile(id: string): TerminalProfile | undefined {
    const profile = this.settings().terminals.profiles.find((profile) => profile.id === id);
    return profile ? structuredClone(profile) : undefined;
  }
  async running(request: TerminalStart, owner: number, includePending = true): Promise<boolean> {
    assertLocalPath(request.cwd);
    const existing =
      this.sessions.get(request.id) ?? (includePending ? this.pending.get(request.id) : undefined);
    if (!existing || this.stopping.has(request.id)) return false;
    await this.match(request, owner, existing);
    return true;
  }

  async status(request: TerminalStart, owner: number, wait = false): Promise<TerminalStatus> {
    assertLocalPath(request.cwd);
    const pending = this.pending.get(request.id);
    if (pending) {
      await this.match(request, owner, pending);
      if (pending.cancelled || this.stopping.has(request.id)) return { kind: 'stopped' };
      if (!wait) return { kind: 'starting' };
      try {
        await pending.promise;
      } catch (error) {
        return { kind: 'stopped', error: errorMessage(error) };
      }
    }
    return { kind: (await this.running(request, owner, false)) ? 'running' : 'stopped' };
  }

  count(workspaceID: string, owner: number): number {
    return [...this.sessions].filter(
      ([id, terminal]) =>
        terminal.owner === owner &&
        terminal.request.workspaceID === workspaceID &&
        !this.stopping.has(id),
    ).length;
  }

  private async match(
    request: TerminalStart,
    owner: number,
    existing: TerminalSession | PendingTerminal,
    options: TerminalStartOptions = {},
  ): Promise<void> {
    assertLocalPath(request.cwd);
    assertLocalPath(existing.request.cwd);
    if (
      existing.owner !== owner ||
      existing.request.workspaceID !== request.workspaceID ||
      existing.request.rootID !== request.rootID ||
      existing.request.profileID !== request.profileID ||
      (options.initialInput !== undefined && existing.initialInput !== options.initialInput)
    )
      throw new Error('Terminal belongs to another plane.');
    // Reloads must still reach a running shell after its original folder moves.
    if (options.initialInput === undefined && existing.request.cwd === request.cwd) return;
    await this.access([request.cwd]);
    const cwd = await fs.realpath(absolute(request.cwd));
    const expected =
      'cwd' in existing ? existing.cwd : await fs.realpath(absolute(existing.request.cwd));
    if (cwd !== expected) throw new Error('Terminal belongs to another plane.');
  }

  start(request: TerminalStart, owner: number, options: TerminalStartOptions = {}): Promise<void> {
    assertLocalPath(request.cwd);
    if (options.approvedCwd) assertLocalPath(options.approvedCwd);
    options = {
      initialInput: options.initialInput,
      approvedProfile: options.approvedProfile
        ? structuredClone(options.approvedProfile)
        : undefined,
      approvedCwd: options.approvedCwd,
      validate: options.validate,
    };
    request = { ...request };
    if (options.initialInput !== undefined && !validInitialInput(options.initialInput))
      return Promise.reject(new Error('The private terminal command is invalid.'));
    if (options.initialInput !== undefined && (!options.approvedProfile || !options.approvedCwd))
      return Promise.reject(
        new Error('The private terminal command needs its approved profile and folder.'),
      );
    if (this.commands.has(request.id))
      return Promise.reject(new Error('This ID belongs to command output.'));
    if (request.profileID === gitTerminalProfileID)
      return Promise.reject(new Error('Git actions start only through their reviewed command.'));
    if (this.closed) return Promise.reject(new Error('Terminals have closed.'));
    if (this.failedCleanup.has(request.id))
      return Promise.reject(
        new Error(
          'Restart Viewer before reusing this terminal; its previous shell could not be confirmed stopped.',
        ),
      );
    if (this.stopping.has(request.id))
      return Promise.reject(new Error('This terminal is still stopping.'));
    const pending = this.pending.get(request.id);
    if (pending) return this.match(request, owner, pending, options).then(() => pending.promise);
    const ticket: PendingTerminal = {
      owner,
      request,
      cancelled: false,
      promise: Promise.resolve(),
      initialInput: options.initialInput,
    };
    this.pending.set(request.id, ticket);
    ticket.promise = this.prepare(request, owner, options).finally(() => {
      if (this.pending.get(request.id) === ticket) this.pending.delete(request.id);
    });
    return ticket.promise;
  }

  /** Called only by GitActions after compiling a fixed operation and reviewing mutations. */
  startGit(program: GitTerminalLaunch, owner: number): Promise<void> {
    const { request } = program;
    assertLocalPath(request.cwd);
    if (this.commands.has(request.id))
      return Promise.reject(new Error('This ID belongs to command output.'));
    if (process.mas)
      return Promise.reject(new Error('Git actions are available in the direct build only.'));
    if (this.closed) return Promise.reject(new Error('Terminals have closed.'));
    if (
      program.executable !== '/usr/bin/git' ||
      request.profileID !== gitTerminalProfileID ||
      !Number.isSafeInteger(program.outputLimit) ||
      program.outputLimit < 1 ||
      program.outputLimit > 1024 * 1024 ||
      !Number.isSafeInteger(program.timeoutMs) ||
      program.timeoutMs < 1 ||
      program.timeoutMs > 10 * 60 * 1000
    )
      return Promise.reject(new Error('The private Git launch specification is invalid.'));
    if (
      this.failedCleanup.has(request.id) ||
      this.stopping.has(request.id) ||
      this.sessions.has(request.id) ||
      this.pending.has(request.id)
    )
      return Promise.reject(
        new Error('This Git terminal has already started or is still stopping.'),
      );
    if (!readOnlyGitAction(program.kind)) {
      const busy = [...this.sessions.values(), ...this.pending.values()].some(
        (session) =>
          session.git !== undefined &&
          !readOnlyGitAction(session.git) &&
          session.request.cwd === request.cwd,
      );
      if (busy || [...this.gitMutations.values()].includes(request.cwd))
        return Promise.reject(new Error('Another Git action is still changing this repository.'));
    }
    const ticket: PendingTerminal = {
      owner,
      request,
      git: program.kind,
      cancelled: false,
      promise: Promise.resolve(),
    };
    this.pending.set(request.id, ticket);
    const cancel = () => this.stop(request.id, owner);
    program.signal.addEventListener('abort', cancel, { once: true });
    ticket.promise = this.prepareGit(program, ticket).finally(() => {
      program.signal.removeEventListener('abort', cancel);
      if (this.pending.get(request.id) === ticket) this.pending.delete(request.id);
    });
    return ticket.promise;
  }

  /** 100 terminals run or start at once: the one asking is already among the pending. */
  private full(): boolean {
    return this.sessions.size + this.pending.size + this.commands.size > 100;
  }

  /** Desktop-only: the manual execution service has already checked the profile and target. */
  runCommand: RunTerminalCommand = (program, signal, output) => {
    assertLocalPath(program.cwd);
    assertLocalPath(program.executable);
    if (this.closed) return Promise.reject(new Error('Terminals have closed.'));
    if (this.sessions.size + this.pending.size + this.commands.size >= 100)
      return Promise.reject(new Error('Close a terminal before starting another command.'));
    if (
      this.sessions.has(program.id) ||
      this.pending.has(program.id) ||
      this.stopping.has(program.id)
    )
      return Promise.reject(new Error('This ID belongs to another terminal.'));
    return this.commands.run(program, signal, output);
  };

  private async prepareGit(program: GitTerminalLaunch, ticket: PendingTerminal): Promise<void> {
    assertLocalPath(program.request.cwd);
    const check = () => {
      if (this.closed || ticket.cancelled || program.signal.aborted)
        throw new Error('The Git action was canceled before it started.');
    };
    check();
    if (this.full()) throw new Error('Close a terminal before opening another.');
    const { request } = program;
    await this.access([request.cwd]);
    check();
    const cwd = await fs.realpath(absolute(request.cwd));
    if (!(await fs.stat(cwd)).isDirectory())
      throw new Error('The repository’s folder no longer exists.');
    if (cwd !== request.cwd) throw new Error('The Git repository moved before launch.');
    await this.access([cwd]);
    check();
    if (!readOnlyGitAction(program.kind)) {
      const busy = [...this.sessions.values(), ...this.pending.values()].some(
        (session) =>
          session !== ticket &&
          session.git !== undefined &&
          !readOnlyGitAction(session.git) &&
          session.request.cwd === cwd,
      );
      if (busy || [...this.gitMutations.values()].includes(cwd))
        throw new Error('Another Git action is still changing this repository.');
    }
    const worker = this.ensureWorker();
    this.sessions.set(request.id, {
      owner: ticket.owner,
      request,
      cwd,
      output: '',
      git: program.kind,
    });
    if (!readOnlyGitAction(program.kind)) this.gitMutations.set(request.id, cwd);
    const message: TerminalWorkerRequest = {
      kind: 'start',
      ...request,
      cwd,
      executable: program.executable,
      args: program.args,
      env: { ...program.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
      readOnly: readOnlyGitAction(program.kind),
      outputLimit: program.outputLimit,
      timeoutMs: program.timeoutMs,
    };
    try {
      worker.postMessage(message);
    } catch (error) {
      this.sessions.delete(request.id);
      this.gitMutations.delete(request.id);
      throw error;
    }
  }
  private async prepare(
    request: TerminalStart,
    owner: number,
    options: TerminalStartOptions,
  ): Promise<void> {
    assertLocalPath(request.cwd);
    const checkStart = () => {
      if (this.closed || this.pending.get(request.id)?.cancelled)
        throw new Error('The terminal start was canceled.');
    };
    const existing = this.sessions.get(request.id);
    if (existing) {
      await this.match(request, owner, existing, options);
      checkStart();
      return;
    }
    if (this.full()) throw new Error('Close a terminal before opening another.');
    await this.access([request.cwd]);
    const cwd = await fs.realpath(absolute(request.cwd));
    if (!(await fs.stat(cwd)).isDirectory())
      throw new Error('The terminal’s folder no longer exists. Choose another folder.');
    const profile =
      options.initialInput === undefined
        ? this.profile(request.profileID)
        : options.approvedProfile;
    if (!profile)
      throw new Error('Terminal profile no longer exists. Choose a profile in Settings.');
    // Definition command approval already binds this exact profile. Ordinary shells,
    // including restored planes, still require the profile's own native approval.
    checkStart();
    if (options.initialInput === undefined) await this.confirm(profile);
    checkStart();
    const executable = await executablePath(shellExecutable(profile));
    checkStart();
    await this.access([request.cwd, cwd]);
    checkStart();
    if (options.initialInput !== undefined) {
      const currentCwd = await fs.realpath(request.cwd);
      checkStart();
      options.validate?.();
      const current = this.profile(request.profileID);
      if (
        options.approvedCwd !== cwd ||
        currentCwd !== cwd ||
        profile.id !== request.profileID ||
        !current ||
        terminalConfirmation(current) !== terminalConfirmation(profile)
      )
        throw new Error('The command folder or terminal profile changed. Review it again.');
    }
    const worker = this.ensureWorker();
    this.sessions.set(request.id, {
      owner,
      request,
      cwd,
      output: '',
      initialInput: options.initialInput,
    });
    const env = childEnvironment({
      ...terminalLocale({ ...process.env, ...profile.env }),
      ...profile.env,
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
    });
    worker.postMessage({
      kind: 'start',
      ...request,
      cwd,
      executable,
      args: profile.args,
      env,
      initialInput: options.initialInput,
    });
  }
  private ensureWorker(): OwnedWorker<TerminalWorkerReply> {
    if (this.worker) return this.worker;
    // One PTY worker per desktop. MAS threads share dynamic picker grants;
    // node-pty is never loaded concurrently by multiple terminal threads.
    const worker = launchWorker<TerminalWorkerReply>(
      this.workerPath,
      'Viewer terminals',
      process.mas ? 'thread' : undefined,
    );
    this.worker = worker;
    let diagnostic = '';
    worker.thread?.on('error', (error: unknown) => {
      diagnostic = errorMessage(error);
    });
    const capture = (data: Buffer) => {
      diagnostic = (diagnostic + data.toString()).slice(-2000);
    };
    if (worker.thread) worker.thread.stderr?.on('data', capture);
    else worker.process?.stderr?.on('data', capture);
    worker.message((event) => {
      if (this.commands.receive(event)) return;
      if (event.type === 'started') {
        if (Number.isSafeInteger(event.pid) && event.pid > 1) this.groups.set(event.id, event.pid);
        return;
      }
      if (event.type === 'exit') {
        this.reap(event.id, event);
        return;
      }
      const session = this.sessions.get(event.id);
      if (!session) return;
      if (event.type === 'data' && !session.server)
        session.output = (session.output + event.data).slice(-terminalReadCharacters);
      this.emit(session.owner, event);
      if (event.type === 'error') this.stop(event.id, session.owner);
    });
    worker.exit(() => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      this.commands.failed('Command terminal process stopped before reporting its outcome.');
      for (const [id, session] of this.sessions) {
        this.emit(session.owner, {
          type: 'error',
          id,
          message:
            'Terminal process stopped. Reopen the terminal to start a fresh shell.' +
            (diagnostic ? '\n' + diagnostic : ''),
        });
        this.reap(id);
      }
      for (const id of this.stopping.keys()) if (!this.sessions.has(id)) this.reap(id);
    });
    return worker;
  }
  private reap(id: string, event?: TerminalEvent): void {
    const pid = this.groups.get(id),
      session = this.sessions.get(id),
      stopping = this.stopping.get(id),
      server = this.servers.get(id);
    this.sessions.delete(id);
    this.servers.delete(id);
    if (stopping) clearTimeout(stopping.timer);
    const work = (async () => {
      try {
        // the connection is let go whether or not the group is confirmed stopped below
        const ended = server ? server.ended(event, !!stopping).catch(() => event) : event;
        if (pid) await terminateTerminalGroup(pid);
        else if (!event)
          throw new Error('The terminal worker stopped before confirming its shell process.');
        this.gitMutations.delete(id);
        const shown = await ended;
        if (shown && session) this.emit(session.owner, shown);
        stopping?.finish();
        if (this.stopping.get(id) === stopping) this.stopping.delete(id);
      } catch (error) {
        this.failedCleanup.set(id, {
          cwd: session?.cwd ?? stopping?.cwd ?? '',
          error: error as Error,
        });
        stopping?.fail(error as Error);
        if (session) this.emit(session.owner, { type: 'error', id, message: errorMessage(error) });
      } finally {
        if (this.groups.get(id) === pid) this.groups.delete(id);
      }
    })();
    this.cleanup.add(work);
    void work.finally(() => this.cleanup.delete(work));
  }
  private owned(id: string, owner: number): void {
    if (this.sessions.get(id)?.owner !== owner) throw new Error('Terminal is no longer available.');
  }
  write(id: string, data: string, owner: number): void {
    this.owned(id, owner);
    const git = this.sessions.get(id)?.git;
    if (git !== undefined && readOnlyGitAction(git))
      throw new Error('Read-only Git output does not accept terminal input.');
    this.worker?.postMessage({ kind: 'write', id, data });
  }
  resize(id: string, cols: number, rows: number, owner: number): void {
    this.owned(id, owner);
    this.worker?.postMessage({ kind: 'resize', id, cols, rows });
  }
  ack(id: string, bytes: number, owner: number): void {
    if (this.sessions.get(id)?.owner === owner)
      this.worker?.postMessage({ kind: 'ack', id, bytes });
  }
  stop(id: string, owner: number): void {
    const pending = this.pending.get(id);
    if (pending?.owner === owner) pending.cancelled = true;
    if (this.sessions.get(id)?.owner === owner) {
      const cwd = this.sessions.get(id)!.cwd;
      let finish!: () => void, fail!: (error: Error) => void;
      const promise = new Promise<void>((resolve, reject) => {
        finish = resolve;
        fail = reject;
      });
      void promise.catch(() => {});
      const timer = setTimeout(() => {
        this.worker?.postMessage({ kind: 'kill', id });
        const stopping = this.stopping.get(id);
        if (stopping)
          stopping.timer = setTimeout(
            () =>
              fail(new Error('The terminal did not stop. Close it before revoking folder access.')),
            1500,
          );
      }, 1500);
      this.stopping.set(id, { promise, finish, fail, timer, cwd });
      this.worker?.postMessage({ kind: 'close', id });
      this.sessions.delete(id);
    }
  }
  async quiesce(root: string): Promise<void> {
    await this.commands.quiesce(root);
    // a server location is no folder of this Mac, whatever `path.relative` makes of it
    const related = (file: string) => !hasRemoteLocationScheme(file) && containsPath(root, file);
    const work: Promise<void>[] = [];
    for (const pending of this.pending.values())
      if (related(pending.request.cwd)) {
        pending.cancelled = true;
        // A canceled preparation never acquired a PTY. Active session cleanup below still reports failures.
        work.push(pending.promise.catch(() => {}));
      }
    for (const [id, session] of this.sessions)
      if (related(session.cwd)) {
        this.emit(session.owner, {
          type: 'error',
          id,
          message: 'Terminal stopped because folder access changed.',
        });
        this.stop(id, session.owner);
      }
    for (const stopping of this.stopping.values())
      if (related(stopping.cwd)) work.push(stopping.promise);
    await Promise.all(work);
    await Promise.all(this.cleanup);
    for (const failure of this.failedCleanup.values())
      if (related(failure.cwd)) throw failure.error;
  }
  agentRead(id: string): { cwd: string; output: string } {
    const session = this.sessions.get(id);
    // a terminal on a server answers as one that is not there
    if (!session || session.server || this.servers.has(id))
      throw new Error('Terminal is no longer available.');
    if (session.git !== undefined)
      throw new Error('Git terminals are private to the person who ran the action.');
    return { cwd: session.cwd, output: session.output };
  }
  stopOwner(owner: number): void {
    this.commands.stopOwner(owner);
    for (const pending of this.pending.values())
      if (pending.owner === owner) pending.cancelled = true;
    for (const [id, session] of this.sessions) if (session.owner === owner) this.stop(id, owner);
  }
  async close(): Promise<void> {
    this.closed = true;
    await this.commands.close();
    for (const pending of this.pending.values()) pending.cancelled = true;
    for (const [id, session] of this.sessions) this.stop(id, session.owner);
    await Promise.allSettled([...this.pending.values()].map((pending) => pending.promise));
    await Promise.allSettled([...this.stopping.values()].map((stopping) => stopping.promise));
    await Promise.allSettled(this.cleanup);
    this.worker?.process?.kill();
    await this.worker?.thread?.terminate();
    await Promise.allSettled(this.cleanup);
    this.worker = undefined;
    for (const stopping of this.stopping.values()) {
      clearTimeout(stopping.timer);
      stopping.finish();
    }
    this.stopping.clear();
    // a worker ended by force reports no exits: the server terminals' holds still go
    for (const [id, server] of this.servers) {
      this.servers.delete(id);
      void server.ended(undefined, true).catch(() => {});
    }
  }

  /** Whether a terminal of this ID runs a shell on a server, or is still stopping one. */
  onServer(id: string): boolean {
    return this.servers.has(id);
  }

  /**
   * Called only by `RemoteTerminals`, which holds the connection and built the ssh command: a
   * person's shell on a server. False when this plane's shell on that server is running already.
   */
  startServer(program: ServerTerminalProgram, owner: number): Promise<boolean> {
    const { request } = program;
    if (!hasRemoteLocationScheme(request.cwd))
      return Promise.reject(new Error('A terminal on a server starts in a server folder.'));
    if (this.closed) return Promise.reject(new Error('Terminals have closed.'));
    if (this.commands.has(request.id))
      return Promise.reject(new Error('This ID belongs to command output.'));
    if (this.failedCleanup.has(request.id))
      return Promise.reject(
        new Error(
          'Restart Viewer before reusing this terminal; its previous shell could not be confirmed stopped.',
        ),
      );
    if (this.stopping.has(request.id))
      return Promise.reject(new Error('This terminal is still stopping.'));
    const existing = this.sessions.get(request.id) ?? this.pending.get(request.id);
    if (existing) {
      const same =
        'server' in existing &&
        existing.server?.connection === program.connection &&
        existing.owner === owner &&
        existing.request.cwd === request.cwd;
      return same
        ? Promise.resolve(false)
        : Promise.reject(new Error('Terminal belongs to another plane.'));
    }
    if (this.sessions.size + this.pending.size + this.commands.size >= 100)
      return Promise.reject(new Error('Close a terminal before opening another.'));
    try {
      const worker = this.ensureWorker();
      this.sessions.set(request.id, {
        owner,
        request,
        cwd: request.cwd,
        output: '',
        server: program,
      });
      this.servers.set(request.id, program);
      // the PTY's own folder is this Mac's root: the server folder is the command's business
      worker.postMessage({
        kind: 'start',
        ...request,
        cwd: '/',
        executable: program.executable,
        args: program.args,
        env: program.env,
      } satisfies TerminalWorkerRequest);
    } catch (error) {
      this.sessions.delete(request.id);
      this.servers.delete(request.id);
      return Promise.reject(error);
    }
    return Promise.resolve(true);
  }

  /**
   * Disconnect, a lost master and Quit: every terminal on that server ends, saying why in its
   * plane, and this resolves once each has stopped.
   */
  async quiesceServer(connection: string, message: string): Promise<void> {
    for (const [id, session] of this.sessions)
      if (session.server?.connection === connection) {
        this.emit(session.owner, { type: 'error', id, message });
        this.stop(id, session.owner);
      }
    const work: Promise<void>[] = [];
    for (const [id, stopping] of this.stopping)
      if (this.servers.get(id)?.connection === connection)
        work.push(stopping.promise.catch(() => {}));
    await Promise.all(work);
  }
}

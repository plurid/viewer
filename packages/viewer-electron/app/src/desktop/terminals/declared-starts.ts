import path from 'node:path';
import { realpath } from 'node:fs/promises';
import type { BrowserWindow } from 'electron';
import type { TerminalStart } from '../../domain/automation/actions';
import type { Workspace } from '../../domain/contracts';
import { gitTerminalProfileID } from '../../domain/comparison/git-actions';
import type {
  DeclaredStartOutcome,
  DeclaredStartPresentation,
  DeclaredStartReference,
} from '../../domain/terminals/declared-starts';
import { validDeclaredStartReference } from '../../domain/terminals/declared-starts';
import { errorMessage } from '../../domain/errors';
import { assertLocalPath } from '../files/local-path';
import type {
  DefinitionCommandConfirmation,
  ExecutionConfirmations,
} from '../actions/execution-confirmations';
import { definitionCommandFingerprint } from '../actions/execution-confirmations';
import type { DeclaredCommands } from './declared-commands';
import type { Terminals } from './terminals';
import { validInitialInput } from './terminal-protocol';

/** The plain terminal plane a request names, as the desktop's own saved state has it. */
export interface DeclaredStartPane {
  path: string;
  profileID: string;
}

/**
 * The plane `request` names in the workspace its window shows: a plain terminal, not a Git result,
 * which runs no shell, and not a terminal of the workspace's definition, whose command the
 * definition owns and its own Start panel offers.
 */
export function declaredStartPane(
  window: { workspaceID: string; workspaces: readonly Workspace[] } | undefined,
  request: TerminalStart,
): DeclaredStartPane | undefined {
  if (!window || window.workspaceID !== request.workspaceID) return undefined;
  const workspace = window.workspaces.find((item) => item.id === request.workspaceID);
  const pane = workspace?.panes.find((item) => item.id === request.id);
  if (pane?.type !== 'terminal' || pane.gitAction || pane.profileID === gitTerminalProfileID)
    return undefined;
  if (pane.definitionPlane !== undefined && workspace?.definition?.key) return undefined;
  return { path: pane.path, profileID: pane.profileID };
}

interface DeclaredStartPorts {
  declared: Pick<DeclaredCommands, 'find' | 'record' | 'revision'>;
  terminals: Pick<Terminals, 'start' | 'profile' | 'running'>;
  confirmations: Pick<
    ExecutionConfirmations,
    'requireDefinitionCommands' | 'definitionCommandsApproved'
  >;
  /** An agent, an agent-driven window, or a window that is not a workspace's. */
  isPerson(owner: number): boolean;
  pane(owner: number, request: TerminalStart): DeclaredStartPane | undefined;
  window(owner: number): BrowserWindow | undefined;
}

interface Prepared {
  request: TerminalStart;
  panePath: string;
  file: string;
  confirmation: DefinitionCommandConfirmation;
  fingerprint: string;
}

/**
 * A TERMINAL START FROM A DECLARED COMMAND: a stopped terminal plane runs a line its folder
 * declares, such as `pnpm run dev`. The renderer names the entry, never the text: the line is read
 * from the declaring file here, shown in a native approval the first time, read again after the
 * approval, and only then typed into the new shell. Only a person in a workspace window starts
 * one; an agent, an agent-driven window and Settings are refused.
 */
export class DeclaredStarts {
  private starts = new Map<string, Promise<DeclaredStartOutcome>>();
  constructor(private ports: DeclaredStartPorts) {}

  /** What the plane's remembered entry would run now, without starting or approving anything. */
  async inspect(
    owner: number,
    request: TerminalStart,
    reference: DeclaredStartReference,
  ): Promise<DeclaredStartPresentation> {
    assertLocalPath(request.cwd);
    this.requirePerson(owner);
    let prepared: Prepared;
    try {
      prepared = await this.prepare(owner, request, reference);
    } catch {
      return { kind: 'unavailable' };
    }
    const approved = await this.ports.confirmations.definitionCommandsApproved([
      prepared.confirmation,
    ]);
    this.requirePerson(owner);
    return {
      kind: 'available',
      line: prepared.confirmation.command,
      file: prepared.file,
      approved,
    };
  }

  async start(
    owner: number,
    request: TerminalStart,
    reference: DeclaredStartReference,
  ): Promise<DeclaredStartOutcome> {
    assertLocalPath(request.cwd);
    this.requirePerson(owner);
    // a second press while the approval is open joins the first: one dialog, one shell
    const key = JSON.stringify([owner, request.id, reference.source, reference.name]);
    const existing = this.starts.get(key);
    if (existing) return existing;
    const result = this.run(owner, structuredClone(request), { ...reference })
      .catch((error: unknown): DeclaredStartOutcome => ({
        kind: 'failed',
        message: errorMessage(error),
      }))
      .finally(() => this.starts.delete(key));
    this.starts.set(key, result);
    return result;
  }

  private async run(
    owner: number,
    request: TerminalStart,
    reference: DeclaredStartReference,
  ): Promise<DeclaredStartOutcome> {
    const prepared = await this.prepare(owner, request, reference);
    if (await this.ports.terminals.running(prepared.request, owner)) return { kind: 'running' };
    this.requirePerson(owner);
    const approval = await this.ports.confirmations.requireDefinitionCommands(
      [prepared.confirmation],
      this.ports.window(owner),
    );
    if (approval.kind === 'declined') return { kind: 'declined' };
    // The file, the folder and the plane can change while the approval is open: read them again
    // and run only what the person reviewed.
    const current = await this.prepare(owner, request, reference);
    if (!approval.fingerprints.includes(current.fingerprint))
      throw new Error('The command changed during approval. Review it again.');
    if (await this.ports.terminals.running(current.request, owner)) return { kind: 'running' };
    const revision = this.ports.declared.revision;
    await this.ports.terminals.start(current.request, owner, {
      initialInput: current.confirmation.command,
      approvedProfile: current.confirmation.profile,
      approvedCwd: current.confirmation.cwd,
      validate: () => {
        this.requirePerson(owner);
        if (this.ports.pane(owner, current.request)?.path !== current.panePath)
          throw new Error('The terminal changed during approval. Review it again.');
      },
    });
    // Last run is a reference beside the list; failing to save it does not fail a started shell
    void this.ports.declared
      .record(current.request.cwd, current.confirmation.command, revision)
      .catch(() => {});
    return { kind: 'started' };
  }

  private requirePerson(owner: number): void {
    if (!this.ports.isPerson(owner))
      throw new Error('Declared commands require a person in a workspace window.');
  }

  private async prepare(
    owner: number,
    request: TerminalStart,
    reference: DeclaredStartReference,
  ): Promise<Prepared> {
    this.requirePerson(owner);
    if (!validDeclaredStartReference(reference))
      throw new Error('Choose a command the folder declares.');
    const pane = this.ports.pane(owner, request);
    if (!pane) throw new Error('This terminal is no longer available in this window.');
    if (pane.profileID !== request.profileID)
      throw new Error('The terminal profile does not match this plane.');
    const profile = this.ports.terminals.profile(request.profileID);
    if (!profile) throw new Error('The terminal profile is no longer available.');
    const [cwd, paneCwd] = await Promise.all([realpath(request.cwd), realpath(pane.path)]);
    if (cwd !== paneCwd) throw new Error('The terminal folder does not match this plane.');
    const found = await this.ports.declared.find(request.cwd, reference);
    this.requirePerson(owner);
    if (!found) throw new Error('This command is no longer declared in the folder.');
    const { command, root } = found;
    if (!command.line.trim() || !validInitialInput(command.line))
      throw new Error('The declared command must be one line of at most 1,000 characters.');
    const file = command.relativeSource ?? command.file;
    const confirmation: DefinitionCommandConfirmation = {
      key: 'declared:' + root,
      cwd,
      profile,
      command: command.line,
      workspaceName: path.basename(cwd) || cwd,
      declared: { file, ...(command.detail ? { body: command.detail } : {}) },
    };
    return {
      request: {
        id: request.id,
        workspaceID: request.workspaceID,
        rootID: request.rootID,
        profileID: request.profileID,
        cols: request.cols,
        rows: request.rows,
        cwd: request.cwd,
      },
      panePath: pane.path,
      file,
      confirmation,
      fingerprint: definitionCommandFingerprint(confirmation),
    };
  }
}

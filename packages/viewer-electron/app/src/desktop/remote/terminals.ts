import type { TerminalEvent } from '../../domain/automation/actions';
import { parseRemoteLocation } from '../../domain/remote/location';
import { sshArguments } from '../../domain/remote/ssh-arguments';
import {
  remoteTerminalRequest,
  serverTerminalCommand,
  serverTerminalEnded,
  serverTerminalProfileID,
} from '../../domain/remote/terminal';
import type { RemoteTerminalRequest } from '../../domain/remote/terminal';
import type { Terminals } from '../terminals/terminals';
import type { RemoteConnections } from './connections';
import { testSSHExecutable } from './control';
import { remoteShellEnvironment } from './environment';

export interface RemoteTerminalsOptions {
  remote: Pick<RemoteConnections, 'hold' | 'sessionLost' | 'snapshot'>;
  terminals: Pick<Terminals, 'startServer' | 'quiesceServer'>;
  /** Tests serve a fake ssh, as they do to the connections. */
  sshExecutable?: string;
}

/**
 * Terminals on servers: a person's login shell in a server folder, through `ssh -t` over the
 * connection's master, in a terminal plane `Terminals` owns as it owns a shell of this Mac. A
 * terminal holds its connection while it runs, so the connection never idles under it; Disconnect
 * and Quit end the server's terminals before its master. It never signs in: a master that is gone
 * ends the terminal, which says so.
 */
export class RemoteTerminals {
  private ssh: string;

  constructor(private options: RemoteTerminalsOptions) {
    this.ssh = testSSHExecutable(options.sshExecutable);
  }

  async start(input: RemoteTerminalRequest, owner: number): Promise<void> {
    const request = remoteTerminalRequest.parse(input);
    const { connectionID: connection, path } = parseRemoteLocation(request.location);
    // built before the connection is held: a folder that can not be said is refused untouched
    const command = serverTerminalCommand(path);
    const hold = await this.options.remote.hold(connection);
    let held = true;
    const release = () => {
      if (held) {
        held = false;
        hold.release();
      }
    };
    try {
      const { args } = sshArguments(hold.record, {
        kind: 'terminal',
        controlPath: hold.controlPath,
        command,
      });
      const name = hold.record.name;
      const started = await this.options.terminals.startServer(
        {
          request: {
            id: request.id,
            workspaceID: request.workspaceID,
            rootID: request.rootID,
            cwd: request.location,
            profileID: serverTerminalProfileID,
            cols: request.cols,
            rows: request.rows,
          },
          connection,
          executable: this.ssh,
          args,
          env: remoteShellEnvironment(),
          ended: (event, stopped) => {
            release();
            return this.ended(connection, name, event, stopped);
          },
        },
        owner,
      );
      if (!started) {
        release();
      }
    } catch (error) {
      release();
      throw error;
    }
  }

  /**
   * ssh ends with 255 when its master went away, and when the shell on the server chose 255: the
   * master is asked which, and only a master that is gone makes the plane say the connection ended.
   */
  private async ended(
    connection: string,
    server: string,
    event: TerminalEvent | undefined,
    stopped: boolean,
  ): Promise<TerminalEvent | undefined> {
    if (stopped || event?.type !== 'exit' || event.code !== 255) {
      return event;
    }
    if (await this.options.remote.sessionLost(connection)) {
      return { type: 'error', id: event.id, message: serverTerminalEnded(server) };
    }
    return event;
  }

  /** Disconnect, a lost master and Quit end the server's terminals first, each saying so. */
  quiesce(connection: string): Promise<void> {
    const name =
      this.options.remote.snapshot().find((item) => item.connection.id === connection)?.connection
        .name ?? 'the server';
    return this.options.terminals.quiesceServer(connection, serverTerminalEnded(name));
  }
}

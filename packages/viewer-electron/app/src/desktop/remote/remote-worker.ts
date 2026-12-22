import { PauseSwitch } from '@/domain/operations/pause';
import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { Duplex } from 'node:stream';
import { ZodError } from 'zod';
import { remoteConnection } from '@/domain/remote/connections';
import { remoteLimits } from '@/domain/remote/limits';
import { remoteFeatureEnabled } from '@/domain/remote/feature';
import { sshArguments } from '@/domain/remote/ssh-arguments';
import { classifySSHFailure, SSHConnectionError } from '@/domain/remote/ssh-errors';
import { callProgressEvent } from '@/desktop/workers/call-progress';
import { workerPort } from '@/desktop/workers/worker-port';
import type { ClientMethods, WorkerRequest } from '@/desktop/workers/utility-client';
import { testSSHExecutable } from './control';
import { remoteEnvironment } from './environment';
import { SFTPClient } from './sftp/client';
import { SFTPError } from './sftp/errors';
import { LaneScheduler } from './lane-scheduler';
import { remoteLanes } from './lanes';
import { remotePrimitive, RemoteRequestError } from './primitives';
import { isTransferPrimitive, transferPrimitive } from './transfer-primitives';
import type { RemoteLane } from './lanes';
import type {
  RemoteMethods,
  RemotePrimitive,
  RemotePrimitiveReply,
  RemoteProgress,
  RemoteSessionConfiguration,
} from './session';

// "Viewer servers": every ssh child that carries SFTP, one client per channel, and the lanes
// that share each channel. Main keeps policy and authority; this process only moves bytes.

interface Channel {
  child: ChildProcessWithoutNullStreams;
  client: SFTPClient;
  /** Closed on purpose (idle or Disconnect): its exit is not a lost connection. */
  closing: boolean;
}

interface Session {
  configuration: RemoteSessionConfiguration;
  channels: Map<RemoteLane, Promise<Channel>>;
  opened: Set<Channel>;
  stopped: boolean;
}

const sessions = new Map<string, Session>();
const requests = new Map<
  string,
  { connectionID: string; controller: AbortController; pause: PauseSwitch; also?: string }
>();
const schedulers = new Map<string, LaneScheduler>();

/** `intentional` for idle and Disconnect; a channel that failed to open is still a loss. */
function closeChannel(channel: Channel, intentional = true): void {
  channel.closing ||= intentional;
  channel.client.disconnect();
  channel.child.kill();
  const child = channel.child;
  setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
  }, 100).unref();
}

/** The ssh child's stdio as one byte stream for the SFTP client, with backpressure both ways. */
function childTransport(child: ChildProcessWithoutNullStreams): Duplex {
  const transport = new Duplex({
    read() {
      child.stdout.resume();
    },
    write(bytes, encoding, callback) {
      child.stdin.write(bytes, encoding, callback);
    },
    final(callback) {
      child.stdin.end(callback);
    },
    destroy(error, callback) {
      child.stdin.destroy();
      child.stdout.destroy();
      child.kill();
      callback(error);
    },
  });
  child.stdout.on('data', (bytes: Buffer) => {
    if (!transport.push(bytes)) {
      child.stdout.pause();
    }
  });
  child.stdout.on('end', () => transport.push(null));
  child.stdin.on('error', (error) => transport.destroy(error));
  child.stdout.on('error', (error) => transport.destroy(error));
  transport.on('error', () => {});
  return transport;
}

/** `closed` runs when the ssh child has ended, whether or not SFTP was ever ready. */
async function openChannel(session: Session, closed: () => void): Promise<Channel> {
  const configuration = session.configuration;
  const command = sshArguments(configuration.connection, {
    kind: 'sftp',
    controlPath: configuration.controlPath,
  });
  const child = spawn(testSSHExecutable(configuration.sshExecutable), command.args, {
    env: remoteEnvironment(),
    stdio: 'pipe',
  });
  const transport = childTransport(child);
  const client = new SFTPClient(transport);
  const channel: Channel = { child, client, closing: false };
  let stderr = '';
  child.stderr.on('data', (bytes: Buffer) => {
    const room = remoteLimits.sshStderrCharacters - stderr.length;
    if (room > 0) {
      stderr += bytes.toString('utf8').slice(0, room);
    }
  });
  child.on('error', () => transport.destroy(new Error('The SSH channel could not start.')));
  // `close`, not `exit`: only then has all of standard error arrived to be classified.
  child.once('close', (code) => {
    session.opened.delete(channel);
    closed();
    const failure = classifySSHFailure(code, stderr);
    transport.destroy(failure ? new SSHConnectionError(failure) : undefined);
    if (!session.stopped && !channel.closing) {
      workerPort?.postMessage({ event: 'remote-channel-lost', value: configuration.connection.id });
    }
  });
  session.opened.add(channel);
  if (session.stopped) {
    closeChannel(channel);
    throw new RemoteRequestError('VIEWER_REMOTE_DISCONNECTED', 'Connect to this server first.');
  }
  try {
    await client.connect();
  } catch (error) {
    closeChannel(channel, false);
    throw error;
  }
  return channel;
}

function channel(session: Session, lane: RemoteLane): Promise<Channel> {
  const existing = session.channels.get(lane);
  if (existing) {
    return existing;
  }
  const forget = () => {
    if (session.channels.get(lane) === pending) {
      session.channels.delete(lane);
    }
  };
  const pending: Promise<Channel> = openChannel(session, forget);
  session.channels.set(lane, pending);
  pending.catch(forget);
  return pending;
}

async function perform(
  session: Session,
  lane: RemoteLane,
  request: RemotePrimitive,
  signal: AbortSignal,
  progress: RemoteProgress,
  pause: PauseSwitch,
): Promise<RemotePrimitiveReply> {
  if (isTransferPrimitive(request)) {
    const transfer = transferPrimitive(request);
    // a relay reads on the same lane of the server it copies from
    const from = request.type === 'relay' ? sessions.get(request.connection) : undefined;
    if (request.type === 'relay' && !from) {
      throw new RemoteRequestError('VIEWER_REMOTE_DISCONNECTED', 'Connect to both servers first.');
    }
    const [target, source] = await Promise.all([
      channel(session, lane),
      from ? channel(from, lane) : undefined,
    ]);
    signal.throwIfAborted();
    return transfer(target.client, signal, progress, source?.client, pause);
  }
  // refused here, before a channel is opened for it
  const run = remotePrimitive(request);
  const { client } = await channel(session, lane);
  signal.throwIfAborted();
  return run(client, signal, progress, pause);
}

/** A request's progress for the main process: the bytes so far, a few times a second at most. */
function progressOf(requestID: string): RemoteProgress {
  let reported = 0;
  return (bytes) => {
    const now = Date.now();
    if (now - reported < remoteLimits.transferProgressIntervalMs) {
      return;
    }
    reported = now;
    workerPort?.postMessage({ event: callProgressEvent, id: requestID, value: bytes });
  };
}

/** The next request on a lane opens a fresh channel through the same master. */
function closeChannels(session: Session): void {
  for (const opened of session.opened) {
    closeChannel(opened);
  }
  session.opened.clear();
  session.channels.clear();
}

function disconnect(id: string): void {
  const session = sessions.get(id);
  if (!session) {
    return;
  }
  sessions.delete(id);
  session.stopped = true;
  for (const request of requests.values()) {
    if (request.connectionID === id || request.also === id) {
      request.controller.abort();
    }
  }
  closeChannels(session);
  for (const lane of remoteLanes) {
    schedulers.delete(id + ':' + lane);
  }
}

function configure(configuration: RemoteSessionConfiguration): void {
  configuration.connection = remoteConnection.parse(configuration.connection);
  sshArguments(configuration.connection, {
    kind: 'sftp',
    controlPath: configuration.controlPath,
  });
  testSSHExecutable(configuration.sshExecutable);
  disconnect(configuration.connection.id);
  if (sessions.size >= remoteLimits.connections) {
    throw new RemoteRequestError('VIEWER_REMOTE_LIMIT', 'Server connection limit reached.');
  }
  sessions.set(configuration.connection.id, {
    configuration,
    channels: new Map(),
    opened: new Set(),
    stopped: false,
  });
}

async function request(
  requestID: string,
  [id, lane, primitive, thumbnail]: RemoteMethods['request']['args'],
): Promise<RemotePrimitiveReply> {
  if (!remoteLanes.includes(lane)) {
    throw new RemoteRequestError('VIEWER_REMOTE_INVALID_REQUEST', 'Unknown server request lane.');
  }
  const session = sessions.get(id);
  if (!session) {
    throw new RemoteRequestError('VIEWER_REMOTE_DISCONNECTED', 'Connect to this server first.');
  }
  const controller = new AbortController();
  // a relay stops when either of its servers is disconnected
  const also = primitive.type === 'relay' ? primitive.connection : undefined;
  const pause = new PauseSwitch();
  requests.set(requestID, { connectionID: id, controller, pause, ...(also ? { also } : {}) });
  const key = id + ':' + lane;
  let scheduler = schedulers.get(key);
  if (!scheduler) {
    scheduler = new LaneScheduler();
    schedulers.set(key, scheduler);
  }
  try {
    return await scheduler.run(controller.signal, !!thumbnail, () =>
      perform(session, lane, primitive, controller.signal, progressOf(requestID), pause),
    );
  } finally {
    requests.delete(requestID);
  }
}

/** SFTP codes and the server's bounded, sanitized message pass through; nothing else does. */
function failure(error: unknown): { error: string; code: string } {
  if (
    error instanceof SFTPError ||
    error instanceof SSHConnectionError ||
    error instanceof RemoteRequestError
  ) {
    return { error: error.message, code: error.code };
  }
  if (error instanceof ZodError) {
    return {
      error: 'Use a normalized absolute server path.',
      code: 'VIEWER_REMOTE_INVALID_LOCATION',
    };
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return { error: 'The server request was canceled.', code: 'ABORT_ERR' };
  }
  return {
    error: 'The server request failed. Reconnect and try again.',
    code: 'VIEWER_REMOTE_REQUEST_FAILED',
  };
}

function requireEnabled(): void {
  if (!remoteFeatureEnabled(process.env)) {
    throw new RemoteRequestError(
      'VIEWER_REMOTE_DISABLED',
      'Server connections are not available in this build.',
    );
  }
}

workerPort?.on('message', (event) => {
  const message = event.data as WorkerRequest<RemoteMethods & ClientMethods>;
  void (async (): Promise<unknown> => {
    switch (message.method) {
      case 'cancel':
        requests.get(message.args[0])?.controller.abort();
        return;
      case 'pause':
        requests.get(message.args[0])?.pause.set(message.args[1]);
        return;
      case 'close':
        for (const id of [...sessions.keys()]) {
          disconnect(id);
        }
        return;
      case 'release': {
        const session = sessions.get(message.args[0]);
        if (session) {
          closeChannels(session);
        }
        return;
      }
      case 'disconnect':
        disconnect(message.args[0]);
        return;
      case 'configure':
        requireEnabled();
        configure(message.args[0]);
        return;
      case 'request':
        requireEnabled();
        return request(message.id, message.args);
    }
  })().then(
    (value) => workerPort?.postMessage({ id: message.id, value }),
    (error: unknown) => workerPort?.postMessage({ id: message.id, ...failure(error) }),
  );
});

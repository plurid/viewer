import { execFileSync, spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import os from 'node:os';
import { Duplex } from 'node:stream';
import type { SFTPRequest } from '../../src/desktop/remote/sftp/codec';
import { SFTPClient } from '../../src/desktop/remote/sftp/client';
import { decodeClientPacket, decodeReply, SFTPFramer } from '../../src/desktop/remote/sftp/codec';

// What the remote-planes spikes of ADR 0023 share: the machine they ran on, a plain table, and an
// SFTP channel to a child process (the system's own sftp-server over pipes, or ssh).

/** A packet seen on a channel: its request ID and kind, in the order it passed. */
export interface WirePacket {
  id: number;
  kind: string;
  /** How many names a NAME reply holds. */
  names?: number;
  /** The handle a request names, in hex. */
  handle?: string;
}

export interface ChannelOptions {
  /**
   * Every chunk waits this long on its way, in each direction: half of a modeled round trip. It
   * models latency only, with no bandwidth limit, no SSH framing and no channel window.
   */
  oneWayMs?: number;
  /** Records every packet. Replies are then decoded twice, so timing runs leave this off. */
  observe?: boolean;
  /** Throws for a request the spike must never send; the channel then fails before it is sent. */
  guard(request: SFTPRequest): void;
}

export interface Channel {
  client: SFTPClient;
  /** Requests in the order they were sent, when observed. */
  requests: WirePacket[];
  /** Replies in the order the client received them, when observed. */
  replies: WirePacket[];
  /** Ends the channel and waits for its process to exit. */
  stop(): Promise<void>;
}

export interface SystemServerOptions {
  /** The server's start folder (`-d`); the account's home when absent. */
  start?: string;
  /** The only requests the server answers (`-p`); it refuses every other one. */
  allow: readonly string[];
  /** The server's log, written to this new file. */
  log: string;
  logLevel?: 'ERROR' | 'DEBUG3';
}

export interface SystemServer {
  child: ChildProcess;
  /** Settles once the server's log is written whole, after it exits. */
  logged: Promise<unknown>;
}

/** This Mac's own SFTP server as a child on pipes, read-only (`-R`): no socket, no sshd. */
export function systemSFTPServer(options: SystemServerOptions): SystemServer {
  const child = spawn(
    '/usr/libexec/sftp-server',
    [
      '-e',
      '-l',
      options.logLevel ?? 'ERROR',
      '-R',
      '-p',
      options.allow.join(','),
      ...(options.start ? ['-d', options.start] : []),
    ],
    { cwd: options.start ?? os.homedir(), stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const log = createWriteStream(options.log, { flags: 'wx' });
  child.stderr!.pipe(log);
  return { child, logged: once(log, 'close') };
}

/** Viewer's own SFTP client on the standard input and output of `child`. */
export async function sftpChannel(child: ChildProcess, options: ChannelOptions): Promise<Channel> {
  const stdin = child.stdin!;
  const stdout = child.stdout!;
  const delay = options.oneWayMs ?? 0;
  const later = (work: () => void) => {
    if (delay > 0) setTimeout(work, delay);
    else work();
  };
  const requests: WirePacket[] = [];
  const replies: WirePacket[] = [];
  const outgoing = new SFTPFramer();
  const incoming = new SFTPFramer();
  const transport = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding, callback) {
      try {
        outgoing.push(chunk, (packet) => {
          const value = decodeClientPacket(packet);
          if (value.kind === 'init') return;
          options.guard(value.request);
          if (options.observe)
            requests.push({
              id: value.id,
              kind: value.request.kind,
              ...('handle' in value.request
                ? { handle: value.request.handle.toString('hex') }
                : {}),
            });
        });
      } catch (error) {
        callback(error as Error);
        return;
      }
      // the chunk is accepted at once, so a delay adds latency and never limits throughput
      later(() => stdin.write(chunk));
      callback();
    },
    final(callback) {
      later(() => stdin.end());
      callback();
    },
    destroy(error, callback) {
      stdin.end();
      callback(error);
    },
  });
  stdout.on('data', (chunk: Buffer) =>
    later(() => {
      if (transport.destroyed) return;
      if (options.observe)
        incoming.push(chunk, (packet) => {
          const reply = decodeReply(packet);
          if (reply.kind === 'version') return;
          replies.push({
            id: reply.id,
            kind: reply.kind,
            ...(reply.kind === 'name' ? { names: reply.names.length } : {}),
          });
        });
      transport.push(chunk);
    }),
  );
  stdout.on('end', () =>
    later(() => {
      if (!transport.destroyed) transport.push(null);
    }),
  );
  child.on('error', (error) => transport.destroy(error));
  child.on('exit', () => later(() => transport.destroy()));
  const client = new SFTPClient(transport);
  await client.connect();
  return {
    client,
    requests,
    replies,
    stop: async () => {
      client.disconnect();
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        const timer = setTimeout(() => child.kill(), 5000);
        await exited;
        clearTimeout(timer);
      }
    },
  };
}

/** The load average over 1, 5 and 15 minutes, as `sysctl -n vm.loadavg` gives it. */
export function load(): string {
  return os
    .loadavg()
    .map((value) => value.toFixed(2))
    .join(' ');
}

/** One line naming the machine, the system and the time of a run. */
export function machine(): string {
  const text = (file: string, args: string[]) =>
    execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  return [
    new Date().toISOString(),
    'macOS ' + text('/usr/bin/sw_vers', ['-productVersion']),
    text('/usr/sbin/sysctl', ['-n', 'hw.model']),
    os.cpus().length + ' cores',
    // `ssh -V` prints its version on standard error
    spawnSync('/usr/bin/ssh', ['-V'], { encoding: 'utf8' }).stderr.trim(),
    'load ' + load(),
  ].join(' · ');
}

/** The value at a percentile of sorted numbers, by nearest rank. */
export function percentile(sorted: readonly number[], percent: number): number {
  const rank = Math.max(1, Math.ceil((percent / 100) * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1]!;
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export const count = (value: number) => value.toLocaleString('en-US');
export const milliseconds = (value: number) => value.toFixed(1);

/** A plain table: text columns to the left, numbers to the right. */
export function table(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const widths = headers.map((header, column) =>
    Math.max(header.length, ...rows.map((row) => (row[column] ?? '').length)),
  );
  const numeric = headers.map((_, column) =>
    rows.every((row) => /^[-+\d.,×%x ]*$/.test(row[column] ?? '')),
  );
  const line = (cells: readonly string[]) =>
    cells
      .map((cell, column) =>
        numeric[column] ? cell.padStart(widths[column]!) : cell.padEnd(widths[column]!),
      )
      .join('  ')
      .trimEnd();
  return [line(headers), line(widths.map((width) => '-'.repeat(width))), ...rows.map(line)].join(
    '\n',
  );
}

import { spawn } from 'node:child_process';
import path from 'node:path';
import { z } from 'zod';
import { remoteLimits } from '../../domain/remote/limits';
import type { WebDAVMountReply } from '../../domain/remote/webdav';
import { webdavAddress, webdavError, webdavStatusFailure } from '../../domain/remote/webdav';

/** A mount point as the helper reports it: absolute, normalized, and no longer than MAXPATHLEN. */
const mountPoint = z
  .string()
  .min(2)
  .refine(
    (value) =>
      path.posix.isAbsolute(value) &&
      path.posix.normalize(value) === value &&
      !value.endsWith('/') &&
      !/\p{Cc}/u.test(value) &&
      Buffer.byteLength(value) <= 1024,
  );

/** The helper's one reply (tools/webdav-mount.swift): where, or NetFS's status. */
export const webdavHelperReply = z.union([
  z.object({ mounted: mountPoint }).strict(),
  z.object({ already: mountPoint }).strict(),
  z.object({ failed: z.number().int().min(-2_147_483_648).max(2_147_483_647) }).strict(),
]);
export type WebDAVHelperReply = z.infer<typeof webdavHelperReply>;

/**
 * Mounts one https:// address through NetFS and answers where, or with NetFS's status. `signal`
 * ends the attempt, and the system's sign-in window with it, rejecting with an `AbortError`. A
 * helper that cannot start rejects with `VIEWER_WEBDAV_HELPER_MISSING`; one that ends without a
 * reply Viewer can read, with `VIEWER_WEBDAV_HELPER_FAILED`.
 */
export type WebDAVMounter = (url: string, signal: AbortSignal) => Promise<WebDAVHelperReply>;

/**
 * What the helper gets of Viewer's environment: who the person is and where their home is, which
 * the system's sign-in window and Keychain go by. Nothing else of Viewer's own reaches it.
 */
const inherited = ['HOME', 'USER', 'LOGNAME', 'TMPDIR', 'LANG', '__CF_USER_TEXT_ENCODING'] as const;

export function helperEnvironment(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const environment: Record<string, string> = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };
  for (const key of inherited) {
    const value = source[key];
    if (value !== undefined) {
      environment[key] = value;
    }
  }
  return environment;
}

const helperError = (code: 'VIEWER_WEBDAV_HELPER_MISSING' | 'VIEWER_WEBDAV_HELPER_FAILED') =>
  Object.assign(new Error('The WebDAV mount helper did not answer.'), { code });

const aborted = () => new DOMException('The mount was canceled.', 'AbortError');

/**
 * `viewer-webdav-mount` in a process of its own for each attempt: the address goes in on standard
 * input, never as an argument, and one bounded JSON reply comes out. What it writes on standard
 * error is never read, so no words of a server or a framework reach the window.
 */
export function helperMounter(
  helper: string,
  environment: Record<string, string> = helperEnvironment(),
): WebDAVMounter {
  return (url, signal) =>
    new Promise<WebDAVHelperReply>((resolve, reject) => {
      if (signal.aborted) {
        reject(aborted());
        return;
      }
      const child = spawn(helper, [], { stdio: ['pipe', 'pipe', 'ignore'], env: environment });
      const chunks: Buffer[] = [];
      let bytes = 0;
      let settled = false;
      let force: ReturnType<typeof setTimeout> | undefined;
      const stop = () => {
        if (child.exitCode !== null || child.signalCode !== null) {
          return;
        }
        // SIGTERM lets the helper cancel its NetFS request first
        child.kill('SIGTERM');
        force ??= setTimeout(() => child.kill('SIGKILL'), 2000);
      };
      const settle = (outcome: () => void) => {
        if (settled) {
          return;
        }
        settled = true;
        signal.removeEventListener('abort', cancel);
        outcome();
      };
      const cancel = () => {
        stop();
        settle(() => reject(aborted()));
      };
      signal.addEventListener('abort', cancel, { once: true });
      child.once('error', (error: NodeJS.ErrnoException) => {
        clearTimeout(force);
        const missing = ['ENOENT', 'EACCES', 'ENOEXEC', 'ENOTDIR'].includes(error.code ?? '');
        settle(() =>
          reject(
            helperError(missing ? 'VIEWER_WEBDAV_HELPER_MISSING' : 'VIEWER_WEBDAV_HELPER_FAILED'),
          ),
        );
      });
      child.stdout.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > remoteLimits.webdavReplyBytes) {
          stop();
          settle(() => reject(helperError('VIEWER_WEBDAV_HELPER_FAILED')));
          return;
        }
        chunks.push(chunk);
      });
      child.once('close', () => {
        clearTimeout(force);
        let reply: WebDAVHelperReply | undefined;
        try {
          reply = webdavHelperReply.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reply = undefined;
        }
        settle(() => (reply ? resolve(reply) : reject(helperError('VIEWER_WEBDAV_HELPER_FAILED'))));
      });
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify({ address: url }));
    });
}

const timedOut = Symbol('timed out');

/**
 * WebDAV mounts for Connect to Server (ADR 0023, package 13), for the person's file windows. Each
 * window has at most one attempt: its next one, Cancel, its closing and Quit end it. A mounted
 * folder is the system's volume from then on; this service keeps nothing of it, and nothing of
 * the address once the attempt ends.
 */
export class WebDAVMounts {
  private readonly attempts = new Map<number, AbortController>();
  private closed = false;

  constructor(
    private readonly options: {
      mounter: WebDAVMounter;
      /** The longest an attempt may take, the system's sign-in window included. */
      timeoutMs?: number;
    },
  ) {}

  /** Mounts `input` for the window `owner`, or finds it mounted already, and says where. */
  async mount(owner: number, input: string): Promise<WebDAVMountReply> {
    const address = webdavAddress(input);
    if (this.closed) {
      throw webdavError('canceled', address.host);
    }
    this.attempts.get(owner)?.abort();
    const attempt = new AbortController();
    this.attempts.set(owner, attempt);
    const timer = setTimeout(
      () => attempt.abort(timedOut),
      this.options.timeoutMs ?? remoteLimits.webdavMountTimeoutMs,
    );
    let reply: WebDAVHelperReply;
    try {
      reply = await this.options.mounter(address.url, attempt.signal);
    } catch (error) {
      if (attempt.signal.aborted) {
        throw webdavError(
          attempt.signal.reason === timedOut ? 'timed-out' : 'canceled',
          address.host,
        );
      }
      const code = (error as { code?: unknown } | undefined)?.code;
      throw webdavError(
        code === 'VIEWER_WEBDAV_HELPER_MISSING' ? 'helper-missing' : 'helper-failed',
        address.host,
      );
    } finally {
      clearTimeout(timer);
      if (this.attempts.get(owner) === attempt) {
        this.attempts.delete(owner);
      }
    }
    if ('failed' in reply) {
      throw webdavError(webdavStatusFailure(reply.failed), address.host, reply.failed);
    }
    return 'mounted' in reply
      ? { path: reply.mounted, already: false }
      : { path: reply.already, already: true };
  }

  /** Ends the window's attempt, if it has one; a mount the system finished stays. */
  cancel(owner: number): void {
    this.attempts.get(owner)?.abort();
  }

  /** A window closed or reloaded: its attempt ends with it. */
  stopOwner(owner: number): void {
    this.cancel(owner);
  }

  /** Quit: every attempt ends, and none starts. */
  close(): void {
    this.closed = true;
    for (const attempt of this.attempts.values()) {
      attempt.abort();
    }
  }
}

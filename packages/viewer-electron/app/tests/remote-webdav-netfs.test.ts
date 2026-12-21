import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { closeSync, constants, existsSync, openSync, renameSync, watch } from 'node:fs';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { connect, createServer } from 'node:net';
import type { Server, Socket } from 'node:net';
import path from 'node:path';
import type { MacFiles } from '../src/desktop/native/macos-files';
import { helperMounter } from '../src/desktop/remote/webdav';
import type { WebDAVHelperReply } from '../src/desktop/remote/webdav';
import { webdavStatusFailure } from '../src/domain/remote/webdav';
import { temporaryRoot } from '../tools/temporary';

// Spike S4 (ADR 0023, package 13): NetFS WebDAV against a throwaway Apache httpd on this Mac's
// loopback. Opt in with VIEWER_TEST_WEBDAV=1; without it this file starts nothing. The server is
// the system's /usr/sbin/httpd with mod_dav and mod_dav_fs, its configuration, documents, logs
// and lock database in a kept folder from tools/temporary.ts, and it listens on 127.0.0.1 only.
// The test stops it by its process ID.
//
// What this proves, and what it cannot: the product helper takes https:// only, and NetFS refuses
// loopback unless asked. So the mounts here use a copy of tools/webdav-mount.swift compiled with
// VIEWER_WEBDAV_LOOPBACK_TEST, which also takes http:// on loopback and never opens a window. The
// product build never passes that flag (tests/remote-webdav.test.ts checks build-helpers). The
// copy shares everything else: the request, the existing-mount scan and the replies. A trusted
// certificate cannot be had on loopback without changing this Mac's trust settings, so https
// here shows only what an untrusted certificate does. The system's sign-in window, the Keychain
// and Store sandboxing are the person's checks, listed in docs/research/remote-planes.md.
//
// Set VIEWER_TEST_MAC_BINDING to the built viewer-macos-files.node to also record what Viewer's
// exclusive rename and Move to Trash do there, list the volume as the Volumes dialog does and eject
// it with Viewer's own eject. Every finding is written to s4-findings.json in the kept folder.

const enabled =
  process.env.VIEWER_TEST_WEBDAV === '1' &&
  process.platform === 'darwin' &&
  existsSync('/usr/sbin/httpd') &&
  existsSync('/usr/libexec/apache2/mod_dav_fs.so');
const modules = '/usr/libexec/apache2';
const greeting = 'hello from a WebDAV folder\n';

interface Scratch {
  root: string;
  www: string;
  port: number;
  tlsPort: number;
  closedPort: number;
  httpd: ChildProcess;
  errorLog: string;
  product: string;
  loopback: string;
  findings: string;
}

let scratch: Scratch;
const findings: Record<string, unknown> = {};
/** How long each request to the helper took, in the order they were made. */
const timings: { address: string; milliseconds: number }[] = [];
const mounted = new Set<string>();

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
    });
  });
}

async function listening(port: number): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const open = await new Promise<boolean>((resolve) => {
      const socket = connect(port, '127.0.0.1');
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => resolve(false));
    });
    if (open) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('The scratch httpd did not start; see ' + scratch.errorLog);
}

function compile(output: string, root: string, ...flags: string[]) {
  execFileSync(
    '/usr/bin/xcrun',
    [
      'swiftc',
      '-O',
      ...flags,
      path.resolve('tools/webdav-mount.swift'),
      '-o',
      output,
      '-module-cache-path',
      path.join(root, 'swift-cache'),
    ],
    { stdio: 'ignore', timeout: 240_000 },
  );
}

async function setUp(): Promise<Scratch> {
  const root = await temporaryRoot('viewer-webdav-', '/private/tmp');
  const www = path.join(root, 'www');
  await mkdir(path.join(www, 'viewer-s4', 'Sub folder'), { recursive: true });
  await mkdir(path.join(www, 'viewer-private'));
  await mkdir(path.join(root, 'run'));
  await writeFile(path.join(www, 'viewer-s4', 'hello.txt'), greeting);
  await writeFile(path.join(www, 'viewer-s4', 'Sub folder', 'café.txt'), 'nested\n');
  await writeFile(path.join(www, 'viewer-private', 'secret.txt'), 'private\n');
  // a name, never a password: nothing here can sign in, so this folder always refuses
  await writeFile(path.join(root, 'users'), 'viewer-s4:{SHA}not-a-password-hash\n');
  execFileSync(
    '/usr/bin/openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
      '-keyout',
      path.join(root, 'tls-key.pem'),
      '-out',
      path.join(root, 'tls-cert.pem'),
    ],
    { stdio: 'ignore' },
  );
  const [port, tlsPort, closedPort] = [await freePort(), await freePort(), await freePort()];
  const module = (name: string, file: string) =>
    `LoadModule ${name}_module ${path.join(modules, `mod_${file}.so`)}`;
  const errorLog = path.join(root, 'error.log');
  const config = path.join(root, 'httpd.conf');
  await writeFile(
    config,
    [
      `ServerRoot "${root}"`,
      `DefaultRuntimeDir "${path.join(root, 'run')}"`,
      `PidFile "${path.join(root, 'run', 'httpd.pid')}"`,
      `Listen 127.0.0.1:${port}`,
      `Listen 127.0.0.1:${tlsPort}`,
      'ServerName 127.0.0.1',
      // -X is one process, which a kept connection would hold while the mount's others wait
      'KeepAlive Off',
      module('mpm_prefork', 'mpm_prefork'),
      module('unixd', 'unixd'),
      module('authz_core', 'authz_core'),
      module('authn_core', 'authn_core'),
      module('authn_file', 'authn_file'),
      module('auth_basic', 'auth_basic'),
      module('authz_user', 'authz_user'),
      module('log_config', 'log_config'),
      module('dav', 'dav'),
      module('dav_fs', 'dav_fs'),
      module('ssl', 'ssl'),
      `ErrorLog "${errorLog}"`,
      'LogFormat "%{%H:%M:%S}t %h \\"%r\\" %>s" plain',
      `CustomLog "${path.join(root, 'access.log')}" plain`,
      `DavLockDB "${path.join(root, 'run', 'dav-lock')}"`,
      `DocumentRoot "${www}"`,
      '<Directory "/">',
      '  AllowOverride None',
      '  Require all denied',
      '</Directory>',
      `<Directory "${www}">`,
      '  Dav On',
      '  Require all granted',
      '</Directory>',
      `<Directory "${path.join(www, 'viewer-private')}">`,
      '  AuthType Basic',
      '  AuthName "Viewer S4"',
      '  AuthBasicProvider file',
      `  AuthUserFile "${path.join(root, 'users')}"`,
      '  Require valid-user',
      '</Directory>',
      `<VirtualHost 127.0.0.1:${tlsPort}>`,
      '  SSLEngine on',
      `  SSLCertificateFile "${path.join(root, 'tls-cert.pem')}"`,
      `  SSLCertificateKeyFile "${path.join(root, 'tls-key.pem')}"`,
      '</VirtualHost>',
      '',
    ].join('\n'),
  );
  const product = path.join(root, 'viewer-webdav-mount');
  const loopback = path.join(root, 'viewer-webdav-mount-loopback');
  compile(product, root);
  compile(loopback, root, '-D', 'VIEWER_WEBDAV_LOOPBACK_TEST');
  const output = openSync(path.join(root, 'httpd.out'), 'a');
  // -X: one process in the foreground, so its process ID is the whole server
  const httpd = spawn('/usr/sbin/httpd', ['-X', '-f', config], {
    stdio: ['ignore', output, output],
  });
  closeSync(output);
  scratch = {
    root,
    www,
    port,
    tlsPort,
    closedPort,
    httpd,
    errorLog,
    product,
    loopback,
    findings: path.join(root, 's4-findings.json'),
  };
  await listening(port);
  await listening(tlsPort);
  return scratch;
}

/** The kernel's line for a mount point, as `mount` prints it. */
const mountLine = (point: string) =>
  execFileSync('/sbin/mount', { encoding: 'utf8' })
    .split('\n')
    .find((line) => line.includes(' on ' + point + ' ('));

async function mount(helper: string, address: string, signal?: AbortSignal) {
  const started = Date.now();
  const timing = {
    address: new URL(address).protocol + new URL(address).pathname,
    milliseconds: 0,
  };
  timings.push(timing);
  const reply = await helperMounter(helper)(address, signal ?? AbortSignal.timeout(60_000)).finally(
    () => {
      timing.milliseconds = Date.now() - started;
    },
  );
  const point = 'mounted' in reply ? reply.mounted : 'already' in reply ? reply.already : '';
  if (point) mounted.add(point);
  return reply;
}

const failure = (reply: WebDAVHelperReply) =>
  'failed' in reply ? { status: reply.failed, reads: webdavStatusFailure(reply.failed) } : reply;

function unmount(point: string) {
  if (!mountLine(point)) return;
  execFileSync('/usr/sbin/diskutil', ['unmount', point], { stdio: 'ignore', timeout: 60_000 });
}

const binding = () =>
  process.env.VIEWER_TEST_MAC_BINDING
    ? (createRequire(import.meta.url)(
        path.resolve(process.env.VIEWER_TEST_MAC_BINDING),
      ) as MacFiles)
    : undefined;

describe.skipIf(!enabled)('NetFS WebDAV against a scratch httpd (spike S4)', () => {
  beforeAll(async () => {
    await setUp();
  }, 300_000);

  afterAll(async () => {
    for (const point of mounted) {
      try {
        unmount(point);
      } catch {
        findings['left mounted'] = [...((findings['left mounted'] as string[]) ?? []), point];
      }
    }
    if (scratch?.httpd.exitCode === null) {
      const stopped = new Promise((resolve) => scratch.httpd.once('exit', resolve));
      scratch.httpd.kill('SIGTERM');
      await stopped;
    }
    if (scratch) {
      findings.timings = timings;
      await writeFile(scratch.findings, JSON.stringify(findings, null, 2) + '\n');
      console.info('Spike S4 findings: ' + scratch.findings);
    }
  }, 120_000);

  it('the product helper refuses http:// even on loopback, before NetFS', async () => {
    await expect(
      mount(scratch.product, `http://127.0.0.1:${scratch.port}/viewer-s4/`),
    ).rejects.toMatchObject({ code: 'VIEWER_WEBDAV_HELPER_FAILED' });
    expect(mounted.size).toBe(0);
  });

  it('mounts the folder, lists and reads it, and answers the same mount point again', async () => {
    const address = `http://127.0.0.1:${scratch.port}/viewer-s4/`;
    const reply = await mount(scratch.loopback, address);
    expect(reply).toHaveProperty('mounted');
    const point = (reply as { mounted: string }).mounted;
    const line = mountLine(point);
    findings.mount = { reply, line };
    expect(line).toMatch(/\(webdav,/);
    expect(line).not.toContain('local');
    const listed = Date.now();
    const names = await readdir(point);
    findings.listing = { names, milliseconds: Date.now() - listed };
    expect(names).toEqual(expect.arrayContaining(['hello.txt', 'Sub folder']));
    expect(await readFile(path.join(point, 'hello.txt'), 'utf8')).toBe(greeting);
    expect(await readFile(path.join(point, 'Sub folder', 'café.txt'), 'utf8')).toBe('nested\n');
    // the same folder spelled without its slash is the mount that is there
    const again = await mount(scratch.loopback, address.slice(0, -1));
    findings.again = again;
    expect(again).toEqual({ already: point });
  }, 120_000);

  it('writes and renames through the mount point, and records what watching sees', async () => {
    const point = [...mounted][0]!;
    const events: string[] = [];
    const watcher = watch(point, (event, name) => events.push(`${event}:${name}`));
    try {
      await writeFile(path.join(point, 'from-viewer.txt'), 'written through the mount\n');
      await rename(path.join(point, 'from-viewer.txt'), path.join(point, 'renamed.txt'));
      expect(await readFile(path.join(scratch.www, 'viewer-s4', 'renamed.txt'), 'utf8')).toBe(
        'written through the mount\n',
      );
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const ownChanges = events.splice(0);
      // a change someone else makes on the server
      await writeFile(path.join(scratch.www, 'viewer-s4', 'from-server.txt'), 'server side\n');
      await new Promise((resolve) => setTimeout(resolve, 5000));
      findings.watching = {
        ownChanges,
        serverChanges: events.splice(0),
        listedAfterServerChange: (await readdir(point)).includes('from-server.txt'),
      };
    } finally {
      watcher.close();
    }
    try {
      findings.spotlight = execFileSync('/usr/bin/mdutil', ['-s', point], {
        encoding: 'utf8',
        timeout: 10_000,
      }).trim();
    } catch (error) {
      findings.spotlight = String(error);
    }
  }, 60_000);

  it('records whether a rename lands on an empty file that is held open', async () => {
    // Viewer's stand-in for an exclusive rename reserves the new name with an empty file, keeps
    // it open, then renames onto it (tools/exclusive-rename.h). The WebDAV file system locks a
    // file on the server while it is open for writing, so how the file is held decides the rename.
    const point = [...mounted][0]!;
    const held: Record<string, unknown> = {};
    const holds = [
      ['read-only', constants.O_RDONLY],
      ['read-write', constants.O_RDWR],
    ] as const;
    for (const [how, access] of holds) {
      const source = path.join(point, `held-${how}-source.txt`);
      const target = path.join(point, `held-${how}.txt`);
      await writeFile(source, how + '\n');
      const reservation = openSync(target, constants.O_CREAT | constants.O_EXCL | access, 0o600);
      try {
        renameSync(source, target);
        held[how] = { renamed: await readFile(target, 'utf8') };
      } catch (error) {
        held[how] = { code: (error as NodeJS.ErrnoException).code };
      } finally {
        closeSync(reservation);
      }
    }
    findings['rename onto a held empty file'] = held;
  }, 60_000);

  it.skipIf(!process.env.VIEWER_TEST_MAC_BINDING)(
    'records what Viewer’s exclusive rename and Move to Trash do on the volume',
    async () => {
      const point = [...mounted][0]!;
      const files = binding()!;
      const outcome = (work: Promise<unknown>) =>
        work.then(
          (value) => ({ done: value ?? true }),
          (error: NodeJS.ErrnoException) => ({ code: error.code, message: error.message }),
        );
      await writeFile(path.join(point, 'rename-me.txt'), 'rename\n');
      const rename = await outcome(
        files.renameExclusive(path.join(point, 'rename-me.txt'), path.join(point, 'renamed-2.txt')),
      );
      // a volume without an exclusive rename: the reservation Viewer then uses
      const reserved =
        'code' in rename
          ? await outcome(
              files.renameExclusive(
                path.join(point, 'rename-me.txt'),
                path.join(point, 'renamed-2.txt'),
                undefined,
                true,
              ),
            )
          : undefined;
      // a file this test wrote; a volume with no Trash refuses with ENOTSUP and keeps it. A run
      // that may remove nothing (VIEWER_TEST_NO_REMOVAL=1, as an agent's is) does not try
      const removal = process.env.VIEWER_TEST_NO_REMOVAL !== '1';
      if (removal) await writeFile(path.join(point, 'trash-me.txt'), 'trash\n');
      const trash = removal
        ? await outcome(files.trash(path.join(point, 'trash-me.txt')))
        : { skipped: 'VIEWER_TEST_NO_REMOVAL=1' };
      findings.operations = { rename, reserved, trash, listing: await readdir(point) };
      if ('code' in trash) expect(trash.code).toBe('ENOTSUP');
    },
    60_000,
  );

  it.skipIf(!process.env.VIEWER_TEST_MAC_BINDING)(
    'lists the volume as Volumes does and ejects it with Viewer’s eject',
    async () => {
      const point = [...mounted][0]!;
      const files = binding()!;
      const volume = (await files.volumes()).find((entry) => entry.path === point);
      const sharing = files.sharingMounts?.().find((entry) => entry.path === point);
      findings.volume = { volume, sharing };
      expect(sharing?.local).toBe(false);
      await files.eject(point);
      expect(mountLine(point)).toBeUndefined();
      mounted.delete(point);
    },
    60_000,
  );

  it('unmounts', () => {
    for (const point of mounted) {
      unmount(point);
      expect(mountLine(point)).toBeUndefined();
      mounted.delete(point);
    }
  }, 60_000);

  // What NetFS answered on macOS 15.1 (2026-12-21). With no window to ask in, a folder that wants
  // a sign-in comes back as the ENODEV a missing folder gets. In the product the system's own
  // window asks first: that one is the person's check.
  it.each([
    ['a closed port', 61, 'unreachable', () => `http://127.0.0.1:${scratch.closedPort}/viewer-s4/`],
    [
      'a folder the server does not have',
      19,
      'not-found',
      () => `http://127.0.0.1:${scratch.port}/gone/`,
    ],
    [
      'a folder that needs a sign-in, with no window to ask in',
      19,
      'not-found',
      () => `http://127.0.0.1:${scratch.port}/viewer-private/`,
    ],
  ] as const)(
    'gets %s back as status %i, read as %s',
    async (what, status, reads, address) => {
      const reply = await mount(scratch.loopback, address());
      findings[what] = failure(reply);
      expect(failure(reply)).toEqual({ status, reads });
    },
    90_000,
  );

  it('mounts nothing from a server whose certificate this Mac does not trust', async () => {
    // With no window to ask in, NetFS held this request for 57 and for 86 seconds on macOS 15.1
    // (2026-12-21) before it answered ENODEV. Eight seconds are enough to see it did not mount;
    // Viewer's cancel ends the rest. In the product the system's certificate window asks first.
    const attempt = new AbortController();
    const outcome = mount(
      scratch.loopback,
      `https://127.0.0.1:${scratch.tlsPort}/viewer-s4/`,
      attempt.signal,
    ).then(failure, (error: Error) => ({ ended: error.name }));
    const answered = await Promise.race([
      outcome.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 8000)),
    ]);
    attempt.abort();
    const result = await outcome;
    findings['a certificate this Mac does not trust, with no window to ask in'] = {
      ...result,
      answeredWithinEightSeconds: answered,
    };
    expect(result).not.toHaveProperty('mounted');
    expect(result).not.toHaveProperty('already');
    const left = execFileSync('/sbin/mount', { encoding: 'utf8' })
      .split('\n')
      .filter((line) => line.includes(`127.0.0.1:${scratch.tlsPort}`));
    expect(left).toEqual([]);
  }, 60_000);

  it('ends a mount that is waiting on a server when Viewer cancels it, leaving nothing', async () => {
    // a server that takes the connection and never answers
    const held: Socket[] = [];
    const silent: Server = createServer((socket) => held.push(socket));
    const port = await new Promise<number>((resolve) =>
      silent.listen(0, '127.0.0.1', () => resolve((silent.address() as { port: number }).port)),
    );
    try {
      const attempt = new AbortController();
      const pending = mount(
        scratch.loopback,
        `http://127.0.0.1:${port}/viewer-s4/`,
        attempt.signal,
      );
      await new Promise((resolve) => setTimeout(resolve, 3000));
      findings.cancel = { connections: held.length };
      attempt.abort();
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const left = execFileSync('/sbin/mount', { encoding: 'utf8' })
        .split('\n')
        .filter((line) => line.includes(`127.0.0.1:${port}`));
      expect(left).toEqual([]);
    } finally {
      for (const socket of held) socket.destroy();
      silent.close();
    }
  }, 60_000);
});

import { constants } from 'node:fs';
import { itemIdentity } from '@/domain/files/item-identity';
import { fileStat, lstat } from '@/desktop/files/stats';
import { mkdir, mkdtemp, open, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { answerShape, WorkProblem } from '@/desktop/agents/work-adapter';
import type { InstallationKind } from './installation';

const literal = JSON.stringify;
const services = [
  '(allow mach-lookup (global-name "com.apple.system.logger" "com.apple.system.notification_center"))',
  '(allow mach-lookup (global-name "com.apple.cfprefsd.agent" "com.apple.cfprefsd.daemon"))',
  '(allow mach-lookup (local-name "com.apple.cfprefsd.agent"))',
  '(allow ipc-posix-shm-read* (ipc-posix-name "apple.shm.notification_center")(ipc-posix-name-prefix "apple.cfprefs."))',
];
function codexProfile(folder: string) {
  const name = (file: string) => literal(path.join(folder, file));
  return [
    // What the client is not given is missing for it, not forbidden: it stops at a rules folder or
    // a configuration it may not read, and starts without one that is not there. A later rule wins.
    '(deny file-read* file-test-existence (with errno ENOENT) (subpath ' + literal(folder) + '))',
    '(allow file-read* file-test-existence (literal ' + literal(folder) + '))',
    '(allow file-read* file-test-existence (literal ' +
      name('auth.json') +
      ' ' +
      name('installation_id') +
      '))',
    // The client opens its installation ID read-write even when it already holds a valid UUID.
    '(allow file-write-data (literal ' + name('installation_id') + '))',
    '(allow user-preference-read (preference-domain "com.openai.codex"))',
  ];
}
/** The account's certificate index sits beside the temporary folder macOS gives the account. */
function accountCertificateIndex(root: string) {
  const folders = /^(\/private\/var\/folders\/[^/]+\/[^/]+)\/T\//u.exec(root);
  return folders ? folders[1] + '/C/mds' : undefined;
}
/**
 * What Codex needs to check a server's certificate, which it does through the system's certificate
 * services: the keychain service, the lookup of the account's groups, and the system's and the
 * account's certificate index. No keychain file is readable, so no saved item is. With a scratch
 * folder outside the account's temporary folder there is no index to name, and Codex reaches no
 * server.
 */
function codexTrust(root: string) {
  const index = accountCertificateIndex(root);
  return [
    '(allow mach-lookup (global-name "com.apple.SecurityServer" "com.apple.system.opendirectoryd.membership"))',
    '(allow file-read* (subpath "/private/var/db/mds"))',
    ...(index ? ['(allow file-read* file-write-data (subpath ' + literal(index) + '))'] : []),
  ];
}
function argumentsFor(kind: InstallationKind, root: string, cents?: number) {
  switch (kind) {
    case 'codex':
      return [
        'app-server',
        '-c',
        'sqlite_home=' + literal(root),
        '-c',
        'log_dir=' + literal(root),
        '--listen',
        'stdio://',
        '--disable',
        'shell_tool',
        '--disable',
        'hooks',
        '--disable',
        'plugins',
        '--disable',
        'unified_exec',
        '--disable',
        'shell_snapshot',
      ];
    case 'agy':
      return ['acp', '--disable-telemetry', '--include-default-customizations=false', '--sandbox'];
    case 'claude':
      return [
        '--safe-mode',
        '--print',
        '--verbose',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--no-session-persistence',
        '--permission-prompts',
        'none',
        '--tools',
        '',
        '--disable-slash-commands',
        '--strict-mcp-config',
        '--setting-sources',
        '',
        '--json-schema',
        JSON.stringify(answerShape),
        ...(cents ? ['--max-budget-usd', (cents / 100).toFixed(2)] : []),
      ];
  }
}

/** No shell or terminal. The parent supplies a single signed executable and an empty working directory. */
export function launchProfile(
  kind: InstallationKind,
  binary: string,
  home: string,
  root: string,
  online: boolean,
  cents?: number,
) {
  const codex = path.join(home, '.codex');
  const profile = [
    '(version 1)',
    '(deny default)',
    '(allow syscall*)',
    '(allow mach-bootstrap)',
    '(allow mach-register (local-name-prefix ""))',
    '(import "dyld-support.sb")',
    '(allow process-exec (literal ' + literal(binary) + '))',
    '(allow file-read-metadata)',
    '(allow file-read* file-map-executable (subpath "/usr") (subpath "/System") (subpath "/Library/Apple") (subpath "/private/etc") (subpath "/private/var/db/timezone") (literal "/dev/null" "/dev/random" "/dev/urandom" ' +
      literal(binary) +
      ') (subpath ' +
      literal(root) +
      '))',
    '(allow sysctl-read)',
    ...services,
    '(allow file-write-data (literal "/dev/null"))',
    '(allow file-write-create file-write-data (subpath ' + literal(root) + '))',
    ...(kind === 'codex' ? codexProfile(codex) : []),
    ...(kind === 'agy'
      ? [
          '(allow network-bind (local ip "localhost:*"))',
          '(allow network-inbound (local ip "localhost:*"))',
          '(allow network-outbound (remote ip "localhost:*"))',
        ]
      : []),
    ...(online && kind === 'codex' ? codexTrust(root) : []),
    ...(online
      ? [
          '(allow network-outbound (remote tcp "*:443"))',
          '(allow network-outbound (literal "/private/var/run/mDNSResponder"))',
          '(allow mach-lookup (global-name "com.apple.trustd" "com.apple.trustd.agent" "com.apple.securityd" "com.apple.securityd.xpc" "com.apple.SystemConfiguration.configd" "com.apple.SystemConfiguration.DNSConfiguration"))',
        ]
      : []),
  ].join('\n');
  return {
    profile,
    cwd: path.join(root, 'work'),
    args: argumentsFor(kind, root, cents),
    env: {
      HOME: root,
      TMPDIR: root,
      PATH: '/usr/bin:/bin',
      LANG: 'en_US.UTF-8',
      ...(kind === 'codex' ? { CODEX_HOME: codex } : {}),
      ...(kind === 'claude'
        ? { CLAUDE_CODE_TMPDIR: root, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
        : {}),
      DISABLE_AUTOUPDATER: '1',
      DISABLE_TELEMETRY: '1',
    },
  };
}
export async function checkCodexHome(home: string) {
  const folder = path.join(home, '.codex');
  try {
    if ((await realpath(folder)) !== folder) throw new Error();
    for (const name of ['', 'installation_id', 'auth.json']) {
      const file = path.join(folder, name);
      const info = await lstat(file);
      if (
        info.uid !== process.getuid?.() ||
        info.mode & 0o022 ||
        (name ? !info.isFile() || info.nlink !== 1 : !info.isDirectory())
      )
        throw new Error();
      if (name !== 'installation_id') continue;
      if ((info.mode & 0o777) !== 0o644) throw new Error();
      const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await fileStat(fd);
        if (itemIdentity(stat) !== itemIdentity(info) || stat.size < 36 || stat.size > 38)
          throw new Error();
        const { buffer, bytesRead } = await fd.read(Buffer.alloc(39), 0, 39, 0);
        if (
          bytesRead !== info.size ||
          !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(
            buffer.toString('utf8', 0, bytesRead).trim(),
          )
        )
          throw new Error();
      } finally {
        await fd.close();
      }
    }
  } catch {
    throw new WorkProblem(
      'Codex needs a local sign-in and installation ID. Sign in with the native client, then try again.',
    );
  }
}

/** Seed empty WAL-mode databases. SQLite can then start without unlinking a rollback journal. */
async function databases(root: string) {
  const { DatabaseSync } = await import('node:sqlite');
  for (const name of [
    'state_5',
    'logs_2',
    'goals_1',
    'memories_1',
    'queue_1',
    'thread_history_1',
    'turn_metadata_1',
  ]) {
    const file = path.join(root, name + '.sqlite');
    const db = new DatabaseSync(file);
    try {
      db.exec('PRAGMA journal_mode=MEMORY;PRAGMA user_version=0');
    } finally {
      db.close();
    }
    const fd = await open(file, constants.O_RDWR | constants.O_NOFOLLOW);
    try {
      // SQLite file header bytes 18 and 19 select the write and read versions.
      await fd.write(Buffer.from([2, 2]), 0, 2, 18);
    } finally {
      await fd.close();
    }
  }
}
export async function scratch(kind: InstallationKind) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'viewer-worker-')));
  const info = await lstat(root);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || info.mode & 0o077)
    throw new WorkProblem('Viewer could not create a private working folder.');
  await mkdir(path.join(root, 'work'), { mode: 0o700 });
  if (kind === 'codex') await databases(root);
  return root;
}

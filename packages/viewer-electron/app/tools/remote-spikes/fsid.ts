/**
 * Spike S5 of ADR 0023: the filesystem ID (`fsid`) that `statvfs@openssh.com` gives for a path.
 * The server Trash moves an item only when its folder and the Trash's `files` folder give the same
 * nonzero fsid (`usable` in src/desktop/remote/server-trash.ts), so this is what decides whether a
 * Trash on a server can take an item.
 *
 *   node --import tsx tools/remote-spikes/fsid.ts <ssh destination> [path...]
 *   node --import tsx tools/remote-spikes/fsid.ts --local [path...]
 *
 * With a destination it runs `/usr/bin/ssh -s -- <destination> sftp`, with your own SSH
 * configuration and forwarding turned off, twice: two starts of the server, to see whether the
 * values stay. Then, unless `--no-describe`, one more ssh runs `/bin/sh` there to name each path's
 * filesystem type, source and mount (`findmnt`, or `stat -f` and `df`). Over SFTP it sends only
 * REALPATH, LSTAT and statvfs; nothing on the server is changed or made. A relative path is read
 * from the account's home. With no paths it reads the home and the places of the server Trash.
 *
 * With `--local` it starts this Mac's own /usr/libexec/sftp-server over pipes instead, read-only
 * and answering only those requests, and names each path's device and mount with `df`. Its server
 * logs go to a kept folder from tools/temporary.ts.
 */
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { statSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { SFTPAttributes, SFTPRequest, SFTPStatVFS } from '../../src/desktop/remote/sftp/codec';
import { temporaryRoot } from '../temporary';
import type { Channel } from './common';
import { count, machine, sftpChannel, systemSFTPServer, table } from './common';

/** The requests this spike sends, besides the limits a channel asks for when it opens. */
const allowed = ['realpath', 'lstat', 'statvfs', 'limits'];
const defaultPaths = [
  '.',
  '.local/share',
  '.local/share/Trash',
  '.local/share/Trash/files',
  '.viewer-trash/files',
];
/** SSH_FXE_STATVFS_ST_RDONLY in OpenSSH's PROTOCOL. */
const readOnlyFlag = 1n;
const endOfPaths = 'VIEWER_FSID_PATHS';
const usage =
  'Usage: fsid.ts <ssh destination> [path...] | fsid.ts --local [path...] [--no-describe]';

interface Reading {
  resolved?: string;
  kind: string;
  filesystem?: SFTPStatVFS;
  error?: string;
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    local: { type: 'boolean', default: false },
    'no-describe': { type: 'boolean', default: false },
    starts: { type: 'string', default: '2' },
  },
});
const destination = values.local ? undefined : positionals[0];
const given = values.local ? positionals : positionals.slice(1);
const paths = given.length ? given : defaultPaths;
const starts = Number(values.starts);
if (!values.local && (!destination || /^-|[\s\p{Cc}]/u.test(destination))) {
  console.error(usage);
  process.exit(2);
}
if (!Number.isInteger(starts) || starts < 1 || starts > 5) {
  console.error('--starts takes 1 to 5.');
  process.exit(2);
}
for (const file of paths)
  if (!file || /[\p{Cc}]/u.test(file)) {
    console.error('A path must be text without control characters.');
    process.exit(2);
  }

/** Only the requests above go out: a mistake in this spike can not change anything there. */
const guard = (request: SFTPRequest) => {
  if (!allowed.includes(request.kind)) throw new Error(`The spike sends no ${request.kind}.`);
};

/** No agent, X11 or port forwarding, whatever the configuration says; the rest is the person's. */
const sshOptions = [
  '-o',
  'ForwardAgent=no',
  '-o',
  'ForwardX11=no',
  '-o',
  'ClearAllForwardings=yes',
  '-o',
  'PermitLocalCommand=no',
];

async function openChannel(start: number, logs: string | undefined): Promise<Channel> {
  if (values.local) {
    const server = systemSFTPServer({
      allow: allowed,
      log: path.join(logs!, `start-${start}.log`),
    });
    return sftpChannel(server.child, { guard });
  }
  const child = spawn('/usr/bin/ssh', [...sshOptions, '-s', '--', destination!, 'sftp'], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  return sftpChannel(child, { guard });
}

function kindOf(attributes: SFTPAttributes): string {
  switch ((attributes.permissions ?? 0) & 0xf000) {
    case 0x4000:
      return 'folder';
    case 0xa000:
      return 'link';
    case 0x8000:
      return 'file';
    default:
      return 'other';
  }
}

const codeOf = (error: unknown) =>
  String((error as { code?: string }).code ?? (error as Error).message);

async function read(channel: Channel, file: string): Promise<Reading> {
  const client = channel.client;
  const bytes = Buffer.from(file);
  let kind: string;
  try {
    kind = kindOf(await client.lstat(bytes));
  } catch (error) {
    return { kind: 'missing', error: codeOf(error) };
  }
  const resolved = (await client.realpath(bytes)).toString();
  try {
    return { resolved, kind, filesystem: await client.statvfs(bytes) };
  } catch (error) {
    return { resolved, kind, error: codeOf(error) };
  }
}

/** Each resolved path's filesystem type, source and mount, as the server's own tools name it. */
async function describeRemote(resolved: readonly string[]): Promise<Map<string, string>> {
  const named = resolved.filter((file) => file.startsWith('/') && file !== endOfPaths);
  const script = [
    'while IFS= read -r p; do',
    '  m=$(findmnt -no FSTYPE,SOURCE,TARGET -T "$p" 2>/dev/null | head -n 1)',
    '  if [ -z "$m" ]; then',
    '    t=$(stat -f -c %T -- "$p" 2>/dev/null) || t=\'?\'',
    '    d=$(df -P -- "$p" 2>/dev/null | tail -n 1 | awk \'{print $1, $NF}\')',
    '    m="$t ${d:-? ?}"',
    '  fi',
    '  printf \'%s\\n\' "$m"',
    `done <<'${endOfPaths}'`,
    ...named,
    endOfPaths,
    '',
  ].join('\n');
  const child = spawn(
    '/usr/bin/ssh',
    [...sshOptions, '-T', '--', destination!, 'exec /bin/sh -s'],
    {
      stdio: ['pipe', 'pipe', 'inherit'],
    },
  );
  let output = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => (output += chunk));
  child.stdin.end(script);
  // `close` comes once the output is read whole, which `exit` does not wait for
  const [code] = (await once(child, 'close')) as [number | null];
  const lines = output.split('\n');
  const described = new Map<string, string>();
  if (code === 0) named.forEach((file, index) => described.set(file, lines[index]?.trim() || '?'));
  return described;
}

/** The device and mount of each path on this Mac, and its `st_dev`, to set beside the fsid. */
function describeLocal(file: string): { device: string; mount: string; dev: string } {
  const absolute = path.resolve(os.homedir(), file);
  try {
    const lines = execFileSync('/bin/df', ['-P', '--', absolute], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .trim()
      .split('\n');
    const fields = lines[lines.length - 1]!.split(/\s+/);
    return {
      device: fields[0]!,
      mount: fields.slice(5).join(' '),
      dev: '0x' + statSync(absolute).dev.toString(16),
    };
  } catch {
    return { device: '?', mount: '?', dev: '?' };
  }
}

const hex = (value: bigint) => '0x' + value.toString(16);
const gigabytes = (filesystem: SFTPStatVFS) =>
  (Number(filesystem.fragmentSize * filesystem.blocks) / 1e9).toFixed(1);

console.log(
  `S5 · statvfs fsid · ${values.local ? 'this Mac’s sftp-server over pipes' : 'ssh ' + destination} · ${starts} start${starts > 1 ? 's' : ''} · ${machine()}`,
);
const logs = values.local ? await realpath(await temporaryRoot('viewer-fsid-')) : undefined;
if (logs) console.log('Server logs: ' + logs);
const readings: Reading[][] = [];
for (let start = 1; start <= starts; start++) {
  let channel: Channel;
  try {
    channel = await openChannel(start, logs);
  } catch (error) {
    console.error(`SFTP did not start (${codeOf(error)}): ${(error as Error).message}`);
    process.exit(1);
  }
  if (!channel.client.supports('statvfs')) {
    await channel.stop();
    console.error('The server does not offer statvfs@openssh.com: the server Trash can not work.');
    process.exit(1);
  }
  const home = (await channel.client.realpath(Buffer.from('.'))).toString();
  if (start === 1) console.log('Home (REALPATH of “.”): ' + home);
  const round: Reading[] = [];
  for (const file of paths) round.push(await read(channel, file));
  readings.push(round);
  await channel.stop();
}
const first = readings[0]!;
const described =
  values.local || values['no-describe']
    ? new Map<string, string>()
    : await describeRemote(
        first.flatMap((reading) => (reading.resolved ? [reading.resolved] : [])),
      );
const groups = new Map<bigint, string>();
for (const reading of first)
  if (reading.filesystem && !groups.has(reading.filesystem.filesystemID))
    groups.set(reading.filesystem.filesystemID, String.fromCharCode(65 + groups.size));
const rows = paths.map((file, index) => {
  const reading = first[index]!;
  const filesystem = reading.filesystem;
  const later = readings
    .slice(1)
    .map((round) => round[index]!.filesystem?.filesystemID)
    .map((value) =>
      value === undefined ? '?' : value === filesystem?.filesystemID ? 'same' : hex(value),
    );
  const local = values.local ? describeLocal(file) : undefined;
  return [
    file,
    reading.resolved ?? '',
    reading.kind,
    filesystem ? hex(filesystem.filesystemID) : (reading.error ?? '?'),
    ...(starts > 1 ? [later.join(' ')] : []),
    filesystem ? groups.get(filesystem.filesystemID)! : '',
    filesystem ? ((filesystem.flags & readOnlyFlag) !== 0n ? 'yes' : 'no') : '',
    filesystem ? gigabytes(filesystem) : '',
    ...(local
      ? [local.device, local.mount, local.dev]
      : values['no-describe']
        ? []
        : [described.get(reading.resolved ?? '') ?? '']),
  ];
});
console.log(
  '\n' +
    table(
      [
        'path',
        'resolved',
        'kind',
        'fsid',
        ...(starts > 1 ? ['later starts'] : []),
        'same as',
        'read-only',
        'size GB',
        ...(values.local
          ? ['device', 'mounted on', 'st_dev']
          : values['no-describe']
            ? []
            : ['filesystem (type, source, mount)']),
      ],
      rows,
    ),
);
console.log(
  `\n${count(groups.size)} distinct fsid. Rows with the same letter give the same fsid: the server Trash takes them for one filesystem. An fsid of 0 on both sides is refused as unknown.`,
);

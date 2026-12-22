import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { itemIdentity } from '@/domain/files/item-identity';
import { WorkProblem } from '@/desktop/agents/work-adapter';

const identities = {
  codex: ['codex', '2DC432GLL2'],
  claude: ['com.anthropic.claude-code', 'Q6L2SF6YDW'],
  agy: ['cli', 'EQHXZ8M8AV'],
} as const;
export type InstallationKind = keyof typeof identities;
export interface Installation {
  kind: InstallationKind;
  path: string;
  revision: string;
}
export function requirement(kind: InstallationKind) {
  const [id, team] = identities[kind];
  return (
    'anchor apple generic and identifier "' +
    id +
    '" and certificate leaf[subject.OU] = "' +
    team +
    '"'
  );
}
export function candidates(kind: InstallationKind, home: string) {
  const names = [
    path.join(home, '.local/bin', kind),
    '/opt/homebrew/bin/' + kind,
    '/usr/local/bin/' + kind,
  ];
  if (kind === 'codex') {
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const vendor = arch === 'arm64' ? 'aarch64' : 'x86_64';
    for (const prefix of [path.join(home, '.npm-global'), '/opt/homebrew', '/usr/local']) {
      names.push(
        path.join(
          prefix,
          'lib/node_modules/@openai/codex/node_modules/@openai/codex-darwin-' +
            arch +
            '/vendor/' +
            vendor +
            '-apple-darwin/bin/codex',
        ),
      );
    }
    names.push('/Applications/Codex.app/Contents/Resources/codex');
  }
  return names;
}
async function inspect(file: string, kind: InstallationKind): Promise<Installation> {
  const actual = await realpath(file);
  const stat = await lstat(actual, { bigint: true });
  if (
    !stat.isFile() ||
    Number(stat.mode) & 0o022 ||
    ![0, process.getuid?.()].includes(Number(stat.uid)) ||
    /[\0-\x1f\x7f]/u.test(actual)
  )
    throw new Error();
  const revision = createHash('sha256')
    .update([actual, itemIdentity(stat), stat.ctimeNs, stat.mtimeNs, stat.size].join('\0'))
    .digest('hex');
  return { kind, path: actual, revision };
}
export function canLaunch() {
  return process.platform === 'darwin' && !process.mas;
}
export async function locate(kind: InstallationKind, home = homedir()) {
  if (!canLaunch() || home !== homedir()) return;
  for (const file of candidates(kind, home)) {
    const found = await inspect(file, kind).catch(() => undefined);
    if (found) return found;
  }
}
/** Re-resolve the approved path and check both the publisher and the specific product. */
export async function authenticate(item: Installation, signal: AbortSignal) {
  const check = async () => {
    if (!canLaunch() || (await inspect(item.path, item.kind)).revision !== item.revision)
      throw new Error();
  };
  try {
    await check();
    await promisify(execFile)(
      '/usr/bin/codesign',
      ['--verify', '--strict', '-R=' + requirement(item.kind), item.path],
      {
        cwd: '/',
        env: { PATH: '/usr/bin:/bin' },
        maxBuffer: 8192,
        timeout: 12000,
        killSignal: 'SIGKILL',
        signal,
      },
    );
    await check();
  } catch {
    signal.throwIfAborted();
    throw new WorkProblem(
      'Viewer could not verify the installed agent. Use a signed native release and try a new run.',
    );
  }
}

import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { WorkProblem, type WorkAdapter } from '@/desktop/agents/work-adapter';
import { authenticate, locate, type Installation } from './installation';
import { checkCodexHome, launchProfile, scratch } from './mac';
import { exchange } from './runner';

const names = { codex: 'Codex', claude: 'Claude Code', agy: 'Antigravity' };
export function harnessWorker(item: Installation): WorkAdapter {
  const { kind, path, revision } = item;
  const id = 'installed:' + kind;
  return {
    provider: {
      id,
      kind,
      revision,
      name: names[kind],
      model: 'Client default',
      endpoint: path,
      images: true,
      outputLimit: false,
      costLimit: kind === 'claude',
    },
    async execute(turn, signal) {
      if (turn.providerID !== id || turn.maxOutputTokens || (turn.maxCents && kind !== 'claude'))
        throw new WorkProblem('Review the provider and limits for this assignment.');
      signal.throwIfAborted();
      const current = await locate(kind);
      if (!current || current.revision !== revision || current.path !== path)
        throw new WorkProblem('The installed agent changed. Review the run again.');
      const home = homedir();
      if (kind === 'codex') await checkCodexHome(home);
      const root = await scratch(kind);
      const { profile, args, cwd, env } = launchProfile(
        kind,
        path,
        home,
        root,
        true,
        turn.maxCents,
      );
      await authenticate(item, signal);
      signal.throwIfAborted();
      const child = spawn('/usr/bin/sandbox-exec', ['-p', profile, path, ...args], {
        env,
        cwd,
        stdio: ['pipe', 'pipe', 'ignore'],
        shell: false,
      });
      return exchange(child, kind, cwd, turn, signal);
    },
  };
}
export async function harnessWorkers(): Promise<WorkAdapter[]> {
  const found = await Promise.all(
    (['codex', 'claude', 'agy'] as const).map((kind) => locate(kind)),
  );
  return found.flatMap((item) => (item ? [harnessWorker(item)] : []));
}

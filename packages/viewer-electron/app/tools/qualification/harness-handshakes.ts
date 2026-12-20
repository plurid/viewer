/** Offline test of signed client initialization with dummy settings. Never send a prompt. */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import {
  authenticate,
  locate,
  type InstallationKind,
} from '../../src/desktop/agents/harness/installation';
import { launchProfile, scratch } from '../../src/desktop/agents/harness/mac';
import { codexRestrictions } from '../../src/desktop/agents/harness/codex';

async function check(kind: InstallationKind) {
  const item = await locate(kind);
  if (!item) throw new Error('Client unavailable');
  const root = await scratch(kind);
  const home = await scratch('claude');
  console.log('Kept ' + root + ' and ' + home);
  if (kind === 'codex') {
    const folder = path.join(home, '.codex');
    await mkdir(folder, { mode: 0o700 });
    await writeFile(path.join(folder, 'installation_id'), randomUUID(), { mode: 0o644 });
    await writeFile(path.join(folder, 'config.toml'), '# isolated test', { mode: 0o600 });
    // What a used Codex folder also holds. The client must start as if none of it were there: it
    // stops at a rules folder it is forbidden to read, and starts without one that is missing.
    await mkdir(path.join(folder, 'rules'), { mode: 0o700 });
    await writeFile(path.join(folder, 'rules', 'default.rules'), '# isolated test', {
      mode: 0o600,
    });
    await writeFile(path.join(folder, 'AGENTS.md'), '# isolated test', { mode: 0o600 });
    await mkdir(path.join(folder, 'skills'), { mode: 0o700 });
  }
  const { profile, env, cwd, args } = launchProfile(kind, item.path, home, root, false);
  await authenticate(item, AbortSignal.timeout(12000));
  const child = spawn('/usr/bin/sandbox-exec', ['-p', profile, item.path, ...args], {
    env,
    cwd,
    stdio: ['pipe', 'pipe', 'ignore'],
    shell: false,
  });
  const finished = new Promise<void>((resolve, reject) => {
    child.once('close', () => resolve());
    child.once('error', reject);
  });
  child.stdin.on('error', () => {});
  const kill = setTimeout(() => child.kill('SIGKILL'), 15000);
  try {
    const send = (request: object) => child.stdin.write(JSON.stringify(request) + '\n');
    const id = randomUUID();
    const clientInfo = { name: 'viewer', version: '1.0.0', title: 'Viewer' };
    if (kind === 'claude')
      send({ type: 'control_request', request_id: id, request: { subtype: 'initialize' } });
    else if (kind === 'codex') send({ id: 1, method: 'initialize', params: { clientInfo } });
    else
      send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: 1, clientCapabilities: {}, clientInfo },
      });
    for await (const line of createInterface({ input: child.stdout })) {
      if (line.length > 4_194_304) throw new Error('Unexpected message length');
      const message = JSON.parse(line);
      if (message.error) throw new Error('Protocol failure ' + message.error.code);
      if (
        kind === 'claude' &&
        message.type === 'control_response' &&
        message.response?.request_id === id &&
        message.response.subtype === 'success'
      )
        return 'stream initialized';
      if (kind === 'agy' && message.id === 1 && message.result?.protocolVersion === 1)
        return (
          'ACP initialized · images ' +
          (message.result.agentCapabilities?.promptCapabilities?.image === true
            ? 'supported'
            : 'unavailable')
        );
      if (kind === 'codex' && message.id === 1 && message.result) {
        send({ method: 'initialized' });
        send({
          id: 2,
          method: 'thread/start',
          params: {
            cwd,
            ephemeral: true,
            sandbox: 'read-only',
            approvalPolicy: 'untrusted',
            config: codexRestrictions,
          },
        });
      }
      if (kind === 'codex' && message.id === 2) {
        const result = message.result;
        if (
          result?.cwd === cwd &&
          result.thread?.ephemeral &&
          result.sandbox?.type === 'readOnly' &&
          result.sandbox.networkAccess === false &&
          result.approvalPolicy === 'untrusted' &&
          result.instructionSources?.length === 0
        )
          return 'empty isolated thread confirmed';
        throw new Error('Unexpected thread permissions');
      }
    }
    throw new Error('Client exited without completing the handshake');
  } finally {
    child.stdin.end();
    child.kill('SIGTERM');
    try {
      await finished;
    } finally {
      clearTimeout(kill);
    }
  }
}

async function main() {
  for (const kind of ['codex', 'claude', 'agy'] as const) {
    try {
      console.log(kind, await check(kind));
    } catch (error) {
      console.error(kind, error instanceof Error ? error.message : 'failed');
      process.exitCode = 1;
    }
  }
}
void main();

/**
 * One real assignment on an installed agent client, through Viewer's own coordinator and harness.
 * It sends a request to the client's service on the client's signed-in account, so it can use quota
 * or credits. The goal and the evidence are generated; nothing of the person's is sent.
 *
 * Usage: harness-turn.ts <codex|claude|agy> [--cents <limit>] [--reserve <percent>]
 * `--cents` is a spending limit for Claude Code; `--reserve` is the quota Codex must keep.
 * Running the command is the approval a person gives in the app: the review is printed and allowed.
 */
import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { AgentCoordinator } from '../../src/desktop/agents/coordinator';
import { harnessWorkers } from '../../src/desktop/agents/harness/worker';
import type { InstallationKind } from '../../src/desktop/agents/harness/installation';
import { activeWork, type WorkPlan, type WorkReply } from '../../src/domain/agents/delegation';
import { temporaryRoot } from '../temporary';

const kinds: readonly InstallationKind[] = ['codex', 'claude', 'agy'];
const person = 1;

function option(name: string): number | undefined {
  const at = process.argv.indexOf(name);
  if (at < 0) return undefined;
  const value = Number(process.argv[at + 1]);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(name + ' takes a whole number.');
  return value;
}

async function main() {
  const kind = kinds.find((name) => name === process.argv[2]);
  if (!kind) throw new Error('Name the client: codex, claude or agy.');
  const cents = option('--cents');
  const reservePercent = option('--reserve');
  const data = await realpath(await temporaryRoot('viewer-harness-turn-'));
  const directory = path.join(data, 'Project');
  await mkdir(directory);
  const service = new AgentCoordinator(data, {
    confirm: async (_owner, detail) => {
      console.log(detail.replaceAll(data, '<kept folder>'));
      console.log('Allowed by this command.');
      return true;
    },
    changed: () => {},
    currentSession: async () => true,
    person: (owner) => owner === person,
    adapters: () => harnessWorkers(),
    access: async () => {},
  });
  const plan: WorkPlan = {
    directory,
    goal: 'Decide whether the opening-day checklist of a small bakery is ready.',
    policy: {
      mode: 'batch',
      concurrency: 1,
      minutes: 3,
      calls: 1,
      retries: 0,
      rounds: 1,
      ...(cents ? { cents } : {}),
      ...(reservePercent ? { reservePercent } : {}),
    },
    assignments: [
      {
        id: 'one',
        provider: 'installed:' + kind,
        role: 'work',
        brief:
          'Say in at most 80 words what is missing from the checklist before opening day, citing the evidence.',
        after: [],
      },
    ],
    evidence: [
      {
        name: 'Checklist draft',
        text: 'Ovens tested: yes. Flour delivered: yes. Card reader: ordered, not arrived. Health inspection: booked for the day after opening. Staff rota: written for the first week.',
      },
    ],
  };
  try {
    const started = Date.now();
    let reply: WorkReply = await service.request({ kind: 'start', plan }, person);
    if (reply.kind !== 'run') throw new Error('The run did not start.');
    const id = reply.run.id;
    while (reply.kind === 'run' && activeWork(reply.run.state)) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      reply = await service.request({ kind: 'read', id }, person);
    }
    if (reply.kind !== 'run') throw new Error('The run is no longer available.');
    const { state, detail, attempts } = reply.run;
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`${kind} ${state} in ${seconds} s · ${detail}`);
    for (const attempt of attempts) {
      console.log('usage ' + JSON.stringify(attempt.usage ?? {}));
      if (attempt.answer)
        console.log(
          `${attempt.answer.outcome} · evidence ${attempt.answer.citations.join(', ') || 'none'} · ${attempt.answer.text}`,
        );
    }
    if (state !== 'completed') process.exitCode = 1;
  } finally {
    await service.close();
  }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'failed');
  process.exitCode = 1;
});

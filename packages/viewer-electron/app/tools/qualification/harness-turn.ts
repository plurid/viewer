/**
 * Real assignments on an installed agent client, through Viewer's own coordinator and harness.
 * Each sends requests to the client's service on the client's signed-in account, so it can use
 * quota or credits. The goal and the evidence are generated; nothing of the person's is sent.
 *
 * Usage: harness-turn.ts <codex|claude|agy> [--cents <limit>] [--reserve <percent>]
 *          [--handoff | --stop-after <seconds> | --close]
 * `--cents` is a spending limit for Claude Code; `--reserve` is the quota Codex must keep.
 * `--handoff` has the client build on its first answer in a second request. A review takes another
 * provider, so the second assignment is work that depends on the first.
 * `--stop-after` stops the run that many seconds in, as the person's Stop does.
 * `--close` closes the coordinator while the second request of a handoff is with the client, as
 * Quit does, then opens the kept run again and recovers it: the first answer is reused and only the
 * second request is sent again.
 * Running the command is the approval a person gives in the app: each review is printed and allowed.
 */
import { execFile } from 'node:child_process';
import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { AgentCoordinator } from '../../src/desktop/agents/coordinator';
import { harnessWorkers } from '../../src/desktop/agents/harness/worker';
import type { InstallationKind } from '../../src/desktop/agents/harness/installation';
import { activeWork } from '../../src/domain/agents/delegation';
import type { WorkPlan, WorkRecord, WorkReply } from '../../src/domain/agents/delegation';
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

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function coordinator(data: string) {
  return new AgentCoordinator(data, {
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
}

/** How many programs this command has started and not seen end: a client is one of them. */
function programs(): Promise<number> {
  return new Promise((resolve) => {
    execFile('/usr/bin/pgrep', ['-P', String(process.pid)], (_error, output) => {
      resolve(output.split('\n').filter((line) => line.trim()).length);
    });
  });
}

/** Whether the client's program has ended, given three seconds to do so. */
async function clientEnded(): Promise<boolean> {
  for (let tries = 0; tries < 30; tries++) {
    // the one program left is the `pgrep` that counts them
    if ((await programs()) <= 1) return true;
    await wait(100);
  }
  return false;
}

async function read(service: AgentCoordinator, id: string): Promise<WorkRecord> {
  const reply: WorkReply = await service.request({ kind: 'read', id }, person);
  if (reply.kind !== 'run') throw new Error('The run is no longer available.');
  return reply.run;
}

async function ended(service: AgentCoordinator, id: string): Promise<WorkRecord> {
  let run = await read(service, id);
  while (activeWork(run.state)) {
    await wait(500);
    run = await read(service, id);
  }
  return run;
}

function report(kind: InstallationKind, run: WorkRecord, started: number) {
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`${kind} ${run.state} in ${seconds} s · ${run.detail}`);
  for (const attempt of run.attempts) {
    console.log(
      `${attempt.assignment} ${attempt.state}${attempt.reused ? ' (reused)' : ''} · usage ` +
        JSON.stringify(attempt.usage ?? {}),
    );
    if (attempt.answer)
      console.log(
        `${attempt.answer.outcome} · evidence ${attempt.answer.citations.join(', ') || 'none'} · ${attempt.answer.text}`,
      );
  }
}

async function main() {
  const kind = kinds.find((name) => name === process.argv[2]);
  if (!kind) throw new Error('Name the client: codex, claude or agy.');
  const cents = option('--cents');
  const reservePercent = option('--reserve');
  const close = process.argv.includes('--close');
  const handoff = close || process.argv.includes('--handoff');
  const stopAfter = option('--stop-after');
  if (stopAfter && handoff) throw new Error('Choose one of --handoff, --stop-after and --close.');

  const data = await realpath(await temporaryRoot('viewer-harness-turn-'));
  const directory = path.join(data, 'Project');
  await mkdir(directory);
  const plan: WorkPlan = {
    directory,
    goal: 'Decide whether the opening-day checklist of a small bakery is ready.',
    policy: {
      mode: 'batch',
      concurrency: 1,
      minutes: 3,
      calls: handoff ? 2 : 1,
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
      ...(handoff
        ? [
            {
              id: 'two',
              provider: 'installed:' + kind,
              role: 'work' as const,
              brief:
                'From the first answer, say in at most 40 words which one gap to close first and why, citing the evidence.',
              after: ['one'],
            },
          ]
        : []),
    ],
    evidence: [
      {
        name: 'Checklist draft',
        text: 'Ovens tested: yes. Flour delivered: yes. Card reader: ordered, not arrived. Health inspection: booked for the day after opening. Staff rota: written for the first week.',
      },
    ],
  };

  let service = coordinator(data);
  let open = true;
  try {
    const started = Date.now();
    const reply: WorkReply = await service.request(
      { kind: 'start', plan, ...(close ? { retain: true } : {}) },
      person,
    );
    if (reply.kind !== 'run') throw new Error('The run did not start.');
    const id = reply.run.id;

    if (stopAfter) {
      await wait(stopAfter * 1000);
      if (!activeWork((await read(service, id)).state))
        throw new Error('The turn ended before the stop. Stop it sooner.');
      await service.request({ kind: 'stop', id }, person);
      const run = await read(service, id);
      report(kind, run, started);
      const gone = await clientEnded();
      console.log(gone ? 'The client’s program ended.' : 'The client’s program is still running.');
      if (run.state !== 'stopped' || !gone) process.exitCode = 1;
      return;
    }

    if (close) {
      // the first answer is in and the second request is with the client
      let running = await read(service, id);
      while (
        activeWork(running.state) &&
        !running.attempts.some(
          (attempt) => attempt.assignment === 'two' && attempt.state === 'running',
        )
      ) {
        await wait(200);
        running = await read(service, id);
      }
      if (!activeWork(running.state)) throw new Error('The run ended before the second request.');
      await wait(1000);
      await service.close();
      open = false;
      const gone = await clientEnded();
      console.log(gone ? 'The client’s program ended.' : 'The client’s program is still running.');
      service = coordinator(data);
      open = true;
      const kept = await read(service, id);
      report(kind, kept, started);
      const again = Date.now();
      const recovery: WorkReply = await service.request(
        { kind: 'recover', id, updated: kept.updated, changes: [] },
        person,
      );
      if (recovery.kind !== 'run') throw new Error('The recovery did not start.');
      const recovered = await ended(service, recovery.run.id);
      report(kind, recovered, again);
      const reused = recovered.attempts.some(
        (attempt) => attempt.assignment === 'one' && attempt.reused,
      );
      if (kept.state !== 'interrupted' || !gone || recovered.state !== 'completed' || !reused)
        process.exitCode = 1;
      return;
    }

    const run = await ended(service, id);
    report(kind, run, started);
    const answered = run.attempts.filter((attempt) => attempt.answer).length;
    if (run.state !== 'completed' || answered !== plan.assignments.length) process.exitCode = 1;
  } finally {
    if (open) await service.close();
  }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'failed');
  process.exitCode = 1;
});

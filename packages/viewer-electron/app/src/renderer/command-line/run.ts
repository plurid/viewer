import { tr } from '@/domain/language/text';
import { LineError, type Step } from '@/domain/command-line/lex';
import {
  bindStep,
  didYouMean,
  parseCommandLine,
  resolveName,
  verbName,
  verbNames,
} from '@/domain/command-line/verbs';
import { errorMessage } from '@/domain/errors';
import { Stopped, type LineDispatch, type LineHost } from './host';
import { withAgentDispatch } from '@/renderer/app/agent-dispatch';
import { OperationCancelled } from '@/renderer/operations/outcome';
import { withArguments } from '@/domain/command-line/lex';
import { sessionKeys } from '@/renderer/keys/session';
import { getState } from '@/renderer/state/store';
import { verbRuns } from './verbs';
import { namedLines, promptLineProblem } from '@/domain/command-line/prompt';
import { taskLineDraft } from '@/domain/command-line/task';

export interface PlannedStep {
  step: Step;
  /** What help shows for it: the verb's help, or the command's label. */
  label: string;
  run(host: LineHost): Promise<string | void>;
}
export interface LineResult {
  ok: boolean;
  /** What to show: `:set grid?`'s value, or why it stopped; none when the person cancelled. */
  message?: string;
  /** Where in the line, for an error found before running. */
  at?: number;
}
function checkAgentDeadline(agent?: LineDispatch): void {
  if (agent?.deadline !== undefined && Date.now() > agent.deadline)
    throw new Error(tr('The agent action timed out before finishing.'));
}
/**
 * The person's commands: sequences named in Settings (`command`), and this session's
 * `:alias`es over them. Each name runs its lines.
 */
export function userCommands(): Map<string, string[]> {
  return namedLines(getState().settings.settings.customActions, sessionKeys().aliases);
}
/**
 * A line checked before any of it runs: each step's name known and its words right, so a typo in
 * step three does not leave steps one and two done.
 */
export function planLine(
  text: string,
  host: LineHost,
  depth = 0,
  invocation = host.invocation,
): PlannedStep[] {
  if (depth > 10) throw new LineError(tr('Commands call each other too deeply.'), 0);
  const context = host.context();
  const steps = parseCommandLine(text);
  return steps.map((step): PlannedStep => {
    const name = resolveName(step.name);
    if (
      invocation === 'custom-action' &&
      (name.kind === 'user' || (name.kind === 'id' && name.id.startsWith('custom.')))
    )
      throw new LineError(
        'A custom action cannot call another custom action or named command.',
        step.at,
      );
    if (name.kind === 'verb') {
      const bound = bindStep(step, name.verb);
      if (name.verb.key === 'task-new') {
        if (getState().bootstrap.gitActionsAvailable === false)
          throw new LineError(
            tr('Branch tasks require Git actions, which are unavailable in this edition.'),
            step.at,
          );
        if (depth !== 0 || steps.length !== 1 || step.count !== undefined)
          throw new LineError(
            tr('Task requests must run alone, without a count or a named sequence.'),
            step.at,
          );
        taskLineDraft(step.words);
      }
      const run = verbRuns[name.verb.key];
      if (!run)
        throw new LineError(
          tr(':{verbName} cannot run here.', { verbName: verbName(name.verb) }),
          step.at,
        );
      return {
        step,
        label: name.verb.help,
        run: (live) => {
          checkAgentDeadline(live.agent);
          return withAgentDispatch(live.agent?.id, () =>
            run(
              { step, ...bound, bang: step.bang },
              {
                ...live,
                invoke: (id, remember) => live.invoke(id, remember, live.agent, invocation),
              },
            ),
          );
        },
      };
    }
    if (name.kind === 'user') {
      const commands = userCommands();
      const lines = commands.get(name.name);
      if (!lines) {
        const meant = didYouMean(name.name, commands.keys());
        throw new LineError(
          tr('No command :{name}.{value}', {
            name: name.name,
            value: meant ? tr(' Did you mean {meant}?', { meant: ':' + meant }) : '',
          }),
          step.at,
        );
      }
      let planned: PlannedStep[];
      try {
        const words = step.words.map((word) => word.text);
        const nestedInvocation = sessionKeys().aliases.some((alias) => alias.name === name.name)
          ? invocation
          : 'custom-action';
        planned = lines.flatMap((line) =>
          planLine(withArguments(line, words, name.name), host, depth + 1, nestedInvocation),
        );
      } catch (error) {
        // where it went wrong is in the person's command, which runs at this step
        if (error instanceof LineError)
          throw new LineError(`:${name.name}: ${error.message}`, step.at);
        throw error;
      }
      return {
        step,
        label: `:${name.name} (${lines.join(' | ')})`,
        run: async (live) => {
          const messages: string[] = [];
          for (const inner of planned)
            for (let time = 0; time < (inner.step.count ?? 1); time++) {
              checkAgentDeadline(live.agent);
              const message = await withAgentDispatch(live.agent?.id, () => inner.run(live));
              if (message) messages.push(message);
            }
          return messages.join('  ') || undefined;
        },
      };
    }
    if (depth && name.id === 'network-sharing')
      throw new LineError(
        tr('Network sharing cannot run from a named command. Choose it directly.'),
        step.at,
      );
    const label = host.registry.label(name.id, context);
    if (label === undefined) {
      const meant = didYouMean(name.id, [...verbNames(), ...host.registry.ids()]);
      throw new LineError(
        tr('Not a command: {id}.{value}', {
          id: name.id,
          value: meant ? tr(' Did you mean {meant}?', { meant }) : '',
        }),
        step.at,
      );
    }
    if (step.bang) throw new LineError(tr('{id} does not take !.', { id: name.id }), step.at);
    if (step.words[0])
      throw new LineError(tr('A command takes no words: {id}.', { id: name.id }), step.words[0].at);
    return {
      step,
      label,
      run: async (live) => {
        checkAgentDeadline(live.agent);
        if (!(await live.invoke(name.id, false, live.agent, invocation)))
          throw new Error(tr('“{label}” is not available here.', { label }));
      },
    };
  });
}
/**
 * Runs a line: checked whole first, then step by step, each against the live plane
 * (so `cd ~/x | e %` opens what `cd` arrived at), a count running its step again. It stops at the
 * first step that cannot run, saying which.
 */
export async function runLine(text: string, host: LineHost, model = false): Promise<LineResult> {
  let planned: PlannedStep[];
  try {
    if (model) {
      const problem = promptLineProblem(
        text,
        new Set(host.registry.ids()),
        getState().settings.settings.customActions,
        userCommands(),
        getState().settings.settings.layouts,
      );
      if (problem) return { ok: false, message: problem };
    }
    planned = planLine(text, host);
  } catch (error) {
    if (error instanceof LineError) return { ok: false, message: error.message, at: error.at };
    throw error;
  }
  const liveHost: LineHost = host.agent?.id
    ? {
        ...host,
        newWorkspace: (name) => withAgentDispatch(host.agent?.id, () => host.newWorkspace(name)),
        switchWorkspace: (id) => withAgentDispatch(host.agent?.id, () => host.switchWorkspace(id)),
      }
    : host;
  const reviewedHost: LineHost = model
    ? {
        ...liveHost,
        agent: { ...liveHost.agent, modelRequest: true },
        invoke: (id, remember, agent, invocation) => {
          if (id.startsWith('custom.') || id.startsWith('layout.')) {
            const problem = promptLineProblem(
              id,
              new Set(host.registry.ids()),
              getState().settings.settings.customActions,
              userCommands(),
              getState().settings.settings.layouts,
            );
            if (problem) throw new Error(problem);
          }
          return liveHost.invoke(id, remember, { ...agent, modelRequest: true }, invocation);
        },
      }
    : liveHost;
  const messages: string[] = [];
  for (const item of planned)
    for (let time = 0; time < (item.step.count ?? 1); time++) {
      try {
        checkAgentDeadline(host.agent);
        const message = await withAgentDispatch(host.agent?.id, () => item.run(reviewedHost));
        if (message) messages.push(message);
      } catch (error) {
        if (error instanceof Stopped || error instanceof OperationCancelled) return { ok: false };
        return { ok: false, message: [...messages, errorMessage(error)].join('  ') };
      }
    }
  return { ok: true, ...(messages.length ? { message: messages.join('  ') } : {}) };
}

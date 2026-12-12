import path from 'node:path';
import { z } from 'zod';
import { taskWorkflowInputSchema } from '../../domain/agents/task-workflow';

const local = z
  .string()
  .min(1)
  .max(32768)
  .refine((value) => path.isAbsolute(value) && !value.includes('\0'));
const id = z.string().min(1).max(200);
const empty = z.strictObject({});
const operation = z.strictObject({ id });
const model = z.strictObject({ model: id });
export const serviceInputs = {
  git_status: z.strictObject({ path: local }),
  git_diff: z.strictObject({ path: local, base: z.string().min(1).max(300).default('HEAD') }),
  list_task_areas: z.strictObject({ workspace: z.string().trim().min(1).max(200).optional() }),
  propose_task_create: taskWorkflowInputSchema,
  read_workflow: z.strictObject({ file: local }),
  run_workflow: z.strictObject({
    file: local,
    bindings: z.record(z.string().min(1).max(100), local).default({}),
  }),
  list_workflows: empty,
  get_workflow: operation,
  resume_workflow: operation,
  cancel_workflow: operation,
  ask_in_words: z.strictObject({ prompt: z.string().min(1).max(12000) }),
  speech_models: empty,
  speech_status: empty,
  propose_speech_install: model,
  propose_speech_use: model,
  propose_speech_import: model.extend({ source: local }),
};
type Name = keyof typeof serviceInputs;
const descriptions: Record<Name, string> = {
  git_status: 'Read Git status in a granted repository. No program writes or shell execution.',
  git_diff: 'Read a bounded tracked-file diff against a branch or commit in a granted repository.',
  list_task_areas:
    'List task area names and checkout metadata within granted folders. Excludes private documents.',
  propose_task_create:
    'Review creating a worktree and task area in a selected workspace. Parameters bind a local branch and revision; the terminal stays stopped. Never removes files or runs shell commands.',
  read_workflow: 'Read and validate a granted saved workflow definition without running it.',
  run_workflow:
    'Run a granted workflow as the authenticated client. Mutation steps only prepare reviews; no shell execution.',
  list_workflows: 'List workflow runs owned by the authenticated client within its current grants.',
  get_workflow:
    'Inspect, resume or cancel only a workflow owned by the authenticated client. Review remains separate.',
  resume_workflow:
    'Inspect, resume or cancel only a workflow owned by the authenticated client. Review remains separate.',
  cancel_workflow:
    'Inspect, resume or cancel only a workflow owned by the authenticated client. Review remains separate.',
  ask_in_words:
    'Ask the configured model for a command proposal with permitted names. Never executes the result or grants provider permission.',
  speech_models:
    'Read local speech-model catalog and installation state. Does not record, contact a provider or enable recognition.',
  speech_status:
    'Read local speech-model catalog and installation state. Does not record, contact a provider or enable recognition.',
  propose_speech_install:
    'Prepare local speech-model setup for native review. Only pinned catalog weights are supported; no executable installation or recording.',
  propose_speech_use:
    'Prepare local speech-model setup for native review. Only pinned catalog weights are supported; no executable installation or recording.',
  propose_speech_import:
    'Review importing a granted local file that matches a pinned speech model checksum.',
};
export const serviceTools = (Object.keys(serviceInputs) as Name[]).map((name) => ({
  name,
  description: descriptions[name],
  inputSchema: z.toJSONSchema(serviceInputs[name], { io: 'input' }),
}));
export const serviceToolNames = new Set<string>(Object.keys(serviceInputs));

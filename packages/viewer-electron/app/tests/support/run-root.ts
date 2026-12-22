/** One folder for everything a run makes, removed with the rest of the run once it passed. */
import type { TestProject } from 'vitest/node';
import { temporaryRoot } from '@tools/temporary';
import { finishTestRun, startTestRun } from '@tools/test-cleanup';
import { runPassed } from './run-passed';

export default async function setup(
  project: TestProject,
): Promise<(() => Promise<void>) | undefined> {
  if (process.env.VIEWER_TEST_RUN_ROOT) return undefined;
  const run = startTestRun();
  const root = await temporaryRoot('viewer-run-');
  process.env.VIEWER_TEST_RUN_ROOT = root;
  return async () => {
    delete process.env.VIEWER_TEST_RUN_ROOT;
    await finishTestRun(run, runPassed(project.vitest));
  };
}

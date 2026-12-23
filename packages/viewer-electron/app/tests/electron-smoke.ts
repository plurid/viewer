/**
 * Runs the actual packaged macOS application against disposable synthetic files.
 * VIEWER_TEST_SCENARIO names one scenario (tests/native/scenarios/index.ts); without it, the whole
 * smoke runs.
 */
import { finishTestRun, startTestRun } from '@tools/test-cleanup';
import { runScenario } from './native/scenarios';
import { assertPerformanceMode } from './native/scenarios/performance';
import { reportFailure } from './native/smoke/failure';
import { launchSmoke, smokeOptions } from './native/smoke/launch';
import { openSmoke, type Smoke } from './native/smoke/session';

const options = smokeOptions();
assertPerformanceMode(options.scenario, options.foreground);
const cleanup = startTestRun();
const launch = await launchSmoke(options);
let smoke: Smoke | undefined;
try {
  smoke = await openSmoke(launch);
  await runScenario(smoke);
} catch (error) {
  await reportFailure(error, launch, smoke);
  process.exitCode = 1;
} finally {
  smoke?.disconnect();
  await launch.app.stop();
  console.log('Native evidence preserved:', launch.evidence);
  await finishTestRun(cleanup, !process.exitCode);
}

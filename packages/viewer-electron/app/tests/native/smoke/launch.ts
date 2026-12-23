/** Generated files, a new profile and the packaged app started on them, for one smoke run. */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createScenarioFixtures,
  scenarioSettings,
  type NativeScenarioFixture,
} from '@tests/native/fixtures/scenarios';
import { prepareOwnedApplication, type OwnedLaunch } from '@tests/native/runtime/owned-application';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export interface SmokeOptions {
  /** The scenario's name; without one, the whole smoke runs. */
  scenario: string | undefined;
  /** Routine functional checks never show or activate the test app. Physical compositor profiling
   * requires a separately requested foreground run. */
  foreground: boolean;
  /** The packaged app refuses every Trash move (AGENTS.md), including the replaced version a save
   * keeps for Undo: scenarios check the refusal and that files stay. */
  removalBlocked: boolean;
  binary: string;
}

export interface SmokeLaunch {
  options: SmokeOptions;
  fixture: NativeScenarioFixture;
  profile: string;
  stateFile: string;
  /** The run's evidence folder, kept after it. */
  evidence: string;
  /** Where `snapshot` writes, inside the evidence folder. */
  screenshots: string;
  app: OwnedLaunch;
}

export function smokeOptions(environment: NodeJS.ProcessEnv = process.env): SmokeOptions {
  return {
    scenario: environment.VIEWER_TEST_SCENARIO,
    foreground: environment.VIEWER_TEST_FOREGROUND === '1',
    removalBlocked: environment.VIEWER_TEST_NO_REMOVAL === '1',
    binary:
      environment.VIEWER_TEST_BINARY ||
      path.join(appRoot, `out/Viewer-darwin-${process.arch}/Viewer.app/Contents/MacOS/Viewer`),
  };
}

function scenarioEnvironment(scenario: string | undefined): NodeJS.ProcessEnv | undefined {
  if (scenario === 'store-file-services') return { VIEWER_TEST_FILE_THREADS: '1' };
  if (scenario === 'foundations') return { SHELL: '/bin/sh' };
  return undefined;
}

export async function launchSmoke(options: SmokeOptions): Promise<SmokeLaunch> {
  const { scenario, foreground, binary } = options;
  const fixture = await createScenarioFixtures({
    scenario,
    stepFile: process.env.VIEWER_TEST_STEP_FILE,
    dxfFile: process.env.VIEWER_TEST_DXF_FILE,
  });
  const profile = path.join(fixture.root, 'profile');
  const owned = await prepareOwnedApplication({
    binary,
    profile,
    mode: foreground ? 'foreground' : 'hidden',
    label: 'electron-smoke',
    evidenceRoot: path.join(appRoot, 'out/native-evidence'),
    environment: scenarioEnvironment(scenario),
  });
  const stateFile = path.join(profile, 'viewer-state-v1.json');
  await writeFile(stateFile, JSON.stringify(fixture.state));
  await writeFile(
    path.join(profile, 'settings-v1.json'),
    JSON.stringify(scenarioSettings(fixture, scenario)),
  );
  const screenshots = path.join(owned.evidenceDirectory, 'screenshots');
  await mkdir(screenshots, { recursive: true });
  return {
    options,
    fixture,
    profile,
    stateFile,
    evidence: owned.evidenceDirectory,
    screenshots,
    app: await owned.launch(),
  };
}

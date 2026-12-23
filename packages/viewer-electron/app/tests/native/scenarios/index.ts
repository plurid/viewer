/** The packaged app's scenarios by the name VIEWER_TEST_SCENARIO takes, and the whole smoke. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { prepareWorkspace, verifyStartup } from '@tests/native/smoke/startup';
import type { Smoke } from '@tests/native/smoke/session';
import { verifyListAlignment, verifyPreviewFooter, verifySettingsScroll } from './alignment';
import { verifyAnchoredPreviews } from './anchored-previews';
import { verifyConfiguredChrome } from './chrome';
import { verifyColumnWorkflows } from './column-workflows';
import { verifyCommandLine } from './command-line';
import { verifyCapturedMenus } from './context-menu';
import { verifyDailyFileWork } from './daily-file-work';
import { verifyDrawingsAndWorkspaces } from './drawings-workspaces';
import { verifyEntryAndPalette } from './entry';
import { verifyFileQueries } from './file-queries';
import { verifyFoundations } from './foundations';
import { verifyKeys } from './keys';
import { verifyLook } from './look';
import { verifyGroupedMenuAndModels } from './menus-models';
import { verifyMilestones } from './milestones';
import { verifyModelLighting } from './model-lighting';
import { verifyNavigation } from './navigation';
import { profileNativeInteractions } from './performance';
import { verifyPreviewOwnership } from './preview-ownership';
import { verifyPublishedPlaneInput } from './published-plane-input';
import { verifyRefinements } from './refinements';
import { verifyResourceBoundaries } from './resources';
import { verifyRestoredPreviews } from './restored-previews';
import { verifyRootPlanes } from './root-planes';
import { verifySelectionReliability } from './selection';
import { verifyServiceWorkflows } from './services';
import { verifySpace } from './space';
import { verifySpatialTools } from './spatial';
import { verifyIndependentSizeCalculation, verifyShutdown } from './stalled-worker';
import { verifyStoreFileServices } from './store-file-services';
import { verifyTextEditing } from './text-editing';

type Step = (smoke: Smoke, untouched: string[]) => Promise<void>;

interface Scenario {
  run: Step;
  /** What must still hold when the steps are over, checked in this order. */
  after: Step[];
  /** Said once all of it held, by a scenario whose steps say nothing themselves. */
  done?: string;
}

const inBackground: Step = (smoke) => smoke.verifyBackgroundApp();
const filesUntouched: Step = async (smoke, untouched) =>
  assert.deepEqual(await smoke.inventory(), untouched);
const noExceptions: Step = async (smoke) => assert.deepEqual(smoke.exceptions, []);

const scenarios: Record<string, Scenario> = {
  'root-planes': { run: verifyRootPlanes, after: [inBackground, noExceptions] },
  'context-menu': {
    run: async (smoke) => {
      await smoke.paletteCommand('Frame Plane');
      await smoke.settleCamera();
      await verifyCapturedMenus(smoke);
    },
    after: [filesUntouched, noExceptions],
    done: 'Packaged contextual command capture verified.',
  },
  resources: {
    run: (smoke) => verifyResourceBoundaries(smoke, path.join(smoke.fixture.files, 'README.md')),
    after: [noExceptions],
    done: 'Packaged resource ranges and confinement verified.',
  },
  appearance: {
    run: async (smoke) => {
      await smoke.appearance('light');
      await smoke.appearance('dark');
    },
    after: [noExceptions],
    done: 'Packaged appearance choice applies through Settings.',
  },
  milestones: {
    run: (smoke) =>
      verifyMilestones(smoke, {
        files: smoke.fixture.files,
        profile: smoke.profile,
        stateFile: smoke.stateFile,
        binary: smoke.binary,
        debuggerOrigin: smoke.app.debuggerOrigin,
        initialRootID: smoke.fixture.state.workspaces[0]!.panes[0]!.id,
      }),
    after: [inBackground, noExceptions],
  },
  services: { run: verifyServiceWorkflows, after: [inBackground, noExceptions] },
  'daily-file-work': {
    run: verifyDailyFileWork,
    after: [inBackground, filesUntouched, noExceptions],
  },
  'model-lighting': {
    run: verifyModelLighting,
    after: [inBackground, filesUntouched, noExceptions],
  },
  refinements: { run: verifyRefinements, after: [inBackground, filesUntouched, noExceptions] },
  'drawings-workspaces': {
    run: verifyDrawingsAndWorkspaces,
    after: [inBackground, filesUntouched, noExceptions],
  },
  'menus-models': {
    run: verifyGroupedMenuAndModels,
    after: [inBackground, filesUntouched, noExceptions],
  },
  foundations: {
    run: verifyFoundations,
    after: [inBackground, noExceptions],
    done: 'Native foundations verified: folder preferences, Finder keys, columns resize, real PTYs, independent roots, Ctrl C, culling, and JSONC live reload.',
  },
  'store-file-services': { run: verifyStoreFileServices, after: [] },
  'file-workflows': { run: verifyColumnWorkflows, after: [inBackground, noExceptions] },
  chrome: {
    run: async (smoke) => {
      await verifyConfiguredChrome(smoke);
      await verifyListAlignment(smoke);
    },
    after: [inBackground, filesUntouched, noExceptions],
  },
  shutdown: {
    run: async (smoke, untouched) => {
      await inBackground(smoke, untouched);
      await filesUntouched(smoke, untouched);
      await verifyShutdown(smoke);
    },
    after: [],
  },
  alignment: {
    run: async (smoke) => {
      await verifyListAlignment(smoke);
      await verifyPreviewFooter(smoke);
      await verifySettingsScroll(smoke);
    },
    after: [inBackground],
  },
  size: { run: verifyIndependentSizeCalculation, after: [inBackground, filesUntouched] },
  entry: {
    run: async (smoke) => {
      await verifyEntryAndPalette(smoke);
      await verifyAnchoredPreviews(smoke);
    },
    after: [inBackground, noExceptions],
  },
  'published-plane-input': {
    run: verifyPublishedPlaneInput,
    after: [inBackground, filesUntouched, noExceptions],
  },
  files: { run: verifyFileQueries, after: [inBackground, noExceptions] },
  line: { run: verifyCommandLine, after: [inBackground, noExceptions] },
  look: { run: verifyLook, after: [inBackground, noExceptions] },
  space: { run: verifySpace, after: [inBackground, noExceptions] },
  keys: { run: verifyKeys, after: [inBackground, noExceptions] },
  'text-editing': { run: verifyTextEditing, after: [inBackground, noExceptions] },
  spatial: {
    run: verifySpatialTools,
    after: [inBackground, filesUntouched, noExceptions],
    done: 'Packaged spatial tools verified in isolation.',
  },
  navigation: { run: verifyNavigation, after: [] },
};

/** Foreground observations of the running app, not a check of what it does. */
async function profile(smoke: Smoke): Promise<void> {
  await profileNativeInteractions(smoke, {
    foreground: smoke.foreground,
    binary: smoke.binary,
    files: smoke.fixture.files,
    evidenceDirectory: smoke.screenshots,
  });
}

/** The whole smoke: the checks that share one app session, up to its native quit. */
async function verifyEverything(smoke: Smoke, untouched: string[]): Promise<void> {
  await verifyListAlignment(smoke);
  await verifyPreviewFooter(smoke);
  await verifySettingsScroll(smoke);
  await verifyIndependentSizeCalculation(smoke);
  await verifyEntryAndPalette(smoke);
  await verifySelectionReliability(smoke);
  if (smoke.foreground) await profile(smoke);
  await verifyAnchoredPreviews(smoke);
  await verifyServiceWorkflows(smoke);
  await verifyPreviewOwnership(smoke);
  await verifyRestoredPreviews(smoke);
  await verifyRootPlanes(smoke);
  await verifyNavigation(smoke, untouched);
}

/** Runs the scenario the smoke was started for; without a known name, the whole smoke. */
export async function runScenario(smoke: Smoke): Promise<void> {
  await prepareWorkspace(smoke);
  if (smoke.scenario === 'performance') {
    await smoke.captureEngine();
    await profile(smoke);
    assert.deepEqual(smoke.exceptions, []);
    console.log('Packaged foreground performance workloads recorded.');
    return;
  }
  const untouched = await verifyStartup(smoke);
  const scenario = smoke.scenario === undefined ? undefined : scenarios[smoke.scenario];
  if (!scenario) return verifyEverything(smoke, untouched);
  await scenario.run(smoke, untouched);
  for (const check of scenario.after) await check(smoke, untouched);
  if (scenario.done) console.log(scenario.done);
}

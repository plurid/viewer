/** The window around the planes: spatial controls, folder search, Settings by keyboard. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'jsonc-parser';
import type { SavedState } from '@/domain/contracts';
import { uiPreferencesVersion } from '@/domain/preferences/ui';
import { exists, requiredAttribute, requiredValue } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { verifySpatialTools } from '@tests/native/scenarios/spatial';
import type { SmokeWindow } from '@tests/native/smoke/engine';
import { cameraJSON, firstLocationJSON, planeBackface } from '@tests/native/smoke/engine';
import { activeLabel, focusOutline, searchingCommands } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

export async function verifySpatialAids(smoke: Smoke): Promise<void> {
  const { evaluate, until, click, drag, paletteCommand, settleCamera } = smoke;
  await click('[aria-label="Show window navigation"]');
  await paletteCommand('Frame Plane');
  await settleCamera();
  const aids = () =>
    evaluate(
      pageCall(() => ({
        toolbar: !!document.querySelector('[data-plurid-entity="PluridToolbar"]'),
        minimap: !!document.querySelector('[data-plurid-minimap]'),
        viewcube: !!document.querySelector('[data-plurid-overlay="viewcube"]'),
      })),
    );
  // a first run is quiet: no space toolbar or viewcube; its minimap comes with the third plane
  assert.deepEqual(
    { ...(await aids()), minimap: undefined },
    { toolbar: false, minimap: undefined, viewcube: false },
  );
  await paletteCommand('Show Space Toolbar');
  await paletteCommand('Show Viewcube');
  await until(aids, (now) => now.toolbar && now.viewcube, 'the space toolbar and viewcube shown');

  // The first press on the title selects the engine plane before its gesture listener.
  const firstLocation = await evaluate(pageCall(firstLocationJSON));
  const firstCamera = await evaluate(pageCall(cameraJSON));
  await drag('.plane-heading');
  assert.notEqual(await evaluate(pageCall(firstLocationJSON)), firstLocation);
  assert.equal(await evaluate(pageCall(cameraJSON)), firstCamera);
  assert.equal(
    await evaluate(
      pageCall(() => (window as unknown as SmokeWindow).__qaEngine.selection.get().length),
    ),
    1,
  );
  assert.equal(await evaluate(exists('[aria-label^="resize plane"]')), true);
  await paletteCommand('Frame Plane');
  await settleCamera();
  await verifySpatialTools(smoke);
}

export async function verifyFolderSearch(smoke: Smoke): Promise<void> {
  const { command, evaluate, until, click } = smoke;
  await click('.plane-controls [aria-label="Search this folder"]');
  await until(
    () => evaluate(pageCall(activeLabel)),
    (label) => label === 'Find files',
    'Search focuses its field',
  );
  assert.equal(await evaluate(pageCall(focusOutline)), 'none');
  await command('Input.insertText', { text: 'README' });
  await click('.plane-controls [aria-label="Close search"]');
  assert.equal(await evaluate(exists('.search-row')), false);
  assert.equal(
    await evaluate(pageCall(() => document.activeElement!.classList.contains('folder-explorer'))),
    true,
  );
  await click('.plane-controls [aria-label="Search this folder"]');
  assert.equal(await evaluate(requiredValue('.search-row input')), '');
  await click('.plane-controls [aria-label="Close search"]');

  assert.equal(
    await evaluate(
      pageCall(
        () => getComputedStyle(document.querySelector('[data-plurid-plane]')!).backfaceVisibility,
      ),
    ),
    'visible',
  );
  assert.equal(
    await evaluate(
      exists(
        '.wordmark, .workspace-tabs, .workspace-footer, .folder-toolbar, .search-row, .breadcrumb-row, .operations-panel, .operations-button',
      ),
    ),
    false,
    'Initial shell has no branding, redundant toolbars, permanent operations or search rows',
  );
}

export async function verifySettingsByKeyboard(smoke: Smoke): Promise<void> {
  const {
    profile,
    command,
    evaluate,
    until,
    text,
    click,
    key,
    snapshot,
    settingsEvaluate,
    openSettingsProbe,
    setting,
    tab,
  } = smoke;
  await key('k', 'KeyK', 4);
  await until(
    () => evaluate(pageCall(searchingCommands)),
    (value) => value,
    'keyboard command palette',
  );
  await command('Input.insertText', { text: 'Settings' });
  await snapshot('palette-native.png');
  await key('Enter', 'Enter');
  await openSettingsProbe();
  await tab('Browsing');
  await until(text, (value) => value.includes('Appearance'), 'Settings from keyboard');
  const dimensions = [];
  for (const category of ['Appearance', 'Sidebar', 'Space']) {
    await tab(category);
    dimensions.push(await settingsEvaluate(pageCall(() => [innerWidth, innerHeight])));
  }
  assert.deepEqual(dimensions, [dimensions[0], dimensions[0], dimensions[0]]);
  assert.ok((dimensions[0] as number[])[0] >= 760);
  await snapshot('settings-native.png');
  for (const [label, selector] of [
    ['Show space toolbar', '[data-plurid-entity="PluridToolbar"]'],
    ['Show minimap', '[data-plurid-minimap]'],
    ['Show viewcube', '[data-plurid-overlay="viewcube"]'],
  ]) {
    await setting(label);
    await until(
      () => evaluate(exists(selector)),
      (value) => !value,
      label,
    );
  }
  await click('dialog [aria-label="Close"]');
  await until(
    async () =>
      parse(await readFile(path.join(profile, 'config.jsonc'), 'utf8')) as {
        ui: NonNullable<SavedState['ui']>;
      },
    (state) =>
      state.ui?.version === uiPreferencesVersion &&
      !state.ui.space.toolbar &&
      !state.ui.space.minimap &&
      !state.ui.space.viewcube,
    'disabled spatial controls saved',
  );
}

export async function verifySpatialSettings(smoke: Smoke): Promise<void> {
  const {
    evaluate,
    until,
    text,
    click,
    drag,
    paletteCommand,
    settleCamera,
    reloadPage,
    captureEngine,
    setting,
    tab,
  } = smoke;
  await reloadPage();
  await until(
    text,
    (value) => value.includes('Reference files.zip'),
    'restored controls preferences',
  );
  await captureEngine();
  await settleCamera();
  assert.equal(
    await evaluate(
      exists(
        '[data-plurid-minimap], [data-plurid-overlay=viewcube], [data-plurid-entity=PluridToolbar]',
      ),
    ),
    false,
  );
  await paletteCommand('Settings');
  await tab('Space');
  for (const label of ['Show space toolbar', 'Show minimap', 'Show viewcube']) await setting(label);
  await setting('Show resize handles');
  assert.equal(await evaluate(exists('[aria-label^="resize plane"]')), false);
  await setting('Show resize handles');
  await setting('Drag planes by their title', false);
  await click('dialog [aria-label="Close"]');
  const stationary = await evaluate(pageCall(firstLocationJSON));
  await drag('.plane-heading');
  assert.equal(await evaluate(pageCall(firstLocationJSON)), stationary);
  await paletteCommand('Settings');
  await tab('Space');
  await setting('Drag planes by their title');
  await setting('Show plane headers');
  assert.equal(await evaluate(exists('.plane-controls')), false);
  await setting('Show plane headers');
  assert.equal((await text()).includes('Show plane backs'), false);
  assert.equal(await evaluate(pageCall(planeBackface)), 'visible');
  await click('dialog [aria-label="Close"]');
}

export async function verifyPlaneNavigation(smoke: Smoke, untouched: string[]): Promise<void> {
  const { fixture, evaluate, until, text, click, key, paletteCommand, inventory } = smoke;
  await click('.plane-controls [aria-label="Hide plane navigation"]');
  await paletteCommand('Show Plane Navigation');
  await until(
    () => evaluate(exists('.folder-plane .location-sidebar')),
    (value) => value,
    'in-plane navigation',
  );
  assert.equal(
    await evaluate(requiredAttribute('.folder-plane .sidebar-resizer', 'aria-valuenow')),
    '210',
  );
  await click('.folder-plane .sidebar-resizer');
  await key('ArrowRight', 'ArrowRight');
  assert.equal(
    await evaluate(requiredAttribute('.folder-plane .sidebar-resizer', 'aria-valuenow')),
    '220',
  );
  assert.equal(
    await evaluate(
      requiredAttribute('.app-main > .location-sidebar .sidebar-resizer', 'aria-valuenow'),
    ),
    '210',
  );
  await click(
    `.folder-plane .location[data-location-path=${JSON.stringify(path.join(fixture.files, 'Models'))}]`,
  );
  await until(text, (value) => value.includes('Triangle.glb'), 'in-plane shortcut navigation');
  await paletteCommand('Parent Folder');
  await paletteCommand('Hide Plane Navigation');
  assert.deepEqual(
    await inventory(),
    untouched,
    'Plane controls and navigation preserve every fixture file',
  );
}

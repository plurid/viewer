/** An empty workspace, the folders new planes open at, and the palettes' fixed place. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { click as clickElement, countOf, exists, patchSettings } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { bodyText, openSettings, saveState } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';
import { categoryButton } from '@tests/native/smoke/settings-window';

const settingsSnapshot = () => window.viewer.settingsGet();

/** Whether a command result is labelled `label`; with `press`, clicks it and throws when missing. */
function resultButton(label: string, press: boolean) {
  const row = Array.from(document.querySelectorAll<HTMLElement>('.command-result')).find(
    (row) => row.querySelector('.command-result-text > span')?.textContent === label,
  );
  if (press) row!.click();
  return !!row;
}

function paletteBounds() {
  const dialog = document.querySelector('.command-palette')!;
  const rect = dialog.getBoundingClientRect();
  return {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
    bottom: rect.bottom,
    inputTop: dialog.querySelector('input')!.getBoundingClientRect().top,
    viewport: innerHeight,
  };
}

function pathControlGeometry(scope: string) {
  return [...document.querySelectorAll<HTMLElement>(scope + ' .path-field')].map((field) => {
    const rect = field.getBoundingClientRect();
    const button = field.querySelector('.copy-button')!.getBoundingClientRect();
    return {
      path: field.querySelector('.path-label-whole')!.textContent,
      copyVisible:
        button.width > 0 &&
        button.left >= rect.left &&
        button.right <= rect.right + 1 &&
        button.top >= 0 &&
        button.bottom <= innerHeight,
      overflow: field.scrollWidth - field.clientWidth,
    };
  });
}

async function verifyStartingFolders(smoke: Smoke): Promise<void> {
  const {
    fixture,
    command,
    evaluate,
    until,
    click,
    key,
    settleCamera,
    snapshot,
    reloadPage,
    restoredEngine,
    savedState,
    settingsEvaluate,
    openSettingsProbe,
  } = smoke;
  await delay(800);
  const original = await savedState();
  const settings = await evaluate(pageCall(settingsSnapshot));
  await evaluate(pageCall(openSettings));
  await openSettingsProbe();
  await until(
    () => settingsEvaluate(pageCall(categoryButton, 'Browsing', false)),
    Boolean,
    'Settings categories ready',
  );
  await settingsEvaluate(pageCall(categoryButton, 'Browsing', true));
  await until(
    () => settingsEvaluate(exists('[aria-label="New files planes open at"]')),
    Boolean,
    'new-plane folder preference',
  );
  // a choice is a searchable menu: open it, then choose the row
  await settingsEvaluate(clickElement('[aria-label="New files planes open at"]'));
  await until(
    () => settingsEvaluate(pageCall(resultButton, 'Downloads', false)),
    Boolean,
    'new-plane folder choices',
  );
  await settingsEvaluate(pageCall(resultButton, 'Downloads', true));
  await until(
    () => evaluate(pageCall(settingsSnapshot)),
    (snapshot) => snapshot.settings.browsing.newPlaneLocation === 'downloads',
    'folder preference propagated from Settings',
  );
  await evaluate(
    patchSettings(
      { path: 'settings.browsing.newPlaneLocation', value: 'custom' },
      { path: 'settings.browsing.newPlanePath', value: fixture.files },
      { path: 'settings.browsing.emptyWorkspaceLocation', value: 'custom' },
      { path: 'settings.browsing.emptyWorkspacePath', value: path.join(fixture.files, 'Data') },
    ),
  );
  await until(
    () => settingsEvaluate(pageCall(bodyText)),
    (body) => body.includes(fixture.files) && body.includes('Change Folder…'),
    'custom starting folder in Settings',
  );
  await snapshot('desktop-native-new-plane-settings.png');
  const folderPaths = await settingsEvaluate(
    pageCall(pathControlGeometry, '.settings-folder-choice'),
  );
  assert.deepEqual(
    folderPaths.map((entry) => entry.path),
    [fixture.files, path.join(fixture.files, 'Data')],
  );
  assert.ok(folderPaths.every((entry) => entry.copyVisible && entry.overflow <= 1));
  await click('dialog [aria-label="Close"]');
  const empty = structuredClone(original);
  empty.workspaces[0].panes = [];
  empty.workspaces[0].roots = [];
  empty.workspaces[0].activePane = undefined;
  empty.workspaces[0].arrangement = {};
  await evaluate(pageCall(saveState, empty));
  await command('Page.reload');
  await until(
    () =>
      evaluate(
        pageCall(
          () =>
            document.readyState === 'complete' &&
            !!document.querySelector('.empty-actions .primary:not(:disabled)'),
        ),
      ),
    Boolean,
    'empty workspace can create a root directly',
  );
  await snapshot('desktop-native-empty-workspace.png');
  assert.equal(
    await evaluate(exists('[aria-label="New files planes open at"]')),
    false,
    'The starting-folder preference belongs only in Settings',
  );
  await click('.empty-actions .primary');
  await restoredEngine(1);
  await settleCamera();
  await until(
    savedState,
    (value) =>
      value.workspaces[0].panes.length === 1 &&
      value.workspaces[0].panes[0].path === path.join(fixture.files, 'Data'),
    'empty-state root uses its separate configured folder',
  );
  await click('[aria-label^="New files plane"]');
  await restoredEngine(2);
  await key('n', 'KeyN', 4);
  await restoredEngine(3);
  await until(
    savedState,
    (value) =>
      value.workspaces[0].panes.length === 3 &&
      value.workspaces[0].panes[0].path === path.join(fixture.files, 'Data') &&
      value.workspaces[0].panes.slice(1).every((pane) => pane.path === fixture.files),
    'plus and Command-N use the populated-workspace preference',
  );
  await evaluate(
    patchSettings(
      {
        path: 'settings.browsing.newPlaneLocation',
        value: settings.settings.browsing.newPlaneLocation,
      },
      { path: 'settings.browsing.newPlanePath', value: settings.settings.browsing.newPlanePath },
      {
        path: 'settings.browsing.emptyWorkspaceLocation',
        value: settings.settings.browsing.emptyWorkspaceLocation,
      },
      {
        path: 'settings.browsing.emptyWorkspacePath',
        value: settings.settings.browsing.emptyWorkspacePath,
      },
    ),
  );
  await delay(800);
  await evaluate(pageCall(saveState, original));
  await reloadPage();
  await restoredEngine(1);
  await settleCamera();
}

async function verifyPalettePlace(smoke: Smoke): Promise<void> {
  const {
    fixture,
    command,
    evaluate,
    until,
    text,
    key,
    resizeWindow,
    restoreWindowSize,
    snapshot,
  } = smoke;
  await key('k', 'KeyK', 4);
  await until(
    () => evaluate(exists('.command-palette[open]')),
    Boolean,
    'anchored command palette',
  );
  const bounds = () => evaluate(pageCall(paletteBounds));
  const expanded = await bounds();
  await snapshot('desktop-native-palette-expanded.png');
  await command('Input.insertText', { text: 'no-such-command-qa' });
  await until(
    () => text(),
    (body) => body.includes('No matching commands'),
    'empty command search',
  );
  const compact = await bounds();
  assert.ok(expanded.height > compact.height + 100);
  assert.equal(compact.top, expanded.top);
  assert.equal(compact.inputTop, expanded.inputTop);
  assert.equal(compact.left, expanded.left);
  assert.equal(compact.width, expanded.width);
  assert.ok(compact.top < compact.viewport / 3);
  await snapshot('desktop-native-palette-empty.png');
  await key('a', 'KeyA', 4, ['selectAll']);
  await key('Backspace', 'Backspace');
  await until(
    () => bounds(),
    (value) => value.height > compact.height + 100,
    'palette expands downward',
  );
  assert.equal((await bounds()).top, expanded.top);
  await resizeWindow(780, 560);
  const narrow = await bounds();
  assert.ok(narrow.bottom <= narrow.viewport - 19, JSON.stringify(narrow));
  const commandPaths = await evaluate(pageCall(pathControlGeometry, '.palette-context'));
  assert.deepEqual(commandPaths, [{ path: fixture.files, copyVisible: true, overflow: 0 }]);
  await key('Escape', 'Escape');
  await key('f', 'KeyF', 4);
  await until(
    () => evaluate(countOf('.command-palette[open] .command-result')),
    (count) => count === 11,
    'file palette has enough results to scroll',
  );
  const finder = await bounds();
  assert.equal(finder.top, narrow.top);
  assert.ok(finder.bottom <= finder.viewport - 19, JSON.stringify(finder));
  assert.ok(
    await evaluate(
      pageCall(() => {
        const list = document.querySelector('.command-palette .command-results')!;
        return list.scrollHeight > list.clientHeight && getComputedStyle(list).overflowY === 'auto';
      }),
    ),
  );
  await snapshot('desktop-native-palette-small-window.png');
  const filePaths = await evaluate(pageCall(pathControlGeometry, '.palette-context'));
  assert.deepEqual(filePaths, [{ path: fixture.files, copyVisible: true, overflow: 0 }]);
  await restoreWindowSize();
  await key('Escape', 'Escape');
}

export async function verifyEntryAndPalette(smoke: Smoke): Promise<void> {
  await verifyStartingFolders(smoke);
  await verifyPalettePlace(smoke);
  console.log(
    'Workspace entry: direct root creation, starting-folder Settings, and palettes with a fixed search position and bounded scrolling.',
  );
}

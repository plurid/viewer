/** The grouped context menu and its flyouts, and the model providers in Settings. */
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  buttonState,
  countOf,
  exists,
  pressButton,
  requiredValue,
  textOf,
  valueOf,
} from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { choiceButton } from '@tests/native/smoke/controls';
import { activeLabel, fileSelector, searchingActions } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** The edges of the open context menu and its flyouts, in order. */
const menuBounds = () =>
  Array.from(document.querySelectorAll('.context-menu, .context-submenu'), (menu) => {
    const rect = menu.getBoundingClientRect();
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  });

const providerKinds = () =>
  window.viewer
    .settingsGet()
    .then((value) => value.settings.providers.map((provider) => provider.kind));

const endpointReadOnly = (kind: string) =>
  document.querySelector<HTMLInputElement>(
    `[data-provider-kind=${kind}] [aria-label="Provider endpoint"]`,
  )!.readOnly;

async function verifyGroupedMenu(smoke: Smoke): Promise<void> {
  const { fixture, command, evaluate, until, click, key, contextMenu, paletteCommand, snapshot } =
    smoke;
  await paletteCommand('Dock Plane');
  const readme = fileSelector(path.join(fixture.files, 'README.md'));
  await contextMenu(readme);
  assert.equal(await evaluate(countOf('.context-menu [data-menu-id^=view-]')), 0);
  assert.equal(await evaluate(countOf('.context-menu [data-menu-id^="column."]')), 0);
  assert.equal(await evaluate(countOf('.context-submenu')), 0);
  await snapshot('desktop-native-context-grouped.png');
  await click('.context-menu [data-menu-id="menu.View"]');
  await until(
    () => evaluate(countOf('.context-submenu')),
    (count) => count === 1,
    'View submenu',
  );
  assert.deepEqual(
    await evaluate(
      pageCall(() =>
        Array.from(
          document.querySelectorAll<HTMLElement>('.context-submenu [data-menu-id^=view-]'),
          (element) => element.dataset.menuId!,
        ).sort(),
      ),
    ),
    [
      'view-columns',
      'view-gallery',
      'view-grid',
      'view-list',
      'view-map',
      'view-side-by-side',
      'view-sizes',
      'view-stacked',
    ],
  );
  assert.equal(
    await evaluate(
      pageCall(() =>
        Array.from(document.querySelectorAll('.context-menu-content [id]')).every(
          (element) => !/[\t\n\r ]/.test(element.id),
        ),
      ),
    ),
    true,
    'submenu accessible IDs contain no whitespace',
  );
  await click('.context-submenu [data-menu-id="menu.Columns"]');
  await until(
    () => evaluate(countOf('.context-submenu')),
    (count) => count === 2,
    'Columns submenu',
  );
  await snapshot('desktop-native-context-columns.png');
  const flyoutBounds = await evaluate(pageCall(menuBounds));
  assert.ok(flyoutBounds[1].right <= flyoutBounds[0].left + 2);
  assert.ok(flyoutBounds[2].right <= flyoutBounds[1].left + 2);
  assert.equal(await evaluate(pageCall(activeLabel)), 'Search actions');
  await key('Escape', 'Escape');
  assert.equal(await evaluate(countOf('.context-submenu')), 1);
  await key('ArrowLeft', 'ArrowLeft');
  assert.equal(await evaluate(countOf('.context-submenu')), 0);
  await key('ArrowRight', 'ArrowRight');
  assert.equal(await evaluate(countOf('.context-submenu')), 1);
  // Typing traverses the full catalog immediately, including a third-level command.
  await command('Input.insertText', { text: 'date created' });
  await until(
    () =>
      evaluate(
        pageCall(
          () =>
            document.querySelector<HTMLElement>('.context-menu .command-result[aria-selected=true]')
              ?.dataset.menuId || '',
        ),
      ),
    (id) => id === 'column.created',
    'search through hidden column commands',
  );
  assert.equal(await evaluate(countOf('.context-submenu')), 0);
  await key('Enter', 'Enter');
  await until(
    () => evaluate(exists('.file-head [data-column=created]')),
    Boolean,
    'searched column command executes',
  );
  await contextMenu(readme);
  await command('Input.insertText', { text: 'rn' });
  await key('Enter', 'Enter');
  await until(
    () => evaluate(valueOf('dialog input')),
    (value) => value === 'README.md',
    'grouped menu retains rename target',
  );
  await click('dialog [aria-label="Close"]');
  await contextMenu(fileSelector(path.join(fixture.files, 'Models')));
  await until(
    () => evaluate(textOf('.context-menu .command-result')),
    (label) => /^Rename/.test(label),
    'recent rename is promoted',
  );
  assert.equal(await evaluate(countOf('.context-menu [data-menu-id=rename]')), 1);
  assert.equal(await evaluate(countOf('.context-menu [data-menu-id="recent.rename"]')), 1);
  await key('Escape', 'Escape');
  await until(
    () => evaluate(countOf('.context-menu')),
    (count) => count === 0,
    'closed recent context menu',
  );
}

async function verifyMenuInSmallWindow(smoke: Smoke): Promise<void> {
  const { evaluate, until, click, key, settleCamera, resizeWindow, restoreWindowSize, snapshot } =
    smoke;
  await resizeWindow(780, 560);
  // A menu closes when the window changes size: the new size settles first.
  await settleCamera();
  // The list is docked: use a blank-space invocation near the lower-right viewport edge.
  await evaluate(
    pageCall(() =>
      document.querySelector('.folder-explorer .file-scroll')!.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: 765,
          clientY: 545,
        }),
      ),
    ),
  );
  await until(() => evaluate(pageCall(searchingActions)), Boolean, 'autofocused edge context menu');
  await click('.context-menu [data-menu-id="menu.View"]');
  await click('.context-submenu [data-menu-id="menu.Columns"]');
  const bounds = await evaluate(pageCall(menuBounds));
  assert.equal(bounds.length, 3);
  for (const rect of bounds) {
    assert.ok(
      rect.left >= 8 && rect.top >= 8 && rect.right <= 772 && rect.bottom <= 552,
      JSON.stringify(rect),
    );
  }
  await snapshot('desktop-native-context-minimum.png');
  // Reproduce the delayed docking focus even if the viewport's own effect has settled.
  await evaluate(
    pageCall(() =>
      document
        .querySelector<HTMLElement>('[data-plurid-entity="PluridPlaneContent"]')!
        .focus({ preventScroll: true }),
    ),
  );
  assert.equal(
    await evaluate(pageCall(activeLabel)),
    'Search actions',
    'flyouts retain the search input at minimum size',
  );
  // All flyouts are one dismissal boundary; clicking inside keeps the menu open.
  for (const count of [1, 0]) {
    await key('Escape', 'Escape');
    await until(
      () => evaluate(countOf('.context-submenu')),
      (value) => value === count,
      `edge submenu dismissal: ${count} remaining`,
    );
  }
  await key('Escape', 'Escape');
  await until(
    () => evaluate(countOf('.context-menu')),
    (count) => count === 0,
    'edge menu dismissal',
  );
  assert.equal(await evaluate(countOf('.context-menu')), 0);
  await restoreWindowSize();
}

async function verifyModelProviders(smoke: Smoke): Promise<void> {
  const { until, click, choose, choiceValues, snapshot, settingsEvaluate, tab } = smoke;
  await tab('Models');
  // Add Model opens the provider picker; setting one up closes it again.
  const addModel = async () => {
    await until(
      () => settingsEvaluate(buttonState('Add Model', '.models-introduction')),
      (state) => state === 'enabled',
      'Add Model',
    );
    await settingsEvaluate(pressButton('Add Model', '.models-introduction'));
    await until(
      () => settingsEvaluate(exists(choiceButton('New model provider'))),
      Boolean,
      'provider picker',
    );
  };
  await addModel();
  assert.equal(
    (await choiceValues('New model provider', settingsEvaluate)).length,
    9,
    'complete provider picker',
  );
  await snapshot('desktop-native-models-empty.png');
  for (const [index, kind] of ['zai', 'deepseek', 'qwen', 'gemini', 'openrouter'].entries()) {
    if (index) await addModel();
    await choose('New model provider', kind, settingsEvaluate);
    await settingsEvaluate(pressButton('Set Up Model', '.settings-provider-add'));
  }
  await until(
    () => settingsEvaluate(pageCall(providerKinds)),
    (kinds) => kinds.length === 5,
    'all five provider profiles persisted',
  );
  assert.deepEqual(await settingsEvaluate(pageCall(providerKinds)), [
    'zai',
    'deepseek',
    'qwen',
    'gemini',
    'openrouter',
  ]);
  assert.equal(
    await settingsEvaluate(
      requiredValue('[data-provider-kind=zai] [aria-label="Provider endpoint"]'),
    ),
    'https://api.z.ai/api/paas/v4',
  );
  assert.equal(await settingsEvaluate(pageCall(endpointReadOnly, 'gemini')), true);
  assert.equal(await settingsEvaluate(pageCall(endpointReadOnly, 'qwen')), false);
  assert.deepEqual(
    await settingsEvaluate(
      pageCall(() => window.viewer.settingsGet().then((value) => value.credentials)),
    ),
    [],
  );
  assert.equal(
    await settingsEvaluate(
      pageCall(() =>
        Array.from(
          document.querySelectorAll<HTMLInputElement>('.settings-provider [type=checkbox]'),
        ).every((input) => !input.checked),
      ),
    ),
    true,
  );
  await snapshot('desktop-native-models-providers.png');
  await settingsEvaluate(
    pageCall(() =>
      Array.from(
        document.querySelectorAll<HTMLButtonElement>('[data-provider-kind=deepseek] button'),
      )
        .find((button) => button.textContent.trim() === 'Load Models')!
        .click(),
    ),
  );
  await until(
    () => settingsEvaluate(textOf('.settings-error')),
    (value) => value.includes('API key'),
    'missing provider key is actionable',
  );
  await settingsEvaluate(
    pageCall(() =>
      document.querySelector('[data-provider-kind=qwen]')!.scrollIntoView({ block: 'start' }),
    ),
  );
  await snapshot('desktop-native-models-qwen.png');
  await click('dialog [aria-label="Close"]');
}

export async function verifyGroupedMenuAndModels(smoke: Smoke): Promise<void> {
  await verifyGroupedMenu(smoke);
  await verifyMenuInSmallWindow(smoke);
  await verifyModelProviders(smoke);
  console.log(
    'Grouped menus: flyouts, keyboard return, global search, recent actions, captured targets and minimum-window bounds. Models: all five new provider presets persisted with content off and no credentials.',
  );
}

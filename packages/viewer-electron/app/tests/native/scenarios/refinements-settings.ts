/** Every Settings category at both window sizes, and the folders new planes open at. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { countOf, exists, patchSettings } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { pageLook, saveState } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

const showToolbarPreview = () =>
  document.querySelector('.settings-toolbar-preview')!.scrollIntoView({ block: 'start' });

async function verifyCategoriesFit(smoke: Smoke): Promise<void> {
  const { until, snapshot, settingsCommand, settingsEvaluate, tab } = smoke;
  await tab('Models');
  for (const look of ['dark', 'light']) {
    await settingsEvaluate(patchSettings({ path: 'settings.appearance', value: look }));
    await until(
      () => settingsEvaluate(pageCall(pageLook)),
      (value) => value === look,
      'settings appearance ' + look,
    );
    for (const width of [900, 760]) {
      await settingsCommand('Emulation.setDeviceMetricsOverride', {
        width,
        height: width === 760 ? 540 : 640,
        deviceScaleFactor: 1,
        mobile: false,
      });
      for (const category of [
        'Models',
        'Actions',
        'Agents',
        'Navigation',
        'Space',
        'Browsing',
        'Terminals',
        'Configuration',
        'Shortcuts',
        'Previews',
        'Search',
        'Permissions',
        'Privacy',
      ]) {
        await tab(category);
        assert.equal(
          await settingsEvaluate(
            pageCall(() => {
              const page = document.querySelector('.settings-page')!;
              return page.scrollWidth > page.clientWidth;
            }),
          ),
          false,
          `${width}px ${category} has no horizontal overflow`,
        );
        const gaps = await settingsEvaluate(
          pageCall(() =>
            Array.from(document.querySelectorAll('.settings-actions')).flatMap((actions) => {
              const before = actions.previousElementSibling;
              if (before?.matches('p'))
                return [
                  actions.getBoundingClientRect().top - before.getBoundingClientRect().bottom,
                ];
              return [];
            }),
          ),
        );
        assert.ok(
          gaps.every((gap) => gap >= 15),
          `${width}px ${category} separates descriptions from actions`,
        );
        await snapshot(`desktop-native-settings-${category.toLowerCase()}-${width}-${look}.png`);
        if (category === 'Agents')
          assert.ok(
            (await settingsEvaluate(
              pageCall(
                () => document.querySelector('.settings-wide-field .choice-button')!.clientWidth,
              ),
            )) >= 240,
            'Agent folder choice fits its placeholder',
          );
        if (category === 'Space') {
          const buttons = await settingsEvaluate(
            pageCall(() =>
              Array.from(
                document.querySelectorAll('[data-setting-path^="ui.space.headerControls."]'),
                (row) => !!row.querySelector('.settings-toolbar-preview'),
              ),
            ),
          );
          assert.ok(buttons.length >= 10, 'Space lists the plane toolbar’s buttons');
          assert.ok(buttons.every(Boolean), 'Each toolbar button shows its picture');
          await settingsEvaluate(pageCall(showToolbarPreview));
          await snapshot(`desktop-native-settings-toolbar-${width}-${look}.png`);
        }
      }
    }
  }
  await settingsEvaluate(patchSettings({ path: 'settings.appearance', value: 'dark' }));
}

async function verifyRequestedAgentFolder(smoke: Smoke): Promise<void> {
  const { fixture, until, snapshot, settingsEvaluate, tab } = smoke;
  await tab('Agents');
  await settingsEvaluate(
    patchSettings({
      path: 'settings.agents.roots',
      value: [
        path.join(
          fixture.files,
          'Folder with a deliberately long descriptive name for permissions and display',
        ),
      ],
    }),
  );
  await settingsEvaluate(
    pageCall(() => {
      const summary = Array.from(document.querySelectorAll<HTMLElement>('details > summary')).find(
        (element) => element.textContent.trim() === 'Shared connection',
      )!;
      if (!(summary.parentElement as HTMLDetailsElement).open) summary.click();
    }),
  );
  await until(
    () =>
      settingsEvaluate(
        pageCall(
          () =>
            Array.from(document.querySelectorAll('.settings-location span')).find((element) =>
              element.textContent.includes('deliberately long'),
            )?.textContent || '',
        ),
      ),
    (value) => value.includes('deliberately long') && value.includes('Requested in config.jsonc'),
    'Requested agent-folder path remains visible without granting access',
  );
  assert.equal(
    await settingsEvaluate(
      pageCall(() => {
        const field = Array.from(document.querySelectorAll('.settings-location span')).find(
          (element) => element.textContent.includes('deliberately long'),
        )!;
        field.scrollIntoView({ block: 'center' });
        return field.scrollWidth > field.clientWidth;
      }),
    ),
    false,
    'Requested agent-folder path wraps within its row',
  );
  const requestedAccess = await settingsEvaluate(
    pageCall(() => window.viewer.agentAccess({ kind: 'state' })),
  );
  assert.equal(requestedAccess.enabled, false);
  assert.deepEqual(requestedAccess.roots, []);
  assert.equal(requestedAccess.pending.roots.length, 1);
  await snapshot('desktop-native-settings-long-path.png');
}

async function verifyToolbarStates(smoke: Smoke): Promise<void> {
  const { snapshot, settingsEvaluate, setting, tab } = smoke;
  await tab('Space');
  const buttonsOff = () =>
    settingsEvaluate(countOf('.settings-toolbar-preview[data-enabled=false]'));
  const offBefore = await buttonsOff();
  await setting('Navigation');
  await setting('Back');
  await settingsEvaluate(pageCall(showToolbarPreview));
  assert.equal(await buttonsOff(), offBefore + 2, 'The two buttons turned off look off');
  await snapshot('desktop-native-settings-toolbar-states.png');
  await setting('Navigation');
  await setting('Back');
}

async function verifyStartingFolderSettings(smoke: Smoke): Promise<void> {
  const {
    fixture,
    command,
    evaluate,
    until,
    click,
    snapshot,
    restoredEngine,
    savedState,
    settingsEvaluate,
    tab,
  } = smoke;
  await tab('Browsing');
  await settingsEvaluate(
    patchSettings(
      { path: 'settings.browsing.newPlaneLocation', value: 'custom' },
      { path: 'settings.browsing.newPlanePath', value: path.join(fixture.files, 'Documents') },
      { path: 'settings.browsing.emptyWorkspaceLocation', value: 'custom' },
      { path: 'settings.browsing.emptyWorkspacePath', value: path.join(fixture.files, 'Data') },
    ),
  );
  await until(
    () => settingsEvaluate(countOf('.settings-folder-choice')),
    (count) => count === 2,
    'Independent custom starting folders',
  );
  await settingsEvaluate(
    pageCall(() =>
      document
        .querySelector('[aria-label="New files planes open at"]')!
        .closest('.settings-row')!
        .scrollIntoView({ block: 'start' }),
    ),
  );
  await snapshot('desktop-native-independent-plane-settings.png');
  await click('dialog [aria-label="Close"]');
  const empty = await savedState();
  empty.workspaces[0].panes = [];
  empty.workspaces[0].roots = [];
  empty.workspaces[0].activePane = undefined;
  empty.workspaces[0].arrangement = {};
  await evaluate(pageCall(saveState, empty));
  await command('Page.reload');
  await until(
    () => evaluate(exists('.empty-actions .primary:not(:disabled)')),
    Boolean,
    'Empty workspace action',
  );
  await click('.empty-actions .primary');
  await restoredEngine(1);
  await until(
    savedState,
    (state) => state.workspaces[0].panes[0]?.path === path.join(fixture.files, 'Data'),
    'Empty button uses its own configured folder',
  );
  await click('[aria-label^="New files plane"]');
  await restoredEngine(2);
  await until(
    savedState,
    (state) => state.workspaces[0].panes.at(-1)?.path === path.join(fixture.files, 'Documents'),
    'Workspace plus uses the populated-workspace preference',
  );
}

export async function verifySettingsRefinements(smoke: Smoke): Promise<void> {
  await verifyCategoriesFit(smoke);
  await verifyRequestedAgentFolder(smoke);
  await verifyToolbarStates(smoke);
  await verifyStartingFolderSettings(smoke);
}

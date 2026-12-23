/** Configuration and look in the packaged app. */
import assert from 'node:assert/strict';
import { countOf, exists } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { blurActive, searchingCommands } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** Focus mode, a workspace's own setting, settings in the palette and a theme. */
export async function verifyLook(smoke: Smoke): Promise<void> {
  const { command, evaluate, until, click, key, paletteCommand, snapshot, patchInSettings, tab } =
    smoke;

  const blur = () => evaluate(pageCall(blurActive));
  const chrome = () =>
    evaluate(
      pageCall(() => ({
        toolbar: !!document.querySelector('[data-plurid-entity="PluridToolbar"]'),
        minimap: !!document.querySelector('[data-plurid-minimap]'),
        titlebar: document.querySelector<HTMLElement>('.app-shell')?.dataset.titlebar ?? '',
      })),
    );
  await blur();
  // a first run is quiet: no space toolbar, and the minimap only once three planes are open
  assert.equal((await chrome()).toolbar, false);
  await paletteCommand('Show Space Toolbar');
  await paletteCommand('Turn Off: Minimap only with 3 or more planes');
  await until(chrome, (now) => now.toolbar && now.minimap, 'the space toolbar and minimap shown');
  assert.deepEqual(await chrome(), { toolbar: true, minimap: true, titlebar: 'shown' });
  // ⇧⌘F: the chrome away, and back
  await key('f', 'KeyF', 12);
  await until(
    chrome,
    (now) => !now.toolbar && !now.minimap && now.titlebar === 'hidden',
    'Focus mode hides the chrome',
  );
  await key('f', 'KeyF', 12);
  await until(
    chrome,
    (now) => now.toolbar && now.minimap && now.titlebar === 'shown',
    'Focus mode left',
  );
  // this workspace's own: no minimap here, the general setting as it was
  await paletteCommand('This workspace: Hide Minimap');
  await until(chrome, (now) => !now.minimap, 'the minimap hidden in this workspace');
  assert.equal(
    await evaluate(
      pageCall(() => window.viewer.settingsGet().then((value) => value.ui.space.minimap)),
    ),
    true,
  );
  await paletteCommand('Use the General Settings in This Workspace');
  await until(chrome, (now) => now.minimap, 'the general settings again');
  // settings apart in the palette: after the commands, a few, with their switches;
  // `,` for them alone
  await click('[aria-label="Commands (⌘K)"]');
  await until(
    () => evaluate(pageCall(searchingCommands)),
    (present) => present,
    'focused command palette',
  );
  await command('Input.insertText', { text: 'grid' });
  const sections = await until(
    () =>
      evaluate(
        pageCall(() => ({
          headings: [...document.querySelectorAll('.command-palette .command-group')].map(
            (item) => item.textContent,
          ),
          switches: document.querySelectorAll('.command-palette .command-switch').length,
          first: document.querySelector('.command-result')?.textContent || '',
        })),
      ),
    (value) => value.headings.includes('Settings') && value.switches > 0,
    'a Settings section for grid',
  );
  assert.match(sections.first, /grid/i);
  await snapshot('palette-settings-section.png');
  await evaluate(
    pageCall(() =>
      document.querySelector<HTMLInputElement>('[aria-label="Search commands"]')!.select(),
    ),
  );
  await command('Input.insertText', { text: ',' });
  await until(
    () => evaluate(countOf('.command-palette .is-setting')),
    (count) => count > 30,
    'every setting after a comma',
  );
  await snapshot('palette-settings-search.png');
  // a setting's choices are one row with its value; choosing it lists them
  await command('Input.insertText', { text: 'appearance' });
  await until(
    () =>
      evaluate(
        pageCall(() => ({
          label:
            document.querySelector(
              '.command-result[aria-selected="true"] .command-result-text > span',
            )?.textContent || '',
          value:
            document.querySelector('.command-result[aria-selected="true"] .command-value')
              ?.textContent || '',
        })),
      ),
    (row) => row.label === 'Appearance' && !!row.value,
    'Appearance as one row with its value',
  );
  await key('Enter', 'Enter');
  await until(
    () =>
      evaluate(
        pageCall(() =>
          [...document.querySelectorAll('.command-palette .command-result-text > span')].map(
            (item) => item.textContent,
          ),
        ),
      ),
    (labels) => labels.length === 3 && labels.every((label) => label?.startsWith('Appearance: ')),
    'the choices of Appearance',
  );
  await snapshot('palette-settings-choices.png');
  await key('Escape', 'Escape');
  await until(
    () => evaluate(exists('[aria-label="Search commands"]')),
    (present) => present,
    'back to the commands',
  );
  await key('Escape', 'Escape');
  // a theme: its accent is the page's
  await patchInSettings(
    {
      path: 'settings.themes',
      value: [
        {
          id: 'smoke',
          name: 'Smoke',
          look: 'dark',
          shell: { accent: '#ff8800' },
          syntax: {},
          terminal: {},
        },
      ],
    },
    { path: 'settings.theme', value: { dark: 'smoke', light: '' } },
  );
  await tab('Themes');
  await snapshot('themes-settings.png');
  await tab('Shortcuts');
  await snapshot('shortcuts-settings.png');
  await click('dialog [aria-label="Close"]');
  await until(
    () =>
      evaluate(
        pageCall(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
        ),
      ),
    (accent) => accent === '#ff8800',
    "the theme's accent on the page",
  );
  console.log("Look: Focus mode and back, a workspace's own minimap, and a theme's colours.");
}

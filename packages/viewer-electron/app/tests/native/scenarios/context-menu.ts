/** Menus act on what was clicked or selected when they opened. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { textOf, valueOf } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { fileSelector, focusOutline } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** The arrow keys go on from the selection, with no click in the folder first. */
async function folderKeepsKeys(smoke: Smoke, after: string): Promise<void> {
  const { evaluate, until } = smoke;

  await until(
    () => evaluate(pageCall(() => !!document.activeElement?.closest('.folder-explorer'))),
    Boolean,
    `the folder has the keyboard after ${after}`,
    3000,
  );
}

export async function verifyCapturedMenus(smoke: Smoke): Promise<void> {
  const {
    fixture,
    command,
    evaluate,
    until,
    click,
    key,
    contextMenu,
    paletteCommand,
    settleCamera,
    snapshot,
  } = smoke;

  const readme = path.join(fixture.files, 'README.md');
  await contextMenu(fileSelector(readme));
  assert.equal(await evaluate(pageCall(focusOutline)), 'none');
  assert.equal(
    await evaluate(pageCall(() => getComputedStyle(document.activeElement!).boxShadow)),
    'none',
  );
  await command('Input.insertText', { text: 'rn' });
  await until(
    () => evaluate(textOf('.command-result[aria-selected=true]')),
    (value) => value.startsWith('Rename'),
    'two-letter Rename alias',
  );
  await key('Enter', 'Enter');
  await until(
    () => evaluate(valueOf('dialog input')),
    (value) => value === 'README.md',
    'clicked target captured for rename',
  );
  await click('dialog [aria-label="Close"]');
  await folderKeepsKeys(smoke, 'a dialog a context menu opened closes');
  await contextMenu(fileSelector(path.join(fixture.files, 'Models')));
  assert.match(await evaluate(textOf('.context-menu .command-result')), /^Rename/);
  // Recent is an extra shortcut; the action also keeps its ordinary menu position.
  assert.deepEqual(
    await evaluate(
      pageCall(() =>
        Array.from(document.querySelectorAll('.context-menu .command-result'))
          .filter(
            (item) => item.querySelector('.command-result-text > span')?.textContent === 'Rename…',
          )
          .map((item) => item.getAttribute('data-menu-id'))
          .sort(),
      ),
    ),
    ['recent.rename', 'rename'],
  );
  await snapshot('context-native.png');
  await key('Escape', 'Escape');
  await until(
    () => evaluate(pageCall(() => !document.querySelector('.context-menu-layer'))),
    Boolean,
    'context menu closed before header action',
  );
  await folderKeepsKeys(smoke, 'Escape closes a context menu');
  // Frame can place a spatial header beneath the minimap's interactive dots.
  // Docking gives the captured-command check an unobstructed header.
  await paletteCommand('Dock Plane');
  await settleCamera();
  // The header actions resolve the current selection through the same registry.
  await click('[aria-label="Folder actions"]');
  await command('Input.insertText', { text: 'rn' });
  await key('Enter', 'Enter');
  await until(
    () => evaluate(valueOf('dialog input')),
    (value) => value === 'Models',
    'header menu uses selected folder',
  );
  await click('dialog [aria-label="Close"]');
  await paletteCommand('Reveal Space');
  await settleCamera();
}

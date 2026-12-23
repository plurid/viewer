/** The window sidebar: sections, shortcuts, its width, and the file finder. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { exists, requiredAttribute, textOf, valueOf } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { fileSelector, viewerJobs } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** Drags the Favorites section title onto the Locations section. */
function dragFavoritesSection() {
  const transfer = new DataTransfer();
  const titles = Array.from(document.querySelectorAll('.sidebar-section-title'));
  const source = titles.find((button) => button.textContent.includes('Favorites'))!;
  const target = titles.find((button) => button.textContent.includes('Locations'))!;
  source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }));
  target
    .closest('section')!
    .dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }));
}

export async function verifySidebar(smoke: Smoke): Promise<void> {
  const {
    fixture,
    command,
    evaluate,
    until,
    text,
    click,
    key,
    contextMenu,
    paletteCommand,
    settleCamera,
    snapshot,
  } = smoke;
  const sidebarJobs = await evaluate(pageCall(viewerJobs));
  const favorites = '.app-main > .location-sidebar .sidebar-group[aria-label="Favorites"]';
  await click(`${favorites} .sidebar-section-title`);
  assert.equal(await evaluate(exists(favorites + ' .location')), false);
  // Find the now-collapsed section by its title rather than its hidden contents.
  await evaluate(
    pageCall(() =>
      Array.from(document.querySelectorAll<HTMLElement>('.sidebar-section-title'))
        .find((button) => button.textContent.includes('Favorites'))!
        .click(),
    ),
  );
  await evaluate(pageCall(dragFavoritesSection));
  assert.deepEqual(
    await evaluate(
      pageCall(() =>
        Array.from(document.querySelectorAll('.sidebar-section-title'), (button) =>
          button.textContent.trim(),
        ),
      ),
    ),
    ['Favorites', 'Locations', 'Recent Folders'],
  );
  await evaluate(
    pageCall(
      (source: string, target: string) => {
        const transfer = new DataTransfer();
        const from = document.querySelector(source)!,
          to = document.querySelector(target)!;
        from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }));
        to.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }));
      },
      `.location[data-location-path=${JSON.stringify(path.join(fixture.files, 'Documents'))}]`,
      `.location[data-location-path=${JSON.stringify(path.join(fixture.files, 'Models'))}]`,
    ),
  );
  assert.deepEqual(
    await evaluate(
      pageCall(
        (selector: string) =>
          Array.from(document.querySelectorAll(selector), (button) => button.textContent.trim()),
        favorites + ' .location',
      ),
    ),
    ['Documents', 'Models'],
  );
  // A folder row offers a separate shortcut payload, so Favorites never moves a file.
  await evaluate(
    pageCall(
      (source: string, target: string) => {
        const transfer = new DataTransfer();
        document
          .querySelector(source)!
          .dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }));
        document
          .querySelector(target)!
          .dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }));
      },
      fileSelector(path.join(fixture.files, 'Images')),
      favorites,
    ),
  );
  await until(
    () =>
      evaluate(
        exists(
          `.location[data-location-path=${JSON.stringify(path.join(fixture.files, 'Images'))}]`,
        ),
      ),
    (value) => value,
    'folder shortcut drop',
  );
  await contextMenu(
    '.location[data-location-path=' + JSON.stringify(path.join(fixture.files, 'Documents')) + ']',
  );
  await command('Input.insertText', { text: 'Rename Shortcut' });
  await key('Enter', 'Enter');
  await until(
    () => evaluate(valueOf('dialog input')),
    (value) => value === 'Documents',
    'shortcut alias dialog',
  );
  await command('Input.insertText', { text: 'Project documents' });
  await click('dialog .primary');
  await until(text, (value) => value.includes('Project documents'), 'shortcut alias');
  assert.deepEqual(
    await evaluate(pageCall(viewerJobs)),
    sidebarJobs,
    'Sidebar changes must not start filesystem operations',
  );
  await click('[aria-label="Sidebar width"]');
  await key('ArrowRight', 'ArrowRight');
  assert.equal(await evaluate(requiredAttribute('.sidebar-resizer', 'aria-valuenow')), '220');
  await click('[aria-label="Hide window navigation"]');
  await until(
    () => evaluate(exists('.location-sidebar')),
    (value) => !value,
    'hidden sidebar',
  );
  await click('[aria-label="Show window navigation"]');
  await paletteCommand('Frame All Planes');
  await settleCamera();
  await snapshot('sidebar-native.png');
}

export async function verifyFileFinder(smoke: Smoke): Promise<void> {
  const { command, evaluate, until, key, choose, snapshot } = smoke;
  await key('f', 'KeyF', 4);
  await until(
    () =>
      evaluate(
        pageCall(() => document.activeElement?.getAttribute('aria-label') === 'Find file by name'),
      ),
    (value) => value,
    'contextual file finder',
  );
  await command('Input.insertText', { text: 'Project brief.pdf' });
  await choose('Search scope', 'subfolders');
  await until(
    () => evaluate(textOf('.command-result[aria-selected=true]')),
    (value) => value.includes('Project brief.pdf'),
    'subtree file search in palette',
  );
  await snapshot('file-finder-native.png');
  await key('Escape', 'Escape');
}

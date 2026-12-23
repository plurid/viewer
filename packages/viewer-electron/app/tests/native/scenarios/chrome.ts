/** What Settings shows and hides around the files list, its columns, and the rename actions. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { longFilename } from '@tests/native/fixtures/scenarios';
import {
  animationFrames,
  click as clickElement,
  countOf,
  exists,
  requiredAttribute,
} from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import type { SmokeWindow } from '@tests/native/smoke/engine';
import { centreOf, fileSelector } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** Starts counting commits of the production file table (tests/react-commits.ts reads the type). */
function watchFileTable() {
  const table = document.querySelector('.file-table')!;
  const key = Object.getOwnPropertyNames(table).find((key) => key.startsWith('__reactFiber$'));
  const fibers = table as unknown as Record<string, { return?: { type?: unknown } } | undefined>;
  const owner = key ? fibers[key]?.return : undefined;
  if (typeof owner?.type !== 'function') throw new Error('Production file-table owner unavailable');
  const page = window as unknown as SmokeWindow;
  page.__qaFileTableType = owner.type;
  page.__qaFileTableCommits = 0;
}

const fileTableCommits = () => (window as unknown as SmokeWindow).__qaFileTableCommits;

const nameColumnWidth = (folder: string) =>
  window.viewer
    .settingsGet()
    .then((value) => value.settings.folders[folder]?.list?.widths?.name ?? 0);

async function verifyViewMenuToggles(smoke: Smoke): Promise<void> {
  const { evaluate, click, key } = smoke;
  const view = '.plane-controls [aria-label="View mode"]';
  for (let index = 0; index < 2; index++) {
    await click(view);
    assert.equal(await evaluate(countOf('.context-menu')), 1);
    assert.equal(await evaluate(requiredAttribute(view, 'aria-expanded')), 'true');
    await click(view);
    assert.equal(await evaluate(countOf('.context-menu')), 0);
    assert.equal(await evaluate(requiredAttribute(view, 'aria-expanded')), 'false');
  }
  await click(view);
  await key('Escape', 'Escape');
  await click(view);
  await evaluate(pageCall(() => document.body.click()));
  await key('Escape', 'Escape');
}

async function verifyToolbarAndColumnSettings(smoke: Smoke): Promise<void> {
  const { evaluate, until, click, snapshot, settingsEvaluate, setting, tab } = smoke;
  await tab('Space');
  const controls = [
    'Navigation',
    'Back',
    'Forward',
    'View',
    'Folder search',
    'Frame',
    'Dock',
    'Pinned tools',
    'Actions',
    'Close',
  ];
  const preset = () =>
    settingsEvaluate(
      pageCall(
        () =>
          document.querySelector('[data-setting-path="ui.space.headerControls"] .choice-button')
            ?.textContent ?? '',
      ),
    );
  // a fresh profile's header is Essential: Layout and “What can I do here?” are in “…”
  assert.equal(await preset(), 'Essential');
  for (const control of controls) await setting(control);
  await until(
    () => evaluate(countOf('.plane-controls button')),
    (count) => count === 0,
    'all toolbar controls can be hidden independently',
  );
  assert.equal(await preset(), 'Custom');
  await settingsEvaluate(
    pageCall(() =>
      Array.from(document.querySelectorAll('.settings-page h2'))
        .find((heading) => heading.textContent === 'Plane toolbar')!
        .scrollIntoView({ block: 'start' }),
    ),
  );
  await snapshot('desktop-native-toolbar-settings.png');
  for (const control of controls) await setting(control);
  await until(preset, (value) => value === 'Essential', 'the Essential toolbar is back');
  await tab('Browsing');
  for (const column of ['Date Modified', 'Kind', 'Size']) await setting(column);
  await until(
    () => evaluate(countOf('.file-head [data-column]')),
    (count) => count === 1,
    'metadata columns can all be hidden while Name remains visible',
  );
  for (const column of ['Date Modified', 'Kind', 'Size', 'Date Created', 'Extension'])
    await setting(column);
  await until(
    () => evaluate(countOf('.file-head [data-column]')),
    (count) => count === 6,
    'optional created and extension columns appear',
  );
  for (const column of ['Date Created', 'Extension']) await setting(column);
  await click('dialog [aria-label="Close"]');
}

async function verifyColumnResize(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, pointer, click } = smoke;
  await evaluate(pageCall(watchFileTable));
  const widths = () =>
    evaluate(
      pageCall(() =>
        Array.from(
          document.querySelectorAll<HTMLElement>('.file-head [data-column]'),
          (cell) => cell.offsetWidth,
        ),
      ),
    );
  const before = await widths();
  const edge = await evaluate(pageCall(centreOf, '[aria-label="Resize Name column"]'));
  await pointer.grab(edge);
  // The first expansion can introduce a horizontal scrollbar and change the
  // virtual list's viewport height. Settle that required layout work before
  // measuring whether subsequent pointer moves trigger React renders.
  await pointer.dragTo({ x: edge.x + 25, y: edge.y });
  await evaluate(animationFrames(2));
  await until(
    async () => {
      const before = await evaluate(pageCall(fileTableCommits));
      await delay(100);
      return (await evaluate(pageCall(fileTableCommits))) === before;
    },
    Boolean,
    'renderer settled before measuring column resize',
  );
  const resizeViewportHeight = await evaluate(
    pageCall(() => document.querySelector('.file-scroll')!.clientHeight),
  );
  const commits = await evaluate(pageCall(fileTableCommits));
  for (let index = 2; index <= 5; index++) {
    await pointer.dragTo({ x: edge.x + index * 25, y: edge.y });
    // Separate rendered frames prevent batching from concealing a per-move
    // state update. These moves retain the same vertical viewport.
    await evaluate(animationFrames(1));
  }
  assert.equal(
    await evaluate(pageCall(() => document.querySelector('.file-scroll')!.clientHeight)),
    resizeViewportHeight,
    'The measured resize moves retain the virtual list viewport height',
  );
  assert.equal(
    await evaluate(pageCall(fileTableCommits)),
    commits,
    'Resizing should not rerender the file list on every pointer movement',
  );
  await pointer.drop({ x: edge.x + 125, y: edge.y });
  const after = await widths();
  assert.ok(after[0] > before[0] + 50, `Name column grew from ${before[0]} to ${after[0]}`);
  assert.deepEqual(after.slice(1), before.slice(1));
  await until(
    () => evaluate(pageCall(nameColumnWidth, fixture.files)),
    (value) => value === after[0],
    'resized width persisted to settings',
  );
  await until(
    () => evaluate(pageCall(fileTableCommits)),
    (value) => value > commits,
    'the scoped React probe observes the actual width commit on release',
  );
  await evaluate(
    pageCall(() => {
      (window as unknown as SmokeWindow).__qaFileTableType = undefined;
    }),
  );
  await click('[aria-label="Resize Name column"]', 2);
  await until(
    () => evaluate(pageCall(nameColumnWidth, fixture.files)),
    (value) => value === 0,
    'double-click restores flexible Name width',
  );
}

async function verifyWrappedNames(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, click, snapshot, setting, tab } = smoke;
  await tab('Browsing');
  await setting('Wrap long filenames');
  await click('dialog [aria-label="Close"]');
  await evaluate(
    pageCall(
      (row: string) => document.querySelector(row)!.scrollIntoView({ block: 'nearest' }),
      fileSelector(path.join(fixture.files, longFilename)),
    ),
  );
  const fullName = await evaluate(
    pageCall(
      (row: string) => {
        const text = document.querySelector(row)!.querySelector<HTMLElement>('.filename')!;
        return {
          text: text.textContent,
          title: text.title,
          wraps: text.offsetHeight > parseFloat(getComputedStyle(text).lineHeight) * 1.5,
        };
      },
      fileSelector(path.join(fixture.files, longFilename)),
    ),
  );
  assert.equal(fullName.text, longFilename, 'A wrapped name shows every character');
  assert.equal(fullName.title, '', 'A name shown whole needs no tooltip');
  assert.equal(fullName.wraps, true);
  await snapshot('desktop-native-list-wrap.png');
  await tab('Browsing');
  await setting('Wrap long filenames');
  await click('dialog [aria-label="Close"]');
  await until(
    () =>
      evaluate(
        pageCall(
          (row: string) => document.querySelector(row)!.parentElement!.offsetHeight,
          fileSelector(path.join(fixture.files, longFilename)),
        ),
      ),
    (height) => height === 36,
    'disabling wrapping restores the normal virtual row height',
    3000,
  );
}

async function verifyRenameActions(smoke: Smoke, unchanged: string[]): Promise<void> {
  const { fixture, evaluate, until, text, click, key, choose, choiceValues, snapshot, inventory } =
    smoke;
  await click(fileSelector(path.join(fixture.files, 'README.md')));
  await key('Enter', 'Enter');
  await until(
    () => evaluate(exists('[aria-label="Rename actions"]')),
    Boolean,
    'rename action picker',
  );
  assert.deepEqual(await choiceValues('Rename actions'), ['recipe.rename', 'recipe.batch-rename']);
  await snapshot('desktop-native-rename-actions.png');
  await click('dialog [aria-label="Close"]');
  await click(fileSelector(path.join(fixture.files, 'Documents')), 2);
  const book = path.join(fixture.files, 'Documents', 'Book.epub');
  await until(text, (value) => value.includes('Book.epub'), 'book listing for rename');
  await click(fileSelector(book));
  await key('Enter', 'Enter');
  await until(
    () => evaluate(exists('[aria-label="Rename actions"]')),
    Boolean,
    'book rename action picker',
  );
  // Exercise selection changing independently after the modal captured its target.
  await evaluate(
    clickElement(fileSelector(path.join(fixture.files, 'Documents', 'Project notes.md'))),
  );
  await choose('Rename actions', 'recipe.book-name');
  await until(
    () => evaluate(exists('.action-config')),
    Boolean,
    'rename modal transfers to action setup',
  );
  assert.equal(await evaluate(countOf('dialog[open]')), 1);
  await click('.action-config .primary');
  const plans = await until(
    () => evaluate(pageCall(() => window.viewer.actionList())),
    (plans) => plans.some((plan) => plan.recipeID === 'book-name' && plan.status === 'review'),
    'rename action produces a review proposal',
  );
  const plan = plans.find((plan) => plan.recipeID === 'book-name' && plan.status === 'review')!;
  assert.deepEqual(plan.context.sources, [book]);
  assert.equal(
    path.basename(plan.rows[0].destination),
    '2000, J. E. Rehder, Fire in antiquity, Fixture Press.epub',
  );
  assert.deepEqual(
    await inventory(),
    unchanged,
    'Choosing a rename action must not apply any file change',
  );
  await click('dialog [aria-label="Close"]');
}

export async function verifyConfiguredChrome(smoke: Smoke): Promise<void> {
  const { inventory } = smoke;
  const unchanged = await inventory();
  await verifyViewMenuToggles(smoke);
  await verifyToolbarAndColumnSettings(smoke);
  await verifyColumnResize(smoke);
  await verifyWrappedNames(smoke);
  await verifyRenameActions(smoke, unchanged);
  console.log(
    'Configured chrome: toolbar toggles, view-menu toggle, column visibility/resize/wrapping, captured-target rename action review.',
  );
}

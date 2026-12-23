/** Editing text, and the title bar, backdrop and grid around it. Save As uses the native save panel,
 * which this harness does not drive. */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { exists, textOf } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { blurActive, fileSelector, viewerJobs } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** The text toolbar holding the language choice: its items' labels and heights, its edge. */
function languageToolbar() {
  const bar = [...document.querySelectorAll('.text-editing-toolbar')].find((item) =>
    item.querySelector('[aria-label="Language"]'),
  );
  const items = [...(bar ? bar.children : [])];
  const choice = bar?.querySelector('[aria-label="Language"]');
  return {
    order: items.map((item) => item.getAttribute('aria-label') || item.textContent.trim()),
    heights: items.map((item) => Math.round(item.getBoundingClientRect().height)),
    edge: choice ? getComputedStyle(choice).borderTopColor : '',
  };
}

const spaceStyle = (property: 'backgroundColor' | 'backgroundImage') =>
  getComputedStyle(document.querySelector('[data-plurid-entity="PluridSpace"]')!)[property];

/** A file edited where it is previewed and saved with ⌘S, the version it replaced in the Trash and
 * back with Undo. */
async function verifySaveAndUndo(smoke: Smoke): Promise<void> {
  const { fixture, removalBlocked, command, evaluate, until, text, click, key, savedState } = smoke;
  const note = path.join(fixture.files, 'Edited note.md');
  await writeFile(note, '# Before\n');
  await until(text, (value) => value.includes('Edited note.md'), 'listed note');
  await click(fileSelector(note), 2);
  await until(
    savedState,
    (state) =>
      state.workspaces[0]!.panes.some((pane) => pane.type === 'preview' && pane.path === note),
    'note preview plane',
  );
  // the header's pencil stands in for the preview's own Edit
  const edit = 'button[data-header-commands~="edit-file"]:not([data-pinned-twin])';
  await until(() => evaluate(exists(edit)), Boolean, 'Edit offered');
  await click(edit);
  await until(
    () =>
      evaluate(pageCall(() => document.activeElement?.classList.contains('cm-content') === true)),
    Boolean,
    'focused editor',
  );
  await command('Input.insertText', { text: 'After ' });
  await key('s', 'KeyS', 4);
  if (removalBlocked) {
    const refused = await until(
      () => evaluate(pageCall(viewerJobs)),
      (jobs) => jobs.some((job) => job.kind === 'rewrite' && job.status === 'failed'),
      'refused save',
    ).then((jobs) => jobs.findLast((job) => job.kind === 'rewrite')!);
    assert.match(refused.errors[0]?.message ?? '', /^Automated native tests cannot move /);
    assert.equal(await readFile(note, 'utf8'), '# Before\n', 'A refused save keeps the file');
  } else {
    await until(
      () => readFile(note, 'utf8'),
      (value) => value === 'After # Before\n',
      'saved note',
    );
    const jobs = await evaluate(pageCall(viewerJobs));
    const save = jobs.findLast((job) => job.kind === 'rewrite');
    assert.equal(save?.status, 'completed', JSON.stringify(save?.errors));
    assert.equal(save?.undoable, true);
    await evaluate(pageCall((id: string) => window.viewer.undo(id), save!.id));
    await until(
      () => readFile(note, 'utf8'),
      (value) => value === '# Before\n',
      'Undo put back the version the save replaced',
    );
  }
}

/** A scratch plane's text, kept in the profile as it is typed, and Viewer's find over it. */
async function verifyScratchPlane(smoke: Smoke): Promise<void> {
  const { command, evaluate, until, key, snapshot, savedState } = smoke;
  await key('t', 'KeyT', 4);
  await until(
    savedState,
    (state) => state.workspaces[0]!.panes.some((pane) => pane.type === 'scratch'),
    'scratch plane',
  );
  await until(
    () =>
      evaluate(
        pageCall(
          () =>
            !!document.activeElement?.closest('[data-scratch-plane]') &&
            document.activeElement!.classList.contains('cm-content'),
        ),
      ),
    Boolean,
    'focused scratch editor',
  );
  await command('Input.insertText', { text: 'scratch text' });
  await until(
    () => evaluate(pageCall(() => window.viewer.bufferList())),
    (list) => list.buffers.some((buffer) => buffer.kind === 'scratch' && buffer.bytes === 12),
    'scratch text kept in the profile',
  );
  // Find in text: Viewer's own find over the text, never CodeMirror's panel
  await key('f', 'KeyF', 4);
  await until(
    () =>
      evaluate(
        pageCall(
          () =>
            !!document.querySelector('[data-scratch-plane] .editor-find') &&
            document.activeElement?.getAttribute('aria-label') === 'Find',
        ),
      ),
    Boolean,
    "Viewer's find over the scratch text",
  );
  assert.equal(await evaluate(exists('.cm-search')), false);
  await command('Input.insertText', { text: 'text' });
  await until(
    () => evaluate(textOf('[data-scratch-plane] .editor-find-count')),
    (count) => count === '1 / 1',
    'find counts the match',
  );
  await snapshot('text-find.png');
  await key('Escape', 'Escape');
  await until(
    () => evaluate(pageCall(() => !document.querySelector('.editor-find'))),
    Boolean,
    'find closed',
  );
  // Save before the language choice, so the choice keeps its place; one height, filled to the edge
  const header = await evaluate(pageCall(languageToolbar));
  assert.deepEqual(header.order, ['Save…', 'Language']);
  assert.equal(new Set(header.heights).size, 1, JSON.stringify(header.heights));
  assert.equal(header.edge, 'rgba(0, 0, 0, 0)');
}

async function verifySpaceLook(smoke: Smoke): Promise<void> {
  const { evaluate, until, click, key, paletteCommand, snapshot, patchInSettings } = smoke;
  // plurid's controls solid, and a see-through space only between planes
  assert.equal(
    await evaluate(
      pageCall(() =>
        getComputedStyle(document.querySelector('.workspace-surface [data-plurid-application]')!)
          .getPropertyValue('--plurid-opacity-persistent')
          .trim(),
      ),
    ),
    '1',
  );
  await patchInSettings({ path: 'ui.space.backdrop', value: 'blur' });
  await until(
    () => evaluate(pageCall(() => document.documentElement.dataset.backdrop ?? '')),
    (backdrop) => backdrop === 'blur',
    'blurred backdrop applied',
  );
  const backdrop = await evaluate(
    pageCall(() => ({
      space: getComputedStyle(document.querySelector('[data-plurid-entity="PluridSpace"]')!)
        .backgroundColor,
      titlebar: getComputedStyle(document.querySelector('.app-titlebar')!).backgroundColor,
    })),
  );
  assert.match(backdrop.space, /\/ 0\.6\)|, 0\.6\)/, backdrop.space);
  assert.match(backdrop.titlebar, /^rgb\(/, backdrop.titlebar);
  await patchInSettings({ path: 'ui.space.backdrop', value: 'opaque' });
  // ⌥⌘T hides the title bar and shows it again; the grid; a workspace's own colour
  const titlebarState = () =>
    evaluate(
      pageCall(() => document.querySelector<HTMLElement>('.app-shell')?.dataset.titlebar ?? ''),
    );
  // the native menu takes ⌥⌘T anywhere; these keys reach the page itself, which leaves an
  // editor's keys to the editor
  await evaluate(pageCall(blurActive));
  await key('t', 'KeyT', 5);
  await until(titlebarState, (state) => state === 'hidden', 'title bar hidden by ⌥⌘T');
  await delay(300);
  assert.ok(
    (await evaluate(
      pageCall(() => document.querySelector('.app-titlebar')!.getBoundingClientRect().bottom),
    )) <= 1,
  );
  await key('t', 'KeyT', 5);
  await until(titlebarState, (state) => state === 'shown', 'title bar shown by ⌥⌘T');
  await paletteCommand('Workspace Look…');
  await until(
    () => evaluate(exists('dialog [aria-label="Ocean"]')),
    Boolean,
    'workspace background dialog',
  );
  await click('dialog [aria-label="Ocean"]');
  await until(
    () => evaluate(pageCall(spaceStyle, 'backgroundColor')),
    (color) => color === 'rgb(15, 38, 51)',
    "the workspace's colour on its space",
  );
  await snapshot('workspace-background.png');
  await click('dialog footer .primary');
  await paletteCommand('Hide Background Grid');
  await until(
    () => evaluate(pageCall(spaceStyle, 'backgroundImage')),
    (image) => !image.includes('gradient'),
    'grid hidden',
  );
  await paletteCommand('Show Background Grid');
  // every setting is a command: plurid's minimap goes and comes back; always, not only from the
  // third plane as on a first run
  const minimap = () => evaluate(exists('[data-plurid-minimap]'));
  await paletteCommand('Turn Off: Minimap only with 3 or more planes');
  await until(minimap, Boolean, 'the minimap shown always');
  await paletteCommand('Hide Minimap');
  await until(minimap, (shown) => !shown, 'minimap hidden by its command');
  await paletteCommand('Show Minimap');
  await until(minimap, Boolean, 'minimap shown by its command');
  await until(
    () => evaluate(pageCall(spaceStyle, 'backgroundImage')),
    (image) => image.includes('gradient'),
    'grid shown',
  );
}

export async function verifyTextEditing(smoke: Smoke): Promise<void> {
  const { removalBlocked } = smoke;
  await verifySaveAndUndo(smoke);
  await verifyScratchPlane(smoke);
  await verifySpaceLook(smoke);
  console.log(
    'Text editing: ' +
      (removalBlocked ? 'save refused in automated runs' : 'saved, undone') +
      ", scratch text kept, Viewer's find, and the header's Save; a see-through space between solid controls; the title bar hidden and shown, the grid, and a workspace's colour.",
  );
}

/** Columns view: arrows through folders, a plane culled and back, copy, paste and folder drops. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { clipboardBlocked, clipboardStep } from '@tests/native/runtime/clipboard';
import { countOf, exists, focus, requiredAttribute, textOf } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { frameFirstPlane } from '@tests/native/smoke/engine';
import { centreOf, fileSelector } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

const selectedFilePath = () =>
  document.querySelector('.file-row.is-selected')?.getAttribute('data-file-path') || '';

/** The drag payload a row's production dragstart handler writes. */
function dragPayload(row: string) {
  const data = new DataTransfer();
  document
    .querySelector(row)!
    .dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }));
  return data.getData('application/x-viewer-files');
}

async function verifyColumnTraversal(smoke: Smoke): Promise<void> {
  const {
    fixture,
    evaluate,
    until,
    text,
    click,
    key,
    paletteCommand,
    settleCamera,
    panPlanesAway,
  } = smoke;
  await paletteCommand('Columns View');
  await click(fileSelector(path.join(fixture.files, 'Data')));
  await key('ArrowDown', 'ArrowDown');
  const selected = await evaluate(pageCall(selectedFilePath));
  assert.equal(path.basename(selected), 'Documents');
  await until(
    () => evaluate(textOf('.is-active-column + .file-column .column-title')),
    (title) => title === 'Documents',
    'arrow selection reveals the selected folder column',
    3000,
  );
  await key('ArrowRight', 'ArrowRight');
  await until(
    () => evaluate(pageCall(selectedFilePath)),
    (value) => path.dirname(value) === path.join(fixture.files, 'Documents'),
    'Right selects inside the folder',
  );
  await panPlanesAway('.folder-explorer');
  await until(
    () => evaluate(pageCall(() => !document.querySelector('.folder-explorer'))),
    Boolean,
    'offscreen column explorer detaches',
    5000,
  );
  await evaluate(pageCall(frameFirstPlane));
  await settleCamera();
  await until(text, (value) => value.includes('Project brief.pdf'), 'column branch reattaches');
  await evaluate(focus('.folder-explorer'));
  await key('ArrowDown', 'ArrowDown');
  assert.equal(
    path.dirname((await evaluate(requiredAttribute('.file-row.is-selected', 'data-file-path')))!),
    path.join(fixture.files, 'Documents'),
    'the child column keeps keyboard ownership after Plurid detachment',
  );
  await key('ArrowLeft', 'ArrowLeft');
  assert.equal(
    await evaluate(requiredAttribute('.file-row.is-selected', 'data-file-path')),
    path.join(fixture.files, 'Documents'),
  );
}

/** Command-C and Command-V: leaves the generated folder `source` on the Mac's clipboard. */
async function copyFolderThroughClipboard(
  smoke: Smoke,
  source: string,
  target: string,
): Promise<void> {
  const { evaluate, until, click, key } = smoke;
  await key('c', 'KeyC', 4);
  await until(
    () => evaluate(pageCall(() => window.viewer.clipboardRead())),
    (value) => value?.paths[0] === source,
    'Command-C captures the selected folder',
  );
  await click(fileSelector(target));
  await until(
    () => evaluate(exists(`.file-column[data-folder-path="${target}"]`)),
    Boolean,
    'Target is shown as the paste destination column',
  );
  await key('v', 'KeyV', 4);
  await until(
    async () => {
      try {
        return await readFile(path.join(target, 'Source', 'Note.txt'), 'utf8');
      } catch {
        return '';
      }
    },
    (value) => value === 'Generated clipboard and drag fixture.',
    'Command-V copies the folder into the shown target column',
  );
}

async function verifyFolderTransfers(smoke: Smoke): Promise<void> {
  const { fixture, command, evaluate, until, text, click, paletteCommand, snapshot } = smoke;
  await click(fileSelector(path.join(fixture.files, 'Transfers')), 2);
  await until(
    text,
    (value) => value.includes('Source') && value.includes('Target'),
    'transfer fixtures',
  );
  // Presentation belongs to the folder, so this new fixture starts with the
  // default List view rather than inheriting its parent's Columns override.
  await paletteCommand('Columns View');
  const source = path.join(fixture.files, 'Transfers', 'Source');
  const target = path.join(fixture.files, 'Transfers', 'Target');
  const peer = path.join(fixture.files, 'Transfers', 'Peer');
  await click(fileSelector(source));
  await until(
    () => evaluate(exists(`.file-column[data-folder-path="${source}"]`)),
    Boolean,
    'Source is shown as a browsing column before copying',
  );
  await clipboardStep('copying a folder with Command-C and Command-V', () =>
    copyFolderThroughClipboard(smoke, source, target),
  );
  await click(fileSelector(source));
  await until(text, (value) => value.includes('Note.txt'), 'source column contents');
  // Use the production dragstart payload, then deliver trusted Chromium drop events.
  const payload = await evaluate(pageCall(dragPayload, fileSelector(source)));
  assert.deepEqual(JSON.parse(payload), [source]);
  const point = await evaluate(pageCall(centreOf, fileSelector(peer)));
  const data = {
    items: [{ mimeType: 'application/x-viewer-files', data: payload }],
    dragOperationsMask: 17,
  };
  for (const type of ['dragEnter', 'dragOver', 'drop'])
    await command('Input.dispatchDragEvent', { type, ...point, data });
  await until(
    async () => {
      try {
        return await readFile(path.join(peer, 'Source', 'Note.txt'), 'utf8');
      } catch {
        return '';
      }
    },
    (value) => value === 'Generated clipboard and drag fixture.',
    'folder drop moves into the folder under the pointer',
  );
  await until(
    () =>
      evaluate(
        pageCall(() =>
          Array.from(
            document.querySelectorAll<HTMLElement>('.file-column'),
            (column) => column.dataset.folderPath!,
          ),
        ),
      ),
    (paths) => !paths.includes(source),
    'removal closes the obsolete column branch',
  );
  await until(
    () => evaluate(countOf('.file-row.is-selected')),
    (count) => count === 0,
    'the moved folder leaves the selection',
    3000,
  );
  assert.equal((await text()).includes("Can't open this folder"), false);
  if (!clipboardBlocked())
    assert.equal(
      await readFile(path.join(target, 'Source', 'Note.txt'), 'utf8'),
      'Generated clipboard and drag fixture.',
      'The pasted copy stays when the folder it came from moves',
    );
  await snapshot('desktop-native-column-workflows.png');
}

export async function verifyColumnWorkflows(smoke: Smoke): Promise<void> {
  await verifyColumnTraversal(smoke);
  await verifyFolderTransfers(smoke);
  console.log(
    `Column workflows: arrow reveal/traversal, folder ${clipboardBlocked() ? '' : 'copy/paste, folder '}drop, removed branch cleanup.`,
  );
}

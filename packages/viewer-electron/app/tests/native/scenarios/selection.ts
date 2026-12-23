/** Range selection, blank space, measured folders and Open With in the files list. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { formatBytes } from '@/domain/files/entries';
import { animationFrames, countOf, exists, requiredText } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import type { SmokeWindow } from '@tests/native/smoke/engine';
import { cameraJSON, collectFolderSizes, folderSizes } from '@tests/native/smoke/engine';
import {
  activeLabel,
  filePaths,
  fileSelector,
  focusOutline,
} from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

function stopFolderSizes() {
  const page = window as unknown as Partial<SmokeWindow>;
  page.__qaSizeOff!();
  delete page.__qaSizeOff;
  delete page.__qaSizes;
}

/** A point in the empty space below the folder rows. */
function blankFileSpace() {
  const rect = document.querySelector('.folder-explorer .file-scroll')!.getBoundingClientRect();
  return { x: rect.x + rect.width / 2, y: rect.bottom - 12 };
}

export async function verifySelectionReliability(smoke: Smoke): Promise<void> {
  const {
    fixture,
    command,
    evaluate,
    until,
    text,
    pointer,
    click,
    key,
    contextMenu,
    paletteCommand,
    settleCamera,
    snapshot,
  } = smoke;

  const rows = await evaluate(pageCall(filePaths, '.folder-explorer [data-file-path]'));
  assert.ok(rows.length > 4);
  await click(fileSelector(rows[3]));
  await settleCamera();
  const camera = await evaluate(pageCall(cameraJSON));
  await key('ArrowUp', 'ArrowUp', 8);
  await key('ArrowUp', 'ArrowUp', 8);
  await evaluate(animationFrames(2));
  assert.deepEqual(
    await evaluate(pageCall(filePaths, '.folder-explorer [data-file-path][aria-selected=true]')),
    rows.slice(1, 4),
    'Repeated Shift+Up must extend from the moving cursor, not the end of the selected range',
  );
  assert.equal(
    await evaluate(pageCall(cameraJSON)),
    camera,
    'File selection must not rotate the spatial camera',
  );
  await key('ArrowDown', 'ArrowDown', 8);
  assert.equal(
    await evaluate(countOf('.folder-explorer [aria-selected=true]')),
    2,
    'Reversing direction shrinks the range',
  );
  const blank = await evaluate(pageCall(blankFileSpace));
  await pointer.click(blank);
  assert.equal(
    await evaluate(countOf('.folder-explorer [aria-selected=true]')),
    0,
    'Clicking empty file space clears the selection',
  );
  await click(fileSelector(path.join(fixture.files, 'Models')));
  assert.equal(
    await evaluate(
      pageCall(() => document.querySelector('.folder-status')!.textContent.includes('0 B')),
    ),
    false,
    'Unmeasured folders must never be reported as zero bytes',
  );
  await evaluate(pageCall(collectFolderSizes));
  await paletteCommand('Calculate Size');
  const measured = await until(
    () => evaluate(pageCall(folderSizes)),
    (tasks) => tasks.some((task) => task.status === 'completed'),
    'background folder measurement',
  ).then((tasks) => tasks.find((task) => task.status === 'completed')!);
  assert.ok(measured.bytes > 0 && measured.files > 0 && measured.folders === 1);
  await until(
    () => evaluate(requiredText('.selection-size')),
    (value) => value.includes(formatBytes(measured.bytes)),
    'measured folder footer',
  );
  await paletteCommand('Get Info…');
  assert.ok(
    (await text()).includes(formatBytes(measured.bytes)),
    'File information reuses the measured folder total',
  );
  await snapshot('desktop-native-folder-size.png');
  await click('dialog [aria-label="Close"]');
  await evaluate(pageCall(stopFolderSizes));
  await contextMenu(fileSelector(path.join(fixture.files, 'README.md')));
  await command('Input.insertText', { text: 'ow' });
  await key('Enter', 'Enter');
  await until(() => evaluate(exists('.open-with-dialog')), Boolean, 'contextual Open With');
  await until(
    () => evaluate(countOf('.application-option')),
    (value) => value > 0,
    'native compatible applications',
  );
  assert.equal(await evaluate(pageCall(activeLabel)), 'Search applications');
  assert.equal(await evaluate(pageCall(focusOutline)), 'none');
  await command('Input.insertText', { text: 'no such application xyz' });
  await until(
    () => evaluate(countOf('.application-option')),
    (value) => value === 0,
    'filtered application list',
  );
  assert.equal(
    await evaluate(
      pageCall(
        () =>
          document.querySelector<HTMLButtonElement>('.open-with-dialog [type=submit]')!.disabled,
      ),
    ),
    true,
  );
  await snapshot('desktop-native-open-with-empty.png');
  await key('a', 'KeyA', 4, ['selectAll']);
  await key('Backspace', 'Backspace');
  await until(
    () => evaluate(countOf('.application-option')),
    (value) => value > 0,
    'restored compatible applications',
  );
  await snapshot('desktop-native-open-with.png');
  await key('Escape', 'Escape');
  await click(fileSelector(path.join(fixture.files, 'Models')));
  // A blank-space menu owns no files, even while a file remains highlighted.
  await pointer.click(blank, { button: 'right' });
  await until(() => evaluate(exists('.context-menu')), Boolean, 'background contextual actions');
  assert.equal(
    await evaluate(
      pageCall(() =>
        Array.from(document.querySelectorAll('.context-menu .command-result')).some((row) =>
          row.textContent.includes('Rename'),
        ),
      ),
    ),
    false,
  );
  await key('Escape', 'Escape');
  await key('Escape', 'Escape');
  console.log(
    'Reliability: range reversal, camera ownership, deselection, target-free background menus, measured folder sizes and native compatible-app search.',
  );
}

/** The file query language, in the folder filter and on the command line, and a pair of folders. */
import assert from 'node:assert/strict';
import { countOf, exists, textOf } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import {
  blurActive,
  commandLineClosed,
  commandLineFocused,
} from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** The folder filter reads terms, OR and -, and keeps the last query that read while
 * one is half typed; `:filter` and `:find` take a query. */
export async function verifyFileQueries(smoke: Smoke): Promise<void> {
  const { command, evaluate, until, click, key, paletteCommand, snapshot, savedState } = smoke;

  const shown = () =>
    evaluate(
      pageCall(() =>
        Array.from(document.querySelectorAll('[data-file-path]'), (row) =>
          row.getAttribute('data-file-path')!.split('/').pop()!,
        ).sort(),
      ),
    );
  const filter = async (text: string) => {
    await evaluate(
      pageCall(() => {
        const input = document.querySelector<HTMLInputElement>('[aria-label="Find files"]')!;
        input.focus();
        input.select();
      }),
    );
    await command('Input.insertText', { text });
  };
  await click('[aria-label="Search this folder"]');
  await until(() => evaluate(exists('[aria-label="Find files"]')), Boolean, 'the folder filter');
  await filter('ext:md');
  await until(shown, (names) => names.join() === 'README.md', 'ext:md');
  await filter('kind:folder');
  await until(shown, (names) => names.length === 7 && !names.includes('README.md'), 'kind:folder');
  await filter('ext:tar OR ext:zip');
  await until(
    shown,
    (names) => names.join() === 'Reference files.tar,Reference files.zip',
    'ext:tar OR ext:zip',
  );
  // half typed: said under the filter, the last query that read still filtering
  await filter('ext:tar OR ext:zip size>');
  await until(
    () => evaluate(textOf('.search-problem')),
    (text) => text.includes('size>10mb'),
    'the problem said under the filter',
  );
  assert.deepEqual(await shown(), ['Reference files.tar', 'Reference files.zip']);
  await snapshot('filter-problem.png');
  await key('Escape', 'Escape');
  // the command line: :filter -kind:folder, then :find ext:md as a results plane
  const line = async (text: string) => {
    await evaluate(pageCall(blurActive));
    await key('b', 'KeyB', 2);
    await key(':', 'Semicolon', 8);
    await until(() => evaluate(pageCall(commandLineFocused)), Boolean, 'the command line');
    await command('Input.insertText', { text });
    await key('Enter', 'Enter');
    await until(() => evaluate(pageCall(commandLineClosed)), Boolean, `ran :${text}`);
  };
  await line('filter -kind:folder');
  await until(
    shown,
    (names) => names.length === 4 && names.every((name) => name.includes('.')),
    ':filter -kind:folder',
  );
  await snapshot('filter-line.png');
  await line('filter');
  await until(shown, (names) => names.length === 11, ':filter cleared');
  // a commander's pair: side by side, the other plane in Documents, ⌃⌘C copies there, < swaps
  await paletteCommand('View Side by Side');
  await until(
    () => evaluate(countOf('.plane-pair')),
    (count) => count === 2,
    'the two planes paired',
  );
  // a line runs once the palette has gone: each waits for what it did
  const titles = () =>
    evaluate(
      pageCall(() =>
        Array.from(document.querySelectorAll('.plane-title'), (title) => title.textContent),
      ),
    );
  const notice = () => evaluate(textOf('.notice'));
  const activePane = () => savedState().then((state) => state.workspaces[0]!.activePane);
  const first = await activePane();
  await line('focus-pair');
  const second = await until(activePane, (id) => id !== first, ':focus-pair to the other plane');
  await line('cd Documents');
  await until(titles, (names) => names.includes('Documents'), ':cd Documents in the other plane');
  await line('focus-pair');
  await until(activePane, (id) => id !== second, ':focus-pair back');
  await line('select README.md');
  await until(notice, (text) => text.includes('1 selected'), ':select README.md');
  await key('c', 'KeyC', 6);
  await until(
    () => evaluate(exists('[data-file-path$="/Documents/README.md"]')),
    Boolean,
    '⌃⌘C copied README.md to the other folder',
  );
  await snapshot('pair.png');
  const before = await titles();
  await key('b', 'KeyB', 2);
  await key('<', 'Comma', 8);
  await until(
    titles,
    (after) => after.join() === [...before].reverse().join(),
    'prefix < swapped the pair’s folders',
  );
  const planes = () => evaluate(countOf('[data-viewer-pane]'));
  const planeCount = await planes();
  await line('find ext:md');
  await until(planes, (count) => count === planeCount + 1, ':find opened a results plane');
  console.log(
    'File queries: ext:, kind:, OR, a half-typed term, :filter, a pair copying and swapping, :find.',
  );
}

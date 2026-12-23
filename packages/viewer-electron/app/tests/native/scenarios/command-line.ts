/** The command line and what a line can do. */
import assert from 'node:assert/strict';
import { tileTree } from '@/domain/workspaces/tiling';
import { countOf, exists, focus, textOf } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import {
  blurActive,
  commandLineClosed,
  commandLineFocused,
  searchingCommands,
} from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

function selectCommandLine() {
  document.querySelector<HTMLInputElement>('input[aria-label="Command line"]')!.select();
}

/** Prefix : opens it; lines split, set, repeat, report errors and close every plane,
 * unsaved text and all, with `:qa!`. */
export async function verifyCommandLine(smoke: Smoke): Promise<void> {
  const { command, evaluate, until, click, key, snapshot, savedState, settingsEvaluate, tab } =
    smoke;
  const blur = () => evaluate(pageCall(blurActive));
  const open = async () => {
    await blur();
    await key('b', 'KeyB', 2);
    await key(':', 'Semicolon', 8);
    await until(
      () => evaluate(pageCall(commandLineFocused)),
      (present) => present,
      'the command line after prefix :',
    );
  };
  const closed = () =>
    until(
      () => evaluate(pageCall(commandLineClosed)),
      (gone) => gone,
      'the command line closed',
    );
  const line = async (text: string) => {
    await open();
    await command('Input.insertText', { text });
    await key('Enter', 'Enter');
    await closed();
  };
  // what it can say, and completion
  await open();
  await command('Input.insertText', { text: 'help' });
  await until(
    () => evaluate(countOf('.command-palette .command-result')),
    (count) => count > 20,
    'help lists the verbs',
  );
  await snapshot('line-help.png');
  await evaluate(pageCall(selectCommandLine));
  await command('Input.insertText', { text: 'tab' });
  await key('Tab', 'Tab');
  await until(
    () =>
      evaluate(
        pageCall(
          () =>
            document.querySelector('input[aria-label="Command line"]')?.getAttribute('value') ?? '',
        ),
      ),
    (value) => value.startsWith('tab'),
    'Tab completed',
  );
  await snapshot('line-completions.png');
  // > asks in words: without a model (or its permission), the way to one is offered
  await key('Escape', 'Escape');
  await key('Escape', 'Escape');
  await closed();
  await click('[aria-label="Commands (⌘K)"]');
  await until(() => evaluate(pageCall(searchingCommands)), Boolean, 'the palette');
  await command('Input.insertText', { text: '>sort by year' });
  await until(
    () => evaluate(textOf('.prompt-finder .command-result')),
    (text) => /Add a Model|receive file names/.test(text),
    'the > mode offering a model',
  );
  await snapshot('prompt-mode.png');
  await key('Escape', 'Escape');
  await key('Escape', 'Escape');
  await open();
  await command('Input.insertText', { text: 'help' });
  // a line that does not parse points at its column and runs nothing
  await evaluate(pageCall(selectCommandLine));
  await command('Input.insertText', { text: 'vs | nosuch' });
  await key('Enter', 'Enter');
  await until(
    () => evaluate(textOf('.line-error')),
    (text) => text.includes('Not a command: nosuch'),
    'the error under the line',
  );
  await snapshot('line-error.png');
  await key('Escape', 'Escape');
  await key('Escape', 'Escape');
  await closed();
  assert.equal((await savedState()).workspaces[0]!.tiling, undefined);
  // :vs splits right; :2 tile-main-grow grows the main tile twice
  await line('vs');
  await until(
    async () => (await savedState()).workspaces[0]!.tiling?.panes.length ?? 0,
    (count) => count === 2,
    ':vs tiled two planes',
  );
  await line('2 tile-main-grow');
  await until(
    async () => (await savedState()).workspaces[0]!.tiling?.main ?? 0,
    // two equal tiles: the main one starts at half
    (main) => Math.abs(main - (0.5 + 2 / 12)) < 0.001,
    ':2 tile-main-grow grew the main tile twice',
  );
  // :set nominimap | set minimap, by name; a first run's minimap waits for a third plane
  const minimap = () => evaluate(exists('[data-plurid-minimap]'));
  await line('set nominimapauto');
  await until(minimap, (shown) => shown, ':set nominimapauto');
  await line('set nominimap');
  await until(minimap, (shown) => !shown, ':set nominimap');
  await line('set minimap');
  await until(minimap, (shown) => shown, ':set minimap');
  // keys that speak lines: a key without the prefix bound for the session
  await line('bind -n M-m set minimap!');
  // a line runs once the palette has gone: the binding arrives a moment later
  await until(
    () =>
      evaluate(
        pageCall(() => window.viewer.sessionKeys().then((session) => session.bindings.length)),
      ),
    (count) => count === 1,
    ':bind kept for the session',
  );
  await blur();
  await key('µ', 'KeyM', 1);
  await until(minimap, (shown) => !shown, '⌥M ran :set minimap!');
  await key('µ', 'KeyM', 1);
  await until(minimap, (shown) => shown, '⌥M again');
  // prefix R: the resize mode, until Escape; 2 h grows the active right tile left twice
  const split = async () => {
    const tiling = (await savedState()).workspaces[0]!.tiling;
    const tree = tiling && (tiling.tree ?? tileTree(tiling.panes, tiling.layout, tiling.main));
    return tree && 'ratio' in tree ? tree.ratio : 0;
  };
  const before = await split();
  await key('b', 'KeyB', 2);
  await key('R', 'KeyR', 8);
  await until(
    () => evaluate(textOf('.which-key')),
    (text) => text.includes('-- RESIZE --'),
    'the resize mode’s line',
  );
  await key('2', 'Digit2');
  await key('h', 'KeyH');
  await until(
    split,
    (now) => Math.abs(now - (before - 2 / 12)) < 0.001,
    '2 h moved the split between the tiles left twice',
  );
  await snapshot('line-mode.png');
  await key('Escape', 'Escape');
  await until(
    () => evaluate(pageCall(() => !document.querySelector('.which-key'))),
    (gone) => gone,
    'Escape left the mode',
  );
  // a command of your own, named for the session
  await line('command Mini set minimap!');
  await until(
    () =>
      evaluate(
        pageCall(() => window.viewer.sessionKeys().then((session) => session.aliases.length)),
      ),
    (count) => count === 1,
    ':command kept for the session',
  );
  await line('Mini');
  await until(minimap, (shown) => !shown, ':Mini ran');
  await line('Mini');
  await until(minimap, (shown) => shown, ':Mini again');
  // the palette shows each row's line, to learn by
  await click('[aria-label="Commands (⌘K)"]');
  await until(
    () => evaluate(pageCall(searchingCommands)),
    (present) => present,
    'focused command palette',
  );
  await command('Input.insertText', { text: 'grid' });
  await until(
    () => evaluate(textOf('.command-palette .command-line-hint')),
    (text) => text.startsWith(':'),
    'a row’s line beside it',
  );
  await snapshot('palette-line-hints.png');
  await key('Escape', 'Escape');
  // Settings keeps this session's keys and commands in config.jsonc
  await tab('Shortcuts');
  await until(
    () => settingsEvaluate(exists('.keymap-session')),
    Boolean,
    'this session’s keys in Settings',
  );
  await settingsEvaluate(
    pageCall(() =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('.keymap-session button'))
        .find((button) => button.textContent.trim() === 'Keep')!
        .click(),
    ),
  );
  await until(
    () =>
      settingsEvaluate(
        pageCall(() =>
          window.viewer.settingsGet().then((value) => ({
            root: value.settings.keymap.root['Alt+m'] === 'set minimap!',
            command: value.settings.customActions.some(
              (action) => 'command' in action.executor && action.executor.command === 'Mini',
            ),
          })),
        ),
      ),
    (kept) => kept.root && kept.command,
    'Keep wrote them into config.jsonc',
  );
  await click('dialog [aria-label="Close"]');
  // :qa! closes every plane without asking about the scratch plane's text
  await blur();
  await key('t', 'KeyT', 4);
  await until(
    () => evaluate(exists('[data-scratch-plane] .cm-content')),
    (present) => present,
    'a scratch plane',
  );
  // it opens beside the tiles, perhaps past the window's edge: focused, not clicked
  await evaluate(focus('[data-scratch-plane] .cm-content'));
  await command('Input.insertText', { text: 'unsaved words' });
  await line('qa!');
  await until(
    () => evaluate(countOf('[data-viewer-pane]')),
    (count) => count === 0,
    ':qa! closed every plane',
  );
  console.log(
    'Command line: help, completion, errors, :vs, counts, :set, :bind -n, a mode, :command, Keep and :qa!.',
  );
}

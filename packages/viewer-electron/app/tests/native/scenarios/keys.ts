/** The key layer in the packaged app. */
import { setTimeout as delay } from 'node:timers/promises';
import { pressKey } from '@tests/native/runtime/keyboard';
import {
  click as clickElement,
  countOf,
  exists,
  requiredText,
  textOf,
} from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { blurActive, searchingCommands } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** tmux's prefix and which-key, plane hints, the palette's calculator and Record macro. */
export async function verifyKeys(smoke: Smoke): Promise<void> {
  const {
    command,
    evaluate,
    until,
    click,
    key,
    snapshot,
    savedState,
    settingsCommand,
    settingsEvaluate,
    tab,
  } = smoke;
  const blur = () => evaluate(pageCall(blurActive));
  const prefix = () => key('b', 'KeyB', 2);
  const whichKey = () => evaluate(countOf('.which-key-list li'));
  const activePlane = () =>
    evaluate(
      pageCall(
        () =>
          document.querySelector<HTMLElement>(
            '[data-plurid-plane][data-plurid-scroll-selected="true"] [data-viewer-pane]',
          )?.dataset.viewerPane ?? '',
      ),
    );
  await blur();
  // ⌃B ? lists every binding; Escape closes it
  await prefix();
  await key('?', 'Slash', 8);
  await until(whichKey, (count) => count >= 20, 'which-key lists the bindings');
  await snapshot('which-key.png');
  await key('Escape', 'Escape');
  await until(whichKey, (count) => count === 0, 'which-key closed');
  // ⌃B c: a terminal plane
  await prefix();
  await key('c', 'KeyC');
  await until(
    savedState,
    (state) => state.workspaces[0]!.panes.some((pane) => pane.type === 'terminal'),
    'terminal plane by ⌃B c',
  );
  await until(() => evaluate(exists('.terminal-plane .xterm')), Boolean, 'terminal attached');
  await delay(400);
  await blur();
  // ⌃B f: a label on each plane; typing one makes it the active plane
  await prefix();
  await key('f', 'KeyF');
  const hints = await until(
    () =>
      evaluate(
        pageCall(() =>
          Array.from(document.querySelectorAll<HTMLElement>('.plane-hint'), (hint) => ({
            label: hint.textContent,
            pane: hint.dataset.pane!,
          })),
        ),
      ),
    (list) => list.length >= 2,
    'plane hints',
  );
  await snapshot('plane-hints.png');
  const current = await activePlane();
  const choice = hints.find((hint) => hint.pane !== current)!;
  for (const letter of choice.label) await key(letter, 'Key' + letter.toUpperCase());
  await until(activePlane, (id) => id === choice.pane, 'the hinted plane active');
  // ⌃B o: the next plane
  await prefix();
  await key('o', 'KeyO');
  await until(activePlane, (id) => !!id && id !== choice.pane, 'the next plane active');
  // the palette calculates
  await blur();
  await key('k', 'KeyK', 4);
  await until(() => evaluate(pageCall(searchingCommands)), Boolean, 'command palette');
  await command('Input.insertText', { text: '= 6*7' });
  await until(
    () => evaluate(textOf('.command-result')),
    (row) => row.includes('= 42'),
    'the calculator row',
  );
  await key('Escape', 'Escape');
  // ⌃B q records the commands run until ⌃B q again, then saves them as a sequence
  await blur();
  await prefix();
  await key('q', 'KeyQ');
  const recording = () => evaluate(textOf('.macro-recording'));
  await until(recording, (text) => text.includes('Recording'), 'recording a macro');
  await key('s', 'KeyS', 5);
  await until(recording, (text) => text.includes('1'), 'one command recorded');
  await key('s', 'KeyS', 5);
  await until(recording, (text) => text.includes('2'), 'two commands recorded');
  await prefix();
  await key('q', 'KeyQ');
  await until(() => evaluate(exists('dialog[open] input')), Boolean, 'the macro name dialog');
  // a key sent here carries no character, so it submits no form: Save is clicked
  await click('dialog[open] footer .primary');
  await until(
    () =>
      evaluate(
        pageCall(() =>
          window.viewer
            .settingsGet()
            .then((value) =>
              value.settings.customActions.flatMap((action) =>
                action.executor.kind === 'sequence' ? [action.executor.commands] : [],
              ),
            ),
        ),
      ),
    (sequences) =>
      sequences.some((commands) => commands.join() === 'toggle-sidebar,toggle-sidebar'),
    'the recorded macro saved as a sequence',
  );
  // Settings → Shortcuts: the prefix is recorded by pressing it; then ⌃A starts a sequence
  await tab('Shortcuts');
  await settingsEvaluate(clickElement('[aria-label="Prefix"]'));
  await until(
    () => settingsEvaluate(requiredText('[aria-label="Prefix"]')),
    (text) => text.includes('Press'),
    'the prefix listening',
  );
  await pressKey(settingsCommand, { key: 'a', code: 'KeyA', modifiers: 2, virtualKeyCode: 65 });
  await until(
    () =>
      evaluate(
        pageCall(() => window.viewer.settingsGet().then((value) => value.settings.keymap.prefix)),
      ),
    (prefix) => prefix === 'Ctrl+A',
    'the prefix recorded as ⌃A',
  );
  await click('dialog [aria-label="Close"]');
  await blur();
  await key('a', 'KeyA', 2);
  await until(
    () => evaluate(textOf('.which-key-trail')),
    (trail) => trail === '⌃A',
    'which-key after ⌃A',
  );
  await key('Escape', 'Escape');
  console.log(
    'Keys: ⌃B and which-key, a terminal by ⌃B c, plane hints and the next plane, the calculator, a recorded macro, and the prefix set in Settings by pressing it.',
  );
}

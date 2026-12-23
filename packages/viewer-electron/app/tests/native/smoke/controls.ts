/** The app's controls as a person uses them: click, keys, menus, the palette and Quick Preview. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { animationFrames, click as clickElement, exists } from '@tests/native/runtime/page';
import type { PageConnection } from '@tests/native/runtime/page-connection';
import { pageCall } from '@tests/native/runtime/page-function';
import { pressKey, virtualKeyCode } from '@tests/native/runtime/keyboard';
import { Pointer } from '@tests/native/runtime/pointer';
import { cameraState, panAway } from './engine';
import type { Until } from './native-app';
import {
  exposedPoint,
  fileSelector,
  hitPoint,
  pageLook,
  paletteState,
  searchingActions,
  searchingCommands,
} from './page-functions';
import type { settingsWindow } from './settings-window';

/** Page code in the workspace window (`evaluate`) or in Settings (`settingsEvaluate`). */
type PageRunner = PageConnection['evaluate'];

/** A choice menu's button (ui/ChoiceMenu.tsx), by the name it shares with its menu. */
export const choiceButton = (label: string) => `button[aria-label=${JSON.stringify(label)}]`;

const choiceMenuValues = () =>
  Array.from(document.querySelectorAll<HTMLElement>('.choice-menu [data-menu-id]'), (row) =>
    row.dataset.menuId!.slice('choice:'.length),
  );

export interface ControlsContext {
  command: PageConnection['command'];
  evaluate: PageRunner;
  until: Until;
  settings: ReturnType<typeof settingsWindow>;
  /** Runs once Settings has closed and the workspace has the keyboard again. */
  settingsClosed(): Promise<void>;
}

export function smokeControls(context: ControlsContext) {
  const { command, evaluate, until, settings } = context;
  const { settingsEvaluate, openSettingsProbe, tab } = settings;
  const pointer = new Pointer({ command, evaluate });

  /** The control's centre, refused when something else would take the pointer there. */
  async function reachableCentre(selector: string) {
    const point = await evaluate(pageCall(hitPoint, selector));
    assert.equal(
      point.hit,
      true,
      `Control must be hit-testable: ${selector} at ${point.x}, ${point.y}; hit ${point.target}`,
    );
    return point;
  }

  /** Follows a control with the pointer until it rests: a camera on its way, or what hovering
   * changes, can carry it off from under the pointer. */
  async function hoverAtRest(selector: string, modifiers = 0) {
    let point = await reachableCentre(selector);
    await until(
      async () => {
        await pointer.moveTo(point, modifiers);
        const before = point;
        point = await reachableCentre(selector);
        return Math.hypot(point.x - before.x, point.y - before.y);
      },
      (moved) => moved < 0.5,
      `${selector} at rest under the pointer`,
      5000,
    );
    return point;
  }

  /** Clicks a workspace control as a person does: the pointer goes there, and the button goes down
   * once the control rests under it. */
  async function click(selector: string, count = 1, modifiers = 0): Promise<void> {
    if (settings.settingsShown() && selector === 'dialog [aria-label="Close"]') {
      await settings.closeSettings();
      await context.settingsClosed();
      return;
    }
    if (selector.startsWith('.context-menu') || selector.startsWith('.context-submenu')) {
      await evaluate(
        pageCall(
          (selector: string) =>
            document
              .querySelector(selector)
              ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
          selector,
        ),
      );
      await evaluate(animationFrames(1));
    }
    await pointer.press(await hoverAtRest(selector, modifiers), { count, modifiers });
  }

  async function key(key: string, code: string, modifiers = 0, commands?: string[]): Promise<void> {
    await pressKey(command, {
      key,
      code,
      modifiers,
      commands,
      virtualKeyCode: virtualKeyCode(key),
    });
  }

  /** Drags the control 64 pixels to the right, as a title drag does. */
  async function drag(selector: string): Promise<void> {
    const start = await hoverAtRest(selector);
    await pointer.drag(start, { x: start.x + 64, y: start.y + 2 });
    await delay(250);
  }

  async function contextMenu(selector: string): Promise<void> {
    await pointer.press(await hoverAtRest(selector), { button: 'right' });
    await until(
      () => evaluate(pageCall(searchingActions)),
      (value) => value,
      'autofocused contextual search',
    );
  }

  /** Chooses in a choice menu as a person does: its button, then the value's row. */
  async function choose(label: string, value: string, run: PageRunner = evaluate): Promise<void> {
    const row = `.choice-menu [data-menu-id=${JSON.stringify('choice:' + value)}]`;
    await run(clickElement(choiceButton(label)));
    await until(() => run(exists(row)), Boolean, `${label} menu`);
    await run(clickElement(row));
  }

  /** The values a choice menu offers, read from it open; it is closed again. */
  async function choiceValues(label: string, run: PageRunner = evaluate): Promise<string[]> {
    await run(clickElement(choiceButton(label)));
    const values = await until(
      () => run(pageCall(choiceMenuValues)),
      (values) => values.length > 0,
      `${label} menu`,
    );
    await run(clickElement(choiceButton(label)));
    return values;
  }

  async function paletteCommand(label: string): Promise<void> {
    await click('[aria-label="Commands (⌘K)"]');
    await until(
      () => evaluate(pageCall(searchingCommands)),
      (present) => present,
      'focused command palette',
    );
    await command('Input.insertText', { text: label });
    await until(
      () => evaluate(pageCall(paletteState)),
      (value) => value.query === label && value.selected.includes(label),
      `command ${label}`,
    );
    await key('Enter', 'Enter');
    await until(
      () => evaluate(exists('[aria-label="Search commands"]')),
      (present) => !present,
      'closed command palette',
    );
    // The menu closes before its action runs on the next animation frame. Waiting
    // for two paints observes that action even when a native frame takes >60ms.
    await evaluate(animationFrames(2));
  }

  async function settleCamera(): Promise<void> {
    // A stable DOM observation is meaningful only after the native window paints;
    // otherwise an occluded window can look idle with recovery still queued.
    await evaluate(animationFrames(2));
    let prior = '';
    let stable = 0;
    await until(
      async () => {
        const state = await evaluate(pageCall(cameraState));
        stable = state.ready && state.transform === prior && !state.moving ? stable + 1 : 0;
        prior = state.transform;
        return stable;
      },
      (count) => count >= 4,
      'settled spatial camera',
    );
  }

  /**
   * Pans every plane out of view as a person does: the pointer enters `plane`, the space moves off
   * under it, and the pointer moves again over what is there now, so the app sees it leave. Focus
   * or the pointer makes a plane active, only the pointer leaving ends that, and an active plane
   * stays mounted: without the entry and the leave, whether the plane detaches is a matter of luck.
   */
  async function panPlanesAway(plane: string): Promise<void> {
    const inside = await evaluate(pageCall(exposedPoint, plane));
    assert.ok(inside, `The pointer can enter ${plane} before it is panned away`);
    await pointer.moveTo(inside);
    await evaluate(pageCall(panAway));
    await evaluate(animationFrames(2));
    await pointer.moveTo({ x: inside.x + 10, y: inside.y + 10 });
  }

  /** Quick Look of a listed file, open once it shows `expected`. */
  async function preview(file: string, expected: string): Promise<void> {
    const name = path.basename(file);
    const row = fileSelector(file);
    await until(() => evaluate(exists(row)), Boolean, `listed ${name}`);
    await click(row);
    await until(
      () =>
        evaluate(
          pageCall(
            (row: string) => document.querySelector(row)?.getAttribute('aria-selected') === 'true',
            row,
          ),
        ),
      Boolean,
      `selected preview source ${name}`,
    );
    await key(' ', 'Space');
    await until(
      () =>
        evaluate(
          pageCall(() => document.querySelector<HTMLElement>('.quick-preview')?.innerText ?? ''),
        ),
      (value) => value.includes(expected),
      `preview ${name}`,
    );
    console.log(`Preview: ${name}`);
  }

  const closePreview = () => click('dialog [aria-label="Close"]');

  /** Changes the look through Settings, and closes it. */
  async function appearance(look: 'dark' | 'light'): Promise<void> {
    await paletteCommand('Settings');
    await openSettingsProbe();
    await tab('Browsing');
    await until(
      () => settingsEvaluate(exists('[aria-label="Appearance"]')),
      (present) => present,
      'appearance setting',
    );
    await choose('Appearance', look, settingsEvaluate);
    await until(
      () => evaluate(pageCall(pageLook)),
      (value) => value === look,
      'changed appearance',
    );
    await click('dialog [aria-label="Close"]');
  }

  /** Lays the workspace out as in a window of this size, until `restoreWindowSize`. */
  async function resizeWindow(width: number, height: number): Promise<void> {
    await command('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  }

  async function restoreWindowSize(): Promise<void> {
    await command('Emulation.clearDeviceMetricsOverride');
  }

  return {
    pointer,
    click,
    key,
    drag,
    contextMenu,
    choose,
    choiceValues,
    paletteCommand,
    settleCamera,
    panPlanesAway,
    preview,
    closePreview,
    appearance,
    resizeWindow,
    restoreWindowSize,
  };
}

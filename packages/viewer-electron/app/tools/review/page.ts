/**
 * What a scene's steps do to the app: the actions a person takes, by role and visible name where
 * the page allows, waiting on what the page shows rather than on time.
 */
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { ownedApp } from '@tests/owned-app';
import { until } from '@tests/owned-app';
import { animationFrames, countOf, exists } from '@tests/native/runtime/page';
import type { PageExpression } from '@tests/native/runtime/page-function';
import { pageCall } from '@tests/native/runtime/page-function';
import type { Connection } from '@tools/docs/record';
import { checkSelectors, markLayoutBoxes, movedLayout } from './checks';
import { inPageLanguage, shownName, shownParts } from './page-language';
import type { Finding, Variant } from './types';
import type { ReviewVisibility } from './visibility';
import { visibilityCall } from './visibility';

type OwnedApp = Awaited<ReturnType<typeof ownedApp>>;

/** CDP modifier bits. */
export const modifiers = { alt: 1, control: 2, command: 4, shift: 8 } as const;

type ClickTarget = { selector: string; index: number } | { label: string; scope: string | null };

async function clickTarget(target: ClickTarget, press: boolean): Promise<boolean> {
  let element: HTMLElement | undefined;
  if ('selector' in target) {
    element = document.querySelectorAll<HTMLElement>(target.selector)[target.index];
  } else {
    const root = target.scope ? document.querySelector(target.scope) : document;
    element = [
      ...(root?.querySelectorAll<HTMLElement>(
        'button, [role="button"], [role="menuitem"], summary',
      ) ?? []),
    ].find(
      (item) =>
        (item.textContent.trim() === target.label ||
          item.getAttribute('aria-label') === target.label) &&
        !(item as HTMLButtonElement).disabled,
    );
  }
  if (element && press) {
    element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    // An ancestor scroll dismisses a popover. Deliver that event before opening the menu.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    element.click();
  }
  return !!element;
}

/** Selects one row, as a click does, and gives it focus for the keys that follow. */
function selectRow(selector: string): void {
  const row = document.querySelector<HTMLElement>(selector)!;
  row.scrollIntoView({ block: 'nearest' });
  row.click();
  row.focus();
}

/** Adds a row to the selection, as ⌘-click does. */
function addRow(selector: string): void {
  document
    .querySelector(selector)!
    .dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }));
}

/** The palette result labelled `label`: whether it shows, pressing it when asked. Letter case is
 * ignored, so a scene survives a change between title and sentence case. */
function paletteResult(label: string, press: boolean): boolean {
  const result = [...document.querySelectorAll<HTMLElement>('button.command-result')].find(
    (row) =>
      row.querySelector('.command-result-text > span')?.textContent.trim().toLowerCase() ===
      label.toLowerCase(),
  );
  if (press) result!.click();
  return !!result;
}

/** Nothing moves: no camera motion, no finite transition running, fonts loaded. A spinner's
 * endless animation does not count. */
function settled(): Promise<boolean> {
  return document.fonts.ready.then(
    () =>
      !document.querySelector('[data-plurid-motion]') &&
      document
        .getAnimations()
        .every(
          (animation) =>
            animation.playState !== 'running' ||
            animation.effect?.getComputedTiming().iterations === Infinity,
        ),
  );
}

/** The first shown match and its box. Edges are relative to the viewport or to `within`. */
function boxOf(
  visibility: ReviewVisibility,
  selector: string,
  within: string | null = null,
  contentEdge = false,
) {
  const element = [...document.querySelectorAll(selector)].find(
    (match) => (!within || match.closest(within)) && visibility.boxVisible(match),
  );
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  const holder = within ? element.closest(within) : null;
  const container = holder?.getBoundingClientRect();
  // The space scales a plane to frame it: sizes and distances are read in the plane's own CSS
  // pixels, as DESIGN gives them, not in the window's.
  const layoutWidth = (element as HTMLElement).offsetWidth;
  const scale = layoutWidth ? rect.width / layoutWidth : 1;
  let right = ((container?.right ?? innerWidth) - rect.right) / scale;
  if (contentEdge && holder) {
    const style = getComputedStyle(holder);
    right -= Number.parseFloat(style.paddingRight) + Number.parseFloat(style.borderRightWidth);
  }
  return {
    screen: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    scale,
    width: rect.width / scale,
    height: rect.height / scale,
    right,
    bottom: ((container ? container.bottom : innerHeight) - rect.bottom) / scale,
    left: (rect.left - (container ? container.left : 0)) / scale,
    top: (rect.top - (container ? container.top : 0)) / scale,
    text: visibility.readLabels(element).filter(Boolean).join(' ').slice(0, 160),
  };
}

/** Whether the page's visible text contains `text`. */
function showsText(visibility: ReviewVisibility, text: string): boolean {
  return visibility.readLabels(document.body).some((label) => label.includes(text));
}

/** Moves the pointer onto the first element `selector` matches: where to dispatch it. */
function centreOf(selector: string, requireHit = false) {
  const element = document.querySelector(selector);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  if (requireHit && !element.contains(document.elementFromPoint(point.x, point.y))) return null;
  return point;
}

type MeasuredBox = NonNullable<ReturnType<typeof boxOf>>;

function outline({ screen }: MeasuredBox) {
  return {
    x: Math.round(screen.x),
    y: Math.round(screen.y),
    width: Math.round(screen.width),
    height: Math.round(screen.height),
  };
}
const emptyBox: MeasuredBox = {
  screen: { x: 0, y: 0, width: 0, height: 0 },
  scale: 1,
  width: 0,
  height: 0,
  right: 0,
  bottom: 0,
  left: 0,
  top: 0,
  text: '',
};
/** Sides and sizes a scene may expect, in CSS pixels; `right` and `bottom` are distances from the
 * window's edges. */
export type BoxExpectation = Partial<
  Pick<MeasuredBox, 'width' | 'height' | 'right' | 'bottom' | 'left' | 'top'>
>;

/** A scene met a build without the feature it shows: the run reports "needs a newer build". */
export class NewerBuildNeeded extends Error {}

export class ReviewPage {
  /** The window the capture shows: the main window, or Settings once `settings` opened it. */
  connection: Connection;
  /** Layout shifts the steps measured. */
  readonly findings: Finding[] = [];
  /** Command palette labels the steps ran. */
  readonly commands: string[] = [];
  /** Settles work started by the scene once the screenshot and checks are complete. */
  readonly afterCapture: (() => Promise<void>)[] = [];

  constructor(
    private readonly app: OwnedApp,
    readonly main: Connection,
    /** The app's home: the run's sample home. */
    readonly home: string,
    readonly variant: Variant,
  ) {
    this.connection = main;
  }

  /** An absolute path inside the sample home. */
  path(...parts: string[]): string {
    return path.join(this.home, ...parts);
  }

  /** The selector of a file's row or tile, by its absolute path. */
  row(file: string): string {
    return '[data-file-path=' + JSON.stringify(file) + ']';
  }

  evaluate<R>(expression: PageExpression<R>): Promise<Awaited<R>> {
    return this.connection.evaluate(inPageLanguage(expression));
  }

  /** As `evaluate`, for an expression that gives the page a person's content, such as speech: its
   * words are no names of controls, so they stay as written in every language. */
  evaluateContent<R>(expression: PageExpression<R>): Promise<Awaited<R>> {
    return this.connection.evaluate(expression);
  }

  command<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}) {
    return this.connection.command<T>(method, params);
  }

  until<T>(read: () => Promise<T>, accept: (value: T) => unknown, label: string, ms = 15000) {
    return until(read, accept, label, ms);
  }

  /** Waits until `selector` matches at least `count` elements. */
  async waitFor(selector: string, count = 1, ms = 15000): Promise<void> {
    await this.until(
      () => this.evaluate(countOf(selector)),
      (found) => found >= count,
      'Waiting for ' + selector,
      ms,
    );
  }

  async gone(selector: string, ms = 15000): Promise<void> {
    await this.until(
      () => this.evaluate(exists(selector)),
      (found) => !found,
      'Waiting for ' + selector + ' to close',
      ms,
    );
  }

  /** Reveals a field in a scrollable form without changing focus or its text selection. */
  async scrollIntoView(selector: string): Promise<void> {
    await this.waitFor(selector);
    await this.evaluate(
      pageCall((selector: string) => {
        document
          .querySelector(selector)!
          .scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      }, selector),
    );
    await this.settle();
  }

  /** Clicks the one element `selector` matches. */
  async click(selector: string): Promise<void> {
    await this.until(
      () => this.evaluate(countOf(selector)),
      (found) => found === 1,
      'One element for ' + selector,
    );
    await this.evaluate(pageCall(clickTarget, { selector, index: 0 }, true));
    await this.settle();
  }

  /** Clicks the first element `selector` matches, waiting for one. */
  async clickFirst(selector: string): Promise<void> {
    await this.clickNth(selector, 0);
  }

  /** Presses the enabled button or disclosure whose text or accessible name is `label`. */
  async button(label: string, scope?: string): Promise<void> {
    const target = { label, scope: scope ?? null };
    await this.until(
      () => this.evaluate(pageCall(clickTarget, target, false)),
      Boolean,
      'Button ' + label,
    );
    await this.evaluate(pageCall(clickTarget, target, true));
    await this.settle();
  }

  /** Presses a key, with `modifiers` bits, as the keyboard does. */
  async key(key: string, code: string, bits = 0): Promise<void> {
    const virtual: Record<string, number> = {
      ' ': 32,
      Escape: 27,
      Enter: 13,
      ArrowDown: 40,
      ArrowUp: 38,
    };
    for (const type of ['keyDown', 'keyUp'])
      await this.command('Input.dispatchKeyEvent', {
        type,
        key,
        code,
        modifiers: bits,
        ...(virtual[key] ? { windowsVirtualKeyCode: virtual[key] } : {}),
        ...(type === 'keyDown' && key === 'Enter' ? { text: '\r' } : {}),
      });
    await this.settle();
  }

  /** Types into the field `selector`, replacing its text. */
  async type(selector: string, text: string): Promise<void> {
    await this.waitFor(selector);
    await this.evaluate(
      pageCall((selector: string) => {
        const field = document.querySelector<HTMLInputElement>(selector)!;
        field.focus();
        field.select();
      }, selector),
    );
    await this.command('Input.insertText', { text });
    await this.settle();
  }

  /** Selects one file in the shown folder, by its absolute path. */
  async select(file: string): Promise<void> {
    await this.waitFor(this.row(file));
    await this.evaluate(pageCall(selectRow, this.row(file)));
    await this.settle();
  }

  /** Adds a file to the selection, by its absolute path. */
  async addToSelection(file: string): Promise<void> {
    await this.waitFor(this.row(file));
    await this.evaluate(pageCall(addRow, this.row(file)));
    await this.settle();
  }

  /** Opens the command palette with `query` typed, without running anything. */
  async openPalette(query = ''): Promise<void> {
    const button = '[aria-label="Commands (⌘K)"]';
    if (await this.evaluate(exists(button))) await this.click(button);
    else await this.key('k', 'KeyK', modifiers.command);
    await this.waitFor('[aria-label="Search commands"]');
    if (query) await this.type('[aria-label="Search commands"]', query);
  }

  /** Runs the command labelled `label`, in any letter case, from the palette. */
  async palette(label: string): Promise<void> {
    await this.openPalette(shownName(label));
    await this.until(
      // English: `pageCall` puts the shown name in its place
      () => this.evaluate(pageCall(paletteResult, label, false)),
      Boolean,
      'Palette result ' + label,
    );
    await this.evaluate(pageCall(paletteResult, label, true));
    this.commands.push(label);
    await this.gone('[aria-label="Search commands"]');
    // the command runs after the palette lets go of its captured target
    await this.evaluate(animationFrames(2));
    await this.settle();
  }

  /** Waits for the page to stop moving, then a little longer for late layout. */
  async settle(ms = 250): Promise<void> {
    await this.evaluate(animationFrames(2));
    // a page that keeps moving is captured as it is: the picture shows it
    await this.until(() => this.evaluate(pageCall(settled)), Boolean, 'Page settled', 3000).catch(
      () => undefined,
    );
    await delay(ms);
  }

  /** Runs `change`, then records toolbars, footers and columns that moved because of it. */
  async layoutShift(change: () => Promise<void>, parts = checkSelectors.layout): Promise<void> {
    await this.settle();
    await this.evaluate(markLayoutBoxes(parts));
    await change();
    await this.settle(400);
    this.findings.push(...(await this.evaluate(movedLayout())));
  }

  /** Applies the variant's window size to the window being captured. */
  async applyViewport(): Promise<void> {
    await this.command('Emulation.setDeviceMetricsOverride', {
      width: this.variant.width,
      height: this.variant.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await this.settle();
  }

  /** Waits briefly for what a newer build shows; without it the scene needs a newer build. */
  async needs(selector: string, what: string, ms = 4000): Promise<void> {
    try {
      await this.waitFor(selector, 1, ms);
    } catch {
      throw new NewerBuildNeeded(what);
    }
  }

  /** Whether the palette offers a command labelled `label`, in any letter case. */
  async offers(label: string): Promise<boolean> {
    const shown = shownName(label);
    await this.openPalette(shown);
    const found = await this.until(
      () => this.evaluate(pageCall(paletteResult, shown, false)),
      Boolean,
      'Palette result ' + label,
      2500,
    ).catch(() => false);
    await this.key('Escape', 'Escape');
    return found;
  }

  private measured(selector: string, box: MeasuredBox, detail: string): void {
    this.findings.push({
      check: 'measure',
      selector,
      text: box.text,
      detail,
      box: outline(box),
    });
  }

  /** Records a measurement finding when `selector`'s box differs from `expected` by more than
   * `tolerance` pixels. `what` says what DESIGN asks, such as "The footer is 31 px tall". */
  async expectBox(
    selector: string,
    expected: BoxExpectation,
    what: string,
    options: { within?: string; tolerance?: number } = {},
  ): Promise<void> {
    const tolerance = options.tolerance ?? 1;
    const box = await this.evaluate(visibilityCall(boxOf, selector, options.within ?? null));
    if (!box) return this.measured(selector, emptyBox, what + ': it is not there.');
    const misses = (Object.keys(expected) as (keyof BoxExpectation)[])
      .filter((key) => Math.abs(box[key] - expected[key]!) > tolerance)
      .map((key) => key + ' ' + Math.round(box[key]) + ' px, not ' + expected[key] + ' px');
    if (misses.length) this.measured(selector, box, what + ': ' + misses.join(', ') + '.');
  }

  /**
   * Records a finding when the space that ends `selector`'s text takes no room. A space at the
   * end of a flex item collapses, which joins the words on its two sides: “Rename“name””.
   */
  async expectTrailingSpace(selector: string, what: string): Promise<void> {
    const width = await this.evaluate(
      pageCall((target: string) => {
        const text = document.querySelector(target)?.firstChild;
        if (!(text instanceof Text) || !/\s$/.test(text.data)) return null;
        const range = document.createRange();
        range.setStart(text, text.length - 1);
        range.setEnd(text, text.length);
        return range.getBoundingClientRect().width;
      }, selector),
    );
    if (width !== null && width < 1)
      this.measured(selector, emptyBox, what + ': the space takes no room.');
  }

  /** Records a measurement finding unless `selector`'s width is between `minimum` and `maximum`. */
  async expectWidth(selector: string, minimum: number, maximum: number, what: string) {
    const box = await this.evaluate(visibilityCall(boxOf, selector, null));
    if (!box) return this.measured(selector, emptyBox, what + ': it is not there.');
    if (box.width < minimum - 1 || box.width > maximum + 1)
      this.measured(selector, box, what + ': it is ' + Math.round(box.width) + ' px wide.');
  }

  /** Records a measurement finding unless `selector` stays `margin` pixels inside the window. */
  async expectInsideWindow(selector: string, margin: number, what: string): Promise<void> {
    const box = await this.evaluate(visibilityCall(boxOf, selector, null));
    if (!box) return this.measured(selector, emptyBox, what + ': it is not there.');
    const sides = (['left', 'top', 'right', 'bottom'] as const).filter(
      (side) => box[side] < margin - 1,
    );
    if (sides.length)
      this.measured(
        selector,
        box,
        what +
          ': ' +
          sides.map((side) => side + ' ' + Math.round(box[side]) + ' px').join(', ') +
          '.',
      );
  }

  /** Records a measurement finding unless the field reaches its container's right edge. */
  async expectFills(field: string, container: string, what: string): Promise<void> {
    const box = await this.evaluate(visibilityCall(boxOf, field, container));
    if (!box) return this.measured(field, emptyBox, what + ': it is not there.');
    if (box.right > 2)
      this.measured(field, box, what + ': it stops ' + Math.round(box.right) + ' px short.');
  }

  /** Records a measurement finding unless the field reaches its container's content edge. */
  async expectFillsRow(field: string, container: string, what: string): Promise<void> {
    const box = await this.evaluate(visibilityCall(boxOf, field, container, true));
    if (!box)
      return this.measured(field, emptyBox, what + ': the field or row is hidden or missing.');
    if (box.right > 2)
      this.measured(field, box, what + ': it stops ' + Math.round(box.right) + ' px short.');
  }

  /** Records a finding unless the page shows `text`, as DESIGN or a checklist words it. */
  async expectText(text: string, what: string): Promise<void> {
    if (await this.showsPart(text)) return;
    this.findings.push({
      check: 'measure',
      selector: 'body',
      text,
      detail: what + ': “' + text + '” does not show.',
    });
  }

  /** Records a finding unless the page shows a match for `selector`. */
  async expectPresent(selector: string, what: string): Promise<void> {
    if (!(await this.evaluate(visibilityCall(boxOf, selector))))
      this.findings.push({
        check: 'measure',
        selector,
        text: '',
        detail: what + ': it is hidden or missing.',
      });
  }

  /** Require the whole control inside the window and every scrolling or clipping parent. */
  async expectFullyVisible(selector: string, what: string): Promise<void> {
    const complete = await this.evaluate(
      visibilityCall(
        (visibility, selector: string) =>
          [...document.querySelectorAll(selector)].some((element) =>
            visibility.boxVisible(element, true),
          ),
        selector,
      ),
    );
    if (!complete)
      this.findings.push({
        check: 'measure',
        selector,
        text: '',
        detail: what + ' It is clipped, hidden or missing.',
      });
  }

  /** Records a finding when the page shows a match for `selector`. */
  async expectNone(selector: string, what: string): Promise<void> {
    const box = await this.evaluate(visibilityCall(boxOf, selector, null));
    if (box) this.measured(selector, box, what + ': it shows.');
  }

  /** Records a finding unless two elements share an edge within a pixel. */
  async expectAligned(first: string, second: string, side: 'right' | 'left', what: string) {
    const one = await this.evaluate(visibilityCall(boxOf, first, null));
    const two = await this.evaluate(visibilityCall(boxOf, second, null));
    if (!one || !two) return this.measured(first, emptyBox, what + ': it is not there.');
    if (Math.abs(one[side] - two[side]) > 1)
      this.measured(
        first,
        one,
        what +
          ': the ' +
          side +
          ' edges differ by ' +
          Math.round(Math.abs(one[side] - two[side])) +
          ' px.',
      );
  }

  /** Clicks the `index`th match of `selector`, counting from 0. */
  async clickNth(selector: string, index: number): Promise<void> {
    await this.waitFor(selector, index + 1);
    await this.evaluate(pageCall(clickTarget, { selector, index }, true));
    await this.settle();
  }

  /** Whether the page shows `text` anywhere. */
  async shows(text: string): Promise<boolean> {
    return this.evaluate(visibilityCall(showsText, text));
  }

  /** `shows` for a part of a sentence. A part has no translation of its own: any sentence that
   * holds it will do. */
  async showsPart(text: string): Promise<boolean> {
    if (await this.shows(text)) return true;
    for (const part of shownParts(text)) if (await this.shows(part)) return true;
    return false;
  }

  /** Opens the menu of the first element `selector` matches, as a right-click does. */
  async menu(selector: string): Promise<void> {
    await this.waitFor(selector);
    const point = await this.evaluate(pageCall(centreOf, selector));
    if (!point) throw new Error('The pointer cannot reach ' + selector);
    await this.evaluate(
      pageCall(
        (selector: string, x: number, y: number) =>
          document.querySelector(selector)!.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              button: 2,
              clientX: x,
              clientY: y,
            }),
          ),
        selector,
        point.x,
        point.y,
      ),
    );
    await this.waitFor('.context-menu');
    await this.settle();
  }

  /** Puts the pointer over the first element `selector` matches. */
  async hover(selector: string): Promise<void> {
    await this.waitFor(selector);
    const point = await this.evaluate(pageCall(centreOf, selector));
    if (!point) return;
    await this.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
    await this.settle(400);
  }

  /** Draws one line over `selector` with the button held, through parts of its width and height. */
  async draw(selector: string, points: readonly (readonly [number, number])[]): Promise<void> {
    await this.waitFor(selector);
    const box = await this.evaluate(
      pageCall((target: string) => {
        const { left, top, width, height } = document
          .querySelector(target)!
          .getBoundingClientRect();
        return { left, top, width, height };
      }, selector),
    );
    const at = ([x, y]: readonly [number, number]) => ({
      x: box.left + x * box.width,
      y: box.top + y * box.height,
    });
    const send = (type: string, point: { x: number; y: number }) =>
      this.command('Input.dispatchMouseEvent', {
        type,
        ...point,
        button: 'left',
        buttons: type === 'mouseReleased' ? 0 : 1,
        clickCount: 1,
      });
    await send('mousePressed', at(points[0]!));
    for (const point of points) await send('mouseMoved', at(point));
    await send('mouseReleased', at(points.at(-1)!));
    await this.settle();
  }

  /** Presses a control where it stands, including when a menu is open above it. */
  async pressAt(selector: string): Promise<void> {
    const point = await this.evaluate(pageCall(centreOf, selector, true));
    if (!point) throw new Error('The pointer cannot reach ' + selector);
    for (const type of ['mousePressed', 'mouseReleased'])
      await this.command('Input.dispatchMouseEvent', {
        type,
        ...point,
        button: 'left',
        clickCount: 1,
      });
    await this.settle();
  }

  /** Records a measurement finding unless `layer` sits `gap` pixels from `anchor`, below it or
   * above it, without covering it. */
  async expectGap(layer: string, anchor: string, gap: number, what: string): Promise<void> {
    const outer = await this.evaluate(visibilityCall(boxOf, layer, null));
    const inner = await this.evaluate(visibilityCall(boxOf, anchor, null));
    if (!outer || !inner) return this.measured(layer, emptyBox, what + ': it is not there.');
    const below = outer.screen.y - (inner.screen.y + inner.screen.height);
    const above = inner.screen.y - (outer.screen.y + outer.screen.height);
    const actual = (below >= -1 ? below : above) / outer.scale;
    if (Math.abs(actual - gap) > 1)
      this.measured(layer, outer, what + ': the gap is ' + Math.round(actual) + ' px.');
  }

  /** Runs `change` and records a layout shift when `selector` moves or resizes because of it. */
  async expectStill(selector: string, change: () => Promise<void>, what: string): Promise<void> {
    const before = await this.evaluate(visibilityCall(boxOf, selector, null));
    await change();
    await this.settle(400);
    const after = await this.evaluate(visibilityCall(boxOf, selector, null));
    if (!before || !after)
      return this.measured(
        selector,
        before ?? after ?? emptyBox,
        what + ': it is hidden or missing.',
      );
    const moved = (['x', 'y', 'width', 'height'] as const).filter(
      (key) => Math.abs(after.screen[key] - before.screen[key]) > 1,
    );
    if (moved.length)
      this.findings.push({
        check: 'layout-shift',
        selector,
        text: after.text,
        detail:
          what +
          ': ' +
          moved
            .map(
              (key) =>
                key + ' ' + Math.round(before.screen[key]) + ' to ' + Math.round(after.screen[key]),
            )
            .join(', ') +
          '.',
        box: outline(after),
      });
  }

  /** Captures the Settings window from now on, which the page has just opened. */
  async settingsWindow(): Promise<void> {
    this.connection = await this.app.connect(true);
    await this.applyViewport();
    await this.waitFor('nav[aria-label="Settings categories"]');
  }

  /** Opens Settings at `category` and captures its window from now on. */
  async settings(category?: string): Promise<void> {
    await this.main.evaluate(pageCall(() => window.viewer.openSettings()));
    this.connection = await this.app.connect(true);
    await this.applyViewport();
    await this.waitFor('nav[aria-label="Settings categories"]');
    if (category) {
      await this.button(category, 'nav[aria-label="Settings categories"]');
      await this.settle(400);
    }
  }
}

/** Waits until the scans and photos of the scene's `readScans` folder were read for text. */
export async function scansRead(page: ReviewPage): Promise<void> {
  await page.until(
    () =>
      page.evaluate(
        pageCall(async () => {
          const { scans } = await window.viewer.indexStatus();
          return scans?.state === 'ready' ? scans.waiting : undefined;
        }),
      ),
    (waiting) => waiting === 0,
    'Reading scans and photos',
    30_000,
  );
}

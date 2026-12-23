/**
 * The mouse as a person uses it: the pointer travels to a point before a button goes down there, so
 * the app sees it enter and leave what lies between. Press and release alone reach the same control,
 * but leave every hover, plane entry and plane exit out.
 */
import { setTimeout as delay } from 'node:timers/promises';
import type { NativeScenarioHarness } from './harness';
import { animationFrames } from './page';

export interface Point {
  x: number;
  y: number;
}

type MouseButton = 'left' | 'right';

export interface ClickOptions {
  button?: MouseButton;
  /** 2 for a double-click. */
  count?: number;
  /** CDP modifier bits: 1 Option, 2 Control, 4 Command, 8 Shift. */
  modifiers?: number;
}

export interface WheelOptions {
  deltaX?: number;
  deltaY?: number;
  modifiers?: number;
}

const heldButtons: Record<MouseButton, number> = { left: 1, right: 2 };

export class Pointer {
  constructor(private readonly page: Pick<NativeScenarioHarness, 'command' | 'evaluate'>) {}

  /** Moves with no button down, and lets the app answer: hover styles, plane entry and exit. */
  async moveTo(point: Point, modifiers = 0): Promise<void> {
    await this.dispatch('mouseMoved', point, { button: 'none', buttons: 0, modifiers });
    await this.page.evaluate(animationFrames(2));
  }

  /** Presses and releases where the pointer already is: `point` is where `moveTo` left it. */
  async press(point: Point, options: ClickOptions = {}): Promise<void> {
    const { button = 'left', count = 1, modifiers = 0 } = options;
    for (let clickCount = 1; clickCount <= count; clickCount++) {
      await this.dispatch('mousePressed', point, {
        button,
        buttons: heldButtons[button],
        clickCount,
        modifiers,
      });
      await this.dispatch('mouseReleased', point, { button, buttons: 0, clickCount, modifiers });
    }
  }

  async click(point: Point, options: ClickOptions = {}): Promise<void> {
    await this.moveTo(point, options.modifiers);
    await this.press(point, options);
  }

  /** Moves to `start` and puts the left button down there, for a drag in steps. */
  async grab(start: Point): Promise<void> {
    await this.moveTo(start);
    await this.dispatch('mousePressed', start, { button: 'left', buttons: 1, clickCount: 1 });
  }

  /** Moves with the left button down. */
  async dragTo(point: Point): Promise<void> {
    await this.dispatch('mouseMoved', point, { button: 'left', buttons: 1 });
  }

  /** Lets the left button go at `point`. */
  async drop(point: Point): Promise<void> {
    await this.dispatch('mouseReleased', point, { button: 'left', buttons: 0, clickCount: 1 });
  }

  /** A whole left-button drag from `start` to `end`, in eight even steps `pause` ms apart. */
  async drag(start: Point, end: Point, pause = 20): Promise<void> {
    const steps = 8;
    await this.grab(start);
    for (let step = 1; step <= steps; step++) {
      await this.dragTo({
        x: start.x + ((end.x - start.x) * step) / steps,
        y: start.y + ((end.y - start.y) * step) / steps,
      });
      await delay(pause);
    }
    await this.drop(end);
  }

  async wheel(point: Point, options: WheelOptions): Promise<void> {
    const { deltaX = 0, deltaY = 0, modifiers = 0 } = options;
    await this.dispatch('mouseWheel', point, { deltaX, deltaY, modifiers });
  }

  private async dispatch(
    type: 'mouseMoved' | 'mousePressed' | 'mouseReleased' | 'mouseWheel',
    point: Point,
    details: Record<string, unknown>,
  ): Promise<void> {
    await this.page.command('Input.dispatchMouseEvent', {
      type,
      x: point.x,
      y: point.y,
      ...details,
    });
  }
}

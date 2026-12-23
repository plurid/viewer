/** One key press through Chromium's input layer. */
import type { NativeScenarioHarness } from './harness';

export interface KeyPress {
  key: string;
  code: string;
  /** CDP modifier bits: 1 Option, 2 Control, 4 Command, 8 Shift. */
  modifiers?: number;
  /** Native editing commands: CDP bypasses the Cocoa key bindings that would send them. */
  commands?: string[];
  /** Chromium takes some default actions only with it, such as Space pressing a button. */
  virtualKeyCode?: number;
}

const namedKeyCodes: Record<string, number> = {
  Tab: 9,
  Enter: 13,
  Escape: 27,
  Backspace: 8,
  Delete: 46,
  Home: 36,
  End: 35,
  PageUp: 33,
  PageDown: 34,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
};

/** The virtual key code of a named key or a single character; undefined for any other. */
export function virtualKeyCode(key: string): number | undefined {
  return namedKeyCodes[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : undefined);
}

export async function pressKey(
  command: NativeScenarioHarness['command'],
  press: KeyPress,
): Promise<void> {
  const { key, code, modifiers = 0, commands, virtualKeyCode } = press;
  for (const type of ['keyDown', 'keyUp'])
    await command('Input.dispatchKeyEvent', {
      type,
      key,
      code,
      modifiers,
      ...(type === 'keyDown' && commands ? { commands } : {}),
      ...(virtualKeyCode ? { windowsVirtualKeyCode: virtualKeyCode } : {}),
    });
}

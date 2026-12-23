// @vitest-environment jsdom
/**
 * Late code: a part loads when it is first used or while the window is idle, shows as soon as its
 * code arrives, and the palette keeps what is typed before that.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Component, useState } from 'react';
import type { ReactNode } from 'react';
import { CommandsContext } from '@/renderer/commands/context';
import { CommandRegistry } from '@/renderer/commands/registry';
import { lazyComponent, preloadWhenIdle } from '@/renderer/ui/lazy';
import { WorkspaceContext } from '@/renderer/workspace/context';
import type { WorkspaceController } from '@/renderer/workspace/context';
import { initialize } from '@/renderer/state/store';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.removeAttribute('open');
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const Greeting = ({ name }: { name: string }) => <p>Hello {name}</p>;

/** A load the test finishes itself. */
function heldLoad() {
  let finish!: () => void;
  const load = vi.fn(
    () =>
      new Promise<typeof Greeting>((resolve) => {
        finish = () => resolve(Greeting);
      }),
  );
  return { load, finish: () => act(async () => finish()) };
}

class Boundary extends Component<{ children: ReactNode }, { failed?: string }> {
  override state: { failed?: string } = {};
  static getDerivedStateFromError(error: Error) {
    return { failed: error.message };
  }
  override render() {
    return this.state.failed ?? this.props.children;
  }
}

describe('a lazy component', () => {
  it('loads when it first renders, once, and shows when its code arrives', async () => {
    const { load, finish } = heldLoad();
    const Late = lazyComponent(load);
    expect(load).not.toHaveBeenCalled();
    const view = render(
      <>
        <Late name="first" />
        <Late name="second" />
      </>,
    );
    expect(view.container.textContent).toBe('');
    await finish();
    expect(view.container.textContent).toBe('Hello firstHello second');
    expect(load).toHaveBeenCalledOnce();
  });

  it('shows in its first render once its code was fetched ahead', async () => {
    const Late = lazyComponent(async () => Greeting);
    await Late.preload();
    expect(render(<Late name="reader" />).container.textContent).toBe('Hello reader');
  });

  it('gives a failed load to the error boundary, and tries again the next time', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const load = vi
      .fn<() => Promise<typeof Greeting>>()
      .mockRejectedValueOnce(new Error('No such file'))
      .mockResolvedValue(Greeting);
    const Late = lazyComponent(load);
    const tree = () => (
      <Boundary>
        <Late name="again" />
      </Boundary>
    );
    const view = render(tree());
    await vi.waitFor(() => expect(view.container.textContent).toBe('No such file'));
    view.unmount();
    const second = render(tree());
    await vi.waitFor(() => expect(second.container.textContent).toBe('Hello again'));
  });
});

describe('fetching ahead', () => {
  function idleWindow() {
    const waiting: (() => void)[] = [];
    vi.stubGlobal('requestIdleCallback', (work: () => void) => waiting.push(work));
    vi.stubGlobal('cancelIdleCallback', (id: number) => {
      waiting[id - 1] = () => {};
    });
    return waiting;
  }

  it('takes one part each idle moment, past one that fails', async () => {
    const waiting = idleWindow();
    const first = { preload: vi.fn(async () => Promise.reject(new Error('gone'))) };
    const second = { preload: vi.fn(async () => {}) };
    preloadWhenIdle([first, second]);
    expect(first.preload).not.toHaveBeenCalled();
    waiting[0]!();
    expect(first.preload).toHaveBeenCalledOnce();
    expect(second.preload).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]!();
    expect(second.preload).toHaveBeenCalledOnce();
  });

  it('stops when the window no longer wants it', () => {
    const waiting = idleWindow();
    const part = { preload: vi.fn(async () => {}) };
    preloadWhenIdle([part])();
    waiting[0]!();
    expect(part.preload).not.toHaveBeenCalled();
  });
});

describe('the palette before its code arrives', () => {
  beforeEach(() => {
    vi.resetModules();
    Object.assign(window, {
      viewer: {
        save: vi.fn(async () => {}),
        list: vi.fn(async () => ({ entries: [] })),
        settingsPatch: vi.fn(),
        onEvent: () => () => {},
      },
    });
    initialize({ home: '/fixture', platform: 'darwin', state: null, locations: [], openPaths: [] });
  });

  /** The palette module, arriving when the test says so; a plain field stands in for it. */
  async function heldPalette() {
    let arrive!: () => void;
    const arrived = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    vi.doMock('@/renderer/commands/CommandPalette', async () => {
      await arrived;
      return {
        CommandPalette: () => {
          const [query, setQuery] = useState('');
          return (
            <input
              autoFocus
              aria-label="Search commands"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          );
        },
      };
    });
    const { WindowPalette } = await import('@/renderer/app/late-parts');
    return { WindowPalette, arrive };
  }

  function open(Palette: Awaited<ReturnType<typeof heldPalette>>['WindowPalette']) {
    const onClose = vi.fn();
    render(
      <CommandsContext.Provider value={new CommandRegistry()}>
        <WorkspaceContext.Provider value={{} as WorkspaceController}>
          <Palette mode="commands" onMode={() => {}} onClose={onClose} />
        </WorkspaceContext.Provider>
      </CommandsContext.Provider>,
    );
    return onClose;
  }

  it('keeps what is typed and gives it to the palette', async () => {
    const { WindowPalette, arrive } = await heldPalette();
    open(WindowPalette);
    // an open dialog: no key reaches the plane behind it
    expect(document.querySelector('dialog[open]')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Commands', { selector: 'input' }), {
      target: { value: 'fra' },
    });
    arrive();
    const field = await screen.findByLabelText<HTMLInputElement>('Search commands');
    await vi.waitFor(() => expect(field.value).toBe('fra'));
    expect(document.querySelector('.palette-arriving')).toBeNull();
  });

  it('closes on Escape before it has arrived', async () => {
    const { WindowPalette } = await heldPalette();
    const onClose = open(WindowPalette);
    fireEvent(document.querySelector('dialog')!, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

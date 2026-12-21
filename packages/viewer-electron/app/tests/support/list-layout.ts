import { vi } from 'vitest';
import { mockElementBox } from './layout';

/** Gives a files plane's list, tiles and columns a size on a test page, so they draw their rows. */
export function stubListLayout(): void {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  mockElementBox(900, 720);
}

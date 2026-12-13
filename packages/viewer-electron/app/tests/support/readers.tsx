import { afterAll, afterEach, beforeAll, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { ComponentType } from 'react';
import type { FileEntry, ResourceRead } from '../../src/domain/contracts';
import type { PreviewContext } from '../../src/renderer/previews/contracts';
import { initialize } from '../../src/renderer/state/store';
import { mockElementBox } from './layout';
import { PreviewFrameFixture } from './preview-frame';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open');
  };
  // the text view reads the editor's font settings
  initialize({ home: '/fixtures', platform: 'darwin', locations: [], state: null, openPaths: [] });
  // virtualized lists measure their scroller; jsdom lays nothing out
  HTMLElement.prototype.getBoundingClientRect = () =>
    ({ width: 800, height: 800, top: 0, left: 0, right: 800, bottom: 800, x: 0, y: 0 }) as DOMRect;
  mockElementBox(800, 800);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(cleanup);
afterAll(() => vi.unstubAllGlobals());

export function context(
  name: string,
  text: string,
  read: Partial<ResourceRead> = {},
): PreviewContext {
  const extension = name.split('.').pop()!;
  const entry = {
    path: `/fixtures/${name}`,
    name,
    parent: '/fixtures',
    extension,
    mime: 'text/plain',
    size: text.length,
    kind: 'file',
    directory: false,
    identity: '1:1',
    modified: 1,
    created: 1,
    hidden: false,
  } as FileEntry;
  const reply: ResourceRead = { text, truncated: false, binary: false, ...read };
  return {
    resource: { id: 'resource', entry, url: '' } as unknown as PreviewContext['resource'],
    active: true,
    interactive: true,
    signal: new AbortController().signal,
    look: 'dark',
    services: { read: async () => reply } as unknown as PreviewContext['services'],
  };
}

export const show = (Preview: ComponentType<PreviewContext>, name: string, text: string) =>
  render(
    <PreviewFrameFixture>
      <Preview {...context(name, text)} />
    </PreviewFrameFixture>,
  );

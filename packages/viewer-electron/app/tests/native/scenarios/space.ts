/** The space around the planes. */
import { exists } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import type { SmokeWindow } from '@tests/native/smoke/engine';
import { blurActive } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

const paneRects = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-viewer-pane]'), (marker) => {
    const rect = marker.closest('[data-plurid-plane]')!.getBoundingClientRect();
    return {
      pane: marker.dataset.viewerPane!,
      left: Math.round(rect.left),
      top: Math.round(rect.top),
      right: Math.round(rect.right),
      bottom: Math.round(rect.bottom),
    };
  });

/** Views flown back to, tmux-style tiling, Explode folder and layout templates. */
export async function verifySpace(smoke: Smoke): Promise<void> {
  const { command, evaluate, until, click, key, paletteCommand, snapshot, savedState } = smoke;
  const blur = () => evaluate(pageCall(blurActive));
  const prefix = () => key('b', 'KeyB', 2);
  const camera = () =>
    evaluate(
      pageCall(() => {
        const camera = (window as unknown as SmokeWindow).__qaEngine.camera.get();
        return { x: Math.round(camera.offset.x), y: Math.round(camera.offset.y) };
      }),
    );
  const rects = () => evaluate(pageCall(paneRects));
  const tiles = async () => {
    const state = await savedState();
    const tiling = state.workspaces[0]!.tiling;
    const all = await rects();
    return (tiling?.panes ?? []).map((id) => all.find((rect) => rect.pane === id)!).filter(Boolean);
  };
  await blur();
  // ⌃⌥⌘1 saves the camera as view 1; after the camera moves, ⌥⌘1 flies back
  const start = await camera();
  await key('1', 'Digit1', 7);
  await until(
    () =>
      evaluate(
        pageCall(
          () =>
            (window as unknown as SmokeWindow).__qaEngine.bookmarks
              .get()
              .filter((entry) => entry.source === 'bookmark').length,
        ),
      ),
    (count) => count === 1,
    'view 1 saved',
  );
  await evaluate(
    pageCall(() =>
      (window as unknown as SmokeWindow).__qaEngine.camera.moveBy({ pan: { x: 320, y: 160 } }),
    ),
  );
  await until(camera, (now) => now.x !== start.x || now.y !== start.y, 'the camera moved');
  await key('1', 'Digit1', 5);
  await until(
    camera,
    (now) => Math.abs(now.x - start.x) <= 2 && Math.abs(now.y - start.y) <= 2,
    'flown back to view 1',
  );
  // ⌃B %: the folder and a copy side by side; ⌃B Space: stacked
  await prefix();
  await key('%', 'Digit5', 8);
  await until(
    tiles,
    (list) =>
      list.length === 2 &&
      Math.abs(list[0]!.top - list[1]!.top) <= 2 &&
      list[0]!.right < list[1]!.left,
    'two planes tiled side by side',
  );
  await snapshot('tiled.png');
  await prefix();
  await key(' ', 'Space');
  await until(
    tiles,
    (list) =>
      list.length === 2 &&
      Math.abs(list[0]!.left - list[1]!.left) <= 2 &&
      list[0]!.bottom < list[1]!.top,
    'stacked by the next layout',
  );
  // ⌃B e: the active folder's subfolders as planes; ⌃B E: gone again
  const count = async () => (await savedState()).workspaces[0]!.panes.length;
  const before = await count();
  await prefix();
  await key('e', 'KeyE');
  await until(count, (now) => now >= before + 3, 'subfolders opened as planes');
  await snapshot('exploded.png');
  await prefix();
  await key('E', 'KeyE', 8);
  await until(count, (now) => now === before, 'exploded planes collapsed');
  // a template of the planes in view, opened again tiled
  await paletteCommand('Save Layout as Template…');
  await until(() => evaluate(exists('dialog[open] input')), Boolean, 'the template name dialog');
  await command('Input.insertText', { text: 'Pair' });
  await click('dialog[open] footer .primary');
  await until(
    () =>
      evaluate(
        pageCall(() => window.viewer.settingsGet().then((value) => value.settings.layouts.length)),
      ),
    (layouts) => layouts === 1,
    'the template saved',
  );
  const panes = await count();
  await paletteCommand('Open Layout “Pair”');
  await until(count, (now) => now === panes + 2, 'the template opened its planes');
  await until(tiles, (list) => list.length === 2, 'the template’s planes tiled');
  await prefix();
  await key('!', 'Digit1', 8);
  await until(
    () => savedState().then((state) => !state.workspaces[0]!.tiling),
    Boolean,
    'tiling stopped',
  );
  console.log(
    'Space: a view flown back to, tiling split and relaid, Explode and Collapse, and a layout template.',
  );
}

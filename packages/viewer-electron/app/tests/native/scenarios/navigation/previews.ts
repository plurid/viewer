/** Quick Preview of every kind of generated file, broken ones included. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { exists } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import type { SmokeWindow } from '@tests/native/smoke/engine';
import { fileSelector } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** Plays the open preview's media muted, kept as `window.__qaMedia` to check after closing. */
function playPreviewMedia() {
  const media = document.querySelector<HTMLMediaElement>('dialog audio, dialog video');
  (window as unknown as SmokeWindow).__qaMedia = media;
  media!.muted = true;
  return media!.play();
}

export async function verifyModelPreviews(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, text, click, preview, closePreview, snapshot } = smoke;
  await click(fileSelector(path.join(fixture.files, 'Models')), 2);
  await until(text, (value) => value.includes('Triangle.glb'), 'model folder');
  await click(fileSelector(path.join(fixture.files, 'Models', 'Triangle alias.glb')));
  assert.equal(
    await evaluate(pageCall(() => document.querySelector('.symlink-mark')?.tagName)),
    'svg',
  );
  await snapshot('selected-alias-dark.png');
  for (const extension of ['glb', 'gltf', 'obj', 'stl', 'fbx']) {
    await preview(
      path.join(fixture.files, 'Models', `Triangle.${extension}`),
      '1 mesh · 1 triangle · 3 vertices',
    );
    await closePreview();
  }
  await preview(path.join(fixture.files, 'Models', 'Malformed.glb'), "Can't show this model");
  await closePreview();
  await preview(path.join(fixture.files, 'Models', 'Missing-assets.gltf'), "Can't show this model");
  await closePreview();
}

export async function verifyDocumentPreviews(smoke: Smoke): Promise<void> {
  const {
    fixture,
    command,
    evaluate,
    until,
    text,
    click,
    paletteCommand,
    preview,
    closePreview,
    snapshot,
  } = smoke;
  await paletteCommand('Parent Folder');
  await until(text, (value) => value.includes('Reference files.zip'), 'return to Studio');
  await click(fileSelector(path.join(fixture.files, 'Documents')), 2);
  await until(text, (value) => value.includes('Project brief.pdf'), 'documents');
  await preview(path.join(fixture.files, 'Documents', 'Project notes.md'), 'A wider view');
  await closePreview();
  await preview(path.join(fixture.files, 'Documents', 'Book.epub'), 'A local chapter fixture.');
  assert.equal(
    await evaluate(pageCall(() => (window as unknown as SmokeWindow).__epubUnsafe === undefined)),
    true,
  );
  await snapshot('epub-native.png');
  await closePreview();
  await preview(path.join(fixture.files, 'Documents', 'Project brief.pdf'), 'Searchable PDF text');
  await click('[aria-label="Find"]');
  await click('[aria-label="Find text"]');
  await command('Input.insertText', { text: 'Searchable' });
  await until(text, (value) => value.includes('Found on 1 page'), 'PDF text search');
  await closePreview();
}

export async function verifyArchivePreviews(smoke: Smoke): Promise<void> {
  const { fixture, until, text, click, paletteCommand, preview, closePreview } = smoke;
  await paletteCommand('Parent Folder');
  await until(text, (value) => value.includes('Reference files.zip'), 'Studio archive files');
  for (const extension of ['zip', 'tar', 'tar.gz']) {
    await preview(path.join(fixture.files, `Reference files.${extension}`), 'notes.md');
    await click('dialog .archive-row');
    await until(
      text,
      (value) =>
        value.includes(
          extension === 'zip' ? 'Local archive preview' : 'An entry preview without extraction.',
        ),
      'archive entry',
    );
    await click('[aria-label="Back to archive"]');
    await closePreview();
  }
}

export async function verifyDataPreviews(smoke: Smoke): Promise<void> {
  const {
    fixture,
    evaluate,
    until,
    text,
    click,
    paletteCommand,
    preview,
    closePreview,
    appearance,
    snapshot,
  } = smoke;
  await click(fileSelector(path.join(fixture.files, 'Data')), 2);
  await until(text, (value) => value.includes('Inventory.csv'), 'data');
  await preview(path.join(fixture.files, 'Data', 'Materials.json'), 'materials');
  await click('[aria-label="Expand materials"]');
  await click('[aria-label="Expand 0"]');
  await until(text, (value) => value.includes('Brushed aluminum'), 'expanded JSON tree');
  await closePreview();
  await appearance('light');
  await preview(path.join(fixture.files, 'Data', 'Materials.json'), 'materials');
  assert.ok(
    await evaluate(exists('[aria-label="Collapse materials"]')),
    'Data tree expansion is retained when Quick Preview reopens.',
  );
  await until(text, (value) => value.includes('Brushed aluminum'), 'light JSON tree');
  await snapshot('json-light.png');
  await closePreview();
  await paletteCommand('Parent Folder');
  await until(
    () => evaluate(exists(fileSelector(path.join(fixture.files, 'Source')))),
    (present) => present,
    'return before light code',
  );
  await click(fileSelector(path.join(fixture.files, 'Source')), 2);
  await until(text, (value) => value.includes('workspace.ts'), 'source code folder');
  await preview(path.join(fixture.files, 'Source', 'workspace.ts'), 'export interface Workspace');
  await snapshot('code-light.png');
  await closePreview();
  await paletteCommand('Parent Folder');
  await until(
    () => evaluate(exists(fileSelector(path.join(fixture.files, 'Data')))),
    (present) => present,
    'return before data',
  );
  await click(fileSelector(path.join(fixture.files, 'Data')), 2);
  await until(text, (value) => value.includes('Inventory.csv'), 'return to data folder');
  await appearance('dark');
  await preview(path.join(fixture.files, 'Data', 'Inventory.csv'), 'Small, medium');
  await closePreview();
  await preview(path.join(fixture.files, 'Data', 'Malformed.json'), 'Invalid JSON');
  await closePreview();
}

export async function verifyImagePreviews(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, text, click, paletteCommand, preview, closePreview } = smoke;
  await paletteCommand('Parent Folder');
  await until(
    text,
    (value) => value.includes('Reference files.zip'),
    'return before image preview',
  );
  await click(fileSelector(path.join(fixture.files, 'Images')), 2);
  await until(text, (value) => value.includes('Color.png'), 'images');
  await preview(path.join(fixture.files, 'Images', 'Color.png'), '64 × 64');
  await click('.quick-preview-dialog > header [aria-label="More actions"]');
  await until(
    () => evaluate(exists('[data-menu-id="preview.zoom-in"]')),
    (present) => present,
    'the picture’s zoom in “…”',
  );
  await click('[data-menu-id="preview.zoom-in"]');
  await until(
    () =>
      evaluate(
        pageCall(
          () => document.querySelector<HTMLElement>('dialog .image-stage img')!.style.transform,
        ),
      ),
    (transform) => transform.includes('scale(1.25)'),
    'the picture a quarter larger',
  );
  await closePreview();
  await preview(path.join(fixture.files, 'Images', 'Reference.svg'), '800 × 600');
  await closePreview();
}

export async function verifyMediaPreviews(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, text, click, paletteCommand, preview, closePreview, snapshot } =
    smoke;
  await paletteCommand('Parent Folder');
  await until(
    text,
    (value) => value.includes('Reference files.zip'),
    'return before media preview',
  );
  await click(fileSelector(path.join(fixture.files, 'Media')), 2);
  await until(text, (value) => value.includes('Tone.wav'), 'media');
  for (const [file, kind] of [
    ['Tone.wav', 'WAV audio'],
    ['Color.webm', 'WebM movie'],
  ] as const) {
    await preview(path.join(fixture.files, 'Media', file), kind);
    await until(
      () =>
        evaluate(
          pageCall(
            () =>
              document.querySelector<HTMLMediaElement>('dialog audio, dialog video')?.duration || 0,
          ),
        ),
      (value) => value >= 1,
      `decoded ${file}`,
    );
    await evaluate(pageCall(playPreviewMedia));
    await closePreview();
    assert.equal(
      await evaluate(
        pageCall(() => {
          const media = (window as unknown as SmokeWindow).__qaMedia!;
          return media.paused && !media.hasAttribute('src');
        }),
      ),
      true,
    );
    await evaluate(
      pageCall(() => {
        (window as unknown as SmokeWindow).__qaMedia = null;
      }),
    );
  }
  await preview(
    path.join(fixture.files, 'Media', 'Malformed.mkv'),
    "Can't convert this video to play here",
  );
  assert.equal(await evaluate(exists('.quick-preview .native-open-actions')), true);
  await snapshot('desktop-native-media-error.png');
  await evaluate(
    pageCall(() =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('.quick-preview button'))
        .find((button) => button.textContent.trim() === 'Try Again')!
        .click(),
    ),
  );
  await until(
    text,
    (value) => value.includes("Can't convert this video to play here"),
    'media retry recovery',
  );
  await closePreview();
  await paletteCommand('Parent Folder');
  await until(text, (value) => value.includes('Reference files.zip'), 'return after media');
}

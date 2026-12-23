/** Edges that must line up: list columns, the Quick Preview footer and Settings fields. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pressKey } from '@tests/native/runtime/keyboard';
import {
  click as clickElement,
  countOf,
  focus,
  patchSettings,
  textOf,
} from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { openSettings, pageLook } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** Each shown column heading's text edge minus its first row's: left edges, right for Size. */
function columnOffsets() {
  const head = document.querySelector('.file-head')!,
    row = document.querySelector('.file-row')!;
  const targets: Record<string, string> = {
    name: '.filename',
    modified: '.file-date',
    created: '.file-created',
    kind: '.file-kind',
    extension: '.file-extension',
    size: '.file-size',
  };
  const textRect = (element: Element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getBoundingClientRect();
  };
  return Array.from(head.children as HTMLCollectionOf<HTMLElement>).flatMap((cell) => {
    if (getComputedStyle(cell).display === 'none') return [];
    const column = cell.dataset.column!;
    const heading = textRect(
        cell.querySelector('.column-heading-text') ?? cell.querySelector('.column-label')!,
      ),
      value = textRect(row.querySelector(targets[column]!)!);
    return {
      name: cell.textContent.trim(),
      delta: column === 'size' ? heading.right - value.right : heading.left - value.left,
    };
  });
}

/** The focused control's label, keyboard focus and colours, beside the theme's accent and fill. */
function focusedControl() {
  const button = document.activeElement!,
    style = getComputedStyle(button);
  const swatch = document.createElement('span');
  swatch.style.color = 'var(--accent)';
  swatch.style.background = 'var(--raised)';
  document.body.append(swatch);
  const accent = getComputedStyle(swatch).color,
    raised = getComputedStyle(swatch).backgroundColor;
  swatch.remove();
  return {
    label: button.textContent.trim(),
    keyboard: button.matches(':focus-visible'),
    outline: style.outlineStyle,
    color: style.color,
    accent,
    background: style.backgroundColor,
    raised,
  };
}

export async function verifyListAlignment(smoke: Smoke): Promise<void> {
  const { evaluate, snapshot } = smoke;

  const measure = () => evaluate(pageCall(columnOffsets));
  for (const width of [960, 640, 420]) {
    await evaluate(
      pageCall((width: number) => {
        const explorer = document.querySelector<HTMLElement>('.folder-explorer')!;
        explorer.style.width = width + 'px';
        explorer.style.flex = 'none';
      }, width),
    );
    for (const overflow of [false, true]) {
      await evaluate(
        pageCall(
          (height: number) => {
            const list = document.querySelector<HTMLElement>('.file-scroll')!;
            list.style.flex = 'none';
            list.style.height = height + 'px';
            list.scrollTop = 0;
          },
          overflow ? 72 : 460,
        ),
      );
      await delay(100);
      const columns = await measure();
      for (const column of columns)
        assert.ok(
          Math.abs(column.delta) < 1,
          `${width}px, overflow ${overflow}, ${column.name}: offset ${column.delta}px`,
        );
      assert.equal(
        await evaluate(
          pageCall(() => {
            const list = document.querySelector('.file-scroll')!;
            return list.scrollWidth > list.clientWidth;
          }),
        ),
        false,
      );
      assert.equal(
        await evaluate(
          pageCall(() => {
            const list = document.querySelector('.file-scroll')!;
            return list.scrollHeight > list.clientHeight;
          }),
        ),
        overflow,
      );
      console.log('List alignment:', { width, overflow, columns });
    }
  }
  await evaluate(
    pageCall(() => {
      const explorer = document.querySelector<HTMLElement>('.folder-explorer')!.style,
        list = document.querySelector<HTMLElement>('.file-scroll')!.style;
      explorer.removeProperty('width');
      explorer.removeProperty('flex');
      list.removeProperty('height');
      list.removeProperty('flex');
    }),
  );
  await snapshot('desktop-native-list-alignment.png');
}

export async function verifyPreviewFooter(smoke: Smoke): Promise<void> {
  const {
    fixture,
    evaluate,
    until,
    preview,
    closePreview,
    resizeWindow,
    restoreWindowSize,
    snapshot,
  } = smoke;

  const file = path.join(fixture.files, 'README.md');
  const choices = await evaluate(
    pageCall((file: string) => window.viewer.applications([file]), file),
  );
  await preview(file, 'Synthetic files for local Viewer verification.');
  await until(
    () => evaluate(textOf('.quick-preview .open-default-button')),
    (label) => label === (choices.defaultName ? `Open in ${choices.defaultName}` : 'Open'),
    'the Quick Preview open control names the actual default application',
  );
  assert.equal(await evaluate(countOf('.wide-dialog footer')), 1);
  assert.equal(await evaluate(countOf('.quick-preview .preview-info')), 0);
  assert.equal(await evaluate(countOf('.wide-dialog [aria-label="Open file in default app"]')), 0);
  await snapshot('desktop-native-quick-preview-footer.png');
  await resizeWindow(780, 560);
  const bounds = await evaluate(
    pageCall(() => {
      const footer = document.querySelector('.quick-preview-footer')!;
      return {
        overflow: footer.scrollWidth > footer.clientWidth,
        bottom: footer.getBoundingClientRect().bottom,
        height: innerHeight,
      };
    }),
  );
  assert.equal(bounds.overflow, false);
  assert.ok(bounds.bottom <= bounds.height);
  await snapshot('desktop-native-quick-preview-footer-minimum.png');
  await restoreWindowSize();
  await closePreview();
}

export async function verifySettingsScroll(smoke: Smoke): Promise<void> {
  const {
    evaluate,
    until,
    click,
    snapshot,
    settingsCommand,
    settingsEvaluate,
    openSettingsProbe,
    tab,
  } = smoke;

  await evaluate(pageCall(openSettings));
  await openSettingsProbe();
  await tab('Actions');
  const rectangles = () =>
    settingsEvaluate(
      pageCall(() =>
        Array.from(document.querySelectorAll('.settings-recipe summary')).flatMap((element) => {
          const rect = element.getBoundingClientRect();
          return [rect.x, rect.width];
        }),
      ),
    );
  const collapsed = await rectangles();
  await settingsEvaluate(clickElement('.settings-recipe summary'));
  await until(
    () =>
      settingsEvaluate(
        pageCall(() => {
          const page = document.querySelector('.settings-page')!;
          return page.scrollHeight > page.clientHeight;
        }),
      ),
    Boolean,
    'expanded Actions require scrolling',
  );
  assert.deepEqual(
    await rectangles(),
    collapsed,
    'A scrollbar must not move Settings fields sideways',
  );
  await snapshot('desktop-native-settings-actions-expanded.png');
  await settingsEvaluate(clickElement('.settings-recipe summary'));
  assert.deepEqual(await rectangles(), collapsed);
  await snapshot('desktop-native-settings-actions-collapsed.png');
  const initialAppearance = await settingsEvaluate(
    pageCall(() => window.viewer.settingsGet().then((snapshot) => snapshot.settings.appearance)),
  );
  await settingsCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  for (const appearance of ['dark', 'light']) {
    await settingsEvaluate(patchSettings({ path: 'settings.appearance', value: appearance }));
    await until(
      () => settingsEvaluate(pageCall(pageLook)),
      (look) => look === appearance,
      'Settings focus appearance',
    );
    await settingsEvaluate(focus('.settings-navigation button'));
    await pressKey(settingsCommand, { key: 'Tab', code: 'Tab', virtualKeyCode: 9 });
    const focused = await settingsEvaluate(pageCall(focusedControl));
    assert.equal(focused.label, 'Navigation', 'Tab must move to the next Settings control');
    assert.equal(focused.keyboard, true);
    assert.equal(focused.outline, 'none', 'Keyboard feedback must preserve the ring-free design');
    assert.equal(
      focused.background,
      focused.raised,
      'Keyboard focus must visibly fill its control',
    );
    assert.equal(focused.color, focused.accent);
    await snapshot(`desktop-native-settings-keyboard-focus-${appearance}.png`);
  }
  await settingsEvaluate(patchSettings({ path: 'settings.appearance', value: initialAppearance }));
  await click('dialog [aria-label="Close"]');
}

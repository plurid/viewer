// @vitest-environment jsdom
/** A preview's file is named once, whole or cut once in its middle, with its extension. */
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PreviewFacts } from '@/renderer/previews/PreviewFileInfo';
import { Dialog } from '@/renderer/ui/primitives';

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('titles a dialog with a file name that keeps its extension', () => {
  const name = 'Quarterly engineering review.pdf';
  const { container } = render(<Dialog title={name} fileTitle onClose={() => {}} children="" />);
  expect(
    container.querySelector('dialog > header [data-file-name]')?.getAttribute('data-file-name'),
  ).toBe(name);
  cleanup();
  const plain = render(<Dialog title="Volumes" onClose={() => {}} children="" />);
  expect(plain.container.querySelector('dialog > header [data-file-name]')).toBeNull();
});

it('counts the parts of a pixel that rounding hides, so the name is cut only once', () => {
  // each letter is 7.4 px, which offsetWidth rounds: four of them hide more than a pixel
  const exact = (element: Element) =>
    element.matches('.preview-file-info') ? 220.4 : (element.textContent?.length ?? 0) * 7.4;
  const styles = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
    const style = styles(element);
    return new Proxy(style, {
      get: (target, key) =>
        key === 'width' ? `${exact(element)}px` : (Reflect.get(target, key) as unknown),
    });
  });
  for (const measure of ['offsetWidth', 'scrollWidth', 'clientWidth'] as const)
    vi.spyOn(HTMLElement.prototype, measure, 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return Math.floor(exact(this));
    });
  const { container } = render(
    <PreviewFacts name="Quarterly engineering version.jpg" kind="Image" size="2.1 MB" />,
  );
  const parts = [
    container.querySelector('.preview-filename:not(.preview-info-measure)')!,
    ...container.querySelectorAll(
      '.preview-file-details:not(.preview-info-measure) > .preview-file-detail',
    ),
  ];
  expect(parts[0]!.textContent).toMatch(/^Q.*….*\.jpg$/);
  expect(parts.reduce((total, part) => total + exact(part), 0)).toBeLessThanOrEqual(220.4);
});

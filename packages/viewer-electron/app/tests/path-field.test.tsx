// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ViewerAPI } from '../src/domain/contracts';
import { CopyButton, PathField, copyFeedbackDuration } from '../src/renderer/ui/primitives';

const path = '/fixtures/Job 1042/drawing (final).pdf';
const copyPaths = vi.fn<ViewerAPI['copyPaths']>(async () => {});
const writeText = vi.fn<ViewerAPI['clipboardWriteText']>(async () => {});
const browserWrite = vi.fn(async () => {
  throw new Error('Write permission denied.');
});

beforeEach(() => {
  vi.useFakeTimers();
  window.viewer = { copyPaths, clipboardWriteText: writeText } as unknown as ViewerAPI;
  Object.assign(navigator, { clipboard: { writeText: browserWrite } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** What the copy button's live region says. */
const announced = () => document.querySelector('[aria-live="polite"]')!;

/** Clicks and lets the copy's promise settle. */
async function press(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
  });
}

it('selects the whole path with one click, and a copy of it is the whole path', () => {
  const view = render(<PathField path={path} />);
  const text = view.container.querySelector<HTMLElement>('.path-text')!;
  expect(text.querySelector('.path-label-text')!.textContent).toBe(path);
  fireEvent.click(text);
  expect(text.contains(window.getSelection()!.anchorNode)).toBe(true);
  const setData = vi.fn();
  fireEvent.copy(text, { clipboardData: { setData } });
  expect(setData).toHaveBeenCalledWith('text/plain', path);
});

it('copies the path as a path, says Copied, then returns', async () => {
  render(<PathField path={path} />);
  const button = screen.getByRole('button', { name: 'Copy path' });
  expect(button.getAttribute('aria-describedby')).toBeTruthy();
  const described = document.getElementById(button.getAttribute('aria-describedby')!)!;
  expect(described.querySelector('.visually-hidden')!.textContent).toBe(path);
  await press(button);
  expect(copyPaths).toHaveBeenCalledWith([path]);
  expect(writeText).not.toHaveBeenCalled();
  expect(button.title).toBe('Copied');
  expect(announced().textContent).toBe('Copied');
  act(() => {
    vi.advanceTimersByTime(copyFeedbackDuration);
  });
  expect(button.title).toBe('Copy path');
  expect(announced().textContent).toBe('');
});

it('reports a failed copy and says why', async () => {
  copyPaths.mockRejectedValueOnce(new Error('The pasteboard is unavailable.'));
  const onError = vi.fn();
  render(<PathField path={path} onError={onError} />);
  const button = screen.getByRole('button', { name: 'Copy path' });
  await press(button);
  expect(onError).toHaveBeenCalledWith(new Error('The pasteboard is unavailable.'));
  expect(button.title).toBe('Not copied. The pasteboard is unavailable.');
  expect(announced().textContent).toBe('Not copied. The pasteboard is unavailable.');
  act(() => {
    vi.advanceTimersByTime(copyFeedbackDuration);
  });
  expect(button.title).toBe('Copy path');
});

it('makes the reason a text copy failed visible and clears it on a successful retry', async () => {
  writeText.mockRejectedValueOnce(new Error('The pasteboard is unavailable.'));
  render(
    <CopyButton appearance="text" label="Copy key" copy={{ text: 'key' }} onError={() => {}} />,
  );
  const button = screen.getByRole('button', { name: 'Copy key' });
  await press(button);
  expect(button.title).toContain('The pasteboard is unavailable.');
  expect(announced().classList.contains('visually-hidden')).toBe(false);
  await press(button);
  expect(button.textContent).toBe('Copied');
  expect(announced().classList.contains('visually-hidden')).toBe(true);
});

it('copies text through the desktop when browser clipboard writes are denied', async () => {
  render(<CopyButton appearance="text" label="Copy output" copy={{ text: 'exit 0' }} />);
  const button = screen.getByRole('button', { name: 'Copy output' });
  await press(button);
  expect(writeText).toHaveBeenCalledWith('exit 0');
  expect(browserWrite).not.toHaveBeenCalled();
  expect(copyPaths).not.toHaveBeenCalled();
  expect(button.textContent).toBe('Copied');
  // a second copy restarts the moment rather than ending with the first one's timer
  act(() => {
    vi.advanceTimersByTime(copyFeedbackDuration - 100);
  });
  await press(button);
  act(() => {
    vi.advanceTimersByTime(200);
  });
  expect(button.textContent).toBe('Copied');
  act(() => {
    vi.advanceTimersByTime(copyFeedbackDuration);
  });
  expect(button.textContent).toBe('Copy output');
});

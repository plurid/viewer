/** Hides or shows the test document's window, as macOS does when it is covered or minimized. */
export function showWindow(shown: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => !shown });
  document.dispatchEvent(new Event('visibilitychange'));
}

/** Page functions that several scenarios share. Each runs in the page, through `pageCall`. */
import type { SavedState } from '@/domain/contracts';

export const bodyText = () => document.body.innerText;

export const openSettings = () => window.viewer.openSettings();

export const viewerJobs = () => window.viewer.jobs();

export const activeLabel = () => document.activeElement?.getAttribute('aria-label') ?? '';

export const searchingCommands = () =>
  document.activeElement?.getAttribute('aria-label') === 'Search commands';

export const searchingActions = () =>
  document.activeElement?.getAttribute('aria-label') === 'Search actions';

export const pageLook = () => document.documentElement.dataset.look;

export const saveState = (state: SavedState) => window.viewer.save(state);

export const fileSelector = (file: string) => `[data-file-path=${JSON.stringify(file)}]`;

/** The centre of the first match and whether a pointer there reaches it; refuses a missing one. */
export function hitPoint(selector: string) {
  const element = document.querySelector(selector);
  if (!element) throw new Error('Missing control: ' + selector);
  const rect = element.getBoundingClientRect();
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  const target = document.elementFromPoint(x, y);
  return { x, y, hit: element.contains(target), target: target?.outerHTML.slice(0, 1000) };
}

export const settingsRevision = () => window.viewer.settingsGet().then((value) => value.revision);

/** The `data-file-path` of every match. */
export const filePaths = (selector: string) =>
  Array.from(document.querySelectorAll<HTMLElement>(selector), (row) => row.dataset.filePath!);

export const focusOutline = () => getComputedStyle(document.activeElement!).outlineStyle;

/** The centre of the first match. */
export function centreOf(selector: string) {
  const rect = document.querySelector(selector)!.getBoundingClientRect();
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** The command palette's query and its selected result. */
export function paletteState() {
  return {
    query: document.querySelector('[aria-label="Search commands"]')?.getAttribute('value') || '',
    selected: document.querySelector('.command-result[aria-selected="true"]')?.textContent || '',
  };
}

export const blurActive = () =>
  document.activeElement instanceof HTMLElement && document.activeElement.blur();

export const commandLineFocused = () =>
  document.activeElement?.getAttribute('aria-label') === 'Command line';

export const commandLineClosed = () => !document.querySelector('input[aria-label="Command line"]');

export const indexStatus = () => window.viewer.indexStatus();

export const epubCount = (root: string) =>
  window.viewer
    .indexedQuery({ query: 'Book ext:epub', root })
    .then((result) => result.entries.length);

/** Three rapid double-clicks on a row, as repeated activation sends them. */
export function activateThrice(row: string) {
  const element = document.querySelector(row)!;
  for (let count = 0; count < 3; count++)
    element.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
}

/** A point where the pointer reaches the first match, its centre when that is free, or null. */
export function exposedPoint(selector: string) {
  const element = document.querySelector(selector);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  if (element.contains(document.elementFromPoint(centre.x, centre.y))) return centre;
  for (let y = rect.top + 1; y < rect.bottom; y += 2)
    for (let x = rect.left + 1; x < rect.right; x += 2)
      if (element.contains(document.elementFromPoint(x, y))) return { x, y };
  return null;
}

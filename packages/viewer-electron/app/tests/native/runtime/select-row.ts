import { pageCall } from './page-function';

export function selectRow(file: string) {
  return pageCall(selectFileRow, file);
}

/** Scrolls the virtualized list until `file`'s row renders, then selects it. */
async function selectFileRow(file: string): Promise<boolean> {
  const scroll = document.querySelector<HTMLElement>('.folder-explorer .file-scroll')!;
  if (!scroll.clientHeight) return false;
  for (let top = 0; top <= scroll.scrollHeight; top += scroll.clientHeight / 2) {
    scroll.scrollTop = top;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const row = [...document.querySelectorAll<HTMLElement>('[data-file-path]')].find(
      (element) => element.dataset.filePath === file,
    );
    if (row) {
      row.click();
      document.querySelector<HTMLElement>('.folder-explorer')!.focus();
      return true;
    }
  }
  return false;
}

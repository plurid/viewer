import { currentLanguage } from '@/domain/language/text';

/** Languages read from right to left. The styles are in styles/right-to-left.css. */
const rightToLeftLanguages: ReadonlySet<string> = new Set(['ar']);
export const readsRightToLeft = (): boolean =>
  rightToLeftLanguages.has(currentLanguage().split('-')[0]!);

/** A distance to the right, as one along the line of reading: what a dragged edge adds. */
export const alongReading = (distance: number): number =>
  readsRightToLeft() ? -distance : distance;

/** The arrow key that means the same in a left-to-right layout: ← goes on in Arabic. */
export function readingKey(key: string): string {
  if (!readsRightToLeft()) return key;
  return key === 'ArrowLeft' ? 'ArrowRight' : key === 'ArrowRight' ? 'ArrowLeft' : key;
}

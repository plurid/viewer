import { currentLanguage } from '@/domain/language/text';

/** A moment of today as a comparison names it: "14:02". */
export const clock = (time: number): string =>
  new Date(time).toLocaleTimeString(currentLanguage(), { hour: '2-digit', minute: '2-digit' });

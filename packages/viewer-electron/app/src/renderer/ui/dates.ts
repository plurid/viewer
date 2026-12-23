import { currentLanguage } from '@/domain/language/text';

const moment = new Intl.DateTimeFormat(currentLanguage(), {
  dateStyle: 'medium',
  timeStyle: 'medium',
});
const clock = new Intl.DateTimeFormat(currentLanguage(), { timeStyle: 'medium' });
const log = new Intl.DateTimeFormat(currentLanguage(), {
  timeStyle: 'medium',
  hourCycle: 'h23',
});
const day = new Intl.DateTimeFormat(currentLanguage(), { dateStyle: 'medium' });

/** A date and time in the language Viewer speaks, as the file lists write theirs, with seconds. */
export const fullDate = (time: number): string => moment.format(time);
/** The time alone, with seconds, for something of the last hours. */
export const fullTime = (time: number): string => clock.format(time);
/** The time alone on a 24-hour clock, for the rows of a log, whose times line up. */
export const logTime = (time: number): string => log.format(time);
/** The day alone, for a list that keeps one line. */
export const fullDay = (time: number): string => day.format(time);

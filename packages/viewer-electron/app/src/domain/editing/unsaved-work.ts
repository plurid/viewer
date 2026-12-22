import { tr } from '@/domain/language/text';
/** Work that lives in a window's memory until the person saves it: Quit and Close ask about it. */
export interface UnsavedWork {
  kind: 'form' | 'subtitles';
  /** The file it was made from. */
  name: string;
}

/** What Quit and Close say would be lost. */
export function unsavedWorkQuestion(work: readonly UnsavedWork[]): {
  message: string;
  detail: string;
} {
  const forms = work.filter((item) => item.kind === 'form').length;
  const [first] = work;
  if (forms === work.length)
    return {
      message:
        work.length === 1
          ? tr('“{name}” is filled in, and its copy isn’t saved.', { name: first!.name })
          : tr('{count} PDFs are filled in, and their copies aren’t saved.', {
              count: work.length,
            }),
      detail: tr('What you filled in is lost unless you save a copy first.'),
    };
  if (!forms)
    return {
      message:
        work.length === 1
          ? tr('The subtitles of “{name}” aren’t saved.', { name: first!.name })
          : tr('The subtitles of {count} recordings aren’t saved.', { count: work.length }),
      detail: tr('They are lost unless you save them first.'),
    };
  return {
    message: tr('Filled-in PDFs and subtitles aren’t saved.'),
    detail: tr('They are lost unless you save them first.'),
  };
}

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
          ? `“${first!.name}” is filled in, and its copy isn’t saved.`
          : `${work.length} PDFs are filled in, and their copies aren’t saved.`,
      detail: 'What you filled in is lost unless you save a copy first.',
    };
  if (!forms)
    return {
      message:
        work.length === 1
          ? `The subtitles of “${first!.name}” aren’t saved.`
          : `The subtitles of ${work.length} recordings aren’t saved.`,
      detail: 'They are lost unless you save them first.',
    };
  return {
    message: 'Filled-in PDFs and subtitles aren’t saved.',
    detail: 'They are lost unless you save them first.',
  };
}

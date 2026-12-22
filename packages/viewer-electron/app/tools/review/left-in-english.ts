/**
 * What a run with `--language` still shows in English. The check reads words, so names of files
 * and other sample data are listed too: the list is for a person to read, not a pass or a failure.
 */
import type { Catalog } from '@/domain/language/text';
import { pageCall } from '@tests/native/runtime/page-function';

/** Every text and control name the page shows, once each. */
export const shownTexts = () =>
  pageCall(() => {
    // file names, documents, code and terminals are the person's own words
    const content = '[data-file-path], .help-plane article, .cm-content, .xterm, script, style';
    const texts = new Set<string>();
    const add = (text: string | null | undefined) => {
      const line = text?.replace(/\s+/g, ' ').trim();
      if (line) texts.add(line);
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (parent && !parent.closest(content) && parent.checkVisibility()) add(node.nodeValue);
    }
    for (const element of document.querySelectorAll('[aria-label], [title], [placeholder]')) {
      if (element.closest(content) || !element.checkVisibility()) continue;
      for (const name of ['aria-label', 'title', 'placeholder']) add(element.getAttribute(name));
    }
    return [...texts];
  });

const wordsOf = (text: string) =>
  text
    .replace(/\{\w+\}/g, ' ')
    .toLowerCase()
    .match(/\p{L}{3,}/gu) ?? [];

/** The texts with a word the English interface uses and the translated one never does. */
export function leftInEnglish(texts: readonly string[], catalog: Catalog): string[] {
  const translated = new Set(
    [
      ...Object.values(catalog.texts),
      ...Object.values(catalog.counted).flatMap((forms) => Object.values(forms)),
    ].flatMap(wordsOf),
  );
  const english = new Set(
    [...Object.keys(catalog.texts), ...Object.keys(catalog.counted)]
      .flatMap(wordsOf)
      .filter((word) => !translated.has(word)),
  );
  return texts.filter((text) => wordsOf(text).some((word) => english.has(word)));
}

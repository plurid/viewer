import { loadCatalog } from '@/domain/language/languages';
import { setCatalog } from '@/domain/language/text';

/** A worker has its own copy of every module, so it loads the interface's language itself. The
 * window names each worker after its language (`name: currentLanguage()`). */
const loaded = loadCatalog(self.name).then(setCatalog, () => {});

/** Answers each message, in order, once the language is there. A failure `handle` lets through
 * reaches the window as the worker's error, as it would from a plain handler. */
export function receiveMessages<Request>(handle: (event: MessageEvent<Request>) => unknown): void {
  self.onmessage = (event: MessageEvent<Request>) => {
    loaded
      .then(() => handle(event))
      .catch((error: unknown) => {
        setTimeout(() => {
          throw error;
        });
      });
  };
}

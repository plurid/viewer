import { receiveMessages } from '@/renderer/worker-language';
import { readManuscript } from '@/domain/previews/bibliography/manuscript';
import { readBibliography } from '@/domain/previews/bibliography/read';

receiveMessages(
  (event: MessageEvent<{ id: number; text: string; extension: string; manuscript?: boolean }>) => {
    const { id, text, extension } = event.data;
    self.postMessage({
      id,
      value: event.data.manuscript
        ? readManuscript(text, extension)
        : readBibliography(text, extension),
    });
  },
);

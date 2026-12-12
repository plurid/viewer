import { readBibliography } from '../../domain/previews/bibliography/read';

self.onmessage = (event: MessageEvent<{ id: number; text: string; extension: string }>) => {
  const { id, text, extension } = event.data;
  self.postMessage({ id, value: readBibliography(text, extension) });
};

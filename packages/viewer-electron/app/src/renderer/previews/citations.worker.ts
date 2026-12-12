import type { Reference } from '../../domain/previews/bibliography/reference';
import { exportRecords } from '../../domain/previews/bibliography/keys';
import { citations } from '../../domain/previews/bibliography/citations';
import { styles, convert } from '../../domain/previews/bibliography/convert';
import { errorMessage } from '../../domain/errors';

self.onmessage = (event: MessageEvent<{ id: number; entries: Reference[]; format: string }>) => {
  const { id, format } = event.data;
  try {
    const entries = exportRecords(event.data.entries);
    const value = styles.includes(format) ? citations(entries, format) : convert(entries, format);
    if (!value.trim()) throw new Error('There is too little information to format this reference.');
    if (value.length > 16 * 1024 * 1024)
      throw new Error('Filter the references to fit the 16 MB clipboard limit.');
    self.postMessage({ id, value });
  } catch (error) {
    self.postMessage({ id, error: errorMessage(error) });
  }
};

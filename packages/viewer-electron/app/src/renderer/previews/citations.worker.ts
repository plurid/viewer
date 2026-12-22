import { receiveMessages } from '@/renderer/worker-language';
import type { Reference } from '@/domain/previews/bibliography/reference';
import { exportRecords } from '@/domain/previews/bibliography/keys';
import { citations } from '@/domain/previews/bibliography/citations';
import { checkedCitationText, styles, convert } from '@/domain/previews/bibliography/convert';
import { errorMessage } from '@/domain/errors';

receiveMessages((event: MessageEvent<{ id: number; entries: Reference[]; format: string }>) => {
  const { id, format } = event.data;
  try {
    const entries = exportRecords(event.data.entries);
    const value = styles.includes(format) ? citations(entries, format) : convert(entries, format);
    self.postMessage({ id, value: checkedCitationText(value) });
  } catch (error) {
    self.postMessage({ id, error: errorMessage(error) });
  }
});

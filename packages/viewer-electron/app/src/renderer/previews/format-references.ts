import { tr } from '@/domain/language/text';
import { checkedCitationText, conversions, convert } from '@/domain/previews/bibliography/convert';
import { exportRecords } from '@/domain/previews/bibliography/keys';
import type { Reference } from '@/domain/previews/bibliography/reference';
import { PreviewWorker } from './worker-client';

export async function formatReferences(entries: Reference[], format: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (typeof Worker === 'undefined' && conversions.includes(format)) {
    return checkedCitationText(convert(exportRecords(entries), format));
  }
  const worker = new PreviewWorker(
    () => new Worker(new URL('./citations.worker.ts', import.meta.url), { type: 'module' }),
    tr('Citation formatting'),
  );
  try {
    return await worker.request<string>({ entries, format }, signal);
  } finally {
    worker.close();
  }
}

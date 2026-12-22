import { tr, currentLanguage } from '@/domain/language/text';
import { PreviewWorker } from '@/renderer/previews/worker-client';
import type { BuildingModel } from './ifc-build';

export async function importBuilding(source: ArrayBuffer, extension: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const client = new PreviewWorker(
    () =>
      new Worker(new URL('./ifc.worker.ts', import.meta.url), {
        type: 'module',
        name: currentLanguage(),
      }),
    tr('Building preview'),
    45000,
  );
  try {
    return await client.request<BuildingModel>({ source, extension }, signal, [source]);
  } finally {
    client.close();
  }
}

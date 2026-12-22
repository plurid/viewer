import { receiveMessages } from '@/renderer/worker-language';
import { readerProblemFields } from '@/domain/previews/reader-problem';
import { parseMesh } from './mesh-parser';
import { meshTransfers, type MeshFormat } from './mesh-data';
import { errorMessage } from '@/domain/errors';
receiveMessages(
  (event: MessageEvent<{ id: number; source: string | ArrayBuffer; extension: MeshFormat }>) => {
    const request = event.data;
    try {
      const value = parseMesh(request.source, request.extension);
      self.postMessage({ id: request.id, value }, { transfer: meshTransfers(value) });
    } catch (error) {
      self.postMessage({
        id: request.id,
        error: errorMessage(error),
        ...readerProblemFields(error),
      });
    }
  },
);

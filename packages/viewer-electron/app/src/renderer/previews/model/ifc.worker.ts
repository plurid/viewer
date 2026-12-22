import { receiveMessages } from '@/renderer/worker-language';
import wasmURL from 'web-ifc/web-ifc.wasm?url';
import { errorMessage } from '@/domain/errors';
import { readerProblemFields } from '@/domain/previews/reader-problem';
import { readBuilding } from './ifc-build';

receiveMessages(
  async (event: MessageEvent<{ id: number; source: ArrayBuffer; extension: string }>) => {
    const { id, source, extension } = event.data;
    try {
      const value = await readBuilding(new Uint8Array(source), extension, wasmURL);
      const transfer = value.meshes.flatMap((mesh) => [
        mesh.positions.buffer,
        mesh.indices.buffer,
        ...(mesh.normals ? [mesh.normals.buffer] : []),
      ]);
      self.postMessage({ id, value }, { transfer });
    } catch (error) {
      self.postMessage({ id, error: errorMessage(error), ...readerProblemFields(error) });
    }
  },
);

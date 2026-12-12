import path from 'node:path';
import { FabricationChecks } from '../../src/desktop/fabrication/service';
import { defaultSettings, type ModelProvider } from '../../src/domain/services';
import { modelEndpoint } from '../../src/domain/models/permissions';

/** Produce a real saved result in the private review profile with an in-memory answer. */
export async function savedCutSheetReview(directory: string, folder: string) {
  const provider: ModelProvider = {
    id: 'fixture',
    kind: 'meta',
    name: 'Local review',
    model: 'muse-spark-1.3',
    endpoint: 'https://api.meta.ai/v1',
    allowContent: false,
  };
  const drawing = path.join(folder, 'Bracket with holes.dxf');
  const service = new FabricationChecks({
    dataPath: directory,
    settings: () => ({ ...defaultSettings(directory), providers: [provider] }),
    access: async (files) => {
      if (files.some((file) => file !== drawing))
        throw new Error('Review was limited to the sample bracket.');
    },
    permission: async () => ({
      providerID: provider.id,
      kind: provider.kind,
      endpoint: modelEndpoint(provider),
      level: 'images',
    }),
    generate: async () => ({
      summary: 'The bracket has no quantity or sheet thickness.',
      request: [],
      findings: [],
      tour: [],
    }),
    encodePhoto: async () => {
      throw new Error('The review job contains no photos.');
    },
  });
  try {
    const listed = await service.request({ kind: 'open', paths: [drawing] }, 1);
    if (listed.kind !== 'opened') throw new Error('The review drawing did not open.');
    await service.request({ kind: 'run', id: listed.id, providerID: provider.id, pages: [] }, 1);
  } finally {
    await service.close();
  }
}

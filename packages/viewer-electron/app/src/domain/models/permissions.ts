import type { ModelProvider, RequestActor } from '@/domain/services';

/** What a provider may receive, each level including the ones before it. Pictures come last: an
 * approval of text never sends a photo. */
export const modelDataLevels = ['names', 'excerpts', 'full-text', 'images'] as const;
export type ModelDataLevel = (typeof modelDataLevels)[number];
export interface ModelDataPermission {
  providerID: string;
  kind: ModelProvider['kind'];
  endpoint: string;
  level: ModelDataLevel;
  /** Actions agents start may send this data too. Approved apart, and cleared when the level is
   * approved anew: an agent-started recipe reused the person's own approval. */
  agents?: boolean;
}
export const modelDataLabels: Record<ModelDataLevel, string> = {
  names: 'filenames and file metadata',
  excerpts: 'filenames, metadata and document excerpts',
  'full-text': 'filenames, metadata and extracted document text',
  images: 'filenames, metadata, document text and pictures (photos and rendered drawing pages)',
};
export const modelEndpoint = (provider: Pick<ModelProvider, 'endpoint'>) =>
  new URL(provider.endpoint).href.replace(/\/+$/, '');
export function modelPermissionCovers(
  permission: ModelDataPermission | null,
  provider: Pick<ModelProvider, 'id' | 'kind' | 'endpoint'>,
  level: ModelDataLevel,
  actor: RequestActor = 'user',
): boolean {
  return (
    !!permission &&
    (actor !== 'agent' || permission.agents === true) &&
    permission.providerID === provider.id &&
    permission.kind === provider.kind &&
    permission.endpoint === modelEndpoint(provider) &&
    modelDataLevels.indexOf(permission.level) >= modelDataLevels.indexOf(level)
  );
}

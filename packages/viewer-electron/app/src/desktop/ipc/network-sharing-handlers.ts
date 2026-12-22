import type { ApiHandlers } from './schemas';
import type { NetworkSharing } from '@/desktop/files/network-sharing';

interface SharingHandlerPorts {
  available: boolean;
  sharing: Pick<NetworkSharing, 'refresh' | 'snapshot' | 'inspect'>;
  isAgent(owner: number): boolean;
  fileAccess: { require(files: readonly string[]): Promise<void> };
  openSettings(): Promise<void>;
}

export function createNetworkSharingHandlers(
  ports: SharingHandlerPorts,
): Pick<ApiHandlers, 'networkSharing'> {
  return {
    networkSharing: async ([request], owner) => {
      if (ports.isAgent(owner)) throw new Error('Network sharing is available only to the person.');
      if (!ports.available)
        return { status: 'unavailable', shares: [], service: 'unknown', host: '', ipv4: [] };
      if (request.kind === 'refresh') {
        const allowed: string[] = [];
        const unknown: string[] = [];
        for (const file of request.paths ?? []) {
          try {
            await ports.fileAccess.require([file]);
            allowed.push(file);
          } catch {
            unknown.push(file);
          }
        }
        const snapshot = request.paths?.length
          ? await ports.sharing.inspect(allowed, request.force)
          : await ports.sharing.refresh(request.force);
        if (ports.isAgent(owner))
          throw new Error('Network sharing is available only to the person.');
        return unknown.length
          ? {
              ...snapshot,
              folders: [
                ...(snapshot.folders ?? []),
                ...unknown.map((path) => ({ path, status: 'unknown' as const, shares: [] })),
              ],
            }
          : snapshot;
      }
      // This opens a fixed pane. Folder access and metadata are not needed for that address.
      if (ports.isAgent(owner)) throw new Error('Network sharing is available only to the person.');
      await ports.openSettings();
      return ports.sharing.snapshot();
    },
  };
}

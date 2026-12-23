import path from 'node:path';
import { app } from 'electron';
import type { SavedState } from '@/domain/contracts';
import type { DialogPlace } from '@/domain/dialogs';
import type { DesktopPlatform } from '@/domain/files/trash';
import { defaultSidebarLocations } from './sidebar-locations';

/** The person's folders on this computer. A `sampleHome` keeps to its own: a test runtime's places
 * are its generated home's folders. */
export function personLocations(home: string, sampleHome: boolean) {
  return defaultSidebarLocations(
    process.platform as DesktopPlatform,
    home,
    process.mas || sampleHome ? undefined : (folder) => app.getPath(folder),
    process.env.ProgramFiles,
  );
}

/** Where Viewer's own file dialog can go: the locations, favorites and recents, each path once. */
export function dialogPlaces(
  locations: ReturnType<typeof personLocations>,
  saved: Pick<SavedState, 'favorites' | 'recents'> | null,
): DialogPlace[] {
  const places: DialogPlace[] = [
    ...locations
      .filter((item) => path.isAbsolute(item.path))
      .map((item) => ({ ...item, group: 'Locations' as const })),
    ...(saved?.favorites ?? []).map((item) => ({ ...item, group: 'Favorites' as const })),
    ...(saved?.recents ?? []).slice(0, 8).map((file) => ({
      name: path.basename(file) || file,
      path: file,
      group: 'Recent' as const,
    })),
  ];
  return places.filter(
    (item, index) => places.findIndex((other) => other.path === item.path) === index,
  );
}

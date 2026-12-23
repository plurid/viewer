import { getState } from '@/renderer/state/store';

/** Where an import goes first: the folder in front, else Pictures. */
export function importFolder(directory: string | undefined): string {
  const { home, locations } = getState().bootstrap;
  return directory ?? locations.find((location) => location.name === 'Pictures')?.path ?? home;
}

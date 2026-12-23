/** The long walk through the app, up to a native quit. */
import type { Smoke } from '@tests/native/smoke/session';
import { verifyCapturedMenus } from './context-menu';
import { verifyFileJobs, verifyFolderViews } from './navigation/files';
import {
  verifyFolderSearch,
  verifyPlaneNavigation,
  verifySettingsByKeyboard,
  verifySpatialAids,
  verifySpatialSettings,
} from './navigation/interface';
import {
  verifyClosedBranchHistory,
  verifyLinkedModelPlane,
  verifyModelOrbit,
  verifyWindowSizes,
} from './navigation/planes';
import {
  verifyArchivePreviews,
  verifyDataPreviews,
  verifyDocumentPreviews,
  verifyImagePreviews,
  verifyMediaPreviews,
  verifyModelPreviews,
} from './navigation/previews';
import { verifyFileFinder, verifySidebar } from './navigation/sidebar';
import { verifyReloadAndQuit, verifyWorkspaceDeletion } from './navigation/workspaces';

/** Navigation, file jobs, previews and workspace restoration through a native quit. */
export async function verifyNavigation(smoke: Smoke, untouched: string[]): Promise<void> {
  await verifySpatialAids(smoke);
  await verifyFolderSearch(smoke);
  await verifySettingsByKeyboard(smoke);
  await verifySpatialSettings(smoke);
  await verifyPlaneNavigation(smoke, untouched);
  await verifyCapturedMenus(smoke);
  await verifySidebar(smoke);
  await verifyFileFinder(smoke);
  console.log(
    'Interface: contextual search and recency, Cmd+K, Settings, sidebar collapse/reorder/shortcut aliases/hide/resize.',
  );
  await verifyModelPreviews(smoke);
  await verifyDocumentPreviews(smoke);
  await verifyArchivePreviews(smoke);
  await verifyDataPreviews(smoke);
  await verifyImagePreviews(smoke);
  await verifyMediaPreviews(smoke);
  await verifyFileJobs(smoke);
  await verifyFolderViews(smoke);
  await verifyLinkedModelPlane(smoke);
  await verifyModelOrbit(smoke);
  await verifyWindowSizes(smoke);
  await verifyClosedBranchHistory(smoke);
  await verifyWorkspaceDeletion(smoke);
  await verifyReloadAndQuit(smoke);
  console.log(
    'Packaged Electron verification passed: previews, file jobs and undo, four explorer views, model gesture isolation, IPC/resource boundaries, and workspace restoration.',
  );
}

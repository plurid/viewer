/** Which app gets another app's Show in Finder. */
export interface FileViewerStatus {
  /** False where Viewer can't change it: the App Store build, other systems and test runs. */
  available: boolean;
  active: boolean;
  /** The bundle ID of a third app that has the job. */
  other?: string;
}

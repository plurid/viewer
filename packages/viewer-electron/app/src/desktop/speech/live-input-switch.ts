/** Live transcripts use the recognizer that ships with Viewer for macOS. */
export const liveInputEnabled = (platform: NodeJS.Platform = process.platform): boolean =>
  platform === 'darwin';

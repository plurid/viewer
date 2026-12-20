/**
 * Live transcripts are being tried out: they are on only in a run started with
 * `VIEWER_LIVE_INPUT=1`, until they are qualified with real speech
 * (docs/research/media-inputs.md).
 */
export const liveInputEnabled = (environment: NodeJS.ProcessEnv = process.env): boolean =>
  environment.VIEWER_LIVE_INPUT === '1';

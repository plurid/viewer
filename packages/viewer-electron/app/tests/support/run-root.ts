/** Group the run's retained fixtures under a single path in the owner's inventory. */
import { temporaryRoot } from '../../tools/temporary';

export default async function setup(): Promise<(() => Promise<void>) | undefined> {
  if (process.env.VIEWER_TEST_RUN_ROOT) return undefined;
  const root = await temporaryRoot('viewer-run-');
  process.env.VIEWER_TEST_RUN_ROOT = root;
  return async () => {
    delete process.env.VIEWER_TEST_RUN_ROOT;
  };
}

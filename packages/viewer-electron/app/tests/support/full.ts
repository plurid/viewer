/** Opt in to the local integration services and fail on any remaining gap in coverage. */
import { execFileSync } from 'node:child_process';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { startVitest } from 'vitest/node';
import { temporaryRoot } from '../../tools/temporary';

if (process.platform !== 'darwin') throw new Error('The full integration suite requires macOS.');
const env = process.env;
env.VIEWER_TEST_PRESERVE = '1';
env.VIEWER_TEST_NO_REMOVAL = '1';
env.VIEWER_TEST_SFTP_SERVER = '1';
env.VIEWER_TEST_SSHD = '1';
env.VIEWER_TEST_MAC_BINDING ||= path.resolve('assets/viewer-macos-files.node');
await access(env.VIEWER_TEST_MAC_BINDING).catch((cause) => {
  throw new Error(
    'Prepare the native helpers or set VIEWER_TEST_MAC_BINDING to a readable module.',
    { cause },
  );
});
const root = await temporaryRoot('viewer-run-');
env.VIEWER_TEST_RUN_ROOT = root;
if (!env.VIEWER_TEST_REVIEW_BINDING) {
  const headers = path.resolve(process.execPath, '../../include/node');
  await access(path.join(headers, 'node_api.h'));
  const binding = path.join(root, 'file-review-test.node');
  execFileSync(
    '/usr/bin/xcrun',
    [
      'clang++',
      '-std=c++17',
      '-fobjc-arc',
      '-bundle',
      '-undefined',
      'dynamic_lookup',
      '-I',
      headers,
      '-framework',
      'Foundation',
      '-framework',
      'AppKit',
      '-framework',
      'Quartz',
      '-framework',
      'Security',
      'tools/file-review-test.mm',
      '-o',
      binding,
    ],
    { stdio: 'inherit' },
  );
  env.VIEWER_TEST_REVIEW_BINDING = binding;
}

const run = await startVitest([], { watch: false, allowOnly: false, hookTimeout: 30000 });
for (const file of run.state.getTestModules()) {
  const skipped = [...file.children.allTests('skipped')];
  if (!skipped.length) continue;
  console.error(path.relative(process.cwd(), file.moduleId), skipped.length, 'skipped');
  const reasons = new Set(
    skipped
      .map((test) => test.result())
      .flatMap((result) => (result.state === 'skipped' && result.note ? [result.note] : [])),
  );
  for (const reason of reasons) console.error(reason);
  process.exitCode = 1;
}

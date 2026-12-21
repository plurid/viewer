import { appendFileSync } from 'node:fs';
import path from 'node:path';
import type { Reporter, TestModule } from 'vitest/node';

// Vitest reports a note for context.skip, but a static skipIf only exposes its mode.
const native = 'Requires macOS and the native helpers built by tools/build-helpers.ts.';
const loopbackSSHD = 'Requires macOS and VIEWER_TEST_SSHD=1.';
const requirements: Record<string, string> = {
  'postscript-ghostscript': 'Requires an installed Ghostscript. See docs/development/testing.md.',
  'image-preview-native': native,
  'optimization-target-native': native,
  'optimization-native': native,
  'postscript-resources': native,
  'speech-signing': native,
  'speech-recognizer-session':
    'Requires the speech helper from tools/build-helpers.ts and the pinned test model from pnpm test:samples.',
  'fabrication-handoff': native,
  'fabrication-inputs': native,
  'transforms-native': native,
  'transport-stream': native,
  'nesting-output': native,
  'quick-commands': 'Requires /bin/zsh.',
  'remote-sshd': loopbackSSHD,
  'remote-terminal-sshd': loopbackSSHD,
  'remote-search-sshd': loopbackSSHD,
  'remote-ranges-sshd': loopbackSSHD,
  'remote-thumbnails-sshd': loopbackSSHD,
  'remote-follow-sshd': loopbackSSHD,
  'remote-sftp-interop': 'Requires the system sftp-server and VIEWER_TEST_SFTP_SERVER=1.',
  'remote-webdav-netfs': 'Requires macOS, /usr/sbin/httpd and VIEWER_TEST_WEBDAV=1.',
  'file-review-native': 'Requires macOS and VIEWER_TEST_REVIEW_BINDING.',
  'trash-restore-native': 'Requires macOS and VIEWER_TEST_MAC_BINDING.',
  'trash-metadata-native': 'Requires macOS and VIEWER_TEST_MAC_BINDING.',
  'file-signatures': 'Requires pinned samples. Run pnpm test:samples.',
  'confirmed-formats': 'Check native decoders and pinned samples with pnpm test:samples.',
  'camera-raw-formats': 'Requires the RAW helper and pinned samples from pnpm test:samples.',
  'media-formats': 'Requires FFmpeg and pinned samples from pnpm test:samples.',
  'layout-writer-native': 'Check the native layout helpers and pinned RAW samples.',
};

export class SkipReport implements Reporter {
  onTestRunEnd(modules: readonly TestModule[]) {
    const lines: string[] = [];
    for (const file of modules) {
      const groups = new Map<string, number>();
      for (const test of file.children.allTests('skipped')) {
        const result = test.result();
        if (result.state !== 'skipped') continue;
        const reason =
          result.note || requirements[path.basename(file.moduleId, '.test.ts')] || test.fullName;
        groups.set(reason, (groups.get(reason) ?? 0) + 1);
      }
      for (const [reason, count] of groups)
        lines.push(
          path.relative(process.cwd(), file.moduleId) +
            ' (' +
            count +
            ')  ' +
            reason.replace(/\s+/g, ' '),
        );
    }
    if (!lines.length) return;
    console.warn('Skipped tests\n' + lines.join('\n'));
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (summary)
      appendFileSync(
        summary,
        '### Skipped tests\n\n' + lines.map((line) => '    ' + line).join('\n') + '\n',
      );
  }
}

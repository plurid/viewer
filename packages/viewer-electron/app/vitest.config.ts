import { SkipReport } from './tests/support/skip-report.ts';
import { canvasLibraries } from './tools/canvas-libraries.ts';
import { configDefaults, defineConfig } from 'vitest/config';
import { threeRendererOwnership } from './tools/three-renderer.ts';
// The run folder is created in the coordinator before workers get their test environment.
process.env.VIEWER_TEST_PRESERVE = '1';
process.env.VIEWER_TEST_NO_REMOVAL = '1';
// Spike S4 mounts a volume through the system (NetFS). It is a run of its own, asked for with
// VIEWER_TEST_WEBDAV=1, and no part of `pnpm test` or `pnpm test:full`: left in, the full run would
// count it as skipped and fail.
const systemSpikes =
  process.env.VIEWER_TEST_WEBDAV === '1' ? [] : ['tests/remote-webdav-netfs.test.ts'];

export default defineConfig({
  plugins: [threeRendererOwnership(), canvasLibraries()],
  // `@/`, `@tests/` and `@tools/`, as tsconfig.json says
  resolve: { tsconfigPaths: true },
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    exclude: [...configDefaults.exclude, ...systemSpikes],
    environment: 'node',
    testTimeout: 15000,
    // Vitest gives a poll one second, which a Mac busy with the whole suite can use up
    expect: { poll: { timeout: 10_000 } },
    reporters: ['default', new SkipReport()],
    // each test starts with no recorded mock calls, as Vitest 5 does by default
    clearMocks: true,
    // a run's folders in one folder (tools/temporary.ts)
    globalSetup: ['tests/support/run-root.ts'],
    // byte arrays compare by their bytes, not index by index
    setupFiles: ['tests/support/bytes.ts'],
    // DOM tests render app components with @testing-library/react; both must share one React.
    server: { deps: { inline: ['@testing-library/react'] } },
  },
});

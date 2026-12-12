import { SkipReport } from './tests/support/skip-report.ts';
import { canvasLibraries } from './tools/canvas-libraries.ts';
import { defineConfig } from 'vitest/config';
import { threeRendererOwnership } from './tools/three-renderer.ts';
export default defineConfig({
  plugins: [threeRendererOwnership(), canvasLibraries()],
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    environment: 'node',
    testTimeout: 15000,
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

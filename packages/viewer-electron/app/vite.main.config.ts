import { canvasLibraries } from './tools/canvas-libraries.ts';
import { sharedLanguages } from './tools/language-files.ts';
import { sourceMaps } from './tools/source-maps.ts';
import { defineConfig } from 'vite';
export default defineConfig(({ command }) => ({
  plugins: [
    canvasLibraries(),
    // Run from source there is no renderer output to read the languages from.
    ...(command === 'build' ? [sharedLanguages({ from: 'desktop' })] : []),
  ],
  // `@/` is src, as tsconfig.json says
  resolve: { tsconfigPaths: true },
  build: { sourcemap: sourceMaps(command), rollupOptions: { external: ['electron'] } },
}));

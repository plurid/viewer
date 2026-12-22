import { canvasLibraries } from './tools/canvas-libraries.ts';
import { defineConfig } from 'vite';
export default defineConfig({
  plugins: [canvasLibraries()],
  // `@/` is src, as tsconfig.json says
  resolve: { tsconfigPaths: true },
  build: { sourcemap: true, rollupOptions: { external: ['electron'] } },
});

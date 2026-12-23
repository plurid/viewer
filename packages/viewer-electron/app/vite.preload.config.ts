import { sourceMaps } from './tools/source-maps.ts';
import { defineConfig } from 'vite';
export default defineConfig(({ command }) => ({
  // `@/` is src, as tsconfig.json says
  resolve: { tsconfigPaths: true },
  build: { sourcemap: sourceMaps(command), rollupOptions: { external: ['electron'] } },
}));

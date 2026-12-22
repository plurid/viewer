import { defineConfig } from 'vite';
export default defineConfig({
  // `@/` is src, as tsconfig.json says
  resolve: { tsconfigPaths: true },
  build: {
    sourcemap: true,
    rollupOptions: { external: ['electron', 'node-pty', 'pdfjs-dist/legacy/build/pdf.mjs'] },
  },
});

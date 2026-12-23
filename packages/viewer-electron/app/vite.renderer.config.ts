import { defineConfig } from 'vite';
import { sharedLanguages } from './tools/language-files.ts';
import { pdfAssets } from './tools/pdf-assets';
import { sourceMaps, withoutMapComments } from './tools/source-maps.ts';
import { threeRendererOwnership } from './tools/three-renderer.ts';
export default defineConfig({
  base: './',
  plugins: [
    pdfAssets(),
    threeRendererOwnership(),
    sharedLanguages({ from: 'renderer', emit: true }),
    withoutMapComments(),
  ],
  optimizeDeps: { exclude: ['three'] },
  resolve: {
    // `@/` is src, as tsconfig.json says
    tsconfigPaths: true,
    dedupe: [
      'react',
      'react-dom',
      'styled-components',
      'react-redux',
      '@plurid/plurid-data',
      '@plurid/plurid-themes',
      // one CodeMirror: a second copy of its state or view breaks every extension (2026-10-23)
      '@codemirror/state',
      '@codemirror/view',
      '@codemirror/language',
      '@lezer/highlight',
    ],
  },
  build: { target: 'chrome148', sourcemap: sourceMaps('build') },
  worker: { format: 'es', plugins: () => [sharedLanguages({ from: 'renderer' })] },
  server: { host: '127.0.0.1', watch: { ignored: ['**/.vite/**', '**/out/**'] } },
});

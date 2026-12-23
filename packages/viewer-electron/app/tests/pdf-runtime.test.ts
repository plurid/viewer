import { execFile } from 'node:child_process';
import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { copyPackagedModules } from '@tools/packaged-modules';
import { temporaryRoot, trashTemporary } from '@tools/temporary';
import { pdfFixture } from './fixtures';

it('extracts a PDF from the packaged ESM and native dependencies without the workspace', async () => {
  const root = await temporaryRoot('viewer-pdf-runtime-');
  const file = path.join(root, 'Generated.pdf');
  await writeFile(file, pdfFixture());
  try {
    await copyPackagedModules(root, process.platform, process.arch);
    // What must be there, and all that may be: the windows bring their own PDF.js.
    const files = async (folder: string) =>
      (await readdir(path.join(root, 'node_modules', folder))).sort();
    expect(await files('')).toEqual(['@napi-rs', 'node-addon-api', 'node-pty', 'pdfjs-dist']);
    expect(await files('pdfjs-dist')).toEqual([
      'LICENSE',
      'cmaps',
      'legacy',
      'package.json',
      'standard_fonts',
    ]);
    expect(await files('pdfjs-dist/legacy')).toEqual(['build']);
    expect(await files('pdfjs-dist/legacy/build')).toEqual(['pdf.mjs']);
    expect((await files('pdfjs-dist/cmaps')).length).toBeGreaterThan(100);
    expect(await files('pdfjs-dist/standard_fonts')).toContain('FoxitDingbats.pfb');
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { readFile } from 'node:fs/promises';
        import { pathToFileURL } from 'node:url';
        const base = pathToFileURL(process.argv[1] + '/node_modules/pdfjs-dist/');
        const pdf = await import(new URL('legacy/build/pdf.mjs', base));
        // Viewer bundles the worker with its own code.
        globalThis.pdfjsWorker = await import(process.argv[3]);
        const task = pdf.getDocument({
          data: new Uint8Array(await readFile(process.argv[2])),
          isEvalSupported: false, disableFontFace: true,
          standardFontDataUrl: process.argv[1] + '/node_modules/pdfjs-dist/standard_fonts/'
        });
        try {
          const document = await task.promise;
          const page = await document.getPage(1);
          console.log((await page.getTextContent()).items.map(item => item.str || '').join(' '));
        } finally { await task.destroy(); }`,
        root,
        file,
        import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs'),
      ],
      { cwd: root, timeout: 10000 },
    );
    expect(stdout).toContain('Viewer preview fixture');
    expect(stdout).toContain('Searchable PDF text and local file resources.');
    expect(stderr).not.toContain('Cannot load');
    expect(stderr).not.toContain('Cannot polyfill');
  } finally {
    await trashTemporary(root);
  }
  // Copying the packaged dependency tree competes with the suite's other filesystem work;
  // the extraction subprocess retains its separate 10-second deadline.
}, 60_000);

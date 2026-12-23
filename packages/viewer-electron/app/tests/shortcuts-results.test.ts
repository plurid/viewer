import { execFile } from 'node:child_process';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { temporaryRoot, trashTemporary } from '@tools/temporary';
import { workbenchPDF } from './pdf-fixtures';

const run = promisify(execFile);
interface Answer {
  text?: string;
  problem?: string;
  files?: string[];
}

describe.runIf(process.platform === 'darwin')('what the Shortcuts actions give back', () => {
  let root = '';
  let program = '';
  const file = (name: string) => path.join(root, name);
  const ask = async (...values: string[]): Promise<Answer> =>
    JSON.parse((await run(program, values)).stdout) as Answer;
  const text = (name: string) => ask('text', file(name));
  const find = (folder: string, words: string, contents = false, limit = 100) =>
    ask('find', folder, words, String(contents), String(limit)).then((answer) => answer.files);

  beforeAll(async () => {
    root = await temporaryRoot('viewer-shortcuts-results-');
    program = file('results');
    // a program's own statements are read only from a file named main.swift
    await writeFile(file('main.swift'), await readFile('tests/native/shortcuts-results.swift'));
    await run('xcrun', [
      'swiftc',
      '-Onone',
      path.resolve('tools/shortcuts-results.swift'),
      file('main.swift'),
      '-o',
      program,
    ]);
    await writeFile(file('page.pdf'), workbenchPDF(['Harbour invoice 2041']));
    const convert = (format: string, from: string, to: string) =>
      run('/usr/bin/sips', ['-s', 'format', format, file(from), '--out', file(to)]);
    await convert('jpeg', 'page.pdf', 'page.jpg');
    // a page that is only a picture, as a scanner makes
    const picture = { bytes: await readFile(file('page.jpg')), width: 600, height: 800 };
    await writeFile(file('scan.pdf'), workbenchPDF([''], picture));
    await writeFile(file('letter.txt'), 'Bună ziua, Ștefan');
    await run('/usr/bin/textutil', ['-convert', 'docx', '-encoding', 'UTF-8', file('letter.txt')]);
  }, 60000);
  afterAll(() => trashTemporary(root));

  it('reads text, whichever encoding it is in', async () => {
    await writeFile(file('wide.txt'), Buffer.from('\ufeffnaïve', 'utf16le'));
    await writeFile(file('old.txt'), Buffer.from('caf\xe9', 'latin1'));
    expect((await text('letter.txt')).text).toBe('Bună ziua, Ștefan');
    expect((await text('wide.txt')).text?.replace('\ufeff', '')).toBe('naïve');
    expect((await text('old.txt')).text).toBe('café');
  });

  it('reads documents, PDFs, scans and pictures', async () => {
    expect((await text('letter.docx')).text?.trim()).toBe('Bună ziua, Ștefan');
    expect((await text('page.pdf')).text).toContain('Harbour invoice 2041');
    expect((await text('scan.pdf')).text).toContain('Harbour invoice 2041');
    expect((await text('page.jpg')).text).toContain('Harbour invoice 2041');
  }, 60000);

  it('keeps a web page as its source, so nothing it links to is loaded', async () => {
    const page = '<img src="https://example.com/a.png">Hello';
    await writeFile(file('page.html'), page);
    expect((await text('page.html')).text).toBe(page);
  });

  it('says why there is no text', async () => {
    await writeFile(file('data.bin'), Buffer.from([1, 0, 2, 0, 3]));
    await writeFile(file('blank.txt'), ' \n');
    await writeFile(file('broken.png'), 'not a picture');
    expect((await text('data.bin')).problem).toBe('unreadable');
    expect((await text('blank.txt')).problem).toBe('noText');
    expect((await text('broken.png')).problem).toBe('unreadable');
  });

  it('finds files by name, and by their text only when asked', async () => {
    const folder = file('search');
    await mkdir(path.join(folder, 'Trips', 'Tool.app'), { recursive: true });
    await mkdir(path.join(folder, '.hidden'));
    await writeFile(path.join(folder, 'Café menu.txt'), 'soup');
    await writeFile(path.join(folder, 'Trips', 'notes.md'), 'The cafe menu was long');
    await writeFile(path.join(folder, 'Trips', 'Tool.app', 'menu cafe.txt'), '');
    await writeFile(path.join(folder, '.hidden', 'menu cafe.txt'), '');
    await writeFile(path.join(root, 'outside menu cafe.txt'), '');
    await symlink(
      path.join(root, 'outside menu cafe.txt'),
      path.join(folder, 'link menu cafe.txt'),
    );
    expect(await find(folder, 'MENU cafe')).toEqual(['Café menu.txt']);
    expect(await find(folder, 'menu cafe', true)).toEqual(['Café menu.txt', 'Trips/notes.md']);
    expect(await find(folder, 'menu cafe', true, 1)).toHaveLength(1);
    expect(await find(folder, '   ', true)).toEqual([]);
  });
});

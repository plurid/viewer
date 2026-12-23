// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prepareCanvasDrawing } from '@/domain/canvases/drawing';
import { galleryTitle, type GalleryToolID } from '@/domain/canvases/gallery';
import { galleryPage } from '@/domain/canvases/gallery-texts';
import type { CanvasResult } from '@/domain/canvases/results';
import { canvasResultSchema } from '@/domain/canvases/results';
import { interfaceLanguages, loadCatalog } from '@/domain/language/languages';
import { setCatalog, tr } from '@/domain/language/text';

type State = Record<string, unknown>;
const named = <T extends HTMLElement = HTMLInputElement>(id: string) =>
  document.getElementById(id) as unknown as T;

/** Runs a gallery tool's own page in jsdom, with the host's side of its API. */
async function run(id: GalleryToolID, files: Record<string, string> = {}, state: State = {}) {
  const html = galleryPage(id, readFileSync(`assets/gallery/${id}/index.html`, 'utf8'));
  const [, script] = /<script type="module">([\s\S]*)<\/script>/.exec(html)!;
  const page = new DOMParser().parseFromString(html.replace(script!, ''), 'text/html');
  document.body.replaceChildren(...page.body.childNodes);
  const saved: State = { ...state };
  const exported: CanvasResult[] = [];
  /** What the tool sent, before the host rewrites a drawing. */
  const sent: CanvasResult[] = [];
  const names = Object.keys(files);
  vi.stubGlobal('fetch', async (url: string) => ({ text: async () => files[url] }));
  Object.defineProperty(window, 'viewerCanvas', {
    configurable: true,
    value: {
      assets: names.map((name) => ({ id: name, name, url: name, mime: 'text/plain' })),
      getState: () => structuredClone(saved),
      setState: (patch: State) => void Object.assign(saved, structuredClone(patch)),
      requestExport: (result: CanvasResult) => {
        sent.push(result);
        exported.push(canvasResultSchema.parse(result));
      },
    },
  });
  const start = Object.getPrototypeOf(async () => {}).constructor as new (
    code: string,
  ) => () => Promise<void>;
  await new start(script!)();
  return { saved, exported, sent };
}
const type = (input: HTMLInputElement | HTMLSelectElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
};
const cells = (selector: string) =>
  [...document.querySelectorAll(selector)].map((row) =>
    [...row.children].map((cell) => cell.textContent),
  );

afterEach(() => vi.unstubAllGlobals());

describe('Make a Box', () => {
  type Point = [number, number];
  const outlines = (dxf: string): Point[][] => {
    const lines = dxf.split('\n');
    const shapes: Point[][] = [];
    for (let index = lines.indexOf('ENTITIES') + 1; index < lines.length; index += 2) {
      const [code, value] = [lines[index], lines[index + 1]!];
      if (code === '0' && value === 'LWPOLYLINE') shapes.push([]);
      if (code === '10') shapes.at(-1)!.push([Number(value), NaN]);
      if (code === '20') shapes.at(-1)!.at(-1)![1] = Number(value);
    }
    return shapes;
  };
  const area = (points: Point[]) =>
    Math.abs(
      points.reduce((sum, [x, y], index) => {
        const [a, b] = points[(index + 1) % points.length]!;
        return sum + x * b - a * y;
      }, 0),
    ) / 2;

  it.each([
    [160, 110, 70, 3, 12],
    [60, 60, 60, 6, 9],
    [400, 45, 200, 4, 25],
    [83.5, 71.2, 40, 3.2, 200],
  ])('cuts %d × %d × %d in %d mm sheet so that every joint fits', async (w, d, h, t, finger) => {
    const { sent } = await run(
      'box-maker',
      {},
      {
        width: w,
        depth: d,
        height: h,
        thickness: t,
        finger,
        kerf: 0,
      },
    );
    named('save').click();
    const shapes = outlines(sent[0]!.content);
    expect(shapes).toHaveLength(5);
    // the panels fill the walls exactly: a joint that overlaps or gapes would change the sum
    const walls = w * d * h - (w - 2 * t) * (d - 2 * t) * (h - t);
    expect(shapes.reduce((sum, points) => sum + area(points), 0) * t).toBeCloseTo(walls, 0);
    expect(area(shapes[0]!)).toBeCloseTo(area(shapes[1]!), 4);
    expect(area(shapes[2]!)).toBeCloseTo(area(shapes[3]!), 4);
  });

  it('passes the check every cutting drawing passes, and widens for the beam', async () => {
    const { exported, sent } = await run('box-maker');
    named('save').click();
    const [box] = exported;
    expect(box).toMatchObject({ format: 'dxf', name: 'Box 160 x 110 x 70 mm' });
    expect(() => prepareCanvasDrawing(box!.content)).not.toThrow();
    const xs = outlines(sent[0]!.content)[0]!.map(([x]) => x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(160.15, 3);
  });

  it('says why a box cannot be made, and saves nothing', async () => {
    const { exported } = await run('box-maker');
    type(named('thickness'), '30');
    expect(named('result').textContent).toContain('too thick');
    expect(named<HTMLButtonElement>('save').disabled).toBe(true);
    type(named('thickness'), '');
    expect(named('result').textContent).toContain('Check the sizes');
    named('save').click();
    expect(exported).toEqual([]);
  });
});

describe('Plan a Cut List', () => {
  it('fits the pieces, counts the saw cuts and never cuts more than the stock', async () => {
    const pieces = [
      { name: 'Rail, long', length: 1000, count: 3 },
      { name: 'Leg', length: 497, count: 5 },
    ];
    const { exported } = await run('cut-list', {}, { stock: 2000, kerf: 3, pieces });
    named('save').click();
    const rows = exported[0]!.content.trim().split('\n').slice(1);
    expect(rows).toHaveLength(8);
    expect(rows[0]).toBe('1,1,"Rail, long",1000');
    const stock = new Map<string, number[]>();
    for (const row of rows) {
      const bar = row.split(',')[0]!;
      stock.set(bar, [...(stock.get(bar) ?? []), Number(row.split(',').at(-1))]);
    }
    for (const cuts of stock.values())
      expect(cuts.reduce((sum, cut) => sum + cut, 0) + 3 * (cuts.length - 1)).toBeLessThanOrEqual(
        2000,
      );
    expect(named('result').textContent).toContain(`Buy ${stock.size} × 2,000 mm`);
  });

  it('uses a stock to its end, and refuses a piece that is longer', async () => {
    await run(
      'cut-list',
      {},
      { stock: 1000, kerf: 0, pieces: [{ name: 'A', length: 500, count: 2 }] },
    );
    expect(named('result').textContent).toContain('Buy 1 ×');
    type(named('stock'), '400');
    expect(named('result').textContent).toBe('A is longer than the stock.');
    expect(named<HTMLButtonElement>('save').disabled).toBe(true);
  });
});

describe('Chart a Table', () => {
  const sales = '\ufeffMonth;Sales;Note\r\nJan;1.234,50;"a;b"\r\nFeb;2.000,00;"two\nlines"\r\n';

  it('reads quoted fields, separators and both ways of writing decimals', async () => {
    const { exported } = await run('chart-table', { 'sales.csv': sales });
    expect([...named<HTMLSelectElement>('across').options].map(({ text }) => text)).toEqual([
      'Month',
      'Sales',
      'Note',
    ]);
    expect(cells('#summary tr')[1]).toEqual([
      'Sales',
      '2',
      '3,234.5',
      '1,617.25',
      '1,234.5',
      '2,000',
    ]);
    named('save').click();
    expect(exported[0]).toMatchObject({ format: 'csv', name: 'sales summary' });
    expect(exported[0]!.content.split('\n')[1]).toBe('Sales,2,3234.5,1617.25,1234.5,2000');
  });

  it('draws every kind, and keeps a hidden column hidden', async () => {
    const { saved } = await run('chart-table', { 'a.csv': 'x,y,z\n1,2,-3\n2,4,5\n4,8,1\n' });
    expect(document.querySelectorAll('#chart polyline')).toHaveLength(2);
    type(named<HTMLSelectElement>('kind'), 'bar');
    expect(document.querySelectorAll('#chart rect')).toHaveLength(6);
    for (const bar of document.querySelectorAll('#chart rect'))
      expect(Number(bar.getAttribute('height'))).toBeGreaterThan(0);
    document.querySelector<HTMLInputElement>('#columns input')!.click();
    expect(saved).toMatchObject({ kind: 'bar', hidden: ['y'] });
    expect(document.querySelectorAll('#chart rect')).toHaveLength(3);
  });

  it('waits for a file, and says when one is empty', async () => {
    await run('chart-table');
    expect(named('hint').textContent).toContain('Drop a CSV');
    await run('chart-table', { 'empty.csv': 'a,b\n' });
    expect(named('hint').textContent).toBe('This file has no rows under its first one.');
  });
});

describe('Keep a Checklist', () => {
  it('takes the lines of a file, ticks them and saves them as Markdown', async () => {
    const file = '# Trip\n\n- [x] Passport\n- [ ] Tickets\n1. Charger\nPlain line\n';
    const { saved, exported } = await run('checklist', { 'trip.md': file });
    document.querySelector<HTMLButtonElement>('#files button')!.click();
    await vi.waitFor(() => expect(saved.steps).toHaveLength(4));
    document.querySelectorAll<HTMLInputElement>('#list input')[1]!.click();
    expect(named('done').textContent).toBe('2 of 4 done');
    named('save').click();
    expect(exported[0]!.content).toBe(
      '- [x] Passport\n- [x] Tickets\n- [ ] Charger\n- [ ] Plain line\n',
    );
  });
});

describe('Compare Two Pictures', () => {
  it('asks for the second picture, and leaves other files alone', async () => {
    await run('compare-pictures', { 'a.png': '', 'notes.txt': '' });
    expect(named('hint').textContent).toBe('a.png is here. Drop the second picture.');
    expect(named('stage').hidden).toBe(true);
  });
});

describe('the tools in another language', () => {
  afterEach(() => setCatalog());

  it('a cut list is Romanian throughout, its numbers and its file too', async () => {
    setCatalog(await loadCatalog('ro'));
    const pieces = [{ name: 'Raft', length: 497.5, count: 5 }];
    const { exported } = await run('cut-list', {}, { stock: 2000, kerf: 3, pieces });
    expect(document.querySelector('h1')!.textContent).toBe(tr('Plan a Cut List'));
    expect(named('result').textContent).toContain('Cumperi 2 × 2.000 mm.');
    expect(named('result').textContent).toMatch(/Folosești 62,19\s?%/);
    named('save').click();
    expect(exported[0]).toMatchObject({ name: 'Listă de debitare' });
    expect(exported[0]!.content.split('\n')[0]).toBe(
      'Numărul barei,Numărul tăieturii,Piesă,Lungime (mm)',
    );
  });

  it('an Arabic page reads from the right, and its sizes from the left', async () => {
    setCatalog(await loadCatalog('ar'));
    const { exported } = await run('box-maker');
    expect(document.documentElement).toMatchObject({ dir: 'rtl', lang: 'ar' });
    expect(named('result').textContent).toMatch(/\u2066[^\u2069]+ × [^\u2069]+ mm\u2069/);
    named('save').click();
    expect(exported[0]!.name).toBe('صندوق 160 x 110 x 70 mm');
  });

  it.each(interfaceLanguages)('every tool opens in %s', async (language) => {
    setCatalog(await loadCatalog(language));
    const table = { 'a.csv': ',y\n1,2\n2,4\n' };
    await run('chart-table', table);
    expect(named<HTMLSelectElement>('across').options[0]!.text).toBe(
      tr('Column {index}', { index: (1).toLocaleString(language) }),
    );
    for (const id of ['compare-pictures', 'cut-list', 'box-maker', 'checklist'] as const) {
      await run(id);
      const title = document.querySelector('h1')!.textContent;
      expect(title).toBe(id === 'checklist' ? tr('Checklist') : galleryTitle(id));
      expect(document.body.textContent).not.toContain('undefined');
    }
  });
});

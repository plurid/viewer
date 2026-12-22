/**
 * Filled and marked copies of PDFs, on real files with the bundled qpdf and macOS's own text
 * drawing: the answers are in the form and in its appearance, in any script; what was in the
 * document stays; no record, name or old answer is left behind.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { transformPlanSchema } from '@/domain/operations/transforms';
import { pdfFillSchema, type PDFFill } from '@/domain/previews/documents/pdf-fill';
import { defaultAppearance } from '@/desktop/transforms/pdf-fill';
import { runProcessor } from '@/desktop/transforms/process';
import { Transforms } from '@/desktop/transforms/transforms';
import { requireReviewableTransform } from '@/desktop/agents/transform-proposals';
import { temporaryRoot, trashTemporary } from '@tools/temporary';
import { workbenchPDF } from './pdf-fixtures';
import { formPDF, formWidgets, pdfFrom } from '@tools/playground/pdf-form';

const processors = path.resolve('assets', `viewer-processors-${process.platform}-${process.arch}`);
const qpdf = path.resolve(
  'assets',
  `viewer-optimizers-${process.platform}-${process.arch}`,
  'qpdf',
);
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await trashTemporary(root);
});

async function filled(source: Buffer, value: Partial<PDFFill>, keep?: string) {
  const root = await temporaryRoot('viewer-pdf-fill-');
  roots.push(root);
  const file = path.join(root, 'Form.pdf');
  const output = path.join(root, 'Form filled.pdf');
  await writeFile(file, source);
  const fill = pdfFillSchema.parse({ fields: [], marks: [], ...value });
  const transforms = new Transforms(
    processors,
    async () => {},
    async (bytes) => bytes,
  );
  const plan = transformPlanSchema.parse({
    kind: 'pdf-fill',
    format: 'pdf',
    draft: transforms.drafts.keep(file, fill),
    fields: fill.fields.length,
    marks: fill.marks.length,
  });
  if (plan.kind !== 'pdf-fill') throw new Error('The plan is another kind.');
  await transforms.execute(plan, [file], output, new AbortController().signal, () => {});
  expect(await readFile(file)).toEqual(source);
  const bytes = await readFile(output);
  if (keep) await writeFile(keep, bytes);
  const run = async (args: string[]) =>
    (
      await runProcessor(qpdf, [...args, output], [], new AbortController().signal, {
        outputLimit: 64 * 1024 * 1024,
      })
    ).toString('utf8');
  // a warning, such as a field its form no longer names, ends the check with a failure
  await run(['--check', '--no-warn']);
  const json = JSON.parse(await run(['--json=2', '--json-key=qpdf', '--decode-level=none'])) as {
    qpdf: [unknown, Record<string, { value?: Record<string, unknown> }>];
  };
  const pdf = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  const annotations = async (page: number) =>
    (await (await pdf.getPage(page)).getAnnotations()) as Record<string, unknown>[];
  const field = async (name: string) =>
    (await annotations(1)).filter((item) => item.fieldName === name);
  return { bytes, objects: json.qpdf[1], pdf, annotations, field, run };
}

describe('a filled form', () => {
  const answers: PDFFill['fields'] = [
    { kind: 'text', widget: formWidgets.name, value: 'Ștefan Țăranu, Βασίλης' },
    {
      kind: 'text',
      widget: formWidgets.notes,
      value:
        'Prima linie: așa și țară\nA doua, mai lungă, trece pe rândul următor când nu mai încape',
    },
    { kind: 'button', widget: formWidgets.agree, on: true },
    { kind: 'button', widget: formWidgets.two, on: true },
    { kind: 'choice', widget: formWidgets.colour, values: ['g'] },
    { kind: 'text', widget: formWidgets.code, value: 'RO123' },
  ];

  it('has the answers in its fields, and stays a form', async () => {
    const copy = await filled(
      formPDF(),
      { fields: answers },
      process.env.VIEWER_KEEP_PDF && process.env.VIEWER_KEEP_PDF + '/form.pdf',
    );
    expect((await copy.field('name'))[0]?.fieldValue).toBe('Ștefan Țăranu, Βασίλης');
    expect((await copy.field('agree'))[0]?.fieldValue).toBe('Yes');
    expect((await copy.field('size')).map((item) => item.fieldValue)).toEqual(['Medium', 'Medium']);
    expect((await copy.field('colour'))[0]?.fieldValue).toEqual(['g']);
    expect((await copy.field('office'))[0]?.fieldValue).toBe('Bucharest');
    // the page's own words are still text
    const content = await (await copy.pdf.getPage(1)).getTextContent();
    expect(content.items.map((item) => ('str' in item ? item.str : '')).join(' ')).toContain(
      'Colour',
    );
    // the letters come with their font, so they show where it is not installed
    expect(copy.bytes.length).toBeGreaterThan(5000);
    expect(Object.values(copy.objects).some((item) => item.value?.['/FontFile2'])).toBe(true);
    const answered = (await copy.annotations(1)).filter(
      (item) => !['office', 'signature'].includes(String(item.fieldName)),
    );
    expect(answered).toHaveLength(7);
    expect(answered.every((item) => item.hasAppearance)).toBe(true);
  });

  it('turns off the other button of a group, and a checkbox', async () => {
    const copy = await filled(formPDF(), {
      fields: [
        { kind: 'button', widget: formWidgets.one, on: true },
        { kind: 'button', widget: formWidgets.agree, on: false },
      ],
    });
    const states = Object.values(copy.objects).flatMap((item) => item.value?.['/AS'] ?? []);
    expect(states.sort()).toEqual(['/Off', '/Off', '/Small']);
    expect((await copy.field('agree'))[0]?.fieldValue).toBe('Off');
  });

  it('leaves out an XFA form’s second set of answers', async () => {
    const copy = await filled(formPDF('/XFA(old answers)'), { fields: answers.slice(0, 1) });
    expect(copy.bytes.includes(Buffer.from('XFA'))).toBe(false);
    expect((await copy.field('name'))[0]?.fieldValue).toBe('Ștefan Țăranu, Βασίλης');
  });

  it('refuses a field that cannot be changed, or another kind of answer', async () => {
    const locked = { kind: 'text', widget: formWidgets.locked, value: 'x' } as const;
    await expect(filled(formPDF(), { fields: [locked] })).rejects.toThrow('can’t be filled in');
    const wrong = { kind: 'text', widget: formWidgets.agree, value: 'x' } as const;
    await expect(filled(formPDF(), { fields: [wrong] })).rejects.toThrow('another kind of answer');
  });
});

describe('marks on the pages', () => {
  const marks: PDFFill['marks'] = [
    {
      kind: 'text',
      page: 1,
      x: 40,
      y: 140,
      text: 'Text nou: ăâîșț\n日本',
      size: 16,
      color: '#1f4fbf',
    },
    {
      kind: 'ink',
      page: 1,
      lines: [
        [40, 60, 70, 100, 100, 40, 130, 90, 170, 60],
        [180, 60, 220, 62],
      ],
      width: 2,
      color: '#000000',
    },
    { kind: 'highlight', page: 1, boxes: [[22, 454, 64, 472]], color: '#ffe066' },
    // the page is turned a quarter clockwise: its text reads upwards in the page's own units
    { kind: 'text', page: 2, x: 100, y: 60, text: 'Turned ș', size: 20, color: '#c02020' },
  ];

  it('are ordinary PDF marks that say nothing of who made them', async () => {
    const copy = await filled(
      formPDF(),
      { marks },
      process.env.VIEWER_KEEP_PDF && process.env.VIEWER_KEEP_PDF + '/marks.pdf',
    );
    const added = (await copy.annotations(1)).filter((item) => item.subtype !== 'Widget');
    expect(added.map((item) => item.subtype)).toEqual(['FreeText', 'Ink', 'Highlight']);
    expect(added.every((item) => item.hasAppearance)).toBe(true);
    const dictionaries = Object.values(copy.objects)
      .map((item) => item.value)
      .filter((item) => ['/FreeText', '/Ink', '/Highlight'].includes(String(item?.['/Subtype'])));
    expect(dictionaries).toHaveLength(4);
    expect(dictionaries.every((item) => item && !('/T' in item))).toBe(true);
    // the text's box starts at its corner and is as large as its two lines
    const [left, bottom, right, top] = added[0]!.rect as [number, number, number, number];
    expect([left, top]).toEqual([40, 140]);
    expect(top - bottom).toBeCloseTo(16 * 1.2 * 2, 1);
    expect(right - left).toBeGreaterThan(80);
    const [turnedText] = await copy.annotations(2);
    const box = turnedText!.rect as [number, number, number, number];
    expect([box[0], box[1]]).toEqual([100, 60]);
    expect(box[2] - box[0]).toBeCloseTo(24, 1);
    // the form's own fields are untouched
    expect((await copy.annotations(1)).filter((item) => item.subtype === 'Widget')).toHaveLength(9);
  });

  it('goes on a PDF without a form', async () => {
    const copy = await filled(workbenchPDF(['Alpha', 'Beta']), {
      marks: [{ ...marks[1]!, page: 2 }],
    });
    expect(await copy.annotations(1)).toEqual([]);
    expect((await copy.annotations(2)).map((item) => item.subtype)).toEqual(['Ink']);
  });

  it('goes on a PDF with a small fault that readers pass over', async () => {
    const bare = pdfFrom([
      '<</Type/Catalog/Pages 2 0 R>>',
      '<</Type/Pages/Kids[3 0 R]/Count 1>>',
      '<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 500]>>',
    ]);
    const copy = await filled(bare, { marks: [marks[0]!, marks[1]!] });
    expect((await copy.annotations(1)).map((item) => item.subtype)).toEqual(['FreeText', 'Ink']);
  });

  it('refuses a page the PDF does not have', async () => {
    await expect(
      filled(workbenchPDF(['Alpha']), { marks: [{ ...marks[1]!, page: 9 }] }),
    ).rejects.toThrow('no longer has');
  });
});

describe('what a person writes', () => {
  it('stays out of the operation’s record and is refused to agents', () => {
    const transforms = new Transforms(
      processors,
      async () => {},
      async (bytes) => bytes,
    );
    const fill: PDFFill = {
      fields: [{ kind: 'text', widget: '8R', value: 'private answer' }],
      marks: [],
    };
    const draft = transforms.drafts.keep('/Form.pdf', fill);
    const plan = { kind: 'pdf-fill', format: 'pdf', draft, fields: 1, marks: 0 };
    expect(JSON.stringify(transformPlanSchema.parse(plan))).not.toContain('private');
    expect(() => transformPlanSchema.parse({ ...plan, fill })).toThrow();
    expect(transforms.drafts.read(draft, '/Form.pdf')).toBe(fill);
    expect(() => transforms.drafts.read(draft, '/Other.pdf')).toThrow('no longer has');
    expect(() => requireReviewableTransform('pdf-fill')).toThrow('by the person');
  });
  it('goes on a form whose signature field nobody has signed', async () => {
    const unsigned = pdfFrom([
      '<</Type/Catalog/Pages 2 0 R/AcroForm<</SigFlags 1/Fields[4 0 R]>>>>',
      '<</Type/Pages/Kids[3 0 R]/Count 1>>',
      '<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]/Annots[4 0 R]>>',
      '<</Type/Annot/Subtype/Widget/FT/Sig/T(s)/Rect[0 0 10 10]>>',
    ]);
    const mark = { kind: 'ink', page: 1, lines: [[1, 1, 9, 9]], width: 1, color: '#000000' };
    const copy = await filled(unsigned, { marks: [mark as PDFFill['marks'][number]] });
    expect(await copy.annotations(1)).toHaveLength(2);
  });
  it('is not kept in a signed or protected PDF', async () => {
    const signed = pdfFrom([
      '<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[4 0 R]>>>>',
      '<</Type/Pages/Kids[3 0 R]/Count 1>>',
      '<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]/Annots[4 0 R]>>',
      '<</Type/Annot/Subtype/Widget/FT/Sig/T(s)/Rect[0 0 10 10]/V<</Type/Sig/ByteRange[0 1 2 3]/Contents<00>>>>>',
    ]);
    const ink = {
      kind: 'ink',
      page: 1,
      lines: [[1, 1, 9, 9]],
      width: 1,
      color: '#000000',
    } as const;
    await expect(filled(signed, { marks: [{ ...ink, lines: [[1, 1, 9, 9]] }] })).rejects.toThrow(
      'Signed PDFs',
    );
  });
});

it('reads the size and colour a field writes in', () => {
  expect(defaultAppearance('/Helv 12 Tf 0 0 0.6 rg')).toEqual({ size: 12, color: [0, 0, 0.6] });
  expect(defaultAppearance('0.5 g /TiRo 0 Tf')).toEqual({ size: 0, color: [0.5, 0.5, 0.5] });
  expect(defaultAppearance('/F 9 Tf 0 1 1 0 k')).toEqual({ size: 9, color: [1, 0, 0] });
  expect(defaultAppearance('')).toEqual({ size: 0, color: [0, 0, 0] });
});

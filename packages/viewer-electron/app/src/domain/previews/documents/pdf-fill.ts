import { z } from 'zod';

export const pdfFillLimits = { fields: 5000, marks: 2000, points: 200_000, text: 100_000 } as const;

/** A field's place in the file: its widget's object number, and its generation when not 0. */
const widget = z.string().regex(/^\d{1,8}R\d{0,5}$/);
const page = z.number().int().min(1).max(10_000);
/** A page's own units, from its own corner: 72 to the inch, before the page is turned. */
const coordinate = z.number().finite().min(-100_000).max(100_000);
const color = z.string().regex(/^#[0-9a-f]{6}$/);
const text = z.string().max(pdfFillLimits.text);

const fieldSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), widget, value: text }).strict(),
  /** A checkbox or a radio button: `on` turns off the others of its group. */
  z.object({ kind: z.literal('button'), widget, on: z.boolean() }).strict(),
  z.object({ kind: z.literal('choice'), widget, values: z.array(text).max(1000) }).strict(),
]);
const markSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('text'),
      page,
      /** Where its top left corner is, as the page is read. */
      x: coordinate,
      y: coordinate,
      text: text.min(1),
      size: z.number().min(4).max(200),
      color,
    })
    .strict(),
  /** A drawing or a signature: each line's points as x, y, x, y… */
  z
    .object({
      kind: z.literal('ink'),
      page,
      lines: z.array(z.array(coordinate).min(4).max(40_000)).min(1).max(2000),
      width: z.number().min(0.1).max(100),
      color,
    })
    .strict(),
  /** Text marked over: a box for each of its lines, as left, bottom, right, top. */
  z
    .object({
      kind: z.literal('highlight'),
      page,
      boxes: z
        .array(z.tuple([coordinate, coordinate, coordinate, coordinate]))
        .min(1)
        .max(2000),
      color,
    })
    .strict(),
]);
export const pdfFillSchema = z
  .object({
    fields: z.array(fieldSchema).max(pdfFillLimits.fields),
    marks: z.array(markSchema).max(pdfFillLimits.marks),
  })
  .strict()
  .refine((fill) => fill.fields.length + fill.marks.length > 0, 'Fill in a field or add a mark.')
  .refine(
    (fill) =>
      fill.marks.reduce(
        (sum, mark) =>
          sum + (mark.kind === 'ink' ? mark.lines.reduce((all, line) => all + line.length, 0) : 0),
        0,
      ) <=
      pdfFillLimits.points * 2,
    'These drawings are too detailed for one copy.',
  );
export type PDFFill = z.infer<typeof pdfFillSchema>;
export type PDFFieldValue = PDFFill['fields'][number];
export type PDFMark = PDFFill['marks'][number];

/** Why a PDF cannot be filled in, in words; undefined when it can. */
export function pdfFillProblem(document: {
  encrypted: boolean;
  signed: boolean;
}): string | undefined {
  if (document.signed) return 'This PDF is signed. Changing a copy would break its signature.';
  if (document.encrypted) return 'This PDF is protected. Make an unlocked copy to fill it in.';
  return undefined;
}

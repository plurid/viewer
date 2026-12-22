/**
 * A FABRICATION CHECK'S ANSWER: what a model returns after reading a laser job, in a strict schema.
 * The model sees the job as an inventory of opaque refs (S1 the request, S2 a drawing, S3 a photo,
 * S4 a DXF summary) and answers in those refs and the DXF summary's entity ids; it never sees or
 * names a path. Viewer resolves each ref itself and grades every finding against its own
 * measurement (grade.ts, docs/reference/fabrication.md).
 */
import { tr } from '@/domain/language/text';
import { z } from 'zod';
import type { SourceVersion } from '@/domain/files/inspection';
import { pitchAxes } from './plan';

export const inventoryKinds = ['request', 'drawing', 'photo', 'dxf'] as const;
export type InventoryKind = (typeof inventoryKinds)[number];
export const inventoryRefSchema = z
  .string()
  .regex(/^S[1-9]\d{0,2}$/)
  .describe('A ref from the inventory, such as S2.');
export type InventoryRef = z.infer<typeof inventoryRefSchema>;
/**
 * A ref as the model writes it in prose: a whole word, and not the start of a number ("S2.5"),
 * with the kind's noun the model may put before it ("drawing S2", "the DXF S7").
 */
const proseRef =
  /(?:\b(?:[Tt]he\s+)?(?:[Dd]rawing|DXF|dxf|PDF|[Rr]equest|[Pp]hoto)\s+)?\bS[1-9]\d{0,2}\b(?![.,]\d)/g;
const refAtEnd = /S[1-9]\d{0,2}$/;
/**
 * The model's prose with each ref of the job written as its file's name: the model reads the job
 * by refs, a person by names. The name also takes the kind's noun before the ref, which it already
 * says: "drawing S2" reads "Job 1042 drawing.pdf", not "drawing Job 1042 drawing.pdf". A ref the job
 * does not have stays as written, its noun with it.
 */
export function namedRefs(
  text: string,
  sources: readonly Pick<InventoryItem, 'ref' | 'name'>[],
): string {
  const names = new Map(sources.map((source) => [source.ref, source.name]));
  return text.replace(proseRef, (written) => names.get(refAtEnd.exec(written)![0]) ?? written);
}
/** One file of the job as the model reads it. */
export interface InventoryItem {
  ref: InventoryRef;
  kind: InventoryKind;
  /** The file's own name, never its folder. */
  name: string;
  /** Pages of a drawing or request. */
  pages?: number;
}
/** What Viewer keeps beside each ref and never sends: the file it stands for. */
export interface InventorySource extends InventoryItem {
  path: string;
  version: SourceVersion;
}
export interface InventoryFile {
  path: string;
  kind: InventoryKind;
  version: SourceVersion;
  pages?: number;
}
export const inventoryLimit = 200;

/** Refs in reading order: requests, drawings, photos, then DXF parts, each by name. */
export function buildInventory(files: readonly InventoryFile[]): InventorySource[] {
  if (files.length > inventoryLimit)
    throw new Error(`A check reads at most ${inventoryLimit} files; this job has ${files.length}.`);
  const name = (file: InventoryFile) => file.path.split(/[\\/]/).at(-1)!;
  return [...files]
    .sort(
      (a, b) =>
        inventoryKinds.indexOf(a.kind) - inventoryKinds.indexOf(b.kind) ||
        name(a).localeCompare(name(b), 'en', { numeric: true }),
    )
    .map((file, index) => ({
      ref: `S${index + 1}`,
      kind: file.kind,
      name: name(file),
      ...(file.pages === undefined ? {} : { pages: file.pages }),
      path: file.path,
      version: file.version,
    }));
}
/** The inventory as the model reads it. */
export const modelInventory = (sources: readonly InventorySource[]): InventoryItem[] =>
  sources.map(({ ref, kind, name, pages }) => ({
    ref,
    kind,
    name,
    ...(pages === undefined ? {} : { pages }),
  }));

const entity = z
  .string()
  .regex(/^\d{1,6}$/)
  .describe('An entity id from the DXF summary.');
const findingID = z
  .string()
  .regex(/^F[1-9]\d?$/)
  .describe('F1, F2, …');
const page = z.number().int().min(1).max(10_000);
const box = z
  .array(z.number().min(0).max(1))
  .length(4)
  .describe(
    '[left, top, right, bottom] as fractions of the page or photo from its top-left corner.',
  );
const quote = z.string().max(200).nullable();

export const findingKinds = [
  'pitch',
  'diameter',
  'size',
  'holes',
  'thickness',
  'quantity',
  'material',
  'other',
] as const;
/** What a finding is about: a pitch or diameter between holes, an outline's size, a hole count, or
 * the job's thickness, quantity or material. */
export type FindingKind = (typeof findingKinds)[number];

export const findingSchema = z
  .object({
    id: findingID,
    kind: z.enum(findingKinds),
    summary: z.string().min(1).max(300).describe('The mismatch in one sentence.'),
    drawing: z
      .object({
        ref: inventoryRefSchema.describe('The drawing or request the value is read from.'),
        page: page.nullable(),
        value: z
          .number()
          .finite()
          .nullable()
          // eslint-disable-next-line no-restricted-syntax -- the model reads this wording; its evaluation used it
          .describe('The value it gives: millimetres, or pieces for a quantity.'),
        quote: quote.describe('The text the value is read from, as printed.'),
        box: box.nullable().describe('The box of the quoted text.'),
        feature: box
          .nullable()
          .describe('A box around the hole, edge or part the value is about, on the same page.'),
      })
      .strict()
      .nullable(),
    dxf: z
      .object({
        ref: inventoryRefSchema.describe('The DXF part.'),
        value: z
          .number()
          .finite()
          .nullable()
          .describe('The value the DXF summary gives, in the same unit.'),
        axis: z
          .enum(pitchAxes)
          .nullable()
          // eslint-disable-next-line no-restricted-syntax -- the model reads this wording; its evaluation used it
          .describe('For a pitch or size: along x, along y, or centre to centre.'),
        entities: z.array(entity).max(32),
      })
      .strict()
      .nullable(),
    photo: z
      .object({
        ref: inventoryRefSchema.describe('The photo.'),
        box: box.nullable().describe('The region of the photo that shows the finding.'),
        feature: box.nullable().describe('A box around the part or hole itself.'),
      })
      .strict()
      .nullable(),
    proposal: z
      .object({
        target: z.number().finite().positive().describe('The value the DXF should have.'),
        move: z
          .array(entity)
          .min(1)
          .max(64)
          .describe('Entities of the holes that move; every other hole stays.'),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type Finding = z.infer<typeof findingSchema>;

const pieces = z.number().int().min(0).max(20_000);
const millimetres = z.number().finite().positive().max(300);
export const requestPartSchema = z
  .object({
    ref: inventoryRefSchema.describe('The request.'),
    part: z.string().min(1).max(120).describe('The part as the request names it.'),
    dxf: inventoryRefSchema.nullable().describe('The DXF part it means, when one matches.'),
    quantity: pieces.nullable().describe('Pieces the request asks for.'),
    // eslint-disable-next-line no-restricted-syntax -- the model reads this wording; its evaluation used it
    thickness: millimetres.nullable().describe('Millimetres.'),
    material: z.string().max(80).nullable(),
    quote: quote.describe('The request text these are read from, as written.'),
    drawing: z
      .object({
        ref: inventoryRefSchema.describe('The drawing whose title block or parts list names it.'),
        page: page,
        quantity: pieces.nullable(),
        thickness: millimetres.nullable(),
        material: z.string().max(80).nullable(),
        quote: quote.describe('The page text these are read from, as printed.'),
      })
      .strict()
      .nullable()
      .describe('What a drawing gives for the same part, when it gives anything.'),
  })
  .strict();
export type RequestPart = z.infer<typeof requestPartSchema>;

export const tourStopSchema = z
  .object({
    ref: inventoryRefSchema.describe('The file the stop shows.'),
    caption: z.string().min(1).max(140),
    note: z.string().max(400).nullable(),
    finding: findingID.nullable(),
    page: page.nullable(),
    box: box.nullable(),
    entities: z.array(entity).max(32).describe('DXF entities to highlight; empty otherwise.'),
  })
  .strict();
export type ModelTourStop = z.infer<typeof tourStopSchema>;

export const fabricationAnswerSchema = z
  .object({
    summary: z.string().max(600),
    request: z.array(requestPartSchema).max(100),
    findings: z.array(findingSchema).max(20),
    tour: z.array(tourStopSchema).max(12),
  })
  .strict();
export type FabricationAnswer = z.infer<typeof fabricationAnswerSchema>;

/** What the schema cannot say: refs that exist and are of the right kind, pages that exist, boxes
 * the right way round, finding ids used once. A sentence each; empty when the answer holds. */
export function answerIssues(
  answer: FabricationAnswer,
  inventory: readonly InventoryItem[],
): string[] {
  const issues: string[] = [];
  const byRef = new Map(inventory.map((item) => [item.ref, item]));
  const backwards = (box: readonly number[]) => box[0]! >= box[2]! || box[1]! >= box[3]!;
  const check = (
    where: string,
    ref: string,
    kinds: readonly InventoryKind[],
    at?: { page: number | null; box: number[] | null },
  ) => {
    const item = byRef.get(ref);
    if (!item)
      return void issues.push(
        tr('{where} names {ref}, which is not in the inventory.', { where, ref }),
      );
    if (!kinds.includes(item.kind))
      issues.push(
        tr('{where} names {ref}, a {kind}, where it needs a {kinds}.', {
          where,
          ref,
          kind: item.kind,
          kinds: kinds.join(' or '),
        }),
      );
    if (at && at.page !== null && item.pages !== undefined && at.page > item.pages)
      issues.push(
        tr('{where} names page {page} of {ref}, which has {pages}.', {
          where,
          page: at.page,
          ref,
          pages: item.pages,
        }),
      );
    if (at?.box && backwards(at.box))
      issues.push(tr('{where} has a box whose sides are the wrong way round.', { where }));
  };
  answer.request.forEach((part, index) => {
    check(tr('Request part {value}', { value: index + 1 }), part.ref, ['request']);
    if (part.dxf) check(tr('Request part {value}', { value: index + 1 }), part.dxf, ['dxf']);
    if (part.drawing)
      check(tr('Request part {value}', { value: index + 1 }), part.drawing.ref, ['drawing'], {
        page: part.drawing.page,
        box: null,
      });
  });
  const ids = new Set<string>();
  for (const finding of answer.findings) {
    if (ids.has(finding.id)) issues.push(tr('{id} is used for two findings.', { id: finding.id }));
    ids.add(finding.id);
    if (finding.drawing)
      check(finding.id, finding.drawing.ref, ['drawing', 'request'], finding.drawing);
    if (finding.dxf) check(finding.id, finding.dxf.ref, ['dxf']);
    if (finding.photo)
      check(finding.id, finding.photo.ref, ['photo'], { page: null, ...finding.photo });
    for (const feature of [finding.drawing?.feature, finding.photo?.feature])
      if (feature && backwards(feature))
        issues.push(
          tr('{id} has a feature box whose sides are the wrong way round.', { id: finding.id }),
        );
    if (finding.proposal && !finding.dxf)
      issues.push(tr('{id} proposes a change without naming its DXF.', { id: finding.id }));
  }
  answer.tour.forEach((stop, index) => {
    check(tr('Tour stop {value}', { value: index + 1 }), stop.ref, inventoryKinds, stop);
    if (stop.finding && !ids.has(stop.finding))
      issues.push(
        tr('Tour stop {value} names {finding}, which is not a finding.', {
          value: index + 1,
          finding: stop.finding,
        }),
      );
  });
  return issues;
}

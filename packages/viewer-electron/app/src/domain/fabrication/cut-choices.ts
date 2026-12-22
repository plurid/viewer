import { z } from 'zod';
import { nestingLimits } from '@/domain/layout/nesting/plan';
import { inventoryRefSchema } from './answer';
import type { PartPlan } from './reconcile';

/** Values the person chooses for a cut sheet when the job alone cannot settle them. */
export const cutChoicesSchema = z
  .array(
    z
      .object({
        ref: inventoryRefSchema,
        sets: z.number().int().positive().max(nestingLimits.pieces).optional(),
        thickness: z.number().finite().positive().max(nestingLimits.thickness).optional(),
      })
      .strict()
      .refine((value) => value.sets !== undefined || value.thickness !== undefined),
  )
  .min(1)
  .max(nestingLimits.sources);
export type CutChoice = z.infer<typeof cutChoicesSchema>[number];

export const cutRecordSchema = z
  .object({
    decidedAt: z.number().finite().nonnegative(),
    choices: cutChoicesSchema,
  })
  .strict();

export const toCut = (part: PartPlan) => part.quantity?.pieces !== 0;
export const needsCutValues = (part: PartPlan) =>
  toCut(part) && (!!part.question || !part.quantity || !part.thickness);

/** A choice fills a gap in the current job. It cannot replace a known requirement. */
export function withCutChoices(
  parts: readonly PartPlan[],
  choices: readonly CutChoice[],
): PartPlan[] {
  const byRef = new Map(choices.map((choice) => [choice.ref, choice]));
  if (byRef.size !== choices.length) throw new Error('Choose values for each part only once.');
  const result = parts.map((part) => {
    const choice = byRef.get(part.ref);
    if (!choice) return part;
    byRef.delete(part.ref);
    const next = { ...part };
    if (choice.sets !== undefined) {
      if (part.quantity && part.quantity.source !== 'choice')
        throw new Error(`${part.name} already has a known quantity.`);
      const pieces = choice.sets * part.pieces;
      if (!Number.isSafeInteger(pieces) || pieces < 1 || pieces > nestingLimits.pieces)
        throw new Error(
          `Choose between 1 and ${Math.floor(nestingLimits.pieces / part.pieces)} sets of ${part.name}.`,
        );
      next.quantity = { sets: choice.sets, pieces, source: 'choice' };
    }
    if (choice.thickness !== undefined) {
      if (part.thickness && part.thickness.source !== 'choice')
        throw new Error(`${part.name} already has a known thickness.`);
      next.thickness = { value: choice.thickness, source: 'choice' };
    }
    if (next.quantity && next.thickness) delete next.question;
    return next;
  });
  if (byRef.size) throw new Error('Choose values only for DXF parts in this check.');
  return result;
}

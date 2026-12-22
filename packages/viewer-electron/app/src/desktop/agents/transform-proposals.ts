import { z } from 'zod';
import {
  imageTransformSchema,
  mediaTransformSchema,
  pdfTransformSchema,
  pdfPagesSchema,
} from '@/domain/operations/transforms';
import { layoutTransformSchema } from '@/domain/layout/plan';

export const proposedTransformSchema = z.discriminatedUnion('kind', [
  imageTransformSchema,
  mediaTransformSchema,
  pdfTransformSchema,
  pdfPagesSchema,
  layoutTransformSchema,
]);

export function requireReviewableTransform(
  kind: unknown,
): asserts kind is z.infer<typeof proposedTransformSchema>['kind'] {
  switch (kind) {
    case 'mail-attachment':
      throw new Error('Attachments are saved from the message preview.');
    case 'pdf-fill':
      throw new Error('Forms are filled in and marked by the person, in the PDF preview.');
    case 'nesting':
      throw new Error('Nestings are saved from the Layout plane.');
    case 'dxf-correction':
      throw new Error('DXF corrections are saved from a reviewed fabrication check.');
    case 'fabrication-handoff':
      throw new Error('Handoffs are exported from a fabrication check.');
  }
  if (!proposedTransformSchema.options.some((option) => option.shape.kind.value === kind)) {
    throw new Error('Choose an image, media, PDF, PDF pages or layout export.');
  }
}

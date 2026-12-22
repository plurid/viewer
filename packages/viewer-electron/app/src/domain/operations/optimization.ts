import type { FileEntry } from '@/domain/contracts';
import { z } from 'zod';
import type { ImageTransform, PDFTransform } from './transforms';
import { imageTransformSchema, pdfTransformSchema } from './transforms';
import { optimizationTargetSchema } from './optimization-target';
import { formatBytes } from '@/domain/files/entries';
export const optimizationOptionsSchema = z
  .object({
    preset: z.enum(['lossless', 'balanced', 'small']),
    maximum: z.number().int().min(64).max(32768).optional(),
    pdfImages: z
      .object({ maximum: z.number().int().min(256).max(8192) })
      .strict()
      .optional(),
    targetSize: optimizationTargetSchema.optional(),
  })
  .strict();
export type OptimizationOptions = z.infer<typeof optimizationOptionsSchema>;
export type OptimizationPreset = OptimizationOptions['preset'];
export const optimizationRecipeSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().trim().min(1).max(100),
    options: optimizationOptionsSchema,
    preserveFolders: z.boolean(),
  })
  .strict();
export type OptimizationRecipe = z.infer<typeof optimizationRecipeSchema>;
/** A size as it reads everywhere, "312.4 KB". Beside a size limit it is exact where rounding would
 * make a copy that is just over the limit read as the limit itself. */
export function formatOptimizationSize(bytes: number, limit?: number): string {
  const rounded = formatBytes(bytes);
  const hidden = limit !== undefined && bytes !== limit && rounded === formatBytes(limit);
  return hidden ? formatBytes(bytes, 'exact') : rounded;
}
export function optimizable(file: Pick<FileEntry, 'kind' | 'extension'>): boolean {
  return (
    file.kind === 'file' &&
    ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'avif'].includes(file.extension.toLowerCase())
  );
}
/** The quality a copy is made at. A size limit starts there too and only lowers it, so setting one
 * never makes a copy larger; a lowest quality above it wins. */
function startingQuality({ preset, targetSize }: OptimizationOptions): number {
  return Math.max(preset === 'small' ? 65 : 85, targetSize?.minimumQuality ?? 0);
}
export function optimizationPlan(
  file: Pick<FileEntry, 'kind' | 'extension'>,
  options: OptimizationOptions,
): ImageTransform | PDFTransform {
  const parsed = optimizationOptionsSchema.parse(options);
  const { preset, maximum, pdfImages, targetSize } = parsed;
  if (!optimizable(file))
    throw new Error('Optimize supports PDFs, JPEGs, PNGs, WebP and AVIF images.');
  if (file.extension.toLowerCase() === 'pdf')
    return pdfTransformSchema.parse({
      kind: 'pdf',
      format: 'pdf',
      preset,
      ...(targetSize ? { targetSize, quality: startingQuality(parsed) } : {}),
      ...(pdfImages && preset !== 'lossless'
        ? { recompressImages: true, maxImageEdge: pdfImages.maximum }
        : {}),
    });
  const format = ['jpg', 'jpeg'].includes(file.extension.toLowerCase())
    ? 'jpeg'
    : file.extension.toLowerCase();
  return imageTransformSchema.parse({
    kind: 'image',
    format,
    optimize: true,
    lossless: preset === 'lossless',
    quality: startingQuality(parsed),
    ...(targetSize ? { targetSize } : {}),
    ...(maximum && preset !== 'lossless' ? { width: maximum, height: maximum } : {}),
  });
}

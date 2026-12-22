import { tr } from '@/domain/language/text';
import { z } from 'zod';
import { optimizationTargetSchema } from './optimization-target';
import { layoutLimits, layoutTransformSchema } from '@/domain/layout/plan';
import { nestingLimits, nestingTransformSchema } from '@/domain/layout/nesting/plan';
import { correctionDescription, dxfCorrectionSchema } from '@/domain/fabrication/plan';
import {
  handoffDescription,
  handoffLimits,
  handoffProblem,
  handoffTransformSchema,
} from '@/domain/fabrication/handoff';
import { mailAttachmentSchema } from '@/domain/previews/mail/attachments';
import type { MailAttachmentPlan } from '@/domain/previews/mail/attachments';
import { plural } from '@/domain/plural';
import { pdfFillLimits } from '@/domain/previews/documents/pdf-fill';
const seconds = z.number().finite().min(0).max(86400);
const source = z.number().int().min(0).max(15);
export const imagePixelLimit = 100_000_000;
const dimension = z.number().int().min(1).max(32768);
export const imageTransformSchema = z
  .object({
    kind: z.literal('image'),
    format: z.enum(['jpeg', 'png', 'webp', 'avif']),
    quality: z.number().int().min(1).max(100).default(85),
    optimize: z.boolean().default(false),
    lossless: z.boolean().default(false),
    targetSize: optimizationTargetSchema.optional(),
    width: dimension.optional(),
    height: dimension.optional(),
    fit: z.enum(['inside', 'cover', 'fill']).default('inside'),
    crop: z
      .object({
        x: z.number().int().min(0).max(32768),
        y: z.number().int().min(0).max(32768),
        width: dimension,
        height: dimension,
      })
      .strict()
      .optional(),
    rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0),
    /** A JPEG saved again as a JPEG, as a rotated copy is, at its own quality and colour detail,
     * read from its quantization tables, so it neither grows nor loses any: `quality` is what a
     * picture of another format gets. */
    keepQuality: z.boolean().optional(),
    metadata: z.enum(['safe', 'strip', 'all']).default('safe'),
    background: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .default('#ffffff'),
  })
  .strict();
export const mediaTransformSchema = z
  .object({
    kind: z.literal('media'),
    format: z.enum(['mp4', 'mov', 'm4a', 'wav', 'flac', 'png', 'jpeg']),
    segments: z
      .array(
        z
          .object({ source, start: seconds, end: seconds })
          .strict()
          .refine((segment) => segment.end > segment.start, 'A segment must end after it starts.'),
      )
      .min(1)
      .max(32),
    cut: z.enum(['exact', 'keyframe']).default('exact'),
    quality: z.enum(['small', 'balanced', 'high']).default('balanced'),
    audio: z
      .object({
        mode: z.enum(['keep', 'mute', 'replace', 'mix']).default('keep'),
        source: source.optional(),
        offset: z.number().finite().min(-86400).max(86400).default(0),
        gain: z.number().finite().min(0).max(4).default(1),
        originalGain: z.number().finite().min(0).max(4).default(1),
      })
      .strict()
      .default({ mode: 'keep', offset: 0, gain: 1, originalGain: 1 }),
  })
  .strict();
export const pdfPagesSchema = z
  .object({
    kind: z.literal('pdf-pages'),
    format: z.literal('pdf'),
    pages: z
      .array(
        z
          .object({
            source,
            page: z.number().int().min(1).max(10000),
            rotate: z
              .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
              .default(0),
          })
          .strict(),
      )
      .min(1)
      .max(1000),
  })
  .strict();
/** A filled and marked copy of a PDF. Its answers and marks stay in the desktop's memory, named by
 * `draft`: operations are recorded on disk, and what a person writes in a form is not. */
export const pdfFillSchema = z
  .object({
    kind: z.literal('pdf-fill'),
    format: z.literal('pdf'),
    draft: z.string().uuid(),
    fields: z.number().int().min(0).max(pdfFillLimits.fields),
    marks: z.number().int().min(0).max(pdfFillLimits.marks),
  })
  .strict();
export const pdfTransformSchema = z
  .object({
    kind: z.literal('pdf'),
    format: z.literal('pdf'),
    preset: z.enum(['lossless', 'balanced', 'small']).default('balanced'),
    recompressImages: z.boolean().default(false),
    maxImageEdge: z.number().int().min(256).max(8192).default(2400),
    quality: z.number().int().min(1).max(100).optional(),
    targetSize: optimizationTargetSchema.optional(),
  })
  .strict();
export const transformPlanSchema = z.discriminatedUnion('kind', [
  pdfPagesSchema,
  pdfFillSchema,
  layoutTransformSchema,
  nestingTransformSchema,
  dxfCorrectionSchema,
  handoffTransformSchema,
  imageTransformSchema,
  mediaTransformSchema,
  mailAttachmentSchema,
  pdfTransformSchema,
]);
export type ImageTransform = z.infer<typeof imageTransformSchema>;
export type PDFTransform = z.infer<typeof pdfTransformSchema>;
export type MediaTransform = z.infer<typeof mediaTransformSchema>;
export type PDFPagesTransform = z.infer<typeof pdfPagesSchema>;
export type TransformPlan = z.infer<typeof transformPlanSchema>;
export const mediaFormats = [
  'mp4',
  'm4v',
  'mov',
  'm4a',
  'mp3',
  'wav',
  'flac',
  'ogg',
  'oga',
  'opus',
  'aif',
  'aiff',
  'caf',
  'avi',
  'mkv',
  'webm',
  'aac',
  'mpg',
  'mpeg',
  'ts',
  'm2ts',
] as const;
export const editableMedia = (entry: { kind: string; extension: string }): boolean =>
  entry.kind === 'file' &&
  (mediaFormats as readonly string[]).includes(entry.extension.toLowerCase());
export function validateTransform(value: unknown, sources: number): TransformPlan {
  const plan = transformPlanSchema.parse(value);
  const most =
    plan.kind === 'layout'
      ? layoutLimits.sources
      : plan.kind === 'nesting'
        ? nestingLimits.sources
        : plan.kind === 'fabrication-handoff'
          ? handoffLimits.sources
          : combinedTransform(plan)
            ? 16
            : 1000;
  if (sources < 1 || sources > most)
    throw new Error(
      combinedTransform(plan)
        ? `Choose between 1 and ${most} source files.`
        : 'Choose between 1 and 1000 files.',
    );
  if (plan.kind === 'pdf-pages') {
    if (plan.pages.some((page) => page.source >= sources))
      throw new Error('A page refers to a PDF that is no longer in this draft.');
    if (new Set(plan.pages.map((page) => `${page.source}:${page.page}`)).size !== plan.pages.length)
      throw new Error('Include each source page at most once per PDF output.');
  }
  if (
    plan.kind === 'layout' &&
    plan.pages.some((page) =>
      page.items.some(
        (item) => (item.kind === 'image' || item.kind === 'page') && item.source >= sources,
      ),
    )
  )
    throw new Error('An item refers to a file that is not in this layout.');
  if (plan.kind === 'pdf-fill' && sources !== 1) throw new Error('Fill in one PDF at a time.');
  if (plan.kind === 'nesting' && plan.sources.length !== sources)
    throw new Error('The nesting names a different set of drawings. Nest again.');
  if (plan.kind === 'dxf-correction' && sources !== 1)
    throw new Error('Correct one drawing at a time.');
  const handoff = plan.kind === 'fabrication-handoff' && handoffProblem(plan, sources);
  if (handoff) throw new Error(handoff);
  if (plan.kind === 'mail-attachment' && sources !== 1)
    throw new Error('Save attachments from one message at a time.');
  if (plan.kind === 'pdf' && plan.preset === 'lossless' && plan.recompressImages)
    throw new Error('Choose Balanced or Smaller to recompress scanned images.');
  if (
    (plan.kind === 'image' || plan.kind === 'pdf') &&
    plan.targetSize &&
    plan.targetSize.minimumQuality >
      (plan.kind === 'image' ? plan.quality : (plan.quality ?? (plan.preset === 'small' ? 65 : 85)))
  )
    throw new Error('Minimum quality must not exceed the starting quality.');
  // Optimize sets an upper bound on the long edge. The processor caps input pixels and
  // never enlarges the image, so fitting inside that box cannot exceed the input area.
  if (
    plan.kind === 'image' &&
    !(plan.optimize && plan.fit === 'inside') &&
    plan.width &&
    plan.height &&
    plan.width * plan.height > imagePixelLimit
  )
    throw new Error('Choose output dimensions below 100 megapixels.');
  if (
    plan.kind === 'image' &&
    plan.lossless &&
    plan.format === 'jpeg' &&
    (plan.width || plan.height || plan.crop || plan.rotate)
  )
    throw new Error(
      'Lossless JPEG optimization keeps the original pixels and dimensions. Choose ordinary image export to resize or crop.',
    );
  if (plan.kind === 'media') {
    if (
      plan.segments.some((segment) => segment.source >= sources) ||
      (plan.audio.source !== undefined && plan.audio.source >= sources)
    )
      throw new Error('A segment refers to a source that is no longer in this draft.');
    if (['replace', 'mix'].includes(plan.audio.mode) && plan.audio.source === undefined)
      throw new Error('Choose an audio source.');
    if (
      plan.cut === 'keyframe' &&
      (plan.segments.length !== 1 ||
        !['keep', 'mute'].includes(plan.audio.mode) ||
        !['mp4', 'mov'].includes(plan.format))
    )
      throw new Error('Fast keyframe cuts support one video segment, with original audio or mute.');
    if (['png', 'jpeg'].includes(plan.format) && plan.segments.length !== 1)
      throw new Error('Choose one segment to extract a frame.');
    if (['png', 'jpeg'].includes(plan.format) && ['mix', 'replace'].includes(plan.audio.mode))
      throw new Error('Frame exports do not accept an audio overlay.');
    if (['m4a', 'wav', 'flac'].includes(plan.format) && plan.audio.mode === 'mute')
      throw new Error('Choose an audio source for an audio-only export.');
  }
  return plan;
}
/** A plan in words, for review: its parts joined by ` · `. */
export function transformDescription(plan: TransformPlan): string {
  return transformParts(plan).join(' · ');
}
const imageCompression = {
  balanced: 'balanced image compression',
  small: 'small image compression',
};
const audioModes = {
  keep: 'audio keep',
  mute: 'audio mute',
  replace: 'audio replace',
  mix: 'audio mix',
};
function transformParts(plan: TransformPlan): string[] {
  if (plan.kind === 'pdf-pages') {
    const pages = plan.pages.map(
      (page) => `${page.source + 1}:${page.page}` + (page.rotate ? ` (+${page.rotate}°)` : ''),
    );
    return [
      'PDF',
      tr('{count} in order: {pages}', {
        count: plural(plan.pages.length, 'page'),
        pages: pages.join(', '),
      }),
      tr('creates a new document; bookmarks, forms and document tags are not kept'),
    ];
  }
  if (plan.kind === 'pdf-fill')
    return [
      tr('Filled PDF'),
      ...(plan.fields ? [plural(plan.fields, 'field')] : []),
      ...(plan.marks ? [plural(plan.marks, 'mark')] : []),
      tr('saved as a copy'),
    ];
  if (plan.kind === 'pdf')
    return [
      tr('Optimize PDF'),
      plan.preset === 'lossless'
        ? tr('lossless structure compression')
        : tr(imageCompression[plan.preset]),
      ...(plan.recompressImages
        ? [
            tr('recompress compatible JPEG scans, maximum edge {maxImageEdge}px', {
              maxImageEdge: plan.maxImageEdge,
            }),
          ]
        : []),
      tr('preserve searchable text and vector pages'),
      tr('save only if smaller'),
    ];
  if (plan.kind === 'image')
    return [
      plan.format.toUpperCase(),
      [plan.width, plan.height].some(Boolean)
        ? `${plan.width || tr('auto')} × ${plan.height || tr('auto')}`
        : tr('original size'),
      ...(plan.crop ? [tr('crop {width} × {height} at {x}, {y}', plan.crop)] : []),
      ...(plan.rotate ? [tr('rotate {degrees}°', { degrees: plan.rotate })] : []),
      plan.metadata === 'safe'
        ? tr('keep color and credit, remove GPS')
        : plan.metadata === 'strip'
          ? tr('remove metadata')
          : tr('keep all metadata including location'),
    ];
  if (plan.kind === 'layout')
    return [
      plan.format.toUpperCase(),
      plural(plan.pages.length, 'page'),
      ...(plan.format === 'pdf' ? [] : [`${plan.dpi} dpi`]),
    ];
  if (plan.kind === 'nesting')
    return [
      tr('Nesting'),
      tr('{parts} on {sheets}', {
        parts: plural(plan.parts.length, 'part'),
        sheets: plural(plan.sheets.length, 'sheet'),
      }),
      tr('a DXF per sheet, a PDF report and a CSV parts list'),
    ];
  if (plan.kind === 'dxf-correction') return correctionDescription(plan);
  if (plan.kind === 'fabrication-handoff') return handoffDescription(plan);
  if (plan.kind === 'mail-attachment')
    return [
      tr('Save attachment'),
      ...(plan.message === undefined ? [] : [tr('message {number}', { number: plan.message + 1 })]),
      tr('attachment {number}', { number: plan.part + 1 }),
      tr('marked as downloaded'),
    ];
  const segments = plan.segments.map((segment) =>
    tr('source {number}: {range}', {
      number: segment.source + 1,
      range: `${mediaTime(segment.start)}–${mediaTime(segment.end)}`,
    }),
  );
  const audioSource =
    plan.audio.source === undefined
      ? ''
      : tr(' from source {value}, offset {offset}s, gain {gain}', {
          value: plan.audio.source + 1,
          offset: plan.audio.offset,
          gain: plan.audio.gain,
        });
  return [
    plan.format.toUpperCase(),
    segments.join(', '),
    plan.cut === 'exact' ? tr('exact cuts') : tr('fast keyframe cuts'),
    tr(audioModes[plan.audio.mode]) + audioSource,
  ];
}
/** A plan that encodes its output in a format it names; a saved attachment keeps its own. */
export type EncodingPlan = Exclude<TransformPlan, MailAttachmentPlan>;
export const transformExtension = (format: EncodingPlan['format']) =>
  format === 'jpeg' ? 'jpg' : format;
export const combinedTransform = (plan?: TransformPlan): boolean =>
  plan?.kind === 'media' ||
  plan?.kind === 'pdf-pages' ||
  plan?.kind === 'layout' ||
  plan?.kind === 'nesting' ||
  plan?.kind === 'fabrication-handoff';
export const mediaTime = (seconds: number) => {
  const total = Math.max(0, seconds);
  return `${Math.floor(total / 60)
    .toString()
    .padStart(2, '0')}:${(total % 60).toFixed(3).padStart(6, '0')}`;
};

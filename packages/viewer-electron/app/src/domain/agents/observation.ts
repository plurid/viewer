import { z } from 'zod';
import type { ModelImage } from '@/domain/models/images';

const unit = z.number().min(0).max(1);
export const areaSchema = z
  .strictObject({ x: unit, y: unit, width: unit.positive(), height: unit.positive() })
  .refine((a) => a.x + a.width <= 1 && a.y + a.height <= 1);
export type Area = z.infer<typeof areaSchema>;
export const wholeArea: Area = { x: 0, y: 0, width: 1, height: 1 };
export type Position = readonly [number, number];
export function regionFromPoints([x, y]: Position, [u, v]: Position): Area {
  return { x: Math.min(x, u), y: Math.min(y, v), width: Math.abs(u - x), height: Math.abs(v - y) };
}
/** Fractional coordinates accumulate rounding error as the keyboard moves a region. */
export function cropDimensions(a: Area, width: number, height: number) {
  const edge = (x: number) => (Math.abs(Math.round(x) - x) < 1e-8 ? Math.round(x) : x);
  const x = Math.ceil(edge(a.x * width)),
    y = Math.ceil(edge(a.y * height));
  const right = Math.floor(edge((a.x + a.width) * width)),
    bottom = Math.floor(edge((a.y + a.height) * height));
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}
/** Include only pixels fully inside the approved rectangle. */
export function insidePixels(input: Area, width: number, height: number) {
  const box = cropDimensions(areaSchema.parse(input), width, height);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || !box.width || !box.height)
    throw new Error('Choose a larger region.');
  return box;
}

const id = z.uuid();
const fields = { id, area: areaSchema, ocr: z.boolean(), accessibility: z.boolean() };
const coordinate = z.int().min(0).max(100000);
const extent = z.int().min(1).max(16384);
const target = z.strictObject({
  directory: z
    .string()
    .startsWith('/')
    .max(32768)
    .refine((s) => !s.includes('\0')),
  provider: z.string().min(1).max(240),
  goal: z.string().trim().min(1).max(8000),
  picture: z.boolean(),
});
export const watchSchema = z
  .strictObject({
    kind: z.literal('watch'),
    ...fields,
    mode: z.enum(['change', 'text', 'interval']),
    contains: z.string().trim().min(1).max(200).optional(),
    seconds: z.int().min(2).max(300),
    minutes: z.int().min(1).max(120),
    limit: z.int().min(1).max(120),
    sharing: z.enum(['local', 'review', 'automatic']),
    target: target.optional(),
  })
  .refine((w) => (w.mode === 'text' ? !!w.contains && w.ocr : !w.contains))
  .refine((w) =>
    w.sharing === 'automatic'
      ? !!w.target && w.limit <= 10 && (w.target.picture || w.ocr || w.accessibility)
      : !w.target,
  );

export const observationSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('windows') }),
  z.strictObject({ kind: z.literal('window'), id }),
  z.strictObject({
    kind: z.literal('plane'),
    rect: z.strictObject({ x: coordinate, y: coordinate, width: extent, height: extent }),
  }),
  z.strictObject({ kind: z.literal('inspect'), ...fields }),
  watchSchema,
  z.strictObject({ kind: z.literal('resume'), id }),
  z.strictObject({ kind: z.literal('status') }),
  z.strictObject({ kind: z.literal('stop') }),
]);
export type WatchOptions = z.infer<typeof watchSchema>;
export type ObservationRequest = z.infer<typeof observationSchema>;
export interface ObservationWindow {
  id: string;
  application: string;
  title: string;
}
export interface ObservationFrame {
  id: string;
  source: 'window' | 'plane';
  name: string;
  time: number;
  area: Area;
  picture: ModelImage;
  sourceSize?: { width: number; height: number };
  width: number;
  height: number;
  text: string;
  controls: string;
}
export interface WatchSummary {
  id: string;
  name: string;
  state: 'watching' | 'review' | 'finished' | 'blocked';
  detail: string;
  checked: number;
  matches: number;
  start: number;
  end: number;
  limit: number;
  sharing: WatchOptions['sharing'];
  runID?: string;
}
export type ObservationReply =
  | { kind: 'windows'; windows: ObservationWindow[] }
  | { kind: 'frame'; frame: ObservationFrame }
  | { kind: 'status'; watch?: WatchSummary; frame?: ObservationFrame }
  | { kind: 'cancelled' };

interface TriggerState {
  signature: Uint8Array;
  matching: boolean;
}
function matches(text: string, part: string) {
  const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
  return fold(text).includes(fold(part));
}
export function nextTrigger(
  options: Pick<WatchOptions, 'mode' | 'contains'>,
  previous: TriggerState,
  signature: Uint8Array,
  text: string,
) {
  let fire = options.mode === 'interval';
  const matching = options.mode === 'text' && !!options.contains && matches(text, options.contains);
  if (options.mode === 'text') fire = matching && !previous.matching;
  if (options.mode === 'change') {
    const reference = previous.signature;
    if (!signature.length || signature.length !== reference.length)
      throw new Error('The source size changed.');
    let changed = 0,
      distance = 0;
    for (let i = 0; i < signature.length; i++) {
      const delta = Math.abs(reference[i]! - signature[i]!);
      if (delta >= 18) changed++;
      distance += delta;
    }
    fire = changed / signature.length >= 0.004 || distance / signature.length >= 6;
  }
  return { fire, state: { signature: fire ? signature : previous.signature, matching } };
}
export function observationEvidence(frame: ObservationFrame) {
  const percent = (n: number) => Math.round(n * 10000) / 100 + '%';
  return [
    {
      name: frame.source === 'plane' ? 'Selected preview' : 'Selected window region',
      text: [
        'Captured ' + new Date(frame.time).toISOString(),
        'From left ' +
          percent(frame.area.x) +
          ', top ' +
          percent(frame.area.y) +
          ', width ' +
          percent(frame.area.width) +
          ', height ' +
          percent(frame.area.height) +
          '.',
        frame.text && 'Text recognized on this Mac\n' + frame.text,
        frame.controls && 'Visible controls\n' + frame.controls,
      ]
        .filter(Boolean)
        .join('\n')
        .slice(0, 32000),
    },
  ];
}

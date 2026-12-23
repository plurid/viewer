import { z } from 'zod';

/** A phone or camera macOS sees. `id` lasts while it is connected. */
export interface CameraDevice {
  id: string;
  name: string;
  /** What it is, in its own words: "iPhone", "Camera". */
  kind: string;
}
/** A photo, video or other file on a device; `id` is the helper's number for it. */
export interface CameraItem {
  id: number;
  name: string;
  size: number;
  /** Milliseconds since 1970. */
  taken?: number;
  /** Its uniform type identifier. */
  type?: string;
}
export type CameraState = 'opening' | 'locked' | 'ready' | 'gone' | 'failed';
export interface CameraImportResult {
  saved: string[];
  /** Items the folder had already: the same name and size. */
  skipped: number;
  failed: { name: string; reason: string }[];
  cancelled: boolean;
  /** Where part of an item was kept, when the Trash could not take it. */
  kept?: string;
}
/** What the window that asked hears while it is open. */
export type CameraEvent =
  | { kind: 'devices'; devices: CameraDevice[] }
  | { kind: 'state'; device: string; state: CameraState }
  | { kind: 'items'; device: string; items: CameraItem[] }
  | { kind: 'progress'; done: number; total: number; name: string; fraction: number }
  /** The helper ended by itself; opening the window again starts another. */
  | { kind: 'ended' };

export const cameraImportLimit = 20_000;
const item = z.number().int().positive();
export const cameraRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('start') }).strict(),
  z.object({ kind: z.literal('open'), device: z.string().min(1).max(500) }).strict(),
  z.object({ kind: z.literal('thumbnail'), item }).strict(),
  z
    .object({
      kind: z.literal('import'),
      items: z.array(item).min(1).max(cameraImportLimit),
      destination: z.string().min(1).max(32768),
      skipExisting: z.boolean(),
    })
    .strict(),
  z.object({ kind: z.literal('cancel') }).strict(),
  z.object({ kind: z.literal('stop') }).strict(),
]);
export type CameraRequest = z.infer<typeof cameraRequestSchema>;
/** `thumbnail` answers a PNG as a data URL, empty when the device has none; `import` its result. */
export type CameraReply = string | CameraImportResult | undefined;

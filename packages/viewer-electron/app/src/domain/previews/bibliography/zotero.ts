import { z } from 'zod';
import type { Reference } from './reference';

export const zoteroKey = z.string().regex(/^[A-Z0-9]{8}$/);
export const zoteroRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('collections'), requestID: z.uuid() }).strict(),
  z
    .object({
      kind: z.literal('references'),
      requestID: z.uuid(),
      collection: zoteroKey.optional(),
    })
    .strict(),
  z.object({ kind: z.literal('cancel'), requestID: z.uuid() }).strict(),
]);
export type ZoteroRequest = z.infer<typeof zoteroRequestSchema>;
export interface ZoteroCollection {
  key: string;
  name: string;
  parent?: string;
}
export type ZoteroReply =
  | { kind: 'collections'; collections: ZoteroCollection[]; limited: boolean }
  | { kind: 'references'; entries: Reference[]; limited: boolean }
  | { kind: 'canceled' };

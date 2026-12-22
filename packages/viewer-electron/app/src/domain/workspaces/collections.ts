import { z } from 'zod';
import { sourceVersionSchema, evidenceNavigationSchema } from '@/domain/files/inspection';
import type { FileEntry } from '@/domain/contracts';
import type { IndexedQuery } from '@/domain/services';
import { portablePath as localPath } from '@/domain/schemas';
import { maxQueryLength } from '@/domain/search/query';
export const basketItemSchema = z
  .object({
    path: localPath,
    version: sourceVersionSchema,
    evidence: evidenceNavigationSchema.optional(),
  })
  .strict();
export type BasketItem = z.infer<typeof basketItemSchema>;
export const researchFolderLimit = 8;
export const referenceQueryLimit = 1024;

/** Only the search definition travels with a project. Reading its folders needs a new request. */
export function researchCollectionSchema<T extends z.ZodType>(path: T) {
  return z
    .object({
      id: z.uuid(),
      name: z.string().trim().min(1).max(100),
      kind: z.literal('research'),
      sources: z.array(path).min(1).max(researchFolderLimit),
      query: z.string().max(referenceQueryLimit).optional(),
      recursive: z.boolean().optional(),
    })
    .strict();
}
/** A restored plane stores no library contents or access to Zotero. */
export function zoteroCollectionSchema<T extends z.ZodType>(path: T) {
  return z
    .object({
      id: z.uuid(),
      name: z.string().trim().min(1).max(100),
      kind: z.literal('zotero'),
      sources: z.array(path).max(0),
    })
    .strict();
}
const fileCollectionSchema = z
  .object({
    id: z.uuid(),
    name: z.string().trim().min(1).max(100),
    /** Explicit references, an indexed query, or a Finder tag; the last two stay live. */
    kind: z.enum(['explicit', 'query', 'tag']),
    sources: z.array(localPath).min(1).max(10000),
    query: z.string().max(maxQueryLength).optional(),
    tag: z.string().trim().min(1).max(255).optional(),
    recursive: z.boolean().optional(),
    content: z.boolean().optional(),
  })
  .strict()
  .refine(
    (value) => value.kind !== 'query' || !!value.query?.trim(),
    'A query collection needs search text.',
  )
  .refine((value) => value.kind !== 'tag' || !!value.tag, 'A tag collection needs a tag name.');
export const collectionSchema = z.discriminatedUnion('kind', [
  fileCollectionSchema,
  researchCollectionSchema(localPath),
  zoteroCollectionSchema(localPath),
]);
export type Collection = z.infer<typeof collectionSchema>;
export type ResearchCollection = Extract<Collection, { kind: 'research' }>;
export interface QuerySnapshot {
  id: string;
  query: IndexedQuery;
  entries: FileEntry[];
  created: number;
  coverage: 'indexed-matches';
}

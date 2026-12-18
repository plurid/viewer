import path from 'node:path';
import { z } from 'zod';
import type { FileEntry, FileKind } from '../domain/contracts';
import { remoteLocation } from '../domain/remote/location';
import { validDeclaredStartReference } from '../domain/terminals/declared-starts';

/** An absolute path on this platform, without NUL characters. */
export const localPath = z
  .string()
  .min(1)
  .max(32768)
  .refine((value) => path.isAbsolute(value) && !value.includes('\0'));

export const desktopPlanePath = z.union([localPath, remoteLocation]);
/** Identifiers of workspaces, panes, clients and the like. */
export const id = z.string().min(1).max(200);
/** The declared command a terminal names: a file relative to its owning root, and a name. */
export const declaredStartReferenceSchema = z
  .object({ source: z.string().min(1).max(4096), name: z.string().min(1).max(100) })
  .strict()
  .refine(validDeclaredStartReference);

const fileKinds = ['directory', 'file', 'symlink', 'other'] as const satisfies readonly FileKind[];
/** A file entry from a renderer or a saved plan: `FileEntry`'s shape, with bounds on its text. */
export const fileEntrySchema = z.object({
  path: localPath,
  name: z.string().max(1024),
  parent: localPath,
  extension: z.string().max(255),
  kind: z.enum(fileKinds),
  directory: z.boolean(),
  size: z.number().min(0),
  modified: z.number(),
  created: z.number(),
  hidden: z.boolean(),
  mime: z.string().max(255),
  identity: z.string().max(300),
  linkTarget: z.string().max(32768).optional(),
  error: z.string().max(4000).optional(),
}) satisfies z.ZodType<FileEntry>;

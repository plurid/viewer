import { z } from 'zod';
import { canvasLimits, canvasStateSchema } from './document';

/**
 * A tool as a folder a person can write by hand: `tool.json` (this), `index.html` and the files
 * `tool.json` names beside them. An exported canvas is the other form (`canvas.viewer.json`), which
 * Viewer writes itself. Both open the same way and run in the same sandbox.
 */
export const toolManifestSchema = z
  .object({
    format: z.literal(1),
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(500).optional(),
    author: z.string().trim().max(100).optional(),
    /** The inputs the tool starts with. */
    state: canvasStateSchema.optional(),
    files: z
      .array(
        z
          .string()
          .max(255)
          .regex(/^[^/\\:\0]+$/)
          .refine((name) => !name.startsWith('.'), 'A tool’s files are not hidden.'),
      )
      .max(canvasLimits.assets)
      .refine((names) => new Set(names).size === names.length, 'Name each of a tool’s files once.')
      .optional(),
  })
  .strict();
export type ToolManifest = z.infer<typeof toolManifestSchema>;

export const toolManifestName = 'tool.json';

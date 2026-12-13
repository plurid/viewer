import { z } from 'zod';

export const modelInspectionSchema = z
  .object({
    part: z.number().int().positive().max(0xffffffff).optional(),
    isolated: z.boolean().optional(),
    section: z
      .object({
        axis: z.enum(['x', 'y', 'z']),
        offset: z.number().int().min(0).max(100),
        reverse: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type ModelInspection = z.infer<typeof modelInspectionSchema>;

export interface PartDetail {
  group: string;
  name: string;
  value: string;
}

export interface ModelPart {
  id: number;
  name: string;
  type: string;
  globalId?: string;
  path: string[];
  properties: PartDetail[];
}

export interface Building {
  schema: string;
  parts: ModelPart[];
  partial: boolean;
  bytes: number;
}

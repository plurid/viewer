import { z } from 'zod';
import { portablePath as localPath } from '../../schemas';
import type { HeaderControl } from '../header';
import { headerControlKeys, headerPresets } from '../header';
import { firstRunSteps } from '../first-run';
import {
  commandHistoryIDLength,
  recentCommandLimit,
  minimapCorners,
  uiPreferencesVersion,
} from '../ui';
const sections = z.enum(['locations', 'favorites', 'recents']);
const fields = z.enum(['name', 'modified', 'created', 'kind', 'extension', 'size', 'git']);
const boolean = z.boolean();
/** A space colour; empty follows the appearance. */
const color = z.union([z.literal(''), z.string().regex(/^#[0-9a-f]{6}$/i)]);
export const preferencesSchema = z
  .object({
    version: z.literal(uiPreferencesVersion),
    sidebar: z
      .object({
        visible: boolean,
        inNewPlanes: boolean,
        width: z.number().int().min(160).max(360),
        order: z
          .array(sections)
          .length(3)
          .refine((items) => new Set(items).size === 3),
        collapsed: z.array(sections).max(3),
        locations: z.array(localPath).max(200),
        hidden: z.array(localPath).max(200),
        labels: z.record(localPath, z.string().min(1).max(200)),
      })
      .strict(),
    titlebar: z
      .object({
        visible: boolean.default(true),
        navigation: boolean.default(true),
        newPlane: boolean.default(true),
        operations: boolean.default(true),
        voice: boolean.default(false),
        commands: boolean.default(true),
      })
      .strict()
      .prefault({}),
    space: z
      .object({
        toolbar: boolean,
        minimap: boolean,
        // a file written before it shows the minimap as it did, always
        minimapAuto: boolean.default(false),
        minimapCorner: z.enum(minimapCorners).default('automatic'),
        viewcube: boolean,
        origin: boolean,
        planeHeaders: boolean,
        dragging: boolean,
        resizing: boolean,
        opening: z.enum(['face-on', 'pair', 'dock']),
        backdrop: z.enum(['opaque', 'blur', 'clear']).default('opaque'),
        backdropOpacity: z.number().int().min(0).max(100).default(60),
        grid: boolean.default(true),
        color: color.default(''),
        // a control a hand-written file leaves out is Essential's
        headerControls: z
          .object(
            Object.fromEntries(
              headerControlKeys.map((key) => [key, boolean.default(headerPresets.essential[key])]),
            ) as Record<HeaderControl, z.ZodDefault<z.ZodBoolean>>,
          )
          .strict(),
      })
      .strict(),
    list: z
      .object({
        visible: z
          .object({
            modified: boolean,
            created: boolean,
            kind: boolean,
            extension: boolean,
            size: boolean,
            git: z.boolean().default(false),
          })
          .strict(),
        widths: z
          .object({
            name: z.number().min(0).max(1600),
            modified: z.number().min(60).max(600),
            created: z.number().min(60).max(600),
            kind: z.number().min(60).max(600),
            extension: z.number().min(60).max(600),
            size: z.number().min(60).max(600),
            git: z.number().min(60).max(600).default(80),
          })
          .strict(),
        wrapNames: boolean,
        order: z
          .array(fields)
          .max(7)
          .refine((items) => items[0] === 'name' && new Set(items).size === items.length)
          .optional(),
      })
      .strict(),
    layout: z
      .object({ units: z.enum(['mm', 'in']) })
      .strict()
      .default({ units: 'mm' }),
    recentCommands: z.array(z.string().max(commandHistoryIDLength)).max(recentCommandLimit),
    suggestionHistory: z
      .record(z.string().max(60), z.array(z.string().max(commandHistoryIDLength)).max(8))
      .refine((kinds) => Object.keys(kinds).length <= 40)
      .optional(),
    insightsDismissed: z
      .record(localPath, z.array(z.string().min(1).max(60)).max(20))
      .refine((folders) => Object.keys(folders).length <= 200)
      .optional(),
    // only a new configuration starts it (first-run.ts)
    firstRunHint: z
      .union([
        z.literal('retired'),
        z.object({ used: z.array(z.enum(firstRunSteps)).max(firstRunSteps.length) }).strict(),
      ])
      .optional(),
  })
  .strict();

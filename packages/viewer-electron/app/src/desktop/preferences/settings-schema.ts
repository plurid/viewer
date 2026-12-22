import { recipeListSchema } from '@/domain/automation/recipes';
import { presentationValuesSchema } from '@/domain/preferences/presentation/profile-fields';
import { toolbarsSchema } from '@/domain/preferences/toolbars';
import { builtInProfileIDs, type SettingProfile } from '@/domain/preferences/profiles';
import {
  appearanceSchema,
  browsingSchema,
  editorSchema,
  languageSchema,
  terminalFontSchema,
  tilingSchema,
  tourSchema,
  themeChoiceSchema,
} from '@/domain/preferences/presentation/settings-schemas';
import { keymapSchema } from './keymap-schema';
import { tileLayouts } from '@/domain/workspaces/tiling';
import { shellTokens, syntaxTokens, terminalTokens } from '@/domain/preferences/themes';
import { z } from 'zod';
import { sameJSON } from '@/domain/json';
import { providerKinds, providerTakesEffort, reasoningEfforts } from '@/domain/models/providers';
import {
  resolvedAlternateShortcuts,
  defaultShortcuts,
  menuShortcuts,
  previewShortcuts,
  resolvedShortcut,
  shortcutClash,
  validShortcut,
  validGlobalShortcut,
} from '@/domain/preferences/shortcuts';
import {
  terminalProfileSchema,
  customActionSchema,
  folderOverrideSchema,
} from '@/desktop/actions/automation-schema';
import { localPath, id } from '@/desktop/schemas';
import { modelScrollDevices } from '@/domain/previews/models/scroll-device';
import { optimizationRecipeSchema } from '@/domain/operations/optimization';
import { defaultFileOpening } from '@/domain/services';
import { maxQueryLength } from '@/domain/search/query';
import { templatePlaneSchema } from '@/domain/workspaces/layout-templates';
import { savedSearchCount, searchNameLength } from '@/domain/search/saved';
import { clockTime, darkPageDefaults, darkPageModes } from '@/domain/previews/documents/dark-pages';
const templatePath = z
  .string()
  .max(4096)
  .refine((value) => !value.includes('\0'));
/** A colour as themes keep it: `#rgb`, `#rrggbb` or `#rrggbbaa`. */
const themeColorSchema = z.string().regex(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
/** A colour theme: the shell's, the code's and the terminal's colours. */
export const themeSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9-]+$/)
      .max(100),
    name: z.string().min(1).max(100),
    look: z.enum(['dark', 'light']),
    shell: z.partialRecord(z.enum(shellTokens), themeColorSchema),
    syntax: z.partialRecord(z.enum(syntaxTokens), themeColorSchema),
    terminal: z.partialRecord(z.enum(terminalTokens), themeColorSchema),
    metrics: z
      .object({
        fontFamily: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .refine((value) => !/[;{}\x00-\x1f]/.test(value)),
        density: z.enum(['compact', 'comfortable']),
        radius: z.number().finite().min(0).max(16),
      })
      .partial()
      .strict()
      .optional(),
  })
  .strict();
/** Raw profile definitions remain readable so an older malformed entry can be repaired. */
const storedProfileSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9-]+$/)
      .max(100),
    name: z.string().min(1).max(100),
    values: z
      .record(z.string().max(200), z.json())
      .refine((values) => Object.keys(values).length <= 100),
  })
  .strict();

/** New/edited profiles must contain only validated window-local settings. */
export const profileSchema = storedProfileSchema.extend({ values: presentationValuesSchema });

export function validateCustomProfiles(
  next: readonly SettingProfile[],
  previous: readonly SettingProfile[] = [],
): void {
  const earlier = new Map(previous.map((profile) => [profile.id, profile]));
  for (const profile of next) {
    if (sameJSON(profile, earlier.get(profile.id))) continue;
    if (builtInProfileIDs.has(profile.id))
      throw new Error(`The profile ID “${profile.id}” is reserved for a built-in profile.`);
    profileSchema.parse(profile);
  }
}
/** A layout template: planes by kind and folder, and their tiling. */
export const layoutTemplateSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9-]+$/)
      .max(100),
    name: z.string().min(1).max(100),
    planes: z.array(templatePlaneSchema(templatePath)).min(1).max(30),
    layout: z.enum(tileLayouts),
    main: z.number().min(0.2).max(0.8),
  })
  .strict();
/** Only fixed instructions authored by the settings schema can be shown after validation. */
const readableSettingIssue = { userFacing: true };
export const settingsSchema = z
  .object({
    toolbars: toolbarsSchema,
    checkpoints: z
      .object({
        budgetBytes: z
          .number()
          .int()
          .min(0)
          .max(1024 ** 4),
      })
      .strict()
      .default({ budgetBytes: 5_000_000_000 }),
    language: languageSchema.default('system'),
    appearance: appearanceSchema,
    browsing: browsingSchema,
    folders: z.record(localPath, folderOverrideSchema).default({}),
    fileOpening: z
      .object({
        default: z.enum(['automatic', 'plane', 'native']),
        types: z.record(z.string().max(30), z.enum(['plane', 'native'])),
      })
      .strict()
      .default(() => structuredClone(defaultFileOpening)),
    customActions: z.array(customActionSchema).max(200).default([]),
    terminals: z
      .object({
        application: z.string().max(32768),
        profileID: id,
        profiles: z.array(terminalProfileSchema).min(1).max(30),
        commandStartup: z.enum(['interactive', 'profile']).default('interactive'),
        scrollback: z.number().int().min(100).max(50000),
        tmux: z
          .object({
            executable: z.string().min(1).max(32768),
            session: z
              .string()
              .regex(/^[A-Za-z0-9_-]+$/)
              .max(100),
            socket: z.string().max(32768),
            windowName: z.string().max(100),
          })
          .strict(),
      })
      .strict()
      .default({
        application: 'auto',
        profileID: 'login',
        profiles: [{ id: 'login', name: 'Login shell', executable: '', args: ['-l'], env: {} }],
        commandStartup: 'interactive',
        scrollback: 10000,
        tmux: { executable: 'tmux', session: 'viewer', socket: '', windowName: '{folder}' },
      }),
    previews: z
      .object({
        thumbnailSize: z.number().int().min(128).max(512),
        maxImagePixels: z.number().int().min(1000000).max(128000000),
        maxModelMB: z.number().int().min(16).max(512),
        modelScrollDevice: z.enum(modelScrollDevices).default('automatic'),
        textFontSize: z.number().int().min(8).max(32).default(16),
        textLineHeight: z.number().int().min(12).max(64).default(20),
        textWordWrap: z.boolean().default(false),
        darkPages: z.enum(darkPageModes).default(darkPageDefaults.darkPages),
        darkPagesFrom: z
          .string()
          .regex(clockTime, 'A time is HH:MM, from 00:00 to 23:59.')
          .default(darkPageDefaults.darkPagesFrom),
        darkPagesUntil: z
          .string()
          .regex(clockTime, 'A time is HH:MM, from 00:00 to 23:59.')
          .default(darkPageDefaults.darkPagesUntil),
      })
      .strict(),
    editor: editorSchema,
    terminalFont: terminalFontSchema,
    tiling: tilingSchema,
    prompts: z
      .object({ providerID: z.string().max(200).default('') })
      .strict()
      .default({ providerID: '' }),
    git: z
      .object({ enabled: z.boolean().default(false) })
      .strict()
      .default({ enabled: false }),
    hotkey: z
      .object({
        enabled: z.boolean().default(false),
        shortcut: z.string().min(1).max(80).refine(validGlobalShortcut).default('Alt+Space'),
      })
      .strict()
      .default({ enabled: false, shortcut: 'Alt+Space' }),
    quit: z
      .object({ warnShortcut: z.boolean().default(true) })
      .strict()
      .default({ warnShortcut: true }),
    updates: z
      .object({ checkAtLaunch: z.boolean().default(true) })
      .strict()
      .default({ checkAtLaunch: true }),
    notifications: z
      .object({ agents: z.boolean().default(false), spoken: z.boolean().default(false) })
      .strict()
      .default({ agents: false, spoken: false }),
    themes: z
      .array(themeSchema)
      .max(30)
      .refine(
        (themes) => new Set(themes.map((item) => item.id)).size === themes.length,
        'Theme IDs must be unique.',
      )
      .default([]),
    theme: themeChoiceSchema,
    profiles: z
      .array(storedProfileSchema)
      .max(30)
      .refine(
        (profiles) => new Set(profiles.map((item) => item.id)).size === profiles.length,
        'Profile IDs must be unique.',
      )
      .default([]),
    layouts: z
      .array(layoutTemplateSchema)
      .max(50)
      .refine(
        (layouts) => new Set(layouts.map((item) => item.id)).size === layouts.length,
        'Layout IDs must be unique.',
      )
      .default([]),
    tour: tourSchema,
    search: z
      .object({
        roots: z.array(localPath).max(100),
        exclusions: z.array(z.string().min(1).max(32768)).max(200),
        contentRoots: z.array(localPath).max(100),
        includeIgnored: z.boolean().default(false),
        indexLimitMB: z.number().int().min(0).max(1000000).default(0),
        paused: z.boolean(),
        scanRoots: z.array(localPath).max(100).default([]),
        scanPaused: z.boolean().default(false),
        scanLimitMB: z.number().int().min(1).max(64).default(20),
      })
      .strict(),
    providers: z
      .array(
        z
          .object({
            id,
            name: z.string().min(1).max(100),
            kind: z.enum(providerKinds),
            endpoint: z
              .string()
              .url()
              .max(2000)
              .refine((value) => {
                const url = new URL(value);
                return (
                  !url.username &&
                  !url.password &&
                  (url.protocol === 'https:' ||
                    (url.protocol === 'http:' &&
                      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
                );
              }),
            model: z.string().max(200),
            allowContent: z.boolean(),
            effort: z.enum(reasoningEfforts).optional(),
            segmentation: z.string().trim().min(1).max(200).optional(),
          })
          .strict()
          .refine(
            (provider) => !provider.effort || providerTakesEffort(provider.kind, provider.effort),
            {
              params: readableSettingIssue,
              message: 'This provider does not take that reasoning effort.',
              path: ['effort'],
            },
          )
          .refine((provider) => !provider.segmentation || provider.kind === 'local', {
            params: readableSettingIssue,
            message:
              'Only a local provider names a SAM model; Meta outlines with SAM 3.1 itself, and other providers do not outline.',
            path: ['segmentation'],
          }),
      )
      .max(20),
    recipes: recipeListSchema,
    optimizationRecipes: z.array(optimizationRecipeSchema).max(100).default([]),
    agents: z
      .object({
        enabled: z.boolean(),
        roots: z.array(localPath).max(100),
        allowLayout: z.boolean(),
      })
      .strict(),
    shortcuts: z.record(z.string().max(200), z.string().max(80)),
    keymap: keymapSchema,
    savedSearches: z
      .array(
        z
          .object({
            id,
            name: z.string().min(1).max(searchNameLength),
            query: z.string().min(1).max(maxQueryLength),
            root: localPath.optional(),
            recursive: z.boolean().optional(),
            content: z.boolean().optional(),
          })
          .strict(),
      )
      .max(savedSearchCount),
    // no longer used: the Settings window keeps its frame and category privately;
    // accepted so existing files stay valid
    settingsWindow: z
      .object({
        width: z.number().min(760).max(2000),
        height: z.number().min(540).max(1600),
        category: z.string().max(40),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.browsing.emptyWorkspaceLocation === 'custom' && !value.browsing.emptyWorkspacePath)
      context.addIssue({
        code: 'custom',
        params: readableSettingIssue,
        path: ['browsing', 'emptyWorkspacePath'],
        message: 'Choose the folder to open in an empty workspace.',
      });
    if (value.browsing.newPlaneLocation === 'custom' && !value.browsing.newPlanePath)
      context.addIssue({
        code: 'custom',
        params: readableSettingIssue,
        path: ['browsing', 'newPlanePath'],
        message: 'Choose the folder to open in new planes.',
      });
    for (const [key, items] of [
      ['providers', value.providers],
      ['recipes', value.recipes],
      ['optimizationRecipes', value.optimizationRecipes],
      ['savedSearches', value.savedSearches],
      ['customActions', value.customActions],
      ['terminalProfiles', value.terminals.profiles],
    ] as const)
      if (new Set(items.map((item) => item.id)).size !== items.length)
        context.addIssue({
          code: 'custom',
          params: readableSettingIssue,
          path: [key],
          message: 'IDs must be unique.',
        });
    // a command's name runs one sequence
    const named = value.customActions.flatMap((action) =>
      action.executor.kind === 'sequence' && action.executor.command
        ? [action.executor.command]
        : [],
    );
    if (new Set(named).size !== named.length)
      context.addIssue({
        code: 'custom',
        params: readableSettingIssue,
        path: ['customActions'],
        message: 'Two sequences have the same command name.',
      });
    if (!value.terminals.profiles.some((profile) => profile.id === value.terminals.profileID))
      context.addIssue({
        code: 'custom',
        params: readableSettingIssue,
        path: ['terminals', 'profileID'],
        message: 'Choose an existing terminal profile.',
      });
    // Every key in effect is a chord, and none answers two bindings at once but the ⌘L shipped
    // shared by Go to Folder… and Rotate Picture Left, each answering in its own place. A key
    // shipped where the person put something of their own leaves it to them (shortcuts.ts,
    // `resolvedShortcut`), so a file whose recipe holds a key a command later shipped with loads.
    const shortcuts = [
      ...Object.keys({
        ...defaultShortcuts,
        ...menuShortcuts,
        ...previewShortcuts,
        ...value.shortcuts,
      }).map((id) => resolvedShortcut(value, id)),
      ...Object.values(resolvedAlternateShortcuts(value)),
      ...value.recipes.map((item) => item.shortcut || ''),
      ...value.customActions.map((item) => item.shortcut || ''),
      // the prefix starts a sequence: no shortcut may share it
      value.keymap.prefix,
    ].filter(Boolean);
    if (shortcuts.some((shortcut) => !validShortcut(shortcut)))
      context.addIssue({
        code: 'custom',
        params: readableSettingIssue,
        message: 'Use Cmd or Ctrl plus a key, with optional Alt and Shift.',
      });
    for (const item of value.recipes) {
      const fields =
        item.kind === 'batch-rename'
          ? ['name', 'extension', 'number']
          : item.kind === 'book-name'
            ? ['year', 'authors', 'title', 'publisher', 'extension']
            : [];
      if (
        fields.length &&
        [...item.template.matchAll(/\{([^{}]+)\}/g)].some(
          (match) => !fields.includes(match[1] ?? ''),
        )
      )
        context.addIssue({
          code: 'custom',
          params: readableSettingIssue,
          path: ['recipes'],
          message: 'The filename template contains an unknown field.',
        });
    }
    if (shortcutClash(value))
      context.addIssue({
        code: 'custom',
        params: readableSettingIssue,
        message: 'A shortcut is assigned to more than one action.',
      });
  });

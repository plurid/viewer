import { maximumRecentFiles } from '@/domain/files/recent-files';
import { readItemIdentity } from '@/domain/files/item-identity';
import { maximumWorkspaces, uniqueDefinitionLinks } from '@/domain/workspaces/catalog';
import {
  definitionKeySchema,
  workspaceDefinitionSourceSchema,
} from '@/domain/workspaces/definitions/schema';
import { syncParentDirectory } from './directory-sync';
import {
  compilePresentationValues,
  presentationValuesSchema,
} from '@/domain/preferences/presentation/profile-fields';
import { tileLayouts, tileSplitSchema } from '@/domain/workspaces/tiling';
import { mkdir, open, readFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { gitActionKinds } from '@/domain/comparison/git-actions';
import { promptHistoryEntrySchema } from '@/domain/command-line/prompt';
import { reviewStateSchema } from '@/domain/comparison/review';
import { CURRENT_STATE_VERSION, type SavedState, viewModes } from '@/domain/contracts';
import { collectionSchema, basketItemSchema } from '@/domain/workspaces/collections';
import { evidenceNavigationSchema } from '@/domain/files/inspection';
import {
  folderOverrideSchema,
  layoutSchema,
  projectDefinitionSchema,
  previewValuesSchema,
} from '@/domain/workspaces/project';
import {
  migratePlaneNavigation,
  needsNavigationMigration,
  normalizePaneSidebar,
  normalizePreferences,
} from '@/domain/preferences/ui';
import { discardOwnTemporaryFile } from '@/desktop/operations/removal';
import { declaredStartReferenceSchema, desktopPlanePath, localPath, id } from '@/desktop/schemas';
import { maxQueryLength } from '@/domain/search/query';
import { searchNameLength } from '@/domain/search/saved';
import { diffModes, diffSourceSchema } from '@/domain/comparison/diff';
import { journalFilterSchema } from '@/domain/journal/events';
import { taskAreaSchema } from '@/domain/workspaces/tasks';
import { previewHistorySchema } from '@/domain/previews/history';
import { codeBatchLimits } from '@/domain/barcodes/batch';
import { layoutLimits } from '@/domain/layout/plan';
import { nestingLimits } from '@/domain/layout/nesting/plan';
import { thicknessRange } from '@/domain/fabrication/names';
import { layoutModes } from '@/domain/layout/modes';
import { isHelpPage } from '@/domain/help/pages';

const pane = z.discriminatedUnion('type', [
  z
    .object({
      id,
      type: z.literal('task'),
      path: localPath,
      areaID: z.uuid(),
      title: z.string().max(100),
    })
    .strict(),
  z.object({ id, type: z.literal('receipt'), path: localPath, receiptID: z.uuid() }).strict(),
  z
    .object({
      id,
      type: z.literal('check'),
      path: localPath,
      checkID: z.uuid(),
      title: z.string().max(255),
    })
    .strict(),
  z
    .object({
      id,
      type: z.literal('note'),
      path: localPath,
      documentID: z.uuid(),
      title: z.string().max(255),
    })
    .strict(),
  z.object({ id, type: z.literal('overview'), path: localPath }).strict(),
  z.object({ id, type: z.literal('transcript'), path: localPath }).strict(),
  z
    .object({
      id,
      type: z.literal('codes'),
      path: localPath,
      sources: z.array(localPath).min(1).max(codeBatchLimits.files).optional(),
    })
    .strict(),
  z
    .object({
      id,
      type: z.literal('help'),
      path: localPath,
      page: z.string().refine(isHelpPage, 'Choose a guide or reference page.'),
    })
    .strict(),
  z
    .object({
      id,
      type: z.literal('journal'),
      path: localPath,
      filter: journalFilterSchema,
      savedFilters: z
        .array(
          z
            .object({
              id: z.uuid(),
              name: z.string().trim().min(1).max(80),
              filter: journalFilterSchema,
            })
            .strict(),
        )
        .max(20)
        .optional(),
    })
    .strict(),
  z
    .object({
      id,
      type: z.literal('server'),
      runtimeID: id.optional(),
      path: localPath,
      sourceIdentity: z
        .string()
        .max(100)
        .refine((value) => readItemIdentity(value) !== undefined || /^\d+:\d+$/.test(value))
        // Rounded older pins cannot prove ownership. The stopped server remains restorable.
        .transform((value) => readItemIdentity(value))
        .optional(),
    })
    .strict(),
  z
    .object({
      id,
      type: z.literal('git-changes'),
      path: localPath,
      review: reviewStateSchema.optional(),
      activation: z.literal('manual').optional(),
    })
    .strict(),
  z.object({ id, type: z.literal('media'), path: localPath, draftID: z.uuid() }).strict(),
  z
    .object({
      id,
      type: z.literal('layout'),
      path: localPath,
      sources: z.array(localPath).min(1).max(layoutLimits.sources),
      mode: z.enum(layoutModes).optional(),
      quantities: z
        .record(localPath, z.number().int().min(0).max(nestingLimits.pieces))
        .refine((value) => Object.keys(value).length <= layoutLimits.sources)
        .optional(),
      thicknesses: z
        .record(localPath, z.number().finite().min(thicknessRange.least).max(thicknessRange.most))
        .refine((value) => Object.keys(value).length <= layoutLimits.sources)
        .optional(),
    })
    .strict(),
  z
    .object({
      id,
      type: z.literal('browser'),
      path: localPath,
      url: z
        .string()
        .max(8192)
        .url()
        .refine((value) => ['http:', 'https:'].includes(new URL(value).protocol)),
      title: z.string().max(1000).optional(),
      serverRuntimeID: id.optional(),
      serverPath: z.string().max(8192).optional(),
    })
    .strict(),
  z.object({ id, type: z.literal('tools'), path: localPath }).strict(),
  z
    .object({
      id,
      type: z.literal('canvas'),
      path: localPath,
      canvasID: z.uuid(),
      title: z.string().max(200),
    })
    .strict(),
  z
    .object({
      id,
      type: z.literal('chat'),
      path: localPath,
      conversationID: z.uuid(),
      externalSessionID: z.uuid().optional(),
      focusMessage: z
        .object({
          id: z.uuid(),
          start: z.number().int().nonnegative(),
          end: z.number().int().positive(),
        })
        .strict()
        .optional(),
    })
    .strict(),
  z
    .object({
      id,
      type: z.literal('diff'),
      path: localPath,
      left: diffSourceSchema,
      right: diffSourceSchema,
      mode: z.enum(diffModes).optional(),
      bufferID: z.uuid().optional(),
    })
    .strict(),
  z.object({ id, type: z.literal('collection'), path: localPath, collectionID: z.uuid() }),
  z.object({
    id,
    type: z.literal('scratch'),
    path: localPath,
    bufferID: z.uuid(),
    language: z.string().max(40).optional(),
    title: z.string().max(255).optional(),
  }),
  z.object({
    id,
    type: z.literal('terminal'),
    // a shell in a folder on this Mac or on a server (ADR 0023)
    path: desktopPlanePath,
    profileID: id,
    taskSessionID: id.optional(),
    startOnOpen: z.boolean().optional(),
    definitionPlane: z.number().int().min(0).max(29).optional(),
    declared: declaredStartReferenceSchema.optional(),
    gitAction: z.enum(gitActionKinds).optional(),
  }),
  z.object({
    id,
    type: z.literal('search'),
    path: localPath,
    query: z.string().max(maxQueryLength),
    name: z.string().max(searchNameLength),
    queryTitle: z.boolean().optional(),
    allLocations: z.boolean(),
    recursive: z.boolean().optional(),
    content: z.boolean().optional(),
  }),
  z.object({
    id,
    type: z.literal('folder'),
    // a folder on this Mac or on a server (ADR 0023)
    path: desktopPlanePath,
    mode: z.enum(viewModes),
    sort: z.enum(['name', 'modified', 'created', 'size', 'kind', 'extension']),
    descending: z.boolean(),
    showHidden: z.boolean(),
    history: z.array(desktopPlanePath).max(200),
    historyIndex: z.number().int().min(0).max(199),
    sidebar: z.unknown().optional().transform(normalizePaneSidebar),
    exploded: id.optional(),
    pair: id.optional(),
    pairSync: z.boolean().optional(),
    sizes: z.boolean().optional(),
    previewWidth: z.number().int().min(320).max(1600).optional(),
    // a server folder plane's own view; one that can not be read leaves the plane its defaults
    view: folderOverrideSchema.optional().catch(undefined),
  }),
  z.object({
    id,
    type: z.literal('preview'),
    path: desktopPlanePath,
    evidence: evidenceNavigationSchema.optional(),
    reference: z
      .object({ path: localPath, key: z.string().min(1).max(256) })
      .strict()
      .optional(),
    bufferID: z.uuid().optional(),
    keepSeparate: z
      .unknown()
      .optional()
      .transform((value) => value === true || undefined),
  }),
]);
const savedStateSchema = z
  .object({
    version: z.union([
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
      z.literal(6),
      z.literal(7),
      z.literal(8),
      z.literal(9),
      z.literal(10),
      z.literal(11),
      z.literal(12),
      z.literal(CURRENT_STATE_VERSION),
    ]),
    previewStates: z
      .record(id, previewValuesSchema)
      .refine((states) => Object.keys(states).length <= 2000)
      .optional(),
    previewHistory: previewHistorySchema.optional(),
    openWindows: z.array(id).max(30).optional(),
    preferencesRevision: z.number().int().min(0).optional(),
    workspaces: z
      .array(
        z.object({
          id,
          name: z.string().min(1).max(100),
          definition: z
            .object({
              key: definitionKeySchema,
              basis: z.string().regex(/^[0-9a-f]{64}$/),
              source: workspaceDefinitionSourceSchema.optional(),
              planes: z
                .record(id, z.number().int().min(-1).max(29))
                .refine((planes) => Object.keys(planes).length <= 200)
                .optional(),
            })
            .strict()
            .optional(),
          panes: z.array(pane).max(200),
          roots: z.array(id).max(200),
          taskAreas: z.array(taskAreaSchema).max(50).optional(),
          activePane: id.optional(),
          arrangement: z
            .record(z.string().max(300), z.string().max(4 * 1024 * 1024))
            .refine((arrangement) => Object.keys(arrangement).length <= 200),
          collections: z.array(collectionSchema).max(200).optional(),
          basket: z.array(basketItemSchema).max(10000).optional(),
          overrides: presentationValuesSchema
            .transform((values) => compilePresentationValues(values).values)
            .optional(),
          profileID: id.optional(),
          tiling: z
            .object({
              panes: z.array(id).min(1).max(30),
              layout: z.enum(tileLayouts),
              main: z.number().min(0.2).max(0.8),
              tree: tileSplitSchema.optional(),
            })
            .strict()
            .optional(),
          spaceColor: z
            .string()
            .regex(/^#[0-9a-f]{6}$/)
            .optional(),
          layout: layoutSchema.optional(),
          epoch: z.number().int().min(0).optional(),
          project: z
            .object({
              file: localPath,
              root: localPath,
              revision: z.string().max(200),
              definition: projectDefinitionSchema,
              bindings: z
                .record(id, localPath)
                .refine((bindings) => Object.keys(bindings).length <= 100),
              folders: z
                .record(localPath, folderOverrideSchema)
                .refine((folders) => Object.keys(folders).length <= 500),
              dirty: z.boolean(),
            })
            .strict()
            .optional(),
        }),
      )
      .min(1)
      .max(maximumWorkspaces),
    activeWorkspace: id,
    workspaceVisits: z
      .record(id, z.number().finite().nonnegative())
      .refine((visits) => Object.keys(visits).length <= maximumWorkspaces)
      .optional(),
    favorites: z.array(z.object({ name: z.string().max(200), path: localPath })).max(200),
    recents: z.array(localPath).max(50),
    recentFiles: z.array(localPath).max(maximumRecentFiles).optional(),
    profile: z
      .object({
        id: z.string().max(100),
        previous: z
          .record(z.string().max(200), z.json())
          .refine((previous) => Object.keys(previous).length <= 200),
      })
      .strict()
      .optional(),
    windowProfiles: z
      .record(
        id,
        z
          .object({
            id: z.string().max(100),
            previous: z
              .record(z.string().max(200), z.json())
              .refine((previous) => Object.keys(previous).length <= 200),
          })
          .strict(),
      )
      .refine((profiles) => Object.keys(profiles).length <= maximumWorkspaces)
      .optional(),
    visits: z
      .record(
        localPath,
        z.object({ count: z.number().int().min(0).max(1e9), last: z.number().min(0) }).strict(),
      )
      .refine((visits) => Object.keys(visits).length <= 500)
      .optional(),
    lineHistory: z.array(z.string().max(500)).max(200).optional(),
    promptHistory: z.array(promptHistoryEntrySchema).max(20).optional(),
    look: z.enum(['dark', 'light']),
    ui: z.unknown().optional().transform(normalizePreferences),
  })
  .refine(
    (state) => state.workspaces.some((workspace) => workspace.id === state.activeWorkspace),
    'Active workspace is missing.',
  )
  .refine(
    (state) =>
      new Set(state.workspaces.map((workspace) => workspace.id)).size === state.workspaces.length,
    'Workspace IDs must be unique.',
  )
  .refine(
    (state) =>
      state.workspaces.every(
        (workspace) =>
          new Set(workspace.panes.map((p) => p.id)).size === workspace.panes.length &&
          new Set(workspace.roots).size === workspace.roots.length &&
          workspace.roots.every((root) => workspace.panes.some((p) => p.id === root)) &&
          (!workspace.activePane || workspace.panes.some((p) => p.id === workspace.activePane)),
      ),
    'Invalid workspace pane references.',
  )
  .refine(
    (state) =>
      state.workspaces.every((workspace) =>
        workspace.panes.every(
          (pane) =>
            pane.type !== 'folder' ||
            (pane.history.length > 0 &&
              pane.historyIndex < pane.history.length &&
              pane.history[pane.historyIndex] === pane.path),
        ),
      ),
    'Invalid folder navigation history.',
  );
export const stateSchema = z.preprocess(migratePlaneNavigation, savedStateSchema);
/** Closed snapshots need the same pane-reference validation as a full saved session. */
export const workspaceSchema = savedStateSchema.shape.workspaces.element.refine(
  (workspace) =>
    stateSchema.safeParse({
      version: CURRENT_STATE_VERSION,
      workspaces: [workspace],
      activeWorkspace: workspace.id,
      favorites: [],
      recents: [],
      look: 'dark',
    }).success,
);
/** Keeps every workspace that is valid on its own when another one is not, so one
 * damaged pane cannot discard all saved workspaces. */
function salvageState(original: unknown): { state: SavedState; dropped: number } | undefined {
  if (!original || typeof original !== 'object') return;
  const saved = original as { workspaces?: unknown; activeWorkspace?: unknown };
  if (!Array.isArray(saved.workspaces)) return;
  const kept = saved.workspaces.filter(
    (workspace) =>
      !!workspace &&
      typeof workspace === 'object' &&
      stateSchema.safeParse({
        ...saved,
        workspaces: [workspace],
        activeWorkspace: (workspace as { id?: unknown }).id,
      }).success,
  ) as { id: string }[];
  const [first] = kept;
  if (!first) return;
  const parsed = stateSchema.safeParse({
    ...saved,
    workspaces: kept,
    activeWorkspace: kept.some((workspace) => workspace.id === saved.activeWorkspace)
      ? saved.activeWorkspace
      : first.id,
  });
  if (!parsed.success) return;
  return {
    state: {
      ...parsed.data,
      version: CURRENT_STATE_VERSION,
      workspaces: uniqueDefinitionLinks(parsed.data.workspaces),
    },
    dropped: saved.workspaces.length - kept.length,
  };
}
const maximumStateBytes = 32 * 1024 * 1024;
type RetainedState = 'newer-version' | 'unmovable';

export class Storage {
  private writes: Promise<void> = Promise.resolve();
  private retained?: RetainedState;
  get layoutProtected(): boolean {
    return this.retained !== undefined;
  }
  constructor(readonly file: string) {}
  private async preserve(bytes: string | Uint8Array, suffix: string): Promise<void> {
    const backup = await open(this.file + suffix + '-' + randomUUID() + '.bak', 'wx', 0o600);
    try {
      await backup.writeFile(bytes);
      await backup.sync();
    } finally {
      await backup.close();
    }
    await syncParentDirectory(this.file);
  }
  async load(): Promise<{ state: SavedState | null; recovery?: string }> {
    await this.writes.catch(() => undefined);
    let bytes: Buffer;
    let original: unknown;
    let state: SavedState;
    try {
      bytes = await readFile(this.file);
      if (bytes.length > maximumStateBytes) throw new Error('State exceeds the size limit.');
      original = JSON.parse(bytes.toString('utf8'));
      // A newer application owns this format. Keep its original in place and refuse writes.
      if (
        original &&
        typeof original === 'object' &&
        'version' in original &&
        typeof original.version === 'number' &&
        original.version > CURRENT_STATE_VERSION
      ) {
        this.retained = 'newer-version';
        return {
          state: null,
          recovery:
            'This workspace was saved by a newer Viewer. Open it with that version. The original is unchanged; this session will not save over it.',
        };
      }
      state = stateSchema.parse(original);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { state: null };
      const salvaged = error instanceof z.ZodError ? salvageState(original) : undefined;
      const backup = `${this.file}.unreadable-${Date.now()}`;
      try {
        await rename(this.file, backup);
      } catch {
        this.retained = 'unmovable';
        return {
          state: salvaged?.state ?? null,
          recovery: `Saved workspace could not be loaded or moved aside, so it was left at ${this.file}. Layout changes in this session will not be saved over it.`,
        };
      }
      if (salvaged)
        return {
          state: salvaged.state,
          recovery: `${salvaged.dropped} saved ${salvaged.dropped === 1 ? 'workspace was' : 'workspaces were'} damaged and could not be opened; the others were restored. The original file was kept at ${backup}.`,
        };
      return {
        state: null,
        recovery: `Saved workspace could not be loaded. A backup was kept at ${backup}.`,
      };
    }
    if (needsNavigationMigration(original))
      await this.preserve(bytes, '.before-plane-navigation-v3-' + Date.now());
    if (state.version < 4) await this.preserve(bytes, '.before-projects-v4');
    else if (state.version < 6) await this.preserve(bytes, '.before-planes-v6');
    if (state.version < 7) await this.preserve(bytes, '.before-profile-overlays-v7');
    if (state.version < 8) await this.preserve(bytes, '.before-spatial-workbench-v8');
    if (state.version < 9) await this.preserve(bytes, '.before-notes-v9');
    if (state.version < 10) await this.preserve(bytes, '.before-task-areas-v10');
    if (state.version < 11) await this.preserve(bytes, '.before-task-workflows-v11');
    if (state.version < 12) await this.preserve(bytes, '.before-workshop-v12');
    if (state.version < 13) await this.preserve(bytes, '.before-workspace-definitions-v13');
    if (state.version < CURRENT_STATE_VERSION) state = { ...state, version: CURRENT_STATE_VERSION };
    state.workspaces = uniqueDefinitionLinks(state.workspaces);
    return { state };
  }
  save(input: SavedState): Promise<void> {
    if (this.retained)
      return Promise.reject(
        Object.assign(
          new Error(
            this.retained === 'newer-version'
              ? 'The saved workspace needs a newer Viewer. Layout changes cannot be saved in this session.'
              : 'The saved workspace could not be moved aside and remains protected at ' +
                  this.file +
                  '. This window has not been saved.',
          ),
          { code: 'STATE_RETAINED' },
        ),
      );
    const state = stateSchema.parse(input);
    const text = JSON.stringify(state);
    if (Buffer.byteLength(text, 'utf8') > maximumStateBytes)
      throw new Error('Workspace state exceeds the size limit.');
    const write = this.writes
      .catch(() => undefined)
      .then(async () => {
        await mkdir(path.dirname(this.file), { recursive: true });
        if (state.version === 2) {
          const old = await readFile(this.file).catch((error) => {
            if (error.code === 'ENOENT') return null;
            throw error;
          });
          if (old && JSON.parse(old.toString('utf8')).version === 1) {
            await this.preserve(old, '.before-services-v2');
          }
        }
        const temporary = `${this.file}.${randomUUID()}.tmp`;
        try {
          const handle = await open(temporary, 'wx', 0o600);
          try {
            await handle.writeFile(text);
            await handle.sync();
          } finally {
            await handle.close();
          }
          await rename(temporary, this.file);
          await syncParentDirectory(this.file);
        } finally {
          await discardOwnTemporaryFile(temporary);
        }
      });
    this.writes = write;
    return write;
  }
  flush(): Promise<void> {
    return this.writes;
  }
}

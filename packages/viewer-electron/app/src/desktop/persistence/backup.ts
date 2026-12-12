import { maximumWorkspaces } from '../../domain/workspaces/catalog';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { SavedState } from '../../domain/contracts';
import { CURRENT_STATE_VERSION } from '../../domain/contracts';
import type { SettingsPatch, SettingsSnapshot } from '../../domain/services';
import type { TextVersion } from '../../domain/editing/documents';
import type { BackupRequest, BackupReply, BackupReview } from '../../domain/persistence/backup';
import { backupRequestSchema } from '../../domain/persistence/backup';
import { noteSchema } from '../../domain/editing/notes';
import { mediaDraftSchema } from '../../domain/media/documents';
import { chatDocumentSchema, storedChatDocumentSchema } from '../../domain/models/chat';
import { canvasDocumentSchema } from '../../domain/canvases/document';
import { portableCanvasSources } from '../../domain/canvases/sources';
import { receiptSchema } from '../../domain/automation/receipts';
import { checkDocumentSchema } from '../../domain/fabrication/check-document';
import type { CheckDocument } from '../../domain/fabrication/check-document';
import { syncParentDirectory } from './directory-sync';
import { publishExclusiveFile } from './exclusive-file';
import { upgradeUIPreferences } from '../../domain/preferences/ui';
import { preferencesSchema } from '../preferences/preferences-schema';
import { inspectReviewedFile } from '../native/reviewed-file';
import { textBufferSchema } from '../editing/text-buffers';
import { settingsSchema, validateCustomProfiles } from '../preferences/settings-schema';
import { stateSchema } from './storage';
import {
  backupIdentityMap,
  backupPathMapper,
  backupRoots,
  restoreBackupState,
} from './backup-state';
import {
  canvasBackupAssetSchema,
  readCanvasBackupAssets,
  restoreCanvasBackupAssets,
  validateCanvasBackupAssets,
} from './backup-canvases';

const maximumBackupBytes = 64 * 1024 * 1024;
const backupChatSchema = storedChatDocumentSchema.transform((value) =>
  chatDocumentSchema.parse({ ...value, version: 4 }),
);
const documentKinds = {
  notes: { directory: 'notes', schema: noteSchema },
  drafts: { directory: 'text-buffers', schema: textBufferSchema },
  media: { directory: 'media-drafts', schema: mediaDraftSchema },
  conversations: { directory: 'chat-documents', schema: backupChatSchema },
  canvases: { directory: 'canvas-documents', schema: canvasDocumentSchema },
  receipts: { directory: 'command-receipts', schema: receiptSchema },
  checks: { directory: 'fabrication-checks', schema: checkDocumentSchema },
} as const;
type DocumentKind = keyof typeof documentKinds;
const documentKeys = Object.keys(documentKinds) as DocumentKind[];
/** Presentation and authored recipes only. Never add access or execution authority to this list. */
const portableKeys = [
  'appearance',
  'browsing',
  'folders',
  'editor',
  'terminalFont',
  'tiling',
  'tour',
  'theme',
  'themes',
  'profiles',
  'layouts',
  'shortcuts',
  'keymap',
  'savedSearches',
  'recipes',
  'optimizationRecipes',
  'toolbars',
] as const;
const portableFields = Object.fromEntries(
  portableKeys.map((key) => [key, settingsSchema.shape[key]]),
) as Pick<typeof settingsSchema.shape, (typeof portableKeys)[number]>;
export const portablePreferencesSchema = z.object(portableFields).partial().strict();
export const backupSchema = z
  .object({
    format: z.literal('viewer-personal-backup'),
    version: z.literal(1),
    created: z.string().datetime(),
    privateRoot: z.string().min(1).max(32768),
    state: stateSchema,
    preferences: portablePreferencesSchema,
    canvasAssets: z.array(canvasBackupAssetSchema).max(10000).default([]),
    documents: z
      .object({
        notes: z.array(noteSchema).max(2000),
        drafts: z.array(textBufferSchema).max(2000),
        media: z.array(mediaDraftSchema).max(1000),
        conversations: z.array(backupChatSchema).max(1000),
        canvases: z.array(canvasDocumentSchema).max(1000).default([]),
        receipts: z.array(receiptSchema).max(1000),
        checks: z.array(checkDocumentSchema).max(1000).default([]),
      })
      .strict(),
  })
  .strict();
type Backup = z.infer<typeof backupSchema>;
interface RestoreAttempt {
  ids: Map<string, string>;
  started: number;
  draftBases: Map<string, TextVersion>;
  published: Set<string>;
  registered: Set<string>;
}
interface RestoredCopy {
  name: string;
  bytes: number;
  sha256: string;
}
interface Prepared {
  invalidPreferences?: boolean;
  attempt?: RestoreAttempt;
  completed?: { reply: Extract<BackupReply, { kind: 'restored' }>; copies: RestoredCopy[] };
  owner: number;
  backup: Backup;
  mode: BackupReview['mode'];
  roots: string[];
  bindings: Map<string, string>;
  bytes: number;
}

interface BackupHost {
  flush(scope?: 'workspace'): Promise<void>;
  state(): Promise<SavedState | null>;
  settings(refresh?: 'reload'): SettingsSnapshot | Promise<SettingsSnapshot>;
  registerCheck(document: CheckDocument): Promise<void>;
  apply(patches: SettingsPatch[], revision: number): Promise<SettingsSnapshot>;
  choose(owner: number, kind: 'import' | 'export' | 'folder'): Promise<string | null>;
  textVersion?(file: string): Promise<TextVersion | undefined>;
  imported?(): void;
}

async function verifyRestoredCopy(root: string, copy: RestoredCopy) {
  const file = path.join(root, copy.name);
  let digest: string;
  try {
    if (!(await lstat(path.dirname(file))).isDirectory())
      throw new Error('The private document folder is missing or is a link.');
    digest = (await inspectReviewedFile(file, copy.bytes)).reviewed.sha256;
  } catch (cause) {
    throw new Error(`Could not verify the restored copy ${copy.name}.`, { cause });
  }
  if (digest !== copy.sha256)
    throw new Error(`The restored copy ${copy.name} changed after the previous attempt.`);
}

/** Workspace recovery normalizes individual controls. An explicit settings restore must
 * validate the original values before that recovery can shorten or replace them. */
function invalidPreferences(value: unknown) {
  if (!value || typeof value !== 'object' || !('state' in value)) return false;
  const state = value.state;
  if (!state || typeof state !== 'object' || !('ui' in state)) return false;
  const ui = state.ui;
  if (
    ui &&
    typeof ui === 'object' &&
    !Array.isArray(ui) &&
    (!('version' in ui) || ui.version === 1 || ui.version === 2)
  )
    return false;
  return !preferencesSchema.safeParse(upgradeUIPreferences(ui)).success;
}

function validate(value: unknown): Backup {
  if (
    value &&
    typeof value === 'object' &&
    'version' in value &&
    typeof value.version === 'number' &&
    value.version > 1
  )
    throw new Error('This backup needs a newer Viewer. The file was left unchanged.');
  if (
    value &&
    typeof value === 'object' &&
    'state' in value &&
    value.state &&
    typeof value.state === 'object' &&
    'version' in value.state &&
    typeof value.state.version === 'number' &&
    value.state.version > CURRENT_STATE_VERSION
  )
    throw new Error('These workspaces need a newer Viewer. The backup was left unchanged.');
  const backup = backupSchema.parse(value);
  validateCanvasBackupAssets(backup.documents.canvases, backup.canvasAssets);
  validateReferences(backup.state, backup.documents);
  return backup;
}

function validateReferences(state: SavedState, documents: Backup['documents']) {
  const ids = new Set<string>();
  const members = Object.fromEntries(
    documentKeys.map((kind) => [kind, new Set(documents[kind].map((document) => document.id))]),
  ) as Record<DocumentKind, Set<string>>;
  for (const kind of documentKeys)
    for (const document of documents[kind]) {
      if (ids.has(document.id))
        throw new Error('The backup contains duplicate document identities.');
      ids.add(document.id);
    }
  for (const chat of documents.conversations)
    if (
      (chat.canvasID && !members.canvases.has(chat.canvasID)) ||
      (chat.branch && !members.conversations.has(chat.branch.conversationID))
    )
      throw new Error('The backup is incomplete: a conversation reference is missing.');
  for (const canvas of documents.canvases)
    if (
      !members.conversations.has(canvas.conversationID) ||
      (canvas.fork && !members.canvases.has(canvas.fork.id))
    )
      throw new Error('The backup is incomplete: a canvas reference is missing.');
  const spaces = new Set<string>(),
    panes = new Set<string>();
  for (const space of state.workspaces) {
    if (spaces.has(space.id))
      throw new Error('The backup contains duplicate workspace identities.');
    spaces.add(space.id);
    for (const pane of space.panes) {
      if (panes.has(pane.id)) throw new Error('The backup contains duplicate plane identities.');
      panes.add(pane.id);
      const reference: { kind: DocumentKind; id: string } | undefined =
        pane.type === 'note'
          ? { kind: 'notes', id: pane.documentID }
          : (pane.type === 'scratch' || pane.type === 'preview' || pane.type === 'diff') &&
              pane.bufferID
            ? { kind: 'drafts', id: pane.bufferID }
            : pane.type === 'media'
              ? { kind: 'media', id: pane.draftID }
              : pane.type === 'chat' && !pane.externalSessionID
                ? { kind: 'conversations', id: pane.conversationID }
                : pane.type === 'canvas'
                  ? { kind: 'canvases', id: pane.canvasID }
                  : pane.type === 'receipt'
                    ? { kind: 'receipts', id: pane.receiptID }
                    : pane.type === 'check'
                      ? { kind: 'checks', id: pane.checkID }
                      : undefined;
      if (reference && !members[reference.kind].has(reference.id))
        throw new Error(
          'The backup is incomplete: a plane’s private document is missing. Current work was left unchanged.',
        );
    }
  }
}

/** A bounded review owns exact bytes and fresh restore identities; it conveys no file access. */
export class PersonalBackups {
  private prepared = new Map<string, Prepared>();
  private busy = new Set<number>();
  private closed = new Set<number>();
  private exports = new Set<Promise<void>>();
  constructor(
    private root: string,
    private host: BackupHost,
  ) {}

  stopOwner(owner: number) {
    if (this.busy.has(owner)) this.closed.add(owner);
    for (const [id, item] of this.prepared) if (item.owner === owner) this.prepared.delete(id);
  }
  private requireOwner(owner: number) {
    if (this.closed.has(owner))
      throw new Error('The backup window closed. Existing work was preserved.');
  }
  /** Resolves once no export is being written, including one that starts meanwhile. */
  async exported(): Promise<void> {
    while (this.exports.size) await Promise.allSettled([...this.exports]);
  }

  private async readDocuments(): Promise<Backup['documents']> {
    const documents: Backup['documents'] = {
      notes: [],
      drafts: [],
      media: [],
      conversations: [],
      canvases: [],
      receipts: [],
      checks: [],
    };
    let bytes = 0;
    for (const kind of documentKeys) {
      const directory = path.join(this.root, documentKinds[kind].directory);
      let names: string[];
      try {
        const item = await lstat(directory);
        if (!item.isDirectory() || item.isSymbolicLink())
          throw new Error(
            'A Viewer document folder is missing or is a link, so the backup stopped.',
          );
        names = await readdir(directory);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw error;
      }
      if (names.length > 10000)
        throw new Error('The private document folder exceeds the backup limit.');
      for (const name of names.sort()) {
        if (!name.endsWith('.json') || !z.uuid().safeParse(name.slice(0, -5)).success) continue;
        const inspected = await inspectReviewedFile(
          path.join(directory, name),
          (kind === 'checks' || kind === 'canvases' ? 16 : 4) * 1024 * 1024,
        );
        bytes += inspected.bytes.length;
        if (bytes > maximumBackupBytes)
          throw new Error('The backup exceeds 64 MiB. Export fewer workspaces or documents first.');
        const document = documentKinds[kind].schema.parse(
          JSON.parse(inspected.bytes.toString('utf8')),
        );
        if (document.id !== name.slice(0, -5))
          throw new Error(
            'A Viewer document’s file belongs to another document, so the backup stopped.',
          );
        // The key and validator travel together; validation above determines this member’s type.
        (documents[kind] as { id: string }[]).push(document);
      }
    }
    return documents;
  }

  private review(id: string, item: Prepared): BackupReply {
    return {
      kind: 'review',
      review: {
        id,
        mode: item.mode,
        created: item.backup.created,
        bytes: item.bytes,
        workspaces: item.backup.state.workspaces.map((space) => space.name),
        documents: {
          notes: item.backup.documents.notes.length,
          drafts: item.backup.documents.drafts.length,
          media: item.backup.documents.media.length,
          conversations: item.backup.documents.conversations.length,
          canvases: item.backup.documents.canvases.length,
          receipts: item.backup.documents.receipts.length,
          checks: item.backup.documents.checks.length,
        },
        roots: item.roots.map((source) => ({ source, destination: item.bindings.get(source) })),
        warnings: [
          'The backup is readable JSON and contains private text, conversations, file paths and command history. Store it privately.',
          'Source files, credentials, access grants, browser sessions and running processes are not included.',
          ...(item.mode === 'import'
            ? [
                'Restored workspaces are independent copies. Linked project files and external agent sessions must be reconnected separately.',
              ]
            : []),
        ],
      },
    };
  }

  async request(request: BackupRequest, owner: number): Promise<BackupReply> {
    request = backupRequestSchema.parse(request);
    if (request.kind === 'release') {
      const item = this.prepared.get(request.id);
      if (item?.owner === owner) this.prepared.delete(request.id);
      return { kind: 'cancelled' };
    }
    if (this.busy.has(owner)) throw new Error('Wait for this backup operation to finish.');
    this.requireOwner(owner);
    this.busy.add(owner);
    try {
      return await this.perform(request, owner);
    } finally {
      this.busy.delete(owner);
      this.closed.delete(owner);
    }
  }

  private write(file: string, backup: Backup): Promise<void> {
    return publishExclusiveFile(file, JSON.stringify(backup, null, 2));
  }

  private async perform(
    request: Exclude<BackupRequest, { kind: 'release' }>,
    owner: number,
  ): Promise<BackupReply> {
    if (request.kind === 'prepare-export' || request.kind === 'choose-import') {
      if (this.prepared.size >= 4) throw new Error('Close another backup review first.');
      let backup: Backup;
      let invalidUI = false;
      if (request.kind === 'prepare-export') {
        await this.host.flush();
        const stored = await this.host.state();
        if (!stored) throw new Error('Save a workspace before making a backup.');
        const state =
          request.workspaceID && request.layout
            ? {
                ...stored,
                workspaces: stored.workspaces.map((space) =>
                  space.id === request.workspaceID ? { ...space, layout: request.layout } : space,
                ),
              }
            : stored;
        const documents = await this.readDocuments();
        const canvasAssets = await readCanvasBackupAssets(
          this.root,
          documents.canvases,
          maximumBackupBytes,
        );
        const snapshot = await this.host.settings();
        backup = validate({
          format: 'viewer-personal-backup',
          version: 1,
          created: new Date().toISOString(),
          privateRoot: this.root,
          state,
          preferences: portablePreferencesSchema.parse(
            Object.fromEntries(
              Object.keys(portablePreferencesSchema.shape).map((key) => [
                key,
                snapshot.settings[key as keyof SettingsSnapshot['settings']],
              ]),
            ),
          ),
          documents,
          canvasAssets,
        });
      } else {
        const file = await this.host.choose(owner, 'import');
        if (!file) return { kind: 'cancelled' };
        const inspected = await inspectReviewedFile(file, maximumBackupBytes);
        const input: unknown = JSON.parse(inspected.bytes.toString('utf8'));
        backup = validate(input);
        invalidUI = invalidPreferences(input);
      }
      const bytes = Buffer.byteLength(JSON.stringify(backup, null, 2));
      if (bytes > maximumBackupBytes)
        throw new Error('The backup exceeds 64 MiB. Existing work was preserved.');
      const roots = backupRoots(backup.state, backup.privateRoot, [
        ...backup.documents.notes.map((item) => item.directory),
        ...backup.documents.drafts.flatMap((item) => (item.file ? [path.dirname(item.file)] : [])),
        ...backup.documents.media.flatMap((item) =>
          item.sources.map((source) => path.dirname(source.path)),
        ),
        ...backup.documents.conversations.map((item) => item.path),
        ...backup.documents.canvases.map((item) => item.path),
        ...backup.documents.receipts.map((item) => item.directory),
        ...backup.documents.checks.flatMap((item) => [
          item.folder,
          ...item.sources.map((source) => path.dirname(source.path)),
        ]),
      ]);
      const id = randomUUID(),
        item: Prepared = {
          owner,
          backup,
          invalidPreferences: invalidUI,
          mode: request.kind === 'prepare-export' ? 'export' : 'import',
          roots,
          bindings: new Map(),
          bytes,
        };
      this.requireOwner(owner);
      this.prepared.set(id, item);
      return this.review(id, item);
    }
    const item = this.prepared.get(request.id);
    if (!item || item.owner !== owner)
      throw new Error('This backup review expired. Open it again.');
    if (request.kind === 'relink') {
      if (item.mode !== 'import' || !item.roots.includes(request.root))
        throw new Error('This folder is not part of the reviewed backup.');
      if (item.completed || item.attempt?.published.size)
        throw new Error(
          'Some restored documents have already been saved. Finish this restore with the reviewed folders.',
        );
      const folder = await this.host.choose(owner, 'folder');
      if (folder) {
        item.bindings.set(request.root, folder);
        item.attempt = undefined;
      }
      return this.review(request.id, item);
    }
    if (request.kind === 'write') {
      if (item.mode !== 'export') throw new Error('Choose an export review.');
      const file = await this.host.choose(owner, 'export');
      if (!file) return { kind: 'cancelled' };
      this.requireOwner(owner);
      const writing = this.write(file, item.backup);
      this.exports.add(writing);
      try {
        await writing;
      } finally {
        this.exports.delete(writing);
      }
      this.prepared.delete(request.id);
      return { kind: 'written', name: path.basename(file) };
    }
    if (item.mode !== 'import') throw new Error('Choose an import review.');
    if (item.completed) {
      for (const copy of item.completed.copies) await verifyRestoredCopy(this.root, copy);
      this.requireOwner(owner);
      return item.completed.reply;
    }
    if (request.preferences && item.invalidPreferences)
      throw new Error(
        'This backup contains invalid interface settings. Clear “Also restore appearance, shortcuts, tools and recipes” to restore the workspaces without changing your preferences.',
      );
    await this.host.flush(request.preferences ? undefined : 'workspace');
    this.requireOwner(owner);
    const current = await this.host.state();
    if ((current?.workspaces.length ?? 0) + item.backup.state.workspaces.length > maximumWorkspaces)
      throw new Error(
        `Restoring these workspaces would exceed the limit of ${maximumWorkspaces}. Export smaller groups first.`,
      );
    const attempt: RestoreAttempt = (item.attempt ??= {
      ids: backupIdentityMap(
        item.backup.state,
        documentKeys.flatMap((kind) => item.backup.documents[kind].map((doc) => doc.id)),
      ),
      started: Date.now(),
      draftBases: new Map(),
      published: new Set(),
      registered: new Set(),
    });
    const { ids } = attempt;
    const changes = [
      { source: item.backup.privateRoot, destination: this.root },
      ...[...item.bindings].map(([source, destination]) => ({ source, destination })),
    ];
    const map = backupPathMapper(changes),
      id = (value: string) => ids.get(value) ?? value;
    const restored = stateSchema.parse(restoreBackupState(item.backup.state, ids, changes));
    const preferences = request.preferences ? structuredClone(item.backup.preferences) : {};
    if (preferences.folders)
      preferences.folders = Object.fromEntries(
        Object.entries(preferences.folders).map(([folder, view]) => [map(folder), view]),
      );
    if (preferences.browsing) {
      preferences.browsing.newPlanePath = map(preferences.browsing.newPlanePath);
      preferences.browsing.emptyWorkspacePath = map(preferences.browsing.emptyWorkspacePath);
    }
    if (preferences.savedSearches)
      preferences.savedSearches = preferences.savedSearches.map((search) => ({
        ...search,
        root: search.root && map(search.root),
      }));
    if (preferences.layouts)
      preferences.layouts = preferences.layouts.map((layout) => ({
        ...layout,
        planes: layout.planes.map((plane) => ({
          ...plane,
          ...('path' in plane ? { path: map(plane.path) } : {}),
          ...('root' in plane && plane.root ? { root: map(plane.root) } : {}),
        })),
      }));
    const snapshot = await this.host.settings(request.preferences ? 'reload' : undefined);
    if (request.preferences && snapshot.config?.diagnostics.length)
      throw new Error(snapshot.config.diagnostics[0]);
    const before = snapshot.settings;
    const next = settingsSchema.parse({ ...before, ...preferences });
    validateCustomProfiles(next.profiles, before.profiles);
    const patches: SettingsPatch[] = Object.entries(preferences).map(([key, value]) => ({
      path: 'settings.' + key,
      value,
    }));
    if (request.preferences && restored.ui)
      patches.push({ path: 'ui', value: preferencesSchema.parse(restored.ui) });
    // Validate all records before creating anything. The write pass only uses generated UUID names.
    const documents = {
      notes: item.backup.documents.notes.map((doc) => ({
        ...doc,
        id: id(doc.id),
        directory: map(doc.directory),
      })),
      drafts: item.backup.documents.drafts.map((doc) => ({
        ...doc,
        id: id(doc.id),
        file: doc.file && map(doc.file),
      })),
      media: item.backup.documents.media.map((doc) => ({
        ...doc,
        id: id(doc.id),
        sources: doc.sources.map((source) => ({ ...source, path: map(source.path) })),
      })),
      conversations: item.backup.documents.conversations.map((doc) => ({
        ...doc,
        id: id(doc.id),
        path: map(doc.path),
        status: 'stopped' as const,
        scopes: [],
        canvasID: doc.canvasID && id(doc.canvasID),
        branch: doc.branch && {
          ...doc.branch,
          conversationID: id(doc.branch.conversationID),
          context: doc.branch.context.map(({ proposal: _proposal, ...message }) => ({
            ...message,
            links: message.links?.map((link) => ({ ...link, path: map(link.path) })),
          })),
        },
        messages: doc.messages.map(({ proposal: _proposal, ...message }) => ({
          ...message,
          links: message.links?.map((link) => ({ ...link, path: map(link.path) })),
        })),
      })),
      canvases: item.backup.documents.canvases.map((doc) => ({
        ...doc,
        id: id(doc.id),
        conversationID: id(doc.conversationID),
        path: map(doc.path),
        fork: doc.fork && { ...doc.fork, id: id(doc.fork.id) },
        assets: doc.assets.map(({ source: _source, ...asset }) => asset),
        sources: portableCanvasSources(doc.sources),
        history: doc.history.map((entry) => ({
          ...entry,
          assets: entry.assets.map(({ source: _source, ...asset }) => asset),
          sources: portableCanvasSources(entry.sources),
        })),
      })),
      receipts: item.backup.documents.receipts.map((doc) => ({
        ...doc,
        id: id(doc.id),
        directory: map(doc.directory),
        folderIdentity: undefined,
        workspaceID: id(doc.workspaceID),
        paneID: id(doc.paneID),
        status: doc.status === 'running' ? ('interrupted' as const) : doc.status,
      })),
      checks: item.backup.documents.checks.map((doc): CheckDocument => ({
        ...doc,
        id: id(doc.id),
        folder: map(doc.folder),
        paths: doc.paths.map(map),
        sources: doc.sources.map((source) => ({ ...source, path: map(source.path) })),
        status: doc.status === 'running' ? 'interrupted' : doc.status,
        updated: attempt.started,
        // A readable import preserves observations, never authority derived from editable JSON.
        verification: undefined,
        confirmations: [],
        corrections: {},
        handoffs: [],
        error:
          'Imported check: saved observations are available for inspection. Run the check again before confirming requirements, correcting drawings or exporting.',
        result: doc.result && {
          ...doc.result,
          id: id(doc.id),
          parts: doc.result.parts.map((part) => ({ ...part, path: map(part.path) })),
          findings: doc.result.findings.map(({ correction: _correction, ...finding }) => finding),
          tour: { ...doc.result.tour, root: map(doc.result.tour.root) },
        },
        record: doc.record && {
          ...doc.record,
          corrections: doc.record.corrections.map((correction) => ({
            ...correction,
            plan: {
              ...correction.plan,
              review: correction.plan.review && { ...correction.plan.review, check: id(doc.id) },
            },
          })),
        },
        tour: doc.tour && { ...doc.tour, root: map(doc.tour.root) },
      })),
    };
    for (const draft of documents.drafts)
      if (draft.file && draft.base && this.host.textVersion) {
        let base = attempt.draftBases.get(draft.id);
        if (!base) {
          const version = await this.host.textVersion(draft.file).catch(() => undefined);
          base =
            version?.sha256 === draft.base.sha256 && version.size === draft.base.size
              ? version
              : draft.base;
          attempt.draftBases.set(draft.id, base);
        }
        draft.base = base;
      }
    for (const kind of documentKeys)
      for (const doc of documents[kind]) documentKinds[kind].schema.parse(doc);
    validateReferences(restored, documents);
    await restoreCanvasBackupAssets(this.root, item.backup.canvasAssets);
    const copies: RestoredCopy[] = item.backup.canvasAssets.map((asset) => ({
      name: path.join('canvas-assets', asset.hash),
      bytes: Buffer.byteLength(asset.data, 'base64'),
      sha256: asset.hash,
    }));
    for (const kind of documentKeys) {
      if (!documents[kind].length) continue;
      const directory = path.join(this.root, documentKinds[kind].directory);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const entry = await lstat(directory);
      if (!entry.isDirectory() || entry.isSymbolicLink())
        throw new Error(
          'The private document destination is a link. Restored files were preserved.',
        );
      for (const doc of documents[kind]) {
        const bytes = Buffer.from(JSON.stringify(doc));
        const copy = {
          name: path.join(documentKinds[kind].directory, doc.id + '.json'),
          bytes: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        };
        const file = path.join(this.root, copy.name);
        if (attempt.published.has(doc.id)) {
          await verifyRestoredCopy(this.root, copy);
          await syncParentDirectory(file);
        } else {
          await publishExclusiveFile(file, bytes, () => attempt.published.add(doc.id));
        }
        copies.push(copy);
      }
    }
    for (const document of documents.checks) {
      if (attempt.registered.has(document.id)) continue;
      await this.host.registerCheck(document);
      attempt.registered.add(document.id);
    }
    this.requireOwner(owner);
    const settings = patches.length
      ? await this.host.apply(patches, snapshot.revision)
      : await this.host.settings();
    this.host.imported?.();
    item.completed = { reply: { kind: 'restored', state: restored, settings }, copies };
    return item.completed.reply;
  }
}

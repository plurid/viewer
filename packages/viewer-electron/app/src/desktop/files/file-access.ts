import path from 'node:path';
import { lstat, realpath } from 'node:fs/promises';
import { z } from 'zod';
import { PermissionStore } from '@/desktop/persistence/permission-store';
import type { TrashReceipt } from '@/desktop/native/macos-files';
import { localPath } from '@/desktop/schemas';
import { containsPath } from './containment';
import { assertLocalPath, requireAbsoluteLocalPath } from './local-path';

const document = z
  .object({
    version: z.literal(1),
    grants: z
      .array(
        z
          .object({
            path: localPath,
            directory: z.boolean(),
            bookmark: z.string().min(1).max(65536),
          })
          .strict(),
      )
      .max(128),
  })
  .strict();
export interface ActiveFolderScope {
  allows(actual: string): boolean;
}
interface LiveAccess {
  stop(): void;
  root: Promise<string>;
  directory: boolean;
  resolved?: string;
}
type Grant = z.infer<typeof document>['grants'][number];

export class FileAccessRequired extends Error {
  readonly code = 'FILE_ACCESS_REQUIRED';
  constructor(readonly path: string) {
    super('Allow access to this folder using the folder picker, then try again.');
  }
}
async function existingParent(file: string): Promise<string> {
  try {
    return await realpath(file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (path.dirname(file) === file) throw error;
    if (code === 'ENOENT')
      return path.join(await existingParent(path.dirname(file)), path.basename(file));
    // A self-referencing link entry itself can be inspected or trashed without escaping its folder.
    if (code === 'ELOOP') {
      const info = await lstat(file).catch(() => null);
      if (info?.isSymbolicLink())
        return path.join(await existingParent(path.dirname(file)), path.basename(file));
    }
    throw error;
  }
}

/** Native picker grants are private capabilities, never JSONC preferences or IPC arguments.
 * A root is acquired lazily once for the desktop session. Its scope stays alive for
 * watches, previews and queued jobs, and is released after those services stop. */
export class FileAccess {
  readonly scoped: boolean;
  private store: PermissionStore<z.infer<typeof document>>;
  private grants: Grant[] = [];
  private incoming = new Map<string, Grant>();
  private incomingDirectories = new Map<string, Grant>();
  private temporary = new Map<string, Grant>();
  private loading?: Promise<void>;
  private mutations: Promise<void> = Promise.resolve();
  private active = new Map<string, LiveAccess>();
  private internalCanonical: string[] = [];
  private closed = false;
  private denied = new Set<string>();
  private revocations = new Map<string, number>();
  private nativeRevision = 0;
  private held = new Map<string, number>();
  private blocked(file: string): boolean {
    return [...this.denied, ...this.held.keys()].some((root) => containsPath(root, file));
  }
  async withBlocked<T>(file: string, work: () => Promise<T>): Promise<T> {
    assertLocalPath(file);
    const root = path.resolve(localPath.parse(file));
    this.held.set(root, (this.held.get(root) ?? 0) + 1);
    try {
      return await work();
    } finally {
      const count = (this.held.get(root) ?? 1) - 1;
      if (count) this.held.set(root, count);
      else this.held.delete(root);
    }
  }
  constructor(
    dataPath: string,
    private native?: { start(bookmark: string): () => void },
    private internalRoots: string[] = [dataPath],
  ) {
    this.scoped = !!native;
    this.store = new PermissionStore(path.join(dataPath, 'file-access-v1.json'), (value) =>
      document.parse(value),
    );
    this.internalRoots = internalRoots.map((value) => path.resolve(value));
  }
  load(): Promise<void> {
    if (!this.scoped) return Promise.resolve();
    return (this.loading ??= this.store.load().then((value) => {
      this.grants = value?.grants ?? [];
    }));
  }
  private async prepareEdit() {
    await this.load();
    const published = await this.store.settlePublished();
    if (published) this.grants = published.grants;
  }
  remember(file: string, directory: boolean, bookmark: string | undefined): Promise<void> {
    assertLocalPath(file);
    if (!this.scoped) return Promise.resolve();
    const wasDenied = this.blocked(path.resolve(file));
    const work = this.mutations
      .catch(() => {})
      .then(async () => {
        if (this.closed) throw new Error('Folder access has closed.');
        const grant = document.shape.grants.element.parse({
          path: path.resolve(file),
          directory,
          bookmark,
        });
        await this.prepareEdit();
        if (wasDenied || this.blocked(grant.path)) throw new FileAccessRequired(grant.path);
        const grants = [...this.grants.filter((item) => item.path !== grant.path), grant];
        if (grants.length > 128)
          throw new Error(
            'Too many saved folder permissions. Choose a parent folder to cover its subfolders.',
          );
        await this.store.save({ version: 1, grants });
        this.grants = grants;
        // Keep the old live scope until shutdown; existing jobs may still use it.
        // A new bookmark supersedes it on the next cold launch.
      });
    this.mutations = work;
    return work;
  }
  /** A native panel selection stays available for this session without consuming a saved grant. */
  async allowOnce(file: string, bookmark: string | undefined, directory = false): Promise<void> {
    assertLocalPath(file);
    if (!this.scoped) return;
    if (directory) {
      const revision = this.nativeRevision;
      if (this.closed || this.blocked(path.resolve(file))) throw new FileAccessRequired(file);
      const stop = bookmark ? this.native!.start(bookmark) : undefined;
      try {
        if (!bookmark) await this.require([file]);
        if (!(await lstat(file)).isDirectory()) throw new Error('Choose a folder for the backup.');
        if (revision !== this.nativeRevision) throw new FileAccessRequired(file);
      } finally {
        stop?.();
      }
    }
    if (bookmark) await this.receiveNative([{ path: file, directory, bookmark }]);
  }
  /** Native clipboard/drop capabilities last for this desktop session. They
   * must not fill the small persistent picker list or silently grant a parent. */
  async receiveNative(files: readonly Grant[]): Promise<void> {
    files.forEach((file) => assertLocalPath(file.path));
    if (!this.scoped) return;
    const revision = this.nativeRevision;
    if (files.length > 10000) throw new Error('Select at most 10,000 items at a time.');
    const grants = files.map((file) =>
      document.shape.grants.element.parse({
        ...file,
        path: path.resolve(localPath.parse(file.path)),
      }),
    );
    const wasBlocked = grants.some((grant) => this.blocked(grant.path));
    await this.load();
    if (this.closed) throw new Error('Folder access has closed.');
    if (
      wasBlocked ||
      grants.some((grant) => this.blocked(grant.path)) ||
      (grants.length && revision !== this.nativeRevision)
    )
      throw new FileAccessRequired(
        grants.find((grant) => this.blocked(grant.path))?.path ?? grants[0]?.path ?? '',
      );
    const incoming = new Map(this.incoming);
    for (const grant of grants) incoming.set(grant.path, grant);
    if (
      incoming.size > 10000 ||
      [...incoming.values()].reduce((size, grant) => size + grant.bookmark.length, 0) >
        16 * 1024 * 1024
    )
      throw new Error(
        'Too many session file permissions. Choose their parent folder, or relaunch Viewer before importing more.',
      );
    this.incoming = incoming;
    this.incomingDirectories = new Map([...incoming].filter(([, grant]) => grant.directory));
  }
  async require(files: readonly string[]): Promise<void> {
    files.forEach(requireAbsoluteLocalPath);
    for (const file of files)
      if (this.blocked(path.resolve(file))) throw new FileAccessRequired(file);
    if (!this.scoped) return;
    await this.load();
    if (this.closed) throw new Error('Folder access has closed.');
    for (const input of files) {
      if (this.closed) throw new Error('Folder access has closed.');
      const file = path.resolve(localPath.parse(input));
      if (this.blocked(file)) throw new FileAccessRequired(file);
      if (this.internalRoots.some((root) => containsPath(root, file))) {
        const actual = await existingParent(file);
        const roots = await Promise.all(this.internalRoots.map((root) => existingParent(root)));
        this.internalCanonical = roots;
        if (roots.some((root) => containsPath(root, actual))) continue;
        throw new FileAccessRequired(file);
      }
      const exact = this.incoming.get(file);
      const candidates = [
        ...this.grants,
        ...this.incomingDirectories.values(),
        ...this.temporary.values(),
        ...(exact && !exact.directory ? [exact] : []),
      ]
        .filter((grant) => (grant.directory ? containsPath(grant.path, file) : grant.path === file))
        .sort((a, b) => b.path.length - a.path.length);
      let allowed = false;
      let actual: string | undefined;
      let accessError: NodeJS.ErrnoException | undefined;
      for (const grant of candidates) {
        let active = this.active.get(grant.path);
        let root: string;
        try {
          if (!active) {
            const stop = this.native!.start(grant.bookmark);
            const scope: LiveAccess = {
              stop,
              root: realpath(grant.path),
              directory: grant.directory,
            };
            active = scope;
            void scope.root.then(
              (resolved) => {
                scope.resolved = resolved;
              },
              () => {},
            );
            // Observe rejection even if another caller is interrupted before await.
            void active.root.catch(() => {});
            this.active.set(grant.path, active);
          }
          root = await active.root;
        } catch {
          if (active && this.active.get(grant.path) === active) {
            this.active.delete(grant.path);
            active.stop();
          }
          continue;
        }
        // Resolve the target outside the scope catch so ELOOP/ENOTDIR/EPERM/EACCES never tears
        // down a live grant. Retry EPERM/EACCES under broader candidate grants in case a symlink
        // inside a child grant points into an unstarted parent grant.
        if (actual === undefined) {
          try {
            actual = await existingParent(file);
            accessError = undefined;
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code === 'EPERM' || code === 'EACCES') {
              accessError = error as NodeJS.ErrnoException;
              continue;
            }
            throw error;
          }
        }
        // Canonical filesystem reads can outlive revocation. A released scope
        // cannot approve the old caller after the temporary deny has cleared.
        if (this.active.get(grant.path) !== active) continue;
        if (grant.directory ? containsPath(root, actual) : root === actual) {
          allowed = true;
          break;
        }
      }
      if (this.closed) throw new Error('Folder access has closed.');
      if (this.blocked(file)) throw new FileAccessRequired(file);
      if (!allowed) {
        if (accessError) throw accessError;
        throw new FileAccessRequired(file);
      }
    }
  }
  historyScopeRoot(file: string): string | undefined {
    assertLocalPath(file);
    if (!this.scoped) return;
    return [...this.active]
      .filter(([root, scope]) => scope.directory && scope.resolved && containsPath(root, file))
      .map(([root]) => root)
      .sort((a, b) => b.length - a.length)[0];
  }

  /** History can borrow an established scope, but cannot acquire or retire ordinary access. */
  historyScope(file: string): ActiveFolderScope | undefined {
    assertLocalPath(file);
    const requested = path.resolve(localPath.parse(file));
    if (this.closed || this.blocked(requested)) return;
    if (!this.scoped) return { allows: () => !this.closed && !this.blocked(requested) };
    const internal = this.internalRoots.some((root) => containsPath(root, requested))
      ? [...this.internalCanonical]
      : [];
    const scopes = [...this.active].filter(
      ([root, scope]) =>
        scope.resolved && (scope.directory ? containsPath(root, requested) : root === requested),
    );
    if (!internal.length && !scopes.length) return;
    return {
      allows: (actual) => {
        if (this.closed || this.blocked(requested) || this.blocked(actual)) return false;
        if (internal.some((root) => containsPath(root, actual))) return true;
        return scopes.some(
          ([root, scope]) =>
            this.active.get(root) === scope &&
            !!scope.resolved &&
            (scope.directory ? containsPath(scope.resolved, actual) : scope.resolved === actual),
        );
      },
    };
  }

  async list(): Promise<
    // Temporary Undo leases are intentionally absent from this list.
    {
      path: string;
      directory: boolean;
      status: 'active' | 'saved' | 'revoking' | 'unavailable';
      session?: boolean;
    }[]
  > {
    await this.load();
    const result: Awaited<ReturnType<FileAccess['list']>> = [];
    for (const grant of this.grants) {
      let status: Awaited<ReturnType<FileAccess['list']>>[number]['status'] = 'saved';
      if (this.denied.has(grant.path)) status = 'revoking';
      else {
        let stop: (() => void) | undefined;
        try {
          const active = this.active.get(grant.path);
          if (!active) stop = this.native!.start(grant.bookmark);
          await realpath(grant.path);
          status = active ? 'active' : 'saved';
        } catch {
          status = 'unavailable';
        } finally {
          stop?.();
        }
      }
      result.push({ path: grant.path, directory: grant.directory, status });
    }
    for (const grant of this.incoming.values())
      if (!this.grants.some((saved) => saved.path === grant.path))
        result.push({
          path: grant.path,
          directory: grant.directory,
          status: this.blocked(grant.path)
            ? 'revoking'
            : this.active.has(grant.path)
              ? 'active'
              : 'saved',
          session: true,
        });
    return result;
  }
  /** A private Trash receipt leases one item during guarded Undo, without
   * creating saved permission to browse the user's Trash. */
  async withReceipt<T>(receipt: TrashReceipt, work: () => Promise<T>): Promise<T> {
    assertLocalPath(receipt.path);
    if (!this.scoped) return work();
    if (this.closed) throw new Error('Folder access has closed.');
    const grant = document.shape.grants.element.parse(receipt);
    if (this.blocked(grant.path) || this.temporary.has(grant.path))
      throw new FileAccessRequired(grant.path);
    this.temporary.set(grant.path, grant);
    try {
      await this.require([grant.path]);
      return await work();
    } finally {
      this.temporary.delete(grant.path);
      this.active.get(grant.path)?.stop();
      this.active.delete(grant.path);
    }
  }
  revoke(file: string, quiesce: () => Promise<void>): Promise<void> {
    assertLocalPath(file);
    const root = path.resolve(localPath.parse(file));
    this.nativeRevision++;
    const revision = (this.revocations.get(root) ?? 0) + 1;
    this.revocations.set(root, revision);
    this.denied.add(root);
    const work = this.mutations
      .catch(() => {})
      .then(async () => {
        if (this.closed) throw new Error('Folder access has closed.');
        await this.prepareEdit();
        await quiesce();
        const grants = this.grants.filter((grant) => grant.path !== root);
        await this.store.save({ version: 1, grants });
        this.grants = grants;
        for (const file of this.incoming.keys())
          if (containsPath(root, file)) {
            this.incoming.delete(file);
            this.incomingDirectories.delete(file);
            this.active.get(file)?.stop();
            this.active.delete(file);
          }
        this.active.get(root)?.stop();
        this.active.delete(root);
        if (this.revocations.get(root) === revision) {
          this.denied.delete(root);
          this.revocations.delete(root);
        }
      });
    this.mutations = work;
    return work;
  }
  async close(): Promise<void> {
    this.closed = true;
    this.nativeRevision++;
    await this.mutations.catch(() => {});
    const active = [...this.active.values()];
    this.active.clear();
    this.incoming.clear();
    this.incomingDirectories.clear();
    this.temporary.clear();
    for (const scope of active) scope.stop();
  }
}

import { versionIdentity } from '@/domain/files/item-identity';
import { stat, lstat, fileStat } from '@/desktop/files/stats';
import type { FileStats as Stats } from '@/desktop/files/stats';

import { sameItem } from '@/desktop/files/item-identity';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';

import { open, realpath } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { lookup } from 'mime-types';
import { mediaDemuxer } from '@/desktop/transforms/media';
import {
  recordingFormat,
  transportStreamContent,
  transportStreamExtensions,
  transportStreamProbe,
} from '@/domain/media/transport-stream';
import type { FileEntry, Resource, ResourceRead } from '@/domain/contracts';
import { absolute, entry } from '@/desktop/files/filesystem';
import { imageDimensions, readImageDimensions } from './image-dimensions';
import { epubImagePath, epubImageLimit } from '@/domain/previews/documents/epub';
import { Archives } from './archives';
import { PreviewWork, previewContains, type PreviewScope } from './preview-work';
import { fileCoordination } from '@/desktop/files/file-coordination';
import { modelFormats, selfContainedModelFormats } from '@/domain/previews/models/formats';
import {
  cameraRawFormats,
  isTIFF,
  maxImagePages,
  type ImageRenditionRequest,
} from '@/domain/previews/images/rendered';
import type { DerivedPreviews, DerivedMode, DerivedLease } from './derived';
import {
  carriesThumbnail,
  isOfficeFormat,
  openDocumentThumbnail,
  type OfficeLayoutRequest,
} from '@/domain/previews/documents/layout';
import { gzipLimits, gzipMember } from '@/domain/files/containers';
import { xmlEncoding } from '@/domain/previews/data/xml';
import type { SQLiteReply, SQLiteRequest } from '@/domain/previews/data/sqlite';
import {
  confirmedFormats,
  confirms,
  directoryProbe,
  identifyBytes,
  identifyProbe,
} from '@/domain/files/signatures';
import { byteRange, WebPreviewError } from './web/policy';
import { readSQLite } from './sqlite';
import { embeddedFormat, embeddedPackage } from '@/domain/previews/documents/embedded';
import { embeddedListing, readEmbedded } from './embedded';
import type { Ghostscript } from './postscript-renderer';
import type { PostScriptInspection } from '@/domain/previews/documents/postscript';
import { postscriptFormats } from '@/domain/previews/documents/postscript';
import { bibliographyFile, bibliographyBytes } from '@/domain/previews/bibliography/formats';
import { previewTextLimit } from '@/domain/files/read-limits';
import { readPostScript } from './postscript';
import { needsFolderAccess } from '@/domain/files/access';
import { hasFilePreview } from '@/domain/previews/formats';
import { assertLocalPath } from '@/desktop/files/local-path';
import { fileVisibility } from '@/desktop/files/visibility';
import { NotDownloaded } from '@/domain/files/downloads';
import { remoteLimits } from '@/domain/remote/limits';
import { hasRemoteLocationScheme } from '@/domain/remote/location';

interface Grant {
  dispose?(): void;
  owner?: number;
  resource: Resource;
  authority?: string;
  root?: string;
  file?: string;
  data?: Buffer;
  origin?: 'archive';
  archiveChildren: Set<string>;
  assets?: Set<string>;
  /** A format the file's own bytes confirmed, for a file whose name does not say it, and the
   * version of the file they were read from. */
  format?: { extension: string; version: string };
  /** A document package, such as an iWork folder: only its saved pictures are read, never the
   * folder as a file. */
  bundle?: boolean;
  /** A file on a server read in the ranges its reader asks for, with none of it held. */
  ranges?: RangeSource;
  /**
   * `file` is a private copy of a server file (ADR 0023): its readers read it, and nothing edits,
   * prints, renders it as a page or names its path to a window.
   */
  copied?: boolean;
  /** Makes such a copy for a server file held otherwise, when a reader asks for one. */
  later?: CopyLoader;
  /** The copy `later` is making, which every reader asking meanwhile waits for. */
  copying?: Promise<void>;
}
/** A private copy of a server file on this Mac; `RemoteCache` makes it, and keeps it until released. */
export interface FileCopy {
  readonly file: string;
  release(): void;
}
/**
 * Makes a copy for a reader that asked for one. `cancel` is the ID under which the person stops it
 * (`Resources.cancelCopy`), and `resource` the preview it is for.
 */
export type CopyLoader = (
  signal: AbortSignal,
  report: { resource: string; cancel: string },
) => Promise<FileCopy>;
/** A file read in ranges as its reader pulls them (ADR 0023): `RemoteRangeFile` for a server's. */
export interface RangeSource {
  readonly size: number;
  /** Bytes `start` to `end`, both included, read only as the stream is pulled. */
  stream(start: number, end: number, signal: AbortSignal): ReadableStream<Uint8Array>;
  close(): void;
}
const MAX_READ = previewTextLimit;
/** A folder granted as the document it is. */
const documentPackage = (file: string, info: Stats) =>
  info.isDirectory() &&
  embeddedPackage({ directory: true, extension: path.extname(file).slice(1) });
/** The extension a granted file is read as: the format its bytes confirmed, or its own. */
const grantExtension = (grant: Grant) => grant.format?.extension ?? grant.resource.entry.extension;
const fileVersion = (info: Stats) =>
  JSON.stringify([versionIdentity(info), info.size, info.mtimeMs, info.ctimeMs]);
/** At most `length` bytes of an open file, from `at`. */
const readAt = async (file: FileHandle, at: number, length: number) => {
  const bytes = Buffer.alloc(length);
  return bytes.subarray(0, (await file.read(bytes, 0, length, at)).bytesRead);
};
/** Derived asset URLs reject path separators and NULs, even when a macOS filename contains `\\`. */
const safeAssetName = (name: string) => name.replace(/[/\\\0]/g, '-') || 'preview';
/** The bundled FFmpeg reads the container; the decoder still probes what it holds. */
const hasDemuxer = (extension: string) => {
  try {
    return !!mediaDemuxer(extension);
  } catch {
    return false;
  }
};
// A preview worker needs the status even when the resource returns no bytes.
const resourceHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'Content-Range',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Cache-Control': 'no-store',
};
function resourceFailure(status: number, headers?: Record<string, string>): Response {
  return new Response(null, { status, headers: { ...resourceHeaders, ...headers } });
}

export class Resources {
  private grants = new Map<string, Grant>();
  private streams = new Map<string, Map<Readable, string>>();
  /** Background work for a preview stops when the preview releases its resource. */
  private aborts = new Map<string, AbortController>();
  private work = new PreviewWork();
  private pending = new Map<string, { owner?: number; abort: AbortController }>();
  private inFlight = new Set<{ owner?: number; abort: AbortController }>();
  private documentRequests = new Map<string, { resource: string; abort: AbortController }>();
  /** Copies readers asked for, by the ID that stops them. */
  private copyStops = new Map<string, { resource: string; stop: AbortController }>();
  readonly archives = new Archives();
  constructor(
    private access: (files: readonly string[]) => Promise<void> = async () => {},
    /** Optional renderer adapter for tests/other platforms. macOS uses private images. */
    private render?: (
      file: string,
      signal: AbortSignal,
    ) => Promise<{ data: Buffer; extension: string }>,
    private renditionTimeout = 12000,
    private derived?: DerivedPreviews,
    private images?: DerivedPreviews,
    private office?: DerivedPreviews,
    /** The app reads databases in its preview worker; tests read them here. */
    private database: (
      file: string,
      request: SQLiteRequest,
      signal: AbortSignal,
    ) => Promise<SQLiteReply> = (file, request, signal) => readSQLite(file, request, { signal }),
    private postscript?: {
      renderer: Pick<Ghostscript, 'status' | 'variant'>;
      cache: DerivedPreviews;
    },
    private diagnose?: (error: unknown) => void,
  ) {}
  grant(file: string, requestID?: string, owner?: number): Promise<Resource> {
    if (requestID && this.pending.has(requestID))
      return Promise.reject(new Error('This preview request is already running.'));
    const abort = new AbortController();
    const flight = { owner, abort };
    this.inFlight.add(flight);
    if (requestID) this.pending.set(requestID, flight);
    let owned: Resource | undefined;
    return this.work
      .track(
        [file],
        async (scope) => {
          owned = await this.grantFile(file, scope, owner);
          return owned;
        },
        abort.signal,
      )
      .then((resource) => {
        if (abort.signal.aborted) {
          this.release(resource.id);
          abort.signal.throwIfAborted();
        }
        return resource;
      })
      .catch((error) => {
        if (owned) this.release(owned.id);
        throw error;
      })
      .finally(() => {
        this.inFlight.delete(flight);
        if (requestID) this.pending.delete(requestID);
      });
  }
  /** Immutable repository bytes are readable resources, never editable filesystem files. */
  async grantBytes(
    authority: string,
    name: string,
    data: Buffer,
    owner?: number,
  ): Promise<Resource> {
    const abort = new AbortController();
    const flight = { owner, abort };
    this.inFlight.add(flight);
    try {
      abort.signal.throwIfAborted();
      assertLocalPath(authority);
      await this.access([authority]);
      abort.signal.throwIfAborted();
      if (this.grants.size >= 256)
        throw new Error('Close some previews before opening more files.');
      const held = [...this.grants.values()].reduce(
        (size, grant) => size + (grant.data?.length ?? 0),
        0,
      );
      if (data.length > 64 * 1024 * 1024 || held + data.length > 128 * 1024 * 1024)
        throw new Error('Too many comparisons are open. Close one before opening another.');
      const id = randomUUID();
      const resource: Resource = {
        id,
        url: `viewer-resource://${id}/asset/${encodeURIComponent(path.basename(name))}`,
        dimensions: imageDimensions(data),
        entry: {
          path: path.join(authority, name),
          name: path.basename(name),
          parent: authority,
          extension: path.extname(name).slice(1).toLowerCase(),
          kind: 'file',
          directory: false,
          size: data.length,
          modified: 0,
          created: 0,
          hidden: false,
          mime: lookup(name) || 'application/octet-stream',
          identity: id,
        },
      };
      this.grants.set(id, { owner, resource, authority, data, archiveChildren: new Set() });
      return resource;
    } finally {
      this.inFlight.delete(flight);
    }
  }
  /**
   * A file read whole from a server (ADR 0023): its bytes are the resource, held in memory with no
   * file on this Mac, so it reads as a comparison's bytes do and nothing of it can be edited,
   * printed from a file or opened in an app. `load` reads it; closing the preview stops the read.
   */
  async grantRemote(
    load: (signal: AbortSignal) => Promise<
      | (({ entry: FileEntry; data: Buffer } | { entry: FileEntry; ranges: RangeSource }) & {
          later?: CopyLoader;
        })
      | { entry: FileEntry; copy: FileCopy }
    >,
    requestID?: string,
    owner?: number,
  ): Promise<Resource> {
    if (requestID && this.pending.has(requestID))
      throw new Error('This preview request is already running.');
    const abort = new AbortController();
    const flight = { owner, abort };
    this.inFlight.add(flight);
    if (requestID) this.pending.set(requestID, flight);
    try {
      if (this.grants.size >= 256)
        throw new Error('Close some previews before opening more files.');
      const loaded = await load(abort.signal);
      if ('copy' in loaded) return this.grantCopy(loaded.entry, loaded.copy, abort, owner);
      if ('ranges' in loaded)
        return this.grantRanges(loaded.entry, loaded.ranges, abort, owner, loaded.later);
      const { entry, data, later } = loaded;
      abort.signal.throwIfAborted();
      if (this.grants.size >= 256)
        throw new Error('Close some previews before opening more files.');
      const held = [...this.grants.values()].reduce(
        (size, grant) => size + (grant.data?.length ?? 0),
        0,
      );
      if (data.length > remoteLimits.previewMemoryFileBytes)
        throw new Error('This file is too large to preview from a server.');
      if (held + data.length > remoteLimits.previewMemoryTotalBytes)
        throw new Error(
          'Too many files from servers are open. Close a preview before opening another.',
        );
      const id = randomUUID();
      const resource: Resource = {
        id,
        url: `viewer-resource://${id}/asset/${encodeURIComponent(entry.name)}`,
        dimensions: imageDimensions(data),
        entry,
      };
      this.grants.set(id, { owner, resource, data, archiveChildren: new Set(), later });
      return resource;
    } finally {
      this.inFlight.delete(flight);
      if (requestID) this.pending.delete(requestID);
    }
  }
  /**
   * A server file copied for a reader that needs a file: the copy is the file its readers read,
   * under the server file's entry, and it is let go with the preview.
   */
  private grantCopy(
    entry: FileEntry,
    copy: FileCopy,
    abort: AbortController,
    owner?: number,
  ): Resource {
    try {
      abort.signal.throwIfAborted();
      if (this.grants.size >= 256)
        throw new Error('Close some previews before opening more files.');
    } catch (error) {
      copy.release();
      throw error;
    }
    const id = randomUUID();
    const resource: Resource = {
      id,
      url: `viewer-resource://${id}/asset/${encodeURIComponent(entry.name)}`,
      entry,
    };
    this.grants.set(id, {
      owner,
      resource,
      file: copy.file,
      copied: true,
      archiveChildren: new Set(),
      dispose: () => copy.release(),
    });
    return resource;
  }
  /**
   * The copy a reader of a server file held in memory or in ranges asks for, made once for the
   * preview and kept until it is let go. Readers asking meanwhile wait for the same copy.
   */
  private async copyFor(id: string, owner?: number): Promise<void> {
    const grant = this.get(id, owner);
    if (grant.file || !grant.later) return;
    if (!grant.copying) {
      const later = grant.later;
      const cancel = randomUUID();
      const stop = new AbortController();
      this.copyStops.set(cancel, { resource: id, stop });
      const signal = AbortSignal.any([stop.signal, this.signal(id, owner)]);
      const copying: Promise<void> = later(signal, { resource: id, cancel })
        .then((copy) => {
          if (this.grants.get(id) !== grant) {
            copy.release();
            throw new WebPreviewError(404, 'This preview resource has expired.');
          }
          grant.file = copy.file;
          grant.copied = true;
          const dispose = grant.dispose;
          grant.dispose = () => {
            dispose?.();
            copy.release();
          };
        })
        .finally(() => {
          this.copyStops.delete(cancel);
          if (grant.copying === copying) grant.copying = undefined;
        });
      grant.copying = copying;
    }
    await grant.copying;
  }
  /** Stops the copy a reader asked for, under the ID the person's window was told. */
  cancelCopy(cancel: string, owner?: number): boolean {
    const copy = this.copyStops.get(cancel);
    if (!copy) return false;
    if (owner !== undefined && this.grants.get(copy.resource)?.owner !== owner) return false;
    copy.stop.abort(Object.assign(new Error('The copy was stopped.'), { code: 'ABORT_ERR' }));
    return true;
  }
  /** The server file a preview's copy stands for, as a window may be told it; nothing for others. */
  copiedFrom(id: string, owner?: number): string | undefined {
    const grant = this.get(id, owner);
    return grant.copied ? grant.resource.entry.path : undefined;
  }
  /**
   * A larger server file that its reader reads in ranges: nothing of it is held here, so it counts
   * toward no memory bound but the reads'. Releasing the preview stops its reads.
   */
  private grantRanges(
    entry: FileEntry,
    ranges: RangeSource,
    abort: AbortController,
    owner?: number,
    later?: CopyLoader,
  ): Resource {
    try {
      abort.signal.throwIfAborted();
      if (this.grants.size >= 256)
        throw new Error('Close some previews before opening more files.');
    } catch (error) {
      ranges.close();
      throw error;
    }
    const id = randomUUID();
    const resource: Resource = {
      id,
      url: `viewer-resource://${id}/asset/${encodeURIComponent(entry.name)}`,
      entry,
      ranged: true,
    };
    this.grants.set(id, {
      owner,
      resource,
      ranges,
      archiveChildren: new Set(),
      dispose: () => ranges.close(),
      later,
    });
    return resource;
  }
  private async grantFile(file: string, scope: PreviewScope, owner?: number): Promise<Resource> {
    assertLocalPath(file);
    scope.check();
    await this.access([file]);
    const actual = await realpath(file);
    scope.add(actual);
    await this.access([actual]);
    const info = await stat(actual);
    if (!info.isFile() && !documentPackage(actual, info))
      throw new Error('Choose a regular file to preview.');
    // the coordinated read below is what makes a provider download the file
    if ((await fileVisibility.fileFlags(actual)).notDownloaded)
      throw new NotDownloaded(path.basename(file));
    return fileCoordination.run(
      [{ path: actual, mode: 'read' }],
      async (signal) => {
        signal?.throwIfAborted();
        await this.access([fileCoordination.path(actual)]);
        scope.check();
        return this.grantCoordinated(file, scope, owner);
      },
      scope.signal,
    );
  }
  private async grantCoordinated(
    file: string,
    scope: PreviewScope,
    owner?: number,
  ): Promise<Resource> {
    await this.access([file]);
    scope.check();
    if (this.grants.size >= 256) throw new Error('Close some previews before opening more files.');
    const item = await entry(absolute(file));
    const actual = await realpath(file);
    scope.add(actual);
    const target = await stat(actual);
    const bundle = documentPackage(actual, target);
    if (!bundle && (item.directory || (item.kind !== 'file' && item.kind !== 'symlink')))
      throw new Error('Choose a regular file to preview.');
    if (!target.isFile() && !bundle)
      throw new Error('Special devices and sockets cannot be previewed.');
    if (this.grants.size >= 256) throw new Error('Close some previews before opening more files.');
    const extension = item.extension || path.extname(actual).slice(1).toLowerCase();
    // a recording with a TypeScript name is read as the stream it is, while it stays that version
    const recording =
      target.isFile() && transportStreamExtensions.includes(extension)
        ? await this.recording(actual).catch(() => undefined)
        : undefined;
    const format =
      recording ??
      (target.isFile() &&
      (postscriptFormats.some((format) => format === extension) ||
        (item.mime === 'application/octet-stream' && !hasFilePreview(item)))
        ? await this.postscriptFormat(actual, extension).catch(() => undefined)
        : undefined);
    const id = randomUUID();
    const resource = {
      dimensions: item.mime.startsWith('image/')
        ? await readImageDimensions(fileCoordination.path(actual)).catch(() => undefined)
        : undefined,
      id,
      url: `viewer-resource://${id}/asset/${encodeURIComponent(path.basename(actual))}`,
      entry: {
        ...item,
        size: target.size,
        extension: format?.extension ?? extension,
        mime: item.mime === 'application/octet-stream' ? lookup(actual) || item.mime : item.mime,
      },
    };
    await this.access([actual]);
    scope.check();
    if (this.grants.size >= 256) throw new Error('Close some previews before opening more files.');
    this.grants.set(id, {
      owner,
      resource,
      authority: actual,
      file: actual,
      // Only 3D models load companion files (textures, materials) beside them; any
      // other preview, and a self-contained model, may read exactly its own file.
      root:
        modelFormats.includes(resource.entry.extension) &&
        !selfContainedModelFormats.includes(resource.entry.extension)
          ? path.dirname(actual)
          : undefined,
      archiveChildren: new Set(),
      assets: new Set(),
      bundle,
      format,
    });
    return resource;
  }
  /** Bind a header-based route to the version inspected so later reads cannot reuse a stale kind. */
  private async postscriptFormat(file: string, extension: string): Promise<Grant['format']> {
    const handle = await open(
      fileCoordination.path(file),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const info = await fileStat(handle);
      const head = await readAt(handle, 0, Math.min(info.size, 256));
      const identity = identifyBytes(head, path.basename(file));
      if (!identity?.extension || !['ps', 'eps', 'ai'].includes(identity.extension))
        return undefined;
      return {
        extension: postscriptFormats.some((format) => format === extension)
          ? extension
          : identity.extension,
        version: fileVersion(info),
      };
    } finally {
      await handle.close();
    }
  }
  /** The stream a `.ts` or `.mts` file holds, from its first packets; nothing for TypeScript. */
  private async recording(file: string): Promise<Grant['format']> {
    const handle = await open(
      fileCoordination.path(file),
      constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0),
    );
    try {
      const info = await fileStat(handle);
      const head = await readAt(handle, 0, Math.min(info.size, transportStreamProbe));
      return info.isFile() && transportStreamContent(head) === 'video'
        ? { extension: recordingFormat, version: fileVersion(info) }
        : undefined;
    } finally {
      await handle.close();
    }
  }
  /** Aborted when the resource is released, so a closed preview's extraction stops. */
  signal(id: string, owner?: number): AbortSignal {
    this.get(id, owner);
    let abort = this.aborts.get(id);
    if (!abort) this.aborts.set(id, (abort = new AbortController()));
    return abort.signal;
  }
  release(id: string, owner?: number): boolean {
    const pending = this.pending.get(id);
    const grant = this.grants.get(id);
    if (
      owner !== undefined &&
      ((grant && grant.owner !== owner) || (!grant && pending && pending.owner !== owner))
    )
      return false;
    pending?.abort.abort(new Error('Preview closed.'));
    this.aborts.get(id)?.abort();
    this.aborts.delete(id);
    for (const stream of this.streams.get(id)?.keys() ?? []) stream.destroy();
    grant?.dispose?.();
    if (grant?.file) this.archives.release(grant.file);
    for (const child of grant?.archiveChildren ?? []) this.release(child);
    this.grants.delete(id);
    return true;
  }
  /** Releases every preview lease and pending grant owned by a closing or reloading window. */
  stopOwner(owner: number): string[] {
    for (const flight of this.inFlight)
      if (flight.owner === owner) flight.abort.abort(new Error('Preview closed.'));
    for (const pending of this.pending.values())
      if (pending.owner === owner) pending.abort.abort(new Error('Preview closed.'));
    const released: string[] = [];
    for (const [id, grant] of [...this.grants]) {
      if (grant.owner !== owner) continue;
      released.push(id);
      this.release(id);
    }
    return released;
  }
  private paths(id: string): string[] {
    const grant = this.grants.get(id);
    if (!grant) return [];
    // a file read from a server is at no path on this Mac: nothing here coordinates or watches it
    const own = hasRemoteLocationScheme(grant.resource.entry.path)
      ? []
      : [grant.resource.entry.path];
    return [...own, ...(grant.authority ? [grant.authority] : []), ...(grant.assets ?? [])];
  }
  async affected(root: string): Promise<string[]> {
    const actual = await realpath(root).catch(() => root);
    return [...this.grants.keys()].filter((id) =>
      this.paths(id).some((file) => previewContains(root, file) || previewContains(actual, file)),
    );
  }
  private clearKnown(root?: string): void {
    for (const id of this.grants.keys())
      if (!root || this.paths(id).some((file) => previewContains(root, file))) this.release(id);
    for (const streams of this.streams.values())
      for (const [stream, file] of streams)
        if (!root || previewContains(root, file)) stream.destroy();
  }
  clear(root?: string): Promise<string | undefined> {
    const canonical = this.work.invalidate(root);
    this.clearKnown(root);
    this.derived?.invalidate(root);
    this.images?.invalidate(root);
    this.office?.invalidate(root);
    this.postscript?.cache.invalidate(root);
    return canonical.then((actual) => {
      if (actual && actual !== root) this.clearKnown(actual);
      if (actual && actual !== root) this.derived?.invalidate(actual);
      if (actual && actual !== root) this.images?.invalidate(actual);
      if (actual && actual !== root) this.office?.invalidate(actual);
      if (actual && actual !== root) this.postscript?.cache.invalidate(actual);
      return actual;
    });
  }
  async quiesce(root?: string): Promise<void> {
    const before = [...this.streams.values()].flatMap((streams) => [...streams]);
    const actual = await this.clear(root);
    const streams = before
      .filter(
        ([, file]) =>
          !root || previewContains(root, file) || (!!actual && previewContains(actual, file)),
      )
      .map(([stream]) => stream);
    const closed = streams
      .filter((stream) => !stream.closed)
      .map((stream) => new Promise<void>((resolve) => stream.once('close', resolve)));
    await Promise.allSettled([...closed, this.work.drain()]);
  }
  private get(id: string, owner?: number): Grant {
    const grant = this.grants.get(id);
    if (!grant || (owner !== undefined && grant.owner !== owner))
      throw new WebPreviewError(404, 'This preview resource has expired.');
    return grant;
  }
  async close(): Promise<void> {
    this.work.stop();
    await this.quiesce();
    await this.derived?.close();
    await this.images?.close();
    await this.office?.close();
    await this.postscript?.cache.close();
  }
  /** The file behind a previewed PDF; entries inside archives are not files to print. */
  async printableFile(id: string, owner?: number): Promise<string> {
    const grant = this.get(id, owner);
    if (!grant.file || grant.resource.entry.extension !== 'pdf')
      throw new Error('Only PDF files on disk can be printed.');
    // the print sheet names its job after the file and reads it after this returns
    if (grant.copied) throw new Error('A PDF on a server is not printed from Viewer.');
    await this.access([grant.file]);
    return grant.file;
  }
  /** The file a preview shows, to edit where it is: a link's target, never an archive entry. */
  editableFile(id: string, owner?: number): string {
    const grant = this.get(id, owner);
    if (!grant.file || grant.data)
      throw new Error(
        'This preview shows an entry inside an archive, which is not edited in place.',
      );
    if (grant.bundle) throw new Error('A document package is edited in its own app.');
    if (grant.copied) throw new Error('A file on a server is not edited from its preview.');
    return grant.file;
  }
  /** Only a file on disk has a folder from which the page can load its local assets. */
  pageFile(id: string, owner: number): string {
    const grant = this.get(id, owner);
    if (!grant.file || grant.data)
      throw new Error(
        grant.origin === 'archive'
          ? 'Archived HTML has no local page to render.'
          : 'This HTML has no local page to render.',
      );
    if (grant.bundle) throw new Error('Viewer reads only the saved picture of a document package.');
    // a page reads the files beside its own, and a copy's are other servers' files
    if (grant.copied) throw new Error('This HTML has no local page to render.');
    return grant.file;
  }
  documentSource(id: string, owner?: number): string {
    const grant = this.get(id, owner);
    if (!grant.file) throw new Error('Viewer can’t open a document inside this file here.');
    // a package's saved picture is all Viewer reads of it
    if (grant.bundle) throw new Error('Viewer reads only the saved picture of a document package.');
    return grant.file;
  }
  /** One cancellable read is bound to its existing preview capability. Cancelling
   * a page never releases the source or another preview's shared-cache subscriber. */
  documentRead<T>(
    id: string,
    requestID: string,
    read: (file: string, signal: AbortSignal, format: string) => Promise<T>,
    owner?: number,
  ): Promise<T> {
    const file = this.documentSource(id, owner);
    const grant = this.get(id, owner);
    if (this.documentRequests.has(requestID))
      throw new Error('This document request is already running.');
    if (this.documentRequests.size >= 32)
      throw new Error('Too many document pages are opening. Try again.');
    const request = { resource: id, abort: new AbortController() };
    this.documentRequests.set(requestID, request);
    const sourceSignal = this.signal(id, owner);
    return this.work
      .track(
        this.paths(id),
        async (scope) => {
          const signal = AbortSignal.any([scope.signal, sourceSignal, request.abort.signal]);
          signal.throwIfAborted();
          if (grant.format) await this.unchanged(grant);
          const value = await read(file, signal, grantExtension(grant));
          signal.throwIfAborted();
          this.documentSource(id, owner);
          scope.check();
          return value;
        },
        request.abort.signal,
      )
      .finally(() => {
        if (this.documentRequests.get(requestID) === request)
          this.documentRequests.delete(requestID);
      });
  }
  /** The extension a document is read as, for a read outside `documentRead`. */
  async documentFormat(id: string, owner?: number): Promise<string> {
    const grant = this.get(id, owner);
    if (grant.format) await this.unchanged(grant);
    return grantExtension(grant);
  }
  /** A confirmed format holds for the version of the file its bytes were read from. */
  private async unchanged(grant: Grant): Promise<void> {
    const format = grant.format;
    await this.access([grant.file!]);
    const info = await lstat(grant.file!).catch(() => undefined);
    if (info && fileVersion(info) === format?.version) return;
    if (grant.format === format) grant.format = undefined;
    throw new Error('This file changed after Viewer read its format. Reopen its preview.');
  }
  /**
   * Reads a granted file as `extension` from now on, once its own first bytes say it is one, with a
   * compound file's directory. Show as asks this for a file whose name does not say its format; the
   * renderer's word is not taken.
   */
  async confirmFormat(id: string, extension: string, owner?: number): Promise<Resource> {
    this.get(id, owner);
    return this.work.track(this.paths(id), () =>
      this.coordinated(id, () => this.readFormat(id, extension, owner), owner),
    );
  }
  private async readFormat(id: string, extension: string, owner?: number): Promise<Resource> {
    const grant = this.get(id, owner);
    if (!grant.file || grant.data)
      throw new Error('Only a file on disk can be shown as another format.');
    if (!confirmedFormats.has(extension))
      throw new Error(`Show as cannot read a file as .${extension}.`);
    await this.access([grant.file]);
    const file = await open(
      fileCoordination.path(grant.file),
      constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0),
    );
    let head: Buffer, directory: Buffer | undefined, info: Stats;
    try {
      info = await fileStat(file);
      if (!info.isFile()) throw new Error('This preview file is no longer a regular file.');
      head = await readAt(file, 0, Math.min(info.size, identifyProbe));
      const probe = directoryProbe(head, info.size);
      if (probe) directory = await readAt(file, probe.at, probe.length);
    } finally {
      await file.close();
    }
    if (!confirms(identifyBytes(head, grant.resource.entry.name, directory), extension))
      throw new Error(`The contents of this file do not match .${extension}.`);
    await this.access([grant.file]);
    if (this.get(id, owner) !== grant)
      throw new WebPreviewError(404, 'This preview resource has expired.');
    grant.format = { extension, version: fileVersion(info) };
    const { entry } = grant.resource;
    return {
      ...grant.resource,
      entry: { ...entry, extension, mime: lookup(extension) || entry.mime },
    };
  }
  cancelDocument(id: string, requestID: string, owner?: number): void {
    const grant = this.grants.get(id);
    if (owner !== undefined && (!grant || grant.owner !== owner)) return;
    const request = this.documentRequests.get(requestID);
    if (request?.resource === id) request.abort.abort(new Error('Reading the page was canceled.'));
  }
  async read(id: string, requested = MAX_READ, owner?: number): Promise<ResourceRead> {
    this.get(id, owner);
    return this.work.track(this.paths(id), () =>
      this.coordinated(id, () => this.readBounded(id, requested, owner), owner),
    );
  }
  private async coordinated<T>(id: string, work: () => Promise<T>, owner?: number): Promise<T> {
    const grant = this.get(id, owner);
    return grant.file
      ? fileCoordination.run([{ path: grant.file, mode: 'read' }], async (signal) => {
          signal?.throwIfAborted();
          await this.access([fileCoordination.path(grant.file!)]);
          this.get(id, owner);
          return work();
        })
      : work();
  }
  private async readBounded(
    id: string,
    requested = MAX_READ,
    owner?: number,
  ): Promise<ResourceRead> {
    const grant = this.get(id, owner);
    if (grant.authority) await this.access([grant.authority]);
    if (this.get(id, owner) !== grant)
      throw new WebPreviewError(404, 'This preview resource has expired.');
    const limit = Math.max(
      1,
      Math.min(requested, bibliographyFile(grant.resource.entry) ? bibliographyBytes : MAX_READ),
    );
    let buffer: Buffer;
    let size: number;
    // a large server file is read only in the ranges its own reader asks for
    if (grant.ranges) throw new Error('Viewer reads this file only as its preview shows it.');
    if (grant.data) {
      buffer = grant.data.subarray(0, limit);
      size = grant.data.length;
    } else {
      const file = await open(
        fileCoordination.path(grant.file!),
        constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0),
      );
      try {
        const info = await fileStat(file);
        if (!info.isFile()) throw new Error('This preview file is no longer a regular file.');
        size = info.size;
        buffer = Buffer.alloc(Math.min(size, limit));
        await file.read(buffer, 0, buffer.length, 0);
      } finally {
        await file.close();
      }
    }
    const sample = buffer.subarray(0, 8192);
    // A byte-order mark names UTF-16 text, which Windows tools and macOS .strings files write: its
    // zero bytes read as binary without it.
    const marked =
      buffer[0] === 0xff && buffer[1] === 0xfe
        ? 'utf-16le'
        : buffer[0] === 0xfe && buffer[1] === 0xff
          ? 'utf-16be'
          : undefined;
    const encoding =
      marked ?? (grant.resource.entry.extension === 'xml' ? xmlEncoding(buffer) : 'utf-8');
    const binary =
      encoding === 'utf-8' &&
      (sample.includes(0) ||
        [...sample].filter((byte) => byte < 9 || (byte > 13 && byte < 32)).length >
          sample.length / 20);
    if (grant.authority) await this.access([grant.authority]);
    this.get(id, owner);
    return {
      text: binary ? '' : new TextDecoder(encoding).decode(buffer),
      binary,
      truncated: size > limit,
    };
  }
  async archive(id: string, owner?: number) {
    this.get(id, owner);
    return this.work.track(this.paths(id), () =>
      this.coordinated(id, () => this.listArchive(id, owner), owner),
    );
  }
  private async listArchive(id: string, owner?: number) {
    const grant = this.get(id, owner);
    if (!grant.file) throw new Error('Nested archives are not supported yet.');
    await this.access([grant.file]);
    const member = gzipMember(grant.resource.entry.name);
    const embedded = embeddedFormat(grantExtension(grant));
    const entries = member
      ? await this.archives.gzip(grant.file, member, gzipLimits)
      : embedded
        ? await embeddedListing(this.archives, grant.file, embedded, !!grant.bundle)
        : await this.archives.list(grant.file);
    this.get(id, owner);
    return entries;
  }
  /** Tables or a page of rows from the database file this preview was granted. */
  async sqlite(id: string, request: SQLiteRequest, owner?: number): Promise<SQLiteReply> {
    this.get(id, owner);
    return this.work.track(this.paths(id), (scope) =>
      this.coordinated(id, () => this.readDatabase(id, request, scope.signal, owner), owner),
    );
  }
  private async readDatabase(
    id: string,
    request: SQLiteRequest,
    scope: AbortSignal,
    owner?: number,
  ): Promise<SQLiteReply> {
    const grant = this.get(id, owner);
    if (!grant.file || grant.data)
      throw new Error('Databases inside archives and comparisons are not previewed.');
    await this.access([grant.file]);
    const signal = AbortSignal.any([scope, this.signal(id, owner)]);
    const reply = await this.database(fileCoordination.path(grant.file), request, signal);
    signal.throwIfAborted();
    await this.access([grant.file]);
    // A preview closed while its database was read cannot receive the rows.
    if (this.get(id, owner) !== grant)
      throw new WebPreviewError(404, 'This preview resource has expired.');
    return reply;
  }
  async archiveEntry(id: string, name: string, owner?: number): Promise<Resource> {
    this.get(id, owner);
    return this.work.track(this.paths(id), () =>
      this.coordinated(id, () => this.readArchiveEntry(id, name, owner), owner),
    );
  }
  private async readArchiveEntry(id: string, name: string, owner?: number): Promise<Resource> {
    const grant = this.get(id, owner);
    if (!grant.file) throw new Error('Nested archives are not supported yet.');
    await this.access([grant.file]);
    const bookImage = grantExtension(grant) === 'epub' && epubImagePath(name);
    if (bookImage) {
      const listing = await this.archives.list(grant.file);
      const image = listing.entries.find((entry) => entry.name === name);
      if (!image?.previewable || image.size > epubImageLimit)
        throw new Error('This book illustration exceeds its preview limit.');
    }
    const member = gzipMember(grant.resource.entry.name);
    if (member && name !== member) throw new Error(`This gzip file holds only ${member}.`);
    const embedded = embeddedFormat(grantExtension(grant));
    let data: Buffer;
    if (member) data = await this.archives.gunzip(grant.file, gzipLimits);
    else if (embedded)
      data = await readEmbedded(this.archives, grant.file, embedded, name, !!grant.bundle);
    else if (name === openDocumentThumbnail.name && carriesThumbnail(grantExtension(grant)))
      data = await this.archives.readPNG(grant.file, name, openDocumentThumbnail);
    else data = await this.archives.read(grant.file, name);
    if (bookImage) {
      const dimensions = imageDimensions(data);
      if (!dimensions || dimensions.width * dimensions.height > 64000000)
        throw new Error('This book illustration has unsupported or oversized dimensions.');
    }
    this.get(id, owner); // A parent closed while its entry was loading cannot leave an orphan grant.
    const label = `${grant.copied ? grant.resource.entry.path : grant.file} → ${name}`;
    return this.dataChild(id, path.basename(name), label, data, 'archive');
  }
  /** A preview of a file Chromium cannot decode, produced by a private decoder. */
  async rendition(id: string, request?: ImageRenditionRequest, owner?: number): Promise<Resource> {
    const grant = this.get(id, owner);
    if (request?.mode === 'page') {
      if (!isTIFF(grantExtension(grant))) throw new Error('Choose a TIFF file to preview a page.');
      if (!Number.isInteger(request.page) || request.page < 1 || request.page > maxImagePages)
        throw new Error('Choose a page from 1 to 10,000.');
      return this.derivedRendition(id, 'image', request.requestID, 'page:' + request.page, owner);
    }
    if (cameraRawFormats.includes(grantExtension(grant)))
      return this.derivedRendition(
        id,
        request?.mode ?? 'camera',
        request?.requestID ?? randomUUID(),
        undefined,
        owner,
      );
    if (request?.mode === 'raw')
      return Promise.reject(new Error('RAW rendering requires a camera RAW file.'));
    if (this.images)
      return this.derivedRendition(
        id,
        'image',
        request?.requestID ?? randomUUID(),
        undefined,
        owner,
      );
    return this.work.track(this.paths(id), (scope) =>
      this.coordinated(id, () => this.renderFile(id, scope.signal, owner), owner),
    );
  }
  async videoRendition(id: string, requestID: string, owner?: number): Promise<Resource> {
    const grant = this.get(id, owner);
    if (!hasDemuxer(grantExtension(grant)))
      return Promise.reject(
        new Error('Choose a supported audio or video file for a compatibility preview.'),
      );
    // a server file held in memory or read in ranges is copied for its decoder first
    if (!grant.file && grant.later) await this.copyFor(id, owner);
    return this.derivedRendition(id, 'video', requestID, undefined, owner);
  }
  async officeLayout(id: string, request: OfficeLayoutRequest, owner?: number): Promise<Resource> {
    if (!isOfficeFormat(grantExtension(this.get(id, owner))))
      return Promise.reject(
        new Error('Choose a Word, Excel or PowerPoint file for Office layout preview.'),
      );
    return this.derivedRendition(id, 'office', request.requestID, request.sheet, owner);
  }
  postscriptStatus() {
    return this.postscript?.renderer.status() ?? Promise.resolve({ kind: 'missing' } as const);
  }
  async renderPostscript(id: string, requestID: string, owner?: number): Promise<Resource> {
    if (!postscriptFormats.some((extension) => extension === grantExtension(this.get(id, owner))))
      return Promise.reject(new Error('Choose a PostScript, EPS or Illustrator file.'));
    const postscript = this.postscript;
    if (!postscript)
      return Promise.reject(new Error('This build of Viewer can’t render PostScript.'));
    return this.documentRead(
      id,
      requestID,
      async (file, signal, format) => {
        const variant = await postscript.renderer.variant();
        signal.throwIfAborted();
        const lease = await postscript.cache.read(
          file,
          'postscript',
          signal,
          4096,
          variant,
          format,
        );
        return this.derivedChild(id, lease, signal);
      },
      owner,
    );
  }
  inspectPostscript(id: string, requestID: string, owner?: number): Promise<PostScriptInspection> {
    let child: Resource | undefined;
    return this.documentRead(
      id,
      requestID,
      (file, signal, format) =>
        this.coordinated(
          id,
          async () => {
            const input = await open(
              fileCoordination.path(file),
              constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
            );
            try {
              const info = await fileStat(input);
              if (!info.isFile()) throw new Error('Choose a regular PostScript file.');
              const inspected = await readPostScript({ file, handle: input, info }, format, signal);
              const shown = this.copiedFrom(id, owner) ?? file;
              if (
                fileVersion(info) !== fileVersion(await fileStat(input)) ||
                fileVersion(info) !== fileVersion(await lstat(file))
              )
                throw new Error('This PostScript file changed while opening.');
              await this.access([file]);
              signal.throwIfAborted();
              this.get(id, owner);
              if (inspected.bitmap) {
                child = this.dataChild(id, 'embedded-preview.bmp', shown, inspected.bitmap);
              } else if (inspected.header?.tiff && this.images) {
                try {
                  const lease = await this.images.read(
                    file,
                    'image',
                    signal,
                    4096,
                    'eps-tiff',
                    format,
                  );
                  try {
                    signal.throwIfAborted();
                    child = this.dataChild(id, 'embedded-preview.png', shown, lease.value.data);
                    this.get(child.id).dispose = lease.release;
                  } catch (error) {
                    lease.release();
                    throw error;
                  }
                } catch {
                  signal.throwIfAborted();
                  inspected.document.previewMessage =
                    'The embedded TIFF picture could not be decoded within the preview limits.';
                }
              }
              await this.access([file]);
              signal.throwIfAborted();
              this.get(id, owner);
              if (fileVersion(info) !== fileVersion(await lstat(file)))
                throw new Error('This PostScript file changed while opening.');
              return { ...inspected.document, preview: child };
            } finally {
              await input.close();
            }
          },
          owner,
        ),
      owner,
    ).catch((error: unknown) => {
      if (child) this.release(child.id);
      const code = (error as NodeJS.ErrnoException)?.code;
      if (needsFolderAccess(code))
        throw Object.assign(new Error('The file could not be read.'), { code });
      throw error;
    });
  }
  private derivedRendition(
    id: string,
    mode: DerivedMode,
    requestID: string,
    variant?: string,
    owner?: number,
  ): Promise<Resource> {
    const decoder =
      mode === 'office'
        ? this.office
        : mode === 'image'
          ? this.images
          : mode === 'postscript'
            ? this.postscript?.cache
            : this.derived;
    if (!decoder) return Promise.reject(new Error('This build of Viewer can’t decode this file.'));
    return this.documentRead(
      id,
      requestID,
      async (file, signal, format) => {
        const lease = await decoder.read(file, mode, signal, 4096, variant, format);
        return this.derivedChild(id, lease, signal);
      },
      owner,
    );
  }
  private derivedChild(id: string, lease: DerivedLease, signal: AbortSignal): Resource {
    try {
      signal.throwIfAborted();
      const grant = this.get(id);
      const child = this.dataChild(
        id,
        safeAssetName(grant.resource.entry.name) + '.' + lease.value.extension,
        grant.resource.entry.path,
        lease.value.data,
      );
      child.derivation = {
        kind: lease.value.kind,
        decoder: lease.value.decoder,
        ...(lease.value.pages ? { pages: lease.value.pages } : {}),
      };
      child.office = lease.value.office;
      this.get(child.id).dispose = lease.release;
      return child;
    } catch (error) {
      lease.release();
      throw error;
    }
  }
  private async renderFile(id: string, scope: AbortSignal, owner?: number): Promise<Resource> {
    const grant = this.get(id, owner);
    if (!grant.file) throw new Error('Rendered previews need a file on disk.');
    if (!this.render) throw new Error('This build of Viewer can’t render this preview.');
    await this.access([grant.file]);
    const deadline = new AbortController();
    const signal = AbortSignal.any([scope, this.signal(id, owner), deadline.signal]);
    signal.throwIfAborted();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel: () => void = () => {};
    const { data, extension } = await new Promise<{ data: Buffer; extension: string }>(
      (resolve, reject) => {
        cancel = () => reject(signal.reason ?? new Error('Preview closed.'));
        timer = setTimeout(
          () =>
            deadline.abort(
              new Error(
                'The macOS image preview timed out. Retry the preview or open the file in its original app.',
              ),
            ),
          this.renditionTimeout,
        );
        signal.addEventListener('abort', cancel, { once: true });
        void Promise.resolve()
          .then(() => {
            signal.throwIfAborted();
            return this.render!(fileCoordination.path(grant.file!), signal);
          })
          .then(resolve, reject);
        if (signal.aborted) cancel();
      },
    ).finally(() => {
      // The native service may never answer. Cleanup follows our own completion
      // so releasing a preview and application quiescence cannot wait on it.
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
    });
    // A preview closed while rendering cannot leave an orphan grant.
    this.get(id, owner);
    const name = `${safeAssetName(grant.resource.entry.name)}.${extension}`;
    return this.dataChild(id, name, grant.resource.entry.path, data);
  }
  /** Serves in-memory bytes derived from a granted file; released with that file's grant. */
  private dataChild(
    id: string,
    basename: string,
    label: string,
    data: Buffer,
    origin?: 'archive',
  ): Resource {
    const grant = this.get(id);
    if (this.grants.size >= 256) throw new Error('Close some previews before opening more files.');
    const held = new Set(
      [...this.grants.values()].flatMap((item) => (item.data ? [item.data] : [])),
    );
    if (
      data.length > 64 * 1024 * 1024 ||
      (!held.has(data) &&
        [...held].reduce((total, bytes) => total + bytes.length, 0) + data.length >
          128 * 1024 * 1024)
    )
      throw new Error('Too many previews are open. Close one, then try again.');
    const childID = randomUUID();
    const resource: Resource = {
      dimensions: imageDimensions(data),
      id: childID,
      url: `viewer-resource://${childID}/asset/${encodeURIComponent(basename)}`,
      entry: {
        ...grant.resource.entry,
        name: basename,
        path: label,
        size: data.length,
        extension: path.extname(basename).slice(1).toLowerCase(),
        mime: lookup(basename) || 'application/octet-stream',
        kind: 'file',
      },
    };
    this.grants.set(childID, {
      origin,
      owner: grant.owner,
      resource,
      data,
      authority: grant.authority,
      archiveChildren: new Set(),
    });
    grant.archiveChildren.add(childID);
    return resource;
  }
  async response(request: Request): Promise<Response> {
    try {
      const paths = this.paths(new URL(request.url).hostname);
      return await this.work.track(paths, (scope) => this.respond(request, scope));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (needsFolderAccess(code) || code === 'ELOOP') return resourceFailure(403);
      if (code === 'ENOENT' || code === 'ENOTDIR') return resourceFailure(404);
      if (error instanceof WebPreviewError && error.status < 500)
        return resourceFailure(error.status);
      this.diagnose?.(error);
      return resourceFailure(500);
    }
  }
  private async checkResponseAccess(file: string) {
    try {
      await this.access([file]);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      // A private grant that no longer permits access is indistinguishable from an expired URL.
      if (!code || code === 'FILE_ACCESS_REQUIRED')
        throw new WebPreviewError(404, 'This preview resource has expired.');
      throw error;
    }
  }
  private async respond(request: Request, scope: PreviewScope): Promise<Response> {
    let opened: FileHandle | undefined;
    let claim: Awaited<ReturnType<typeof fileCoordination.acquire>> | undefined;
    try {
      const url = new URL(request.url);
      const grant = this.get(url.hostname);
      if (grant.authority) await this.checkResponseAccess(grant.authority);
      if (!['GET', 'HEAD'].includes(request.method)) return resourceFailure(405);
      const relative = decodeURIComponent(url.pathname.replace(/^\/asset\//, ''));
      if (
        url.pathname === relative ||
        !relative ||
        relative.includes('\0') ||
        relative.includes('\\')
      )
        return resourceFailure(403);
      if (grant.ranges) return this.rangeResponse(request, grant.ranges, relative, grant);
      let file = grant.file;
      if (grant.root) {
        const resolved = path.resolve(grant.root, relative);
        if (resolved !== grant.root && !resolved.startsWith(grant.root + path.sep))
          return resourceFailure(403);
        file = await realpath(resolved);
        if (!file.startsWith(grant.root + path.sep)) return resourceFailure(403);
      } else if (
        relative !==
        (grant.file && !grant.copied ? path.basename(grant.file) : grant.resource.entry.name)
      )
        return resourceFailure(404);
      // The granted path must still be the same real file, not a substituted link.
      else if (file && !grant.data && (await realpath(file)) !== file) return resourceFailure(403);
      if (file) scope.add(file);
      if (file && file !== grant.file) {
        if ((grant.assets?.size ?? 0) >= 256 && !grant.assets?.has(file))
          return resourceFailure(429);
        grant.assets?.add(file);
      }
      if (!grant.data) await this.checkResponseAccess(file!);
      if (file && !grant.data) {
        claim = await fileCoordination.acquire(
          [{ path: file, mode: 'read', stream: true }],
          request.signal,
        );
        claim.signal?.throwIfAborted();
        scope.check();
        file = claim.path(file);
        await this.checkResponseAccess(file);
        this.get(url.hostname);
      }
      const info = grant.data ? null : await stat(file!);
      if (info && !info.isFile()) return resourceFailure(403);
      if (info) {
        opened = await open(
          file!,
          constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0),
        );
        const actual = await fileStat(opened);
        if (!actual.isFile() || !sameItem(actual, info)) return resourceFailure(403);
        if (grant.root && file !== grant.file && (lookup(file!) || '').startsWith('image/')) {
          // Reject oversized companion bitmaps before Chromium decodes them.
          // A later renderer budget also accounts for combined texture storage.
          if (actual.size > 64 * 1024 * 1024) return resourceFailure(413);
          const header = Buffer.alloc(Math.min(actual.size, 512000));
          const { bytesRead } = await opened.read(header, 0, header.length, 0);
          const dimensions = imageDimensions(header.subarray(0, bytesRead));
          if (dimensions && dimensions.width * dimensions.height * 4 > 128 * 1024 * 1024)
            return resourceFailure(413);
        }
      }
      this.get(url.hostname);
      const size = grant.data?.length ?? info!.size;
      let selected: ReturnType<typeof byteRange>;
      try {
        selected = byteRange(request.headers.get('range'), size);
      } catch (error) {
        if (!(error instanceof WebPreviewError)) throw error;
        return resourceFailure(416, { 'Content-Range': `bytes */${size}` });
      }
      const { start, end, partial } = selected;
      const headers: Record<string, string> = {
        'Content-Type': lookup(relative) || 'application/octet-stream',
        'Content-Length': String(Math.max(0, end - start + 1)),
        'Accept-Ranges': 'bytes',
        ...resourceHeaders,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      };
      if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
      if (request.method === 'HEAD' || !size)
        return new Response(null, { status: partial ? 206 : 200, headers });
      let body: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>;
      if (grant.data) body = new Uint8Array(grant.data.subarray(start, end + 1));
      else {
        const stream = opened!.createReadStream({ start, end, autoClose: true });
        const held = claim;
        const cancelled = () => stream.destroy(new Error('File access was canceled.'));
        held?.signal?.addEventListener('abort', cancelled, { once: true });
        stream.on('error', (error) => {
          if (!held?.signal?.aborted && !request.signal.aborted) this.diagnose?.(error);
        });
        const streams = this.streams.get(url.hostname) ?? new Map<Readable, string>();
        streams.set(stream, file!);
        this.streams.set(url.hostname, streams);
        stream.once('close', () => {
          held?.signal?.removeEventListener('abort', cancelled);
          void held?.release().catch(() => {});
          streams.delete(stream);
          if (!streams.size) this.streams.delete(url.hostname);
        });
        claim = undefined;
        body = Readable.toWeb(stream) as ReadableStream<Uint8Array>;
      }
      opened = undefined; // The stream now owns and closes the descriptor, including cancellation.
      return new Response(body, { status: partial ? 206 : 200, headers });
    } finally {
      await opened?.close();
      await claim?.release();
    }
  }
  /**
   * A range of a file read as its reader pulls it: the head of a video and what is played, a PDF's
   * pages as they are shown. Nothing is read ahead of the reader, and a reader that stops, or a
   * preview that closes, stops the read under way.
   */
  private rangeResponse(
    request: Request,
    ranges: RangeSource,
    relative: string,
    grant: Grant,
  ): Response {
    if (relative !== grant.resource.entry.name) return resourceFailure(404);
    const size = ranges.size;
    let selected: ReturnType<typeof byteRange>;
    try {
      selected = byteRange(request.headers.get('range'), size);
    } catch (error) {
      if (!(error instanceof WebPreviewError)) throw error;
      return resourceFailure(416, { 'Content-Range': `bytes */${size}` });
    }
    const { start, end, partial } = selected;
    const headers: Record<string, string> = {
      'Content-Type': lookup(relative) || 'application/octet-stream',
      'Content-Length': String(Math.max(0, end - start + 1)),
      'Accept-Ranges': 'bytes',
      ...resourceHeaders,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    };
    if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    if (request.method === 'HEAD' || !size)
      return new Response(null, { status: partial ? 206 : 200, headers });
    return new Response(ranges.stream(start, end, request.signal), {
      status: partial ? 206 : 200,
      headers,
    });
  }
}

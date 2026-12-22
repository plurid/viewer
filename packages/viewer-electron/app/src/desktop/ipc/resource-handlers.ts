import type { Resource } from '@/domain/contracts';
import { officeFamily, readsOfficeContent } from '@/domain/previews/documents/layout';
import { officeImageParts } from '@/domain/previews/documents/office';
import type { ApiHandlers } from './schemas';
import type { Resources } from '@/desktop/previews/resources';
import type { Thumbnails } from '@/desktop/previews/thumbnails';
import type { WebPreviews } from '@/desktop/previews/web/service';
import type { FileServices } from '@/desktop/files/file-services';
import type { FileAccess } from '@/desktop/files/file-access';
import { ZoteroLibrary } from '@/desktop/previews/zotero';
import { MetadataLookups } from '@/desktop/previews/metadata';
import { macFiles } from '@/desktop/native/macos-files';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import type { RemoteFileRanges, RemoteFiles } from '@/desktop/remote/files';
import type { RemoteThumbnails } from '@/desktop/remote/thumbnails';
import { remoteRoute } from './remote-handlers';
import type { RemoteRoutePorts } from './remote-handlers';

type ResourceHandlers = Pick<
  ApiHandlers,
  | 'resource'
  | 'read'
  | 'release'
  | 'archive'
  | 'archiveEntry'
  | 'sqlite'
  | 'imageRendition'
  | 'videoRendition'
  | 'officeLayout'
  | 'inspectPostscript'
  | 'zotero'
  | 'lookupMetadata'
  | 'cancelMetadata'
  | 'postscriptStatus'
  | 'renderPostscript'
  | 'officeWarm'
  | 'printPDF'
  | 'thumbnail'
  | 'document'
  | 'cancelDocument'
  | 'resourceFormat'
  | 'officeImage'
>;
interface ResourcePorts {
  /** Files on servers, in the build that connects to them: read for the person only. */
  remote?: RemoteRoutePorts<Pick<RemoteFiles, 'open'>>;
  /** Tells the window holding a server file read in ranges that no more of it can be read. */
  remoteEnded?(owner: number, resource: string, code: string): void;
  /**
   * Tells the window a server file is copied for how far its copy has come: `resource` is what the
   * plane holds (its request, then its resource), and releasing `cancel` stops the copy.
   */
  remoteProgress?(
    owner: number,
    progress: { resource: string; cancel: string; done: number; total: number },
  ): void;
  /** Thumbnails of server pictures, made for the person only. */
  remoteThumbnails?: RemoteRoutePorts<Pick<RemoteThumbnails, 'get' | 'cancel'>>;
  resources: Pick<
    Resources,
    | 'grant'
    | 'grantRemote'
    | 'read'
    | 'release'
    | 'archive'
    | 'archiveEntry'
    | 'sqlite'
    | 'rendition'
    | 'videoRendition'
    | 'officeLayout'
    | 'inspectPostscript'
    | 'postscriptStatus'
    | 'renderPostscript'
    | 'printableFile'
    | 'documentRead'
    | 'documentSource'
    | 'documentFormat'
    | 'signal'
    | 'cancelDocument'
    | 'confirmFormat'
    | 'cancelCopy'
    | 'copiedFrom'
  >;
  thumbnails: Pick<Thumbnails, 'get'>;
  webPreviews: Pick<WebPreviews, 'releaseResource'>;
  files: Pick<FileServices, 'extract'>;
  fileAccess: Pick<FileAccess, 'require'>;
  forgetGitResource(id: string): void;
  warmOffice(): void;
  isAgent?(owner: number): boolean;
}

/** Previews are read through the resource leases that authorized them; a nested image is a
 * child lease, released when its read fails. */
export function createResourceHandlers(ports: ResourcePorts): ResourceHandlers {
  const metadata = new MetadataLookups();
  const zotero = new ZoteroLibrary();
  const readDocument = async (
    id: string,
    request: Parameters<ApiHandlers['document']>[0][1],
    owner: number,
  ) => {
    if (request && 'message' in request) {
      const { message } = request;
      return ports.resources.documentRead(
        id,
        request.requestID,
        (file, signal, format) =>
          ports.files.extract(file, signal, true, undefined, format, message),
        owner,
      );
    }
    if (request) {
      if ('fromRow' in request) {
        const { requestID, ...worksheet } = request;
        return ports.resources.documentRead(
          id,
          requestID,
          (file, signal, format) => ports.files.extract(file, signal, true, worksheet, format),
          owner,
        );
      }
      return ports.resources.documentRead(
        id,
        request.requestID,
        (file, signal, format) => ports.files.extract(file, signal, true, undefined, format),
        owner,
      );
    }
    const file = ports.resources.documentSource(id, owner);
    const format = await ports.resources.documentFormat(id, owner);
    const document = await ports.files.extract(
      file,
      ports.resources.signal(id, owner),
      true,
      undefined,
      format,
    );
    // the preview may have been released while it was read
    ports.resources.documentSource(id, owner);
    return document;
  };
  return {
    resource: async ([file, requestID], owner) => {
      if (!hasRemoteLocationScheme(file)) {
        return ports.resources.grant(file, requestID, owner);
      }
      // a file on a server: for the person's window only, and what a window that stopped being
      // the person's was granted meanwhile is taken back
      let granted: Resource | undefined;
      let ranges: RemoteFileRanges['ranges'] | undefined;
      try {
        granted = await remoteRoute(ports.remote, owner, async (files) => {
          // how far a copy came, for the plane that asked under `requestID`
          const progress =
            (report: { resource: string; cancel: string }) => (done: number, total: number) =>
              ports.remoteProgress?.(owner, { ...report, done, total });
          granted = await ports.resources.grantRemote(
            async (signal) => {
              const opened = requestID
                ? await files.open(
                    file,
                    signal,
                    progress({ resource: requestID, cancel: requestID }),
                  )
                : await files.open(file, signal);
              if ('ranges' in opened) ranges = opened.ranges;
              if ('copy' in opened) return opened;
              const { copyLater: later, ...held } = opened;
              if (!later) return held;
              return {
                ...held,
                later: (signal: AbortSignal, report: { resource: string; cancel: string }) =>
                  later(signal, progress(report)),
              };
            },
            requestID,
            owner,
          );
          return granted;
        });
      } catch (error) {
        if (granted) {
          ports.resources.release(granted.id, owner);
        }
        throw error;
      }
      // read in ranges, it may change or go while it is shown: its window hears that it ended
      const id = granted.id;
      ranges?.ended((code) => ports.remoteEnded?.(owner, id, code));
      return granted;
    },
    read: ([id, requested], owner) => ports.resources.read(id, requested, owner),
    release: async ([id], owner) => {
      // a server thumbnail asked for under this ID is no longer shown
      if (ports.remoteThumbnails?.service?.cancel(id, owner)) return;
      // a copy a reader asked for is stopped, and its preview stays
      if (ports.resources.cancelCopy(id, owner)) return;
      if (ports.resources.release(id, owner) === false) return;
      ports.forgetGitResource(id);
      await ports.webPreviews.releaseResource(id);
    },
    archive: ([id], owner) => ports.resources.archive(id, owner),
    archiveEntry: ([id, name], owner) => ports.resources.archiveEntry(id, name, owner),
    sqlite: ([id, request], owner) => ports.resources.sqlite(id, request, owner),
    imageRendition: ([id, request], owner) => ports.resources.rendition(id, request, owner),
    videoRendition: ([id, requestID], owner) =>
      ports.resources.videoRendition(id, requestID, owner),
    officeLayout: ([id, request], owner) => ports.resources.officeLayout(id, request, owner),
    inspectPostscript: ([id, requestID], owner) =>
      ports.resources.inspectPostscript(id, requestID, owner),
    zotero: ([request], owner) => {
      if (!ports.isAgent || ports.isAgent(owner))
        throw new Error('Only a person can read a Zotero library.');
      return zotero.run(owner, request);
    },
    lookupMetadata: ([value, requestID], owner) => {
      if (!ports.isAgent || ports.isAgent(owner))
        throw new Error('Only a person can request publication metadata.');
      return metadata.lookup(owner, requestID, value);
    },
    cancelMetadata: async ([requestID], owner) => metadata.cancel(owner, requestID),
    postscriptStatus: () => ports.resources.postscriptStatus(),
    renderPostscript: ([id, requestID], owner) => {
      if (!ports.isAgent || ports.isAgent(owner))
        throw new Error('PostScript rendering is available only to the person, never to agents.');
      return ports.resources.renderPostscript(id, requestID, owner);
    },
    officeWarm: async () => ports.warmOffice(),
    printPDF: async ([id, password], owner) => {
      if (process.platform !== 'darwin') throw new Error('Printing PDFs requires macOS.');
      const file = await ports.resources.printableFile(id, owner);
      macFiles().printPDF(file, password);
    },
    thumbnail: async ([file, size, requestID], owner) => {
      if (hasRemoteLocationScheme(file)) {
        return remoteRoute(ports.remoteThumbnails, owner, (thumbnails) =>
          thumbnails.get(file, size, owner, requestID),
        );
      }
      await ports.fileAccess.require([file]);
      const thumbnail = await ports.thumbnails.get(file, size);
      await ports.fileAccess.require([file]);
      return thumbnail;
    },
    document: async ([id, request], owner) => {
      const document = await readDocument(id, request, owner);
      // what was read from a copy names the server file, never the copy
      const source = ports.resources.copiedFrom(id, owner);
      return source === undefined ? document : { ...document, path: source };
    },
    cancelDocument: async ([id, requestID], owner) =>
      ports.resources.cancelDocument(id, requestID, owner),
    resourceFormat: ([id, extension], owner) => ports.resources.confirmFormat(id, extension, owner),
    officeImage: async ([id, part, requestID], owner) => {
      let child: Resource | undefined;
      try {
        return await ports.resources.documentRead(
          id,
          requestID,
          async (file, signal, format) => {
            if (!format || !(readsOfficeContent(format) && officeFamily(format) === 'word'))
              throw new Error('Embedded document images require a supported Word document.');
            const document = await ports.files.extract(file, signal, true, undefined, format);
            if (!officeImageParts(document.office).includes(part))
              throw new Error('This image is not a supported embedded document relationship.');
            const resource = await ports.resources.archiveEntry(id, part, owner);
            child = resource;
            signal.throwIfAborted();
            if (
              !['png', 'jpg', 'jpeg'].includes(resource.entry.extension) ||
              !resource.dimensions ||
              resource.entry.size > 8 * 1024 * 1024 ||
              resource.dimensions.width * resource.dimensions.height > 64000000
            )
              throw new Error('The embedded image exceeds the supported PNG/JPEG preview bounds.');
            return resource;
          },
          owner,
        );
      } catch (error) {
        if (child) ports.resources.release(child.id, owner);
        throw error;
      }
    },
  };
}

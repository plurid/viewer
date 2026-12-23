import path from 'node:path';
import type { OperationRequest } from '@/domain/contracts';
import { isOfficeFormat } from '@/domain/previews/documents/layout';
import { archiveExtension } from '@/domain/operations/archives';
import { addableArchive } from '@/domain/operations/extract';
import { diskImageExtension } from '@/domain/operations/disk-images';
import { combinedTransform, validateTransform } from '@/domain/operations/transforms';
import { hasRemoteLocationScheme, parseRemoteLocation } from '@/domain/remote/location';
import type { RemoteOperationRequest, RemoteTransferRequest } from '@/domain/remote/contracts';
import { transferRequestProblems, transferSide } from '@/domain/remote/transfer';
import { absolute, validName } from '@/desktop/files/filesystem';
import { assertLocalPath } from '@/desktop/files/local-path';
import { agentOperation, type OperationActor } from './actor';
import type { AdministratorCopy } from './administrator-copy';
import { convertibleExtensions } from './image-convert';
import { reviewedSources } from './reviewed-sources';

/** Selected ancestors carry their descendants; membership checks preserve source order. */
export function operationRoots(sources: readonly string[], paths = path): string[] {
  const selected = new Set(sources);
  return [...selected].filter((file) => {
    let parent = paths.dirname(file);
    while (parent !== file) {
      if (selected.has(parent)) return false;
      const next = paths.dirname(parent);
      if (next === parent) break;
      parent = next;
    }
    return true;
  });
}
/** A request of a server folder's window as the job the queue runs for it. */
export function remoteJob(
  request: Exclude<RemoteOperationRequest, RemoteTransferRequest>,
): OperationRequest {
  switch (request.type) {
    case 'rename':
      return { kind: 'rename', sources: [request.location], name: request.name };
    case 'trash':
    case 'duplicate':
      // an item inside a folder that is also chosen goes with that folder
      return {
        kind: request.type,
        sources: operationRoots([...new Set(request.locations)], path.posix),
      };
    case 'create-folder':
      return { kind: 'mkdir', sources: [], destination: request.location, name: request.name };
  }
}

/**
 * The items of a copy or a move between this Mac and a server, or between servers or folders of
 * one. They are on one side, and at least one side is a server; a selected item inside another
 * selected one goes with it.
 */
export function transferSources(request: RemoteTransferRequest): string[] {
  const refuse = (message: string) =>
    Object.assign(new Error(message), { code: 'VIEWER_REMOTE_TRANSFER_REFUSED' });
  const from = new Set(request.sources.map(transferSide));
  if (from.size !== 1) throw refuse(transferRequestProblems.sides);
  const mac = from.has('mac');
  if (mac && transferSide(request.destination) === 'mac')
    throw refuse(transferRequestProblems.local);
  return operationRoots([...new Set(request.sources.map(transferPlace))], mac ? path : path.posix);
}
/** A place of either side, refused when it is not one. */
export function transferPlace(file: string): string {
  if (!hasRemoteLocationScheme(file)) return absolute(file);
  parseRemoteLocation(file);
  return file;
}

export function assertLocalDestinations(request: OperationRequest): void {
  if (request.destination) assertLocalPath(request.destination);
  if (request.reviewedDestination) assertLocalPath(request.reviewedDestination.path);
}

export function assertLocalOperation(request: OperationRequest): void {
  request.sources.forEach(assertLocalPath);
  assertLocalDestinations(request);
  for (const files of [
    request.expectedSources,
    request.expectedContents,
    request.preparedTransforms,
  ])
    files?.forEach((file) => assertLocalPath(file.path));
}

/** Refuses what no ordinary request may carry: a picture's or a text's own record. */
export function refuseReserved(request: OperationRequest): void {
  if (request.imageBytes !== undefined)
    throw new Error('Paste a picture from the clipboard to create an image file.');
  if (
    request.kind === 'rewrite' ||
    request.textSHA256 !== undefined ||
    request.textBytes !== undefined
  )
    throw new Error('Save text from its editor: a save is not an ordinary file operation.');
}

/** What a build and its owner allow a request to ask for. */
interface RequestLimits {
  actor: OperationActor;
  administrator: AdministratorCopy;
  transforms: boolean;
}
/** A request with its paths made absolute, its selected items without what they already hold, and
 * the reviewed versions of each; refused when it is not one its kind can run. */
export function checkedRequest(
  request: OperationRequest,
  { actor, administrator, transforms }: RequestLimits,
) {
  if (request.kind === 'alias' && process.platform !== 'darwin')
    throw new Error('Finder aliases require macOS.');
  const sources = [...new Set(request.sources.map(absolute))];
  // A selected descendant is already carried by its selected parent.
  const roots = operationRoots(sources);
  if (request.destination) request = { ...request, destination: absolute(request.destination) };
  const { normalized, checks } = reviewedSources(request, roots);
  request = normalized;
  if (
    request.reviewedDestination &&
    absolute(request.reviewedDestination.path) !== request.destination
  )
    throw new Error('The reviewed output folder no longer matches this operation.');
  if (request.name !== undefined) validName(request.name);
  if (request.name && ['copy', 'move', 'transfer'].includes(request.kind) && roots.length !== 1)
    throw new Error('A destination name requires a single source.');
  if (
    [
      'copy',
      'move',
      'transfer',
      'mkdir',
      'mkfile',
      'compress',
      'archive-add',
      'extract',
      'disk-image',
      'admin-copy',
    ].includes(request.kind) &&
    !request.destination
  )
    throw new Error('Choose a destination folder.');
  if (request.kind === 'admin-copy') {
    if (actor === 'agent' || agentOperation())
      throw new Error('Only a person can copy as administrator.');
    if (!administrator.available())
      throw new Error('This build of Viewer can’t copy as administrator.');
  }
  if (request.imageFormat !== undefined && request.kind !== 'disk-image')
    throw new Error('Only a disk image has an image format.');
  if (request.kind === 'disk-image') {
    // Nothing an agent proposes makes one: it is the person's own command and dialog.
    if (actor === 'agent' || agentOperation())
      throw new Error('Only a person can make a disk image.');
    if (process.platform !== 'darwin') throw new Error('Disk images are made on macOS.');
    if (roots.length !== 1) throw new Error('Make a disk image from one folder at a time.');
    if (!request.name || !request.name.toLowerCase().endsWith(diskImageExtension))
      throw new Error('Enter a disk image name that ends in .dmg.');
    if (!request.imageFormat) throw new Error('Choose a disk image format.');
  }
  if (!['mkdir', 'mkfile'].includes(request.kind) && !roots.length)
    throw new Error('Select at least one file.');
  if (request.kind === 'rename' && (roots.length !== 1 || !request.name))
    throw new Error('Rename one file at a time.');
  if (request.kind === 'mkdir' && !request.name) throw new Error('Enter a folder name.');
  if (request.kind === 'mkfile' && !request.name) throw new Error('Enter a file name.');
  if (request.archiveFormat !== undefined && request.kind !== 'compress')
    throw new Error('Only a new archive has an archive format.');
  if (request.kind === 'compress') {
    const ending = archiveExtension(request.archiveFormat ?? 'zip');
    if (!request.name || !request.name.toLowerCase().endsWith(ending))
      throw new Error(`Enter an archive name that ends in ${ending}.`);
  }
  if (request.kind === 'archive-add') {
    // the archive as it was goes to the Trash, which only a person decides
    if (actor === 'agent' || agentOperation())
      throw new Error('Only a person can add files to an archive.');
    if (!request.name || !addableArchive(request.name))
      throw new Error('Files can be added to a ZIP or a 7-Zip archive.');
  }
  if (request.passwordTicket !== undefined) {
    if (actor === 'agent' || agentOperation())
      throw new Error('Only a person can give an archive’s password.');
    if (request.kind !== 'compress' && (request.kind !== 'extract' || roots.length !== 1))
      throw new Error('A password is for one archive at a time.');
  }
  if (request.kind === 'convert') {
    if (request.transform) {
      if (!transforms) throw new Error('This build of Viewer can’t convert files.');
      if (request.conversion) throw new Error('Choose one conversion plan.');
      request.transform = validateTransform(request.transform, roots.length);
      if (combinedTransform(request.transform) && (!request.destination || !request.name))
        throw new Error('Choose a destination folder and output name.');
    } else {
      if (!request.conversion) throw new Error('Choose an image quick action.');
      if (request.conversion === 'office-pdf') {
        if (roots.some((file) => !isOfficeFormat(path.extname(file).slice(1).toLowerCase())))
          throw new Error(
            'PDF copies are made from Word, Excel, PowerPoint and OpenDocument files.',
          );
      } else if (
        roots.some((file) => !convertibleExtensions.has(path.extname(file).slice(1).toLowerCase()))
      )
        throw new Error('Quick actions work on JPEG, PNG, TIFF, HEIC, GIF, BMP and WebP images.');
      if (
        request.conversion === 'pdf' &&
        (!request.destination || !request.name?.toLowerCase().endsWith('.pdf'))
      )
        throw new Error('Choose a folder and a PDF name.');
    }
  }
  return { request, roots, checks };
}

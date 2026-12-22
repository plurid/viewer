import { tr } from '@/domain/language/text';
import { z } from 'zod';
import type { FileEntry } from '@/domain/contracts';
import { remoteConnection } from './connections';
import type { RemoteConnection } from './connections';
import type { RemoteAddress } from './address';
import type { RemoteConnectionState } from './status';
import type { SSHHostKey } from './ssh-errors';
import {
  connectionID,
  parseRemoteLocation,
  remoteLocation,
  remoteName,
  remotePath,
} from './location';
import { remoteLimits } from './limits';
import type { ServerTrashListing } from './trash';
import { maxQueryLength } from '@/domain/search/query';
import { operationItems, transferRequests } from './transfer';

export const remoteRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('list') }).strict(),
  z.object({ type: z.literal('save'), connection: remoteConnection }).strict(),
  z.object({ type: z.literal('remove'), id: connectionID }).strict(),
  z.object({ type: z.literal('connect'), id: connectionID }).strict(),
  z.object({ type: z.literal('disconnect'), id: connectionID }).strict(),
  z
    .object({
      type: z.literal('resolve-address'),
      address: z.string().max(remoteLimits.addressCharacters),
    })
    .strict(),
  z
    .object({
      type: z.literal('ssh-config-hosts'),
      id: connectionID,
      consent: z.boolean(),
    })
    .strict(),
]);

export type RemoteRequest = z.infer<typeof remoteRequest>;

/**
 * What a person's window asks of a server's Trash: what it holds, and one item of it put back where
 * its record says it was. Moving an item there is a file operation.
 */
export const remoteTrashRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('list'), connection: connectionID }).strict(),
  z
    .object({
      type: z.literal('restore'),
      connection: connectionID,
      root: remotePath,
      name: remoteName,
    })
    .strict(),
]);

export type RemoteTrashRequest = z.infer<typeof remoteTrashRequest>;

/** The selected items of one server that one job acts on, as many as a copy or a move names. */
const serverItems = operationItems(remoteLocation).superRefine((items, context) => {
  // one that is no place on a server is already refused by name
  if (!items.every((item) => remoteLocation.safeParse(item).success)) return;
  const servers = new Set(items.map((item) => parseRemoteLocation(item).connectionID));
  if (servers.size > 1)
    context.addIssue({ code: 'custom', message: tr('The items are not all on one server.') });
});

/**
 * A file operation on a server, which joins the operations of this Mac as a job. `trash` moves the
 * items to the Trash of the account there: removal on a server has no other request. `duplicate`
 * makes a copy of each file, link or folder beside it, under a name nothing in the folder has.
 * `create-folder` makes an empty folder in the folder at `location`.
 */
export const remoteOperationRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('rename'), location: remoteLocation, name: remoteName }).strict(),
  z.object({ type: z.literal('trash'), locations: serverItems }).strict(),
  z.object({ type: z.literal('duplicate'), locations: serverItems }).strict(),
  z
    .object({ type: z.literal('create-folder'), location: remoteLocation, name: remoteName })
    .strict(),
  ...transferRequests,
]);
export type RemoteOperationRequest = z.infer<typeof remoteOperationRequest>;
/** A copy or a move between this Mac and a server, or between two servers, or between folders. */
export type RemoteTransferRequest = Extract<RemoteOperationRequest, { type: 'copy' | 'move' }>;

/**
 * A search for names under one server folder, from the person's file window: `start` one, or
 * `stop` it. `plane` names the plane that asks, whose next search ends the one before. The query
 * is the file query language of a folder search on this Mac, at most as long, and holds no NUL.
 */
export const remoteSearchRequest = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('start'),
      id: z.uuid(),
      plane: z.string().min(1).max(200),
      root: remoteLocation,
      query: z
        .string()
        .max(maxQueryLength)
        .refine((text) => !text.includes('\0') && text.trim().length > 0, {
          message: tr('Type what to search for.'),
        }),
      showHidden: z.boolean(),
    })
    .strict(),
  z.object({ type: z.literal('stop'), id: z.uuid() }).strict(),
]);
export type RemoteSearchRequest = z.infer<typeof remoteSearchRequest>;
export type RemoteSearchStart = Extract<RemoteSearchRequest, { type: 'start' }>;

/** What a server says of one item, asked for by Get Info. */
export const remoteInformationRequest = z.object({ location: remoteLocation }).strict();
export type RemoteInformationRequest = z.infer<typeof remoteInformationRequest>;
export interface RemoteInformation {
  /** The item itself, a link included. */
  entry: FileEntry;
  /** Its permission bits, without its type. */
  permissions?: number;
  /** The numbers of the account and the group it belongs to: SFTP gives no names. */
  owner?: number;
  group?: number;
  /** Where a link points, as the server writes it. */
  target?: string;
}

export interface RemoteTrashReply {
  listing: ServerTrashListing;
}

export interface RemoteConnectionSnapshot {
  connection: RemoteConnection;
  state: RemoteConnectionState;
  /** Automatic reconnect attempts since the last successful sign-in. */
  attempt: number;
  /** When the current state began, for "Offline since 10:42". */
  since: number;
  /** The SFTP starting folder, once ready. */
  home?: string;
  /** The key the server offered when its identity changed. */
  hostKey?: SSHHostKey;
}

export interface RemoteReply {
  connections: RemoteConnectionSnapshot[];
  address?: RemoteAddress;
  hosts?: string[];
}

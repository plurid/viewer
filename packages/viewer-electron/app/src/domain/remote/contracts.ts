import { z } from 'zod';
import { remoteConnection } from './connections';
import type { RemoteConnection } from './connections';
import type { RemoteAddress } from './address';
import type { RemoteConnectionState } from './status';
import type { SSHHostKey } from './ssh-errors';
import { connectionID, remoteLocation, remoteName, remotePath } from './location';
import { remoteLimits } from './limits';
import type { ServerTrashListing } from './trash';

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

/**
 * A file operation on a server, which joins the operations of this Mac as a job. `trash` moves the
 * item to the Trash of the account there: removal on a server has no other request. `duplicate`
 * makes a copy of a file or a link beside it, under a name nothing in the folder has.
 */
export const remoteOperationRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('rename'), location: remoteLocation, name: remoteName }).strict(),
  z.object({ type: z.literal('trash'), location: remoteLocation }).strict(),
  z.object({ type: z.literal('duplicate'), location: remoteLocation }).strict(),
]);
export type RemoteOperationRequest = z.infer<typeof remoteOperationRequest>;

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

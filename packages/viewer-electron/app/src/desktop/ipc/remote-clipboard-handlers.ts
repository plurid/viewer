import type { ApiHandlers } from './schemas';
import type { RemoteCaller } from '@/desktop/remote/connections';
import type { ServerClipboard } from '@/desktop/remote/server-clipboard';
import type { ServerDrags } from '@/desktop/remote/server-drags';
import type { Operations } from '@/desktop/operations/operations';
import type { Pasteboard } from '@/desktop/native/pasteboard';
import type { RemoteClipboardReply } from '@/domain/remote/clipboard';
import { serverClipboardProblems } from '@/domain/remote/clipboard';
import { remoteLimits } from '@/domain/remote/limits';
import { transferProblems } from '@/domain/remote/transfer';
import { hasRemoteLocationScheme, remoteContains, remoteParent } from '@/domain/remote/location';
import { agentOperation } from '@/desktop/operations/actor';
import { remoteRoute } from './remote-handlers';

const refused = (message: string) =>
  Object.assign(new Error(message), { code: 'VIEWER_REMOTE_TRANSFER_REFUSED' });

/** An agent's request, though it comes from a file window of the person's, never gets this far. */
function personOnly(): void {
  if (agentOperation())
    throw Object.assign(new Error('Only you can copy, paste or drag items on a server.'), {
      code: 'VIEWER_REMOTE_AGENT_REFUSED',
    });
}

/**
 * Copy, paste and drag of server items, for the person's file windows only, as `remoteOperate`
 * is: what is copied or dragged is held in the main process, and a paste or a drop starts one job
 * of File Operations through `startRemote`. Each service is absent in a build without server
 * connections.
 */
export function createRemoteClipboardHandlers(ports: {
  clipboard?: Pick<ServerClipboard, 'copy' | 'current' | 'forget'>;
  drags?: Pick<ServerDrags, 'start' | 'end' | 'take'>;
  operations?: Pick<Operations, 'startRemote'>;
  /** What this Mac's pasteboard holds, its files checked for access as a paste reads them. */
  pasteboard: Pick<Pasteboard, 'read'>;
  caller(owner: number): RemoteCaller | undefined;
}): Pick<ApiHandlers, 'remoteClipboard' | 'remoteDrag'> {
  const { clipboard, drags, operations } = ports;
  const copied = clipboard && operations ? { clipboard, operations } : undefined;
  const dragged = drags && operations ? { drags, operations } : undefined;
  return {
    remoteClipboard: ([request], owner) =>
      remoteRoute(
        { service: copied, caller: ports.caller },
        owner,
        async ({ clipboard: held, operations }): Promise<RemoteClipboardReply> => {
          personOnly();
          if (request.type === 'copy') {
            await held.copy(request.sources);
            return {};
          }
          const sources = await held.current();
          if (request.type === 'read') return sources ? { sources } : {};
          const { destination, move } = request;
          if (sources) {
            const job = await operations.startRemote({
              type: move ? 'move' : 'copy',
              sources,
              destination,
            });
            // moved items are no longer where the copy found them
            if (move) held.forget();
            return { job };
          }
          // a folder of this Mac pastes this Mac's own clipboard, as it always has
          if (!hasRemoteLocationScheme(destination)) return {};
          const content = await ports.pasteboard.read();
          if (!content || (!content.paths.length && !content.image))
            throw refused(serverClipboardProblems.nothing);
          if (!content.paths.length) throw refused(serverClipboardProblems.picture);
          if (content.paths.length > remoteLimits.transferSources)
            throw refused(serverClipboardProblems.many);
          const job = await operations.startRemote({
            type: move || content.cut ? 'move' : 'copy',
            sources: content.paths,
            destination,
          });
          return { job };
        },
      ),
    remoteDrag: ([request], owner) =>
      remoteRoute(
        { service: dragged, caller: ports.caller },
        owner,
        async ({ drags: held, operations }) => {
          personOnly();
          if (request.type === 'start') {
            held.start(request.token, request.sources);
            return {};
          }
          if (request.type === 'end') {
            held.end(request.token);
            return {};
          }
          const { destination, move } = request;
          const sources = held.take(request.token);
          if (sources.some((source) => remoteContains(source, destination)))
            throw refused(transferProblems.into);
          // dropped back into the folder it is in: nothing to move, as on this Mac
          if (move && sources.every((source) => remoteParent(source) === destination)) return {};
          const job = await operations.startRemote({
            type: move ? 'move' : 'copy',
            sources,
            destination,
          });
          return { job };
        },
      ),
  };
}

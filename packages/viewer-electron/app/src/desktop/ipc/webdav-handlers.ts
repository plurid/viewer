import type { ApiHandlers } from './schemas';
import type { RemoteCaller } from '@/desktop/remote/connections';
import type { WebDAVMounts } from '@/desktop/remote/webdav';
import { remoteRoute } from './remote-handlers';

/**
 * A WebDAV mount starts and is canceled here: from the person's file window, as Connect to Server
 * asks. An agent, a window an agent drives and Settings are refused before the helper starts.
 * `mounts` is absent in a build without server connections, the Mac App Store one included.
 */
export function createRemoteMountHandlers(ports: {
  mounts?: Pick<WebDAVMounts, 'mount' | 'cancel'>;
  caller(owner: number): RemoteCaller | undefined;
}): Pick<ApiHandlers, 'remoteMount'> {
  return {
    remoteMount: ([request], owner) =>
      remoteRoute({ service: ports.mounts, caller: ports.caller }, owner, (mounts) => {
        if (request.type === 'cancel') {
          mounts.cancel(owner);
          return undefined;
        }
        return mounts.mount(owner, request.address);
      }),
  };
}

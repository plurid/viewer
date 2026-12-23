import type { Cameras } from '@/desktop/cameras/cameras';
import type { ApiHandlers } from './schemas';

/** Phones and cameras answer the person's own window, never an agent or a window one drives. */
export function createCameraHandlers(ports: {
  cameras?: Pick<Cameras, 'request'>;
  isAgent(owner: number): boolean;
}): Pick<ApiHandlers, 'camera'> {
  return {
    camera: async ([request], owner) => {
      if (ports.isAgent(owner)) throw new Error('Only a person can import from a phone or camera.');
      if (!ports.cameras)
        throw new Error('This build of Viewer can’t import from phones and cameras.');
      return ports.cameras.request(owner, request);
    },
  };
}

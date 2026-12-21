export interface Volume {
  path: string;
  name: string;
  total: number;
  available: number;
  removable: boolean;
  ejectable: boolean;
  readOnly: boolean;
}

/** A mount as the kernel lists it: where it is, and whether its file system is on this Mac. */
export interface VolumeMount {
  path: string;
  local: boolean;
}

/**
 * The volumes, with those on a server marked ejectable. macOS calls a volume ejectable only when a
 * drive holds it, yet a server's volume, such as a WebDAV folder Connect to Server mounted, is
 * unmounted the same way. Without the kernel's list of mounts, the volumes are as macOS says.
 */
export function unmountableVolumes<T extends Pick<Volume, 'path' | 'ejectable'>>(
  volumes: readonly T[],
  mounts: readonly VolumeMount[] | undefined,
): T[] {
  const network = new Set((mounts ?? []).filter((mount) => !mount.local).map(({ path }) => path));
  return volumes.map((volume) =>
    !volume.ejectable && volume.path !== '/' && network.has(volume.path)
      ? { ...volume, ejectable: true }
      : volume,
  );
}

/** A network share address the system may mount; anything else is refused. */
export function serverAddress(input: string): string {
  let address: URL;
  try {
    address = new URL(input.trim());
  } catch {
    throw new Error('Enter a server address such as smb://server/share.');
  }
  if (!['smb:', 'afp:', 'nfs:', 'ftp:', 'cifs:'].includes(address.protocol) || !address.host)
    throw new Error('Use an smb, afp, nfs, ftp or cifs server address.');
  return address.href;
}

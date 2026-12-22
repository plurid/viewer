/** What of the process decides whether this copy of Viewer has servers. */
export interface RemoteHost {
  platform: string;
  /** The Mac App Store build: its sandbox can neither run `/usr/bin/ssh` nor read `~/.ssh`. */
  mas?: boolean;
}

/** Servers are in the direct macOS build. Callers supply the host, so the domain reads no global. */
export const remoteFeatureEnabled = ({ platform, mas }: RemoteHost): boolean =>
  platform === 'darwin' && !mas;

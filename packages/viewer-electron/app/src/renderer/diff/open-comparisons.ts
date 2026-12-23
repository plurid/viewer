/** The comparisons the window shows, for the command that refreshes the one in use. */
const refreshes = new Map<string, () => void>();

/** Offers a plane's refresh while the plane shows its comparison. */
export function registerComparison(paneID: string, refresh: () => void): () => void {
  refreshes.set(paneID, refresh);
  return () => {
    if (refreshes.get(paneID) === refresh) refreshes.delete(paneID);
  };
}

export const comparisonRefresh = (paneID: string | undefined): (() => void) | undefined =>
  paneID === undefined ? undefined : refreshes.get(paneID);

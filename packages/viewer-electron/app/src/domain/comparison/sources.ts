/** What a comparison reads, and whether it is still what the comparison shows. */
export const comparisonSides = ['left', 'right'] as const;
export type ComparisonSide = (typeof comparisonSides)[number];

export enum SourceCondition {
  /** The comparison shows this source as it is on disk. */
  Current = 'current',
  /** It changed after the comparison read it. */
  Changed = 'changed',
  /** Nothing is at its path: it moved, it was deleted, or its disk is not connected. */
  Missing = 'missing',
  /** Viewer can no longer follow it: access was turned off, its disk is being ejected, or the
   * system ended the watch. A later change would go unnoticed. */
  Unfollowed = 'unfollowed',
}

/** The two locations of a folder comparison, as the desktop's watch last saw them. */
export interface ComparisonSourcesReport {
  /** The ID the window gave the watch. */
  id: string;
  sides: Record<ComparisonSide, SourceCondition>;
}

import type { CslName } from '@citestyle/types';

/** A reading view only. Source remains the authority for spelling and fields outside this set. */
export interface Reference {
  key?: string;
  citationKey?: string;
  editorOnly?: boolean;
  contributors?: CslName[];
  dateParts?: number[];
  type: string;
  title: string;
  authors: string;
  date: string;
  publication?: string;
  publisher?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  doi?: string;
  url?: string;
  keywords?: string;
  abstract?: string;
  isbn?: string;
  pmid?: string;
  arxiv?: string;
  file?: string;
  crossref?: string;
  related?: string;
  xdata?: string;
  offset?: number;
  issues: string[];
}

export type Records = Generator<Reference | undefined>;
export const referenceLimit = 25000;

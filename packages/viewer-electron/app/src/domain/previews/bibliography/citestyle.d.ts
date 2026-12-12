// The package's typesVersions map is skipped by TypeScript's exports resolution.
declare module '@citestyle/styles/*' {
  import type { CompiledStyle } from '@citestyle/types';
  export const meta: CompiledStyle['meta'];
  export const bibliography: CompiledStyle['bibliography'];
  export const bibliographySort: CompiledStyle['bibliographySort'];
  export const citation: CompiledStyle['citation'];
}

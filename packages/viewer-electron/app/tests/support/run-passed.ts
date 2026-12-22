import type { Vitest } from 'vitest/node';

/** Every file ran to its end and nothing failed: an interrupted run did not pass. */
export function runPassed({ state }: Pick<Vitest, 'state'>): boolean {
  return (
    !state.getUnhandledErrors().length &&
    state.getTestModules().every((file) => ['passed', 'skipped'].includes(file.state()))
  );
}

import type { TerminalStart } from '@/domain/automation/actions';
import { declaredCommandName } from './declared-commands';

/**
 * Which declared command a terminal plane started: the declaring file, relative to the owning
 * root, and the entry's name. Never the command's text, which is read from the file each time.
 */
export interface DeclaredStartReference {
  source: string;
  name: string;
}

export interface DeclaredStart {
  request: TerminalStart;
  reference: DeclaredStartReference;
}

/** What a stopped terminal offers to run, read from the declaring file now. */
export type DeclaredStartPresentation =
  | {
      kind: 'available';
      /** The line that would be typed, such as `pnpm run dev`. */
      line: string;
      /** The file as its row names it: `package.json`, or `../package.json` for a parent's. */
      file: string;
      /** This line, folder and terminal profile ran here with approval before: no dialog now. */
      approved: boolean;
    }
  | { kind: 'unavailable' };

export type DeclaredStartOutcome =
  { kind: 'started' | 'running' | 'declined' } | { kind: 'failed'; message: string };

/** A reference as a plane may keep it: a relative file path and a declared name, nothing else. */
export function validDeclaredStartReference(value: unknown): value is DeclaredStartReference {
  if (!value || typeof value !== 'object') return false;
  const { source, name, ...rest } = value as Record<string, unknown>;
  return (
    !Object.keys(rest).length &&
    typeof source === 'string' &&
    source.length > 0 &&
    source.length <= 4096 &&
    !source.startsWith('/') &&
    !source.split('/').includes('..') &&
    typeof name === 'string' &&
    declaredCommandName(name)
  );
}

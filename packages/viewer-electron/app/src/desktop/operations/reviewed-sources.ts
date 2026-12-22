import path from 'node:path';
import type { OperationRequest } from '@/domain/contracts';
import { absolute } from '@/desktop/files/filesystem';

type Versions = NonNullable<OperationRequest['expectedSources']>;
type Contents = NonNullable<OperationRequest['expectedContents']>;

interface Review {
  versions: Versions;
  contents: Contents;
}

/** A selected folder carries the checks for all its selected descendants, in review order. */
export function reviewedSources(request: OperationRequest, roots: readonly string[]) {
  const selected = new Set(roots);
  const checks = new Map<string, Review>();
  function owner(file: string) {
    let current = file;
    while (!selected.has(current)) {
      const parent = path.dirname(current);
      if (parent === current)
        throw new Error('The reviewed items no longer match this operation. Prepare a new plan.');
      current = parent;
    }
    return current;
  }
  function review(file: string) {
    const root = owner(file);
    let value = checks.get(root);
    if (!value) {
      value = { versions: [], contents: [] };
      checks.set(root, value);
    }
    return value;
  }

  const normalized = { ...request };
  if (request.expectedSources)
    normalized.expectedSources = request.expectedSources.map((item) => {
      const entry = { ...item, path: absolute(item.path) };
      review(entry.path).versions.push(entry);
      return entry;
    });
  if (request.expectedContents)
    normalized.expectedContents = request.expectedContents.map((item) => {
      const entry = { ...item, path: absolute(item.path) };
      review(entry.path).contents.push(entry);
      return entry;
    });
  if (request.preparedTransforms) {
    if (request.kind !== 'convert' || !request.transform)
      throw new Error('Prepared candidates require a conversion plan.');
    normalized.preparedTransforms = request.preparedTransforms.map((item) => {
      const file = absolute(item.path);
      owner(file);
      return { ...item, path: file };
    });
  }
  return { normalized, checks };
}

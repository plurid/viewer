import { useEffect, useState } from 'react';
import { sameSourceVersion, sourceVersion } from '../../domain/files/inspection';
import { previewTextLimit } from '../../domain/files/read-limits';
import type { FileEntry } from '../../domain/contracts';
import type { Library } from '../../domain/previews/bibliography/catalog';
import { bibliographyFile, bibliographyBytes } from '../../domain/previews/bibliography/formats';
import {
  manuscriptFormats,
  readManuscript,
  type Manuscript,
} from '../../domain/previews/bibliography/manuscript';
import { readBibliography } from '../../domain/previews/bibliography/read';
import { plural } from '../../domain/plural';
import type { PreviewContext } from './contracts';
import { parseLarge } from './useBibliography';
import { PreviewWorker } from './worker-client';

type Scope = 'libraries' | 'manuscripts';
interface Nearby {
  libraries: Library[];
  manuscripts: { file: FileEntry; result: Manuscript }[];
  warnings: string[];
}
const empty = (): Nearby => ({ libraries: [], manuscripts: [], warnings: [] });

export async function parseManuscript(text: string, extension: string, signal: AbortSignal) {
  if (text.length <= 65536) return readManuscript(text, extension);
  const worker = new PreviewWorker(
    () => new Worker(new URL('./bibliography.worker.ts', import.meta.url), { type: 'module' }),
    'Citation check',
  );
  try {
    return await worker.request<Manuscript>({ text, extension, manuscript: true }, signal);
  } finally {
    worker.close();
  }
}

export async function scanNearby(
  services: PreviewContext['services'],
  source: FileEntry,
  scope: Scope,
  signal: AbortSignal,
) {
  const found = empty();
  if (!services.list || !services.resource || source.kind !== 'file') return found;
  signal.throwIfAborted();
  const folder = source.parent;
  const listing = await services.list(folder);
  if (listing.path !== folder) throw new Error('The folder changed.');
  const libraries = scope === 'libraries';
  const limit = libraries ? bibliographyBytes : previewTextLimit;
  const candidates = listing.entries
    .filter(
      (file) =>
        file.parent === folder &&
        file.path !== source.path &&
        file.kind === 'file' &&
        !file.directory &&
        !file.error &&
        !file.hidden &&
        (libraries
          ? bibliographyFile(file)
          : manuscriptFormats.includes(file.extension.toLowerCase())),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  let remaining = libraries ? 32_000_000 : 8_000_000;
  let recordsLeft = libraries ? 25000 : 10000;
  let skipped = 0;
  for (const [index, file] of candidates.entries()) {
    signal.throwIfAborted();
    if (index >= 12 || recordsLeft === 0) {
      skipped += candidates.length - index;
      break;
    }
    if (file.size > limit || file.size > remaining) {
      skipped++;
      continue;
    }
    const current = (entry: FileEntry) =>
      entry.path === file.path &&
      entry.parent === folder &&
      entry.kind === 'file' &&
      !entry.hidden &&
      sameSourceVersion(sourceVersion(file), sourceVersion(entry));
    try {
      const grant = await services.resource(file.path);
      try {
        signal.throwIfAborted();
        if (grant.derivation || !current(grant.entry)) {
          skipped++;
          continue;
        }
        remaining -= file.size;
        const data = await services.read(grant.id, limit);
        signal.throwIfAborted();
        if (data.truncated || data.binary) {
          skipped++;
          continue;
        }
        const extension = file.extension.toLowerCase();
        const result = libraries
          ? data.text.length > 65536
            ? await parseLarge(data.text, extension, signal)
            : readBibliography(data.text, extension)
          : await parseManuscript(data.text, extension, signal);
        signal.throwIfAborted();
        if (services.stat && !current(await services.stat(file.path))) {
          skipped++;
          continue;
        }
        if (result.notice) found.warnings.push(file.name + ' · ' + result.notice);
        const size = 'entries' in result ? result.entries.length : result.citations.length;
        if (size > recordsLeft) found.warnings.push(file.name + ' was only partly checked.');
        if ('entries' in result) {
          if (size) found.libraries.push({ file, entries: result.entries.slice(0, recordsLeft) });
        } else
          found.manuscripts.push({
            file,
            result: { ...result, citations: result.citations.slice(0, recordsLeft) },
          });
        recordsLeft = Math.max(0, recordsLeft - size);
      } finally {
        await services.release(grant.id);
      }
    } catch {
      signal.throwIfAborted();
      skipped++;
    }
  }
  signal.throwIfAborted();
  if (skipped)
    found.warnings.push(
      'Skipped ' + plural(skipped, 'file') + ' because of read limits, changes or access.',
    );
  return found;
}

export function useNearby(context: PreviewContext, scope: Scope, enabled: boolean) {
  const { resource, services, signal } = context;
  const [revision, setRevision] = useState(0);
  const [scan, setScan] = useState<{
    revision: number;
    resource: typeof resource;
    result: Nearby;
  }>();
  useEffect(() => {
    setScan(undefined);
    if (!enabled || signal.aborted || resource.derivation) return;
    const controller = new AbortController();
    const active = AbortSignal.any([controller.signal, signal]);
    const show = (result: Nearby) => setScan({ resource, revision, result });
    const warn = (message: string) => show({ ...empty(), warnings: [message] });
    const off = services.observeFolder?.(resource.entry.parent, () => {
      controller.abort();
      warn('The folder changed. Refresh to check it again.');
    });
    void scanNearby(services, resource.entry, scope, active)
      .then((result) => {
        if (!active.aborted) show(result);
      })
      .catch(() => {
        if (!active.aborted) warn('Could not read this folder.');
      });
    return () => {
      off?.();
      controller.abort();
    };
  }, [enabled, resource, scope, services, signal, revision]);
  return {
    result:
      enabled && scan?.resource === resource && scan.revision === revision
        ? scan.result
        : undefined,
    refresh: () => setRevision((value) => value + 1),
  };
}

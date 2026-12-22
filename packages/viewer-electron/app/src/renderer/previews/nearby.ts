import { tr, currentLanguage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import { sameSourceVersion, sourceVersion } from '@/domain/files/inspection';
import { previewTextLimit } from '@/domain/files/read-limits';
import type { FileEntry } from '@/domain/contracts';
import type { Library } from '@/domain/previews/bibliography/catalog';
import { bibliographyBytes } from '@/domain/previews/bibliography/formats';
import { readManuscript, type Manuscript } from '@/domain/previews/bibliography/manuscript';
import {
  researchFiles,
  localFolder,
  type ResearchFolders,
  type ResearchContext,
} from './research-files';
import { readBibliography } from '@/domain/previews/bibliography/read';
import { plural } from '@/domain/plural';
import { parseLarge } from './useBibliography';
import { PreviewWorker } from './worker-client';

type Scope = 'libraries' | 'manuscripts' | 'research';
export interface Nearby {
  libraries: Library[];
  manuscripts: { file: FileEntry; result: Manuscript }[];
  pdfs: FileEntry[];
  folderCount: number;
  warnings: string[];
}
const empty = (): Nearby => ({
  libraries: [],
  manuscripts: [],
  pdfs: [],
  folderCount: 0,
  warnings: [],
});

export async function parseManuscript(text: string, extension: string, signal: AbortSignal) {
  if (text.length <= 65536) return readManuscript(text, extension);
  const worker = new PreviewWorker(
    () =>
      new Worker(new URL('./bibliography.worker.ts', import.meta.url), {
        type: 'module',
        name: currentLanguage(),
      }),
    tr('Citation check'),
  );
  try {
    return await worker.request<Manuscript>({ text, extension, manuscript: true }, signal);
  } finally {
    worker.close();
  }
}

export async function scanNearby(
  services: ResearchContext['services'],
  source: FileEntry | string,
  scope: Scope,
  signal: AbortSignal,
  folders = localFolder,
  observe?: (folder: string) => void,
) {
  const found = empty();
  if (
    !services.list ||
    !services.resource ||
    (typeof source !== 'string' && source.kind !== 'file')
  )
    return found;
  const files = await researchFiles(services, source, folders, signal, observe);
  found.warnings = files.warnings;
  found.pdfs = files.pdfs;
  found.folderCount = files.count;
  const limit = folders.recursive || folders.extra.length ? 48 : 12;
  if (scope !== 'manuscripts')
    await readFiles(services, found, files.libraries, true, limit, signal);
  if (scope !== 'libraries')
    await readFiles(services, found, files.manuscripts, false, limit, signal);
  return found;
}

async function readFiles(
  services: ResearchContext['services'],
  found: Nearby,
  candidates: FileEntry[],
  libraries: boolean,
  maxFiles: number,
  signal: AbortSignal,
) {
  const limit = libraries ? bibliographyBytes : previewTextLimit;
  let remaining = libraries ? 32_000_000 : 8_000_000;
  let recordsLeft = libraries ? 25000 : 10000;
  let skipped = 0;
  for (const [index, file] of candidates.entries()) {
    signal.throwIfAborted();
    if (index >= maxFiles || recordsLeft === 0) {
      skipped += candidates.length - index;
      break;
    }
    if (file.size > limit || file.size > remaining) {
      skipped++;
      continue;
    }
    const current = (entry: FileEntry) =>
      entry.path === file.path &&
      entry.parent === file.parent &&
      entry.kind === 'file' &&
      !entry.hidden &&
      sameSourceVersion(sourceVersion(file), sourceVersion(entry));
    try {
      const grant = await services.resource!(file.path);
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
      tr('Skipped ') + plural(skipped, 'file') + ' because of read limits, changes or access.',
    );
}
export function useNearby(
  context: ResearchContext,
  scope: Scope,
  enabled: boolean,
  folders: ResearchFolders = localFolder,
) {
  const { resource, services, signal } = context;
  const source = resource ? resource.entry : context.root;
  const [revision, setRevision] = useState(0);
  const [scan, setScan] = useState<{
    revision: number;
    source: typeof source;
    scope: Scope;
    folders: ResearchFolders;
    result: Nearby;
  }>();
  useEffect(() => {
    setScan(undefined);
    if (!enabled || signal.aborted || resource?.derivation) return;
    const controller = new AbortController();
    const active = AbortSignal.any([controller.signal, signal]);
    const show = (result: Nearby) => setScan({ source, revision, result, scope, folders });
    const warn = (message: string) => show({ ...empty(), warnings: [message] });
    const watched = new Set<string>();
    const off = services.observeFolders?.(watched, () => {
      if (active.aborted) return;
      controller.abort();
      warn(tr('A folder changed. Refresh to check it again.'));
    });
    void scanNearby(services, source, scope, active, folders, (path) => watched.add(path))
      .then((result) => {
        if (!active.aborted) show(result);
      })
      .catch(() => {
        if (!active.aborted) warn(tr('Could not read this folder.'));
      });
    return () => {
      off?.();
      controller.abort();
    };
  }, [enabled, resource, source, scope, services, signal, revision, folders]);
  return {
    result:
      enabled &&
      scan?.source === source &&
      scan.revision === revision &&
      scan.scope === scope &&
      scan.folders === folders
        ? scan.result
        : undefined,
    refresh: () => setRevision((value) => value + 1),
  };
}

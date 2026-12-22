import { tr } from '@/domain/language/text';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type { FileEntry } from '@/domain/contracts';
import type { PreviewBytes } from '@/domain/previews/data/bytes';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { sourceBytes } from './source';
import { Loading } from '@/renderer/ui/primitives';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import { previewProblem } from '@/renderer/previews/preview-problem';

/** A reader receives the current file through a range-only interface. Closing the preview cancels its reads. */
export function BinaryDocument<T>({
  context,
  load,
  label,
  children,
}: {
  context: PreviewContext;
  load(source: PreviewBytes, entry: FileEntry, signal: AbortSignal, url: string): Promise<T>;
  label: string;
  children(document: T, source: PreviewBytes): ReactNode;
}) {
  const { resource, signal } = context;
  const [result, setResult] = useState<
    { id: string } & ({ error: string } | { data: T; source: PreviewBytes })
  >();
  useEffect(() => {
    const owned = new AbortController();
    const active = AbortSignal.any([signal, owned.signal]);
    const source = sourceBytes(resource.url, resource.entry.size, active);
    void load(source, resource.entry, active, resource.url).then(
      (data) => {
        if (!active.aborted) setResult({ id: resource.id, data, source });
      },
      (reason) => {
        if (!active.aborted)
          setResult({
            id: resource.id,
            error: previewProblem(
              reason,
              tr('The file may be incomplete, unsupported or larger than the preview limit.'),
            ),
          });
      },
    );
    return () => owned.abort();
  }, [resource.id, resource.url, resource.entry, signal, load]);
  if (!result || result.id !== resource.id)
    return <Loading label={tr('Reading {label}…', { label })} />;
  if ('error' in result)
    return (
      <PreviewFailure
        context={context}
        title={tr('Can’t read {label}', { label })}
        detail={result.error}
      />
    );
  return children(result.data, result.source);
}

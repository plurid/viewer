import { tr, currentLanguage } from '@/domain/language/text';
import { useEffect, useMemo, useState } from 'react';
import type { FileEntry, ResourceRead } from '@/domain/contracts';
import { bibliographyFile } from '@/domain/previews/bibliography/formats';
import { looksLikeCSL } from '@/domain/previews/bibliography/csl';
import { readBibliography } from '@/domain/previews/bibliography/read';
import type { Bibliography } from '@/domain/previews/bibliography/read';
import { PreviewWorker } from './worker-client';
import { reportPreviewProblem } from './preview-problem';

export async function parseLarge(text: string, extension: string, signal: AbortSignal) {
  const worker = new PreviewWorker(
    () =>
      new Worker(new URL('./bibliography.worker.ts', import.meta.url), {
        type: 'module',
        name: currentLanguage(),
      }),
    tr('Bibliography preview'),
  );
  try {
    return await worker.request<Bibliography>({ text, extension }, signal);
  } finally {
    worker.close();
  }
}

export function useBibliography(
  entry: FileEntry,
  data: ResourceRead | null,
  jsonRoot: unknown,
  signal: AbortSignal,
) {
  const extension = entry.extension.toLowerCase();
  const requested = bibliographyFile(entry);
  const input = useMemo(() => {
    if (!data || data.binary || (!requested && !(extension === 'json' && looksLikeCSL(jsonRoot))))
      return;
    if (data.truncated)
      return { result: { entries: [], notice: tr('Bibliographies over 16 MB show as text.') } };
    if (data.text.length <= 65536) return { result: readBibliography(data.text, extension) };
    return { text: data.text };
  }, [data, requested, extension, jsonRoot]);

  const [finished, setFinished] = useState<{ input: typeof input; result: Bibliography }>();
  useEffect(() => {
    if (!input?.text || signal.aborted) return;
    const controller = new AbortController();
    const active = AbortSignal.any([signal, controller.signal]);
    void parseLarge(input.text, extension, active)
      .then((result) => {
        if (!active.aborted) setFinished({ input, result });
      })
      .catch((error) => {
        if (active.aborted) return;
        reportPreviewProblem(error);
        setFinished({
          input,
          result: {
            entries: [],
            notice: tr('Could not read the references. Showing the file as text.'),
          },
        });
      });
    return () => controller.abort();
  }, [input, extension, signal]);
  if (!input) return;
  return input.result ?? (finished?.input === input ? finished.result : null);
}

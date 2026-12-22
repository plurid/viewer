import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useMemo, useState } from 'react';
import { sameSourceVersion, sourceVersion } from '@/domain/files/inspection';
import { paperMatcher, type Paper } from '@/domain/previews/bibliography/papers';
import type { Reference } from '@/domain/previews/bibliography/reference';
import type { FileEntry } from '@/domain/contracts';
import { MenuButton } from '@/renderer/ui/ChoiceMenu';
import { researchBase, type ResearchContext, researchLabel } from './research-files';
import { plural } from '@/domain/plural';

const maximum = 12;
const maxBytes = 32_000_000;
export function LocalPapers({
  context,
  entry,
  indexed,
  library,
}: {
  context: ResearchContext;
  entry: Reference;
  indexed?: FileEntry[];
  library: FileEntry;
}) {
  const { services, signal, resource, openRelated } = context;
  const [nearby, setFiles] = useState<FileEntry[]>([]);
  const files = indexed ?? nearby;
  const [scan, setScan] = useState(false);
  const [facts, setFacts] = useState<Map<string, Paper>>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (
      indexed ||
      !services.list ||
      !openRelated ||
      resource?.entry.kind !== 'file' ||
      resource.derivation
    )
      return;
    let live = true;
    const folder = resource.entry.parent;
    void services
      .list(folder)
      .then((result) => {
        if (!live || signal.aborted || result.path !== folder) return;
        setFiles(
          result.entries.filter(
            (file) =>
              file.parent === folder &&
              file.kind === 'file' &&
              !file.hidden &&
              !file.error &&
              /\.pdf$/i.test(file.name),
          ),
        );
      })
      .catch(() => {
        if (live && !signal.aborted) setError(tr('Could not check nearby PDFs.'));
      });
    return () => {
      live = false;
    };
  }, [services, signal, resource, openRelated, indexed]);

  useEffect(() => {
    const acquire = services.resource;
    if (!scan || !acquire) return;
    const controller = new AbortController();
    const active = AbortSignal.any([controller.signal, signal]);
    void (async () => {
      const { inspectLocalPDF } = await import('./pdf/paper-info');
      const result = new Map<string, Paper>();
      for (const file of files.filter((item) => item.size <= maxBytes).slice(0, maximum)) {
        if (active.aborted) return;
        try {
          const pdf = await acquire(file.path);
          try {
            if (
              pdf.entry.kind === 'file' &&
              !active.aborted &&
              !pdf.derivation &&
              !pdf.entry.hidden &&
              pdf.entry.path === file.path &&
              sameSourceVersion(sourceVersion(file), sourceVersion(pdf.entry)) &&
              pdf.entry.size <= maxBytes
            )
              result.set(
                file.path,
                await inspectLocalPDF(
                  pdf.url,
                  AbortSignal.any([active, AbortSignal.timeout(8000)]),
                ),
              );
          } finally {
            await services.release(pdf.id);
          }
        } catch {
          /* A locked or unreadable paper does not prevent checking its neighbours. */
        }
      }
      if (!active.aborted) setFacts(result);
    })().catch(() => {
      if (!active.aborted) setError(tr('Could not read nearby PDFs.'));
    });
    return () => controller.abort();
  }, [files, scan, services, signal]);
  const base = researchBase(context);
  const matches = useMemo(() => {
    const match = paperMatcher(entry);
    return files.flatMap((file) => {
      const reason = match(file.name, facts?.get(file.path));
      return reason ? [{ value: file.path, label: researchLabel(file, base), detail: reason }] : [];
    });
  }, [entry, files, facts, base]);
  if (error) return <p className="muted">{trMessage(error)}</p>;
  if (!files.length || !openRelated) return null;
  const open = (path: string) => {
    const paper = indexed?.find((file) => file.path === path);
    if (paper) openRelated(path, entry.citationKey, { paper, library });
    else openRelated(path, entry.citationKey);
  };
  const first = matches[0];
  return (
    <div className="reference-paper">
      {first ? (
        matches.length === 1 ? (
          <>
            <button className="primary" onClick={() => open(first.value)}>
              {tr('Open PDF')}
            </button>
            <span>
              {first.label} · {trMessage(first.detail)}
            </span>
          </>
        ) : (
          <MenuButton
            label={tr('Matching PDFs ({count})', { count: matches.length })}
            items={matches}
            onChoose={open}
          />
        )
      ) : facts ? (
        <span>
          {tr('No match · Read {size} of {count}', {
            size: facts.size,
            count: plural(files.length, 'PDF'),
          })}
        </span>
      ) : (
        services.resource && (
          <button
            className="button-secondary"
            disabled={scan}
            onClick={() => setScan(true)}
            title={tr('Read the first page and metadata of up to 12 PDFs in the selected folders')}
          >
            {scan ? tr('Checking PDFs…') : tr('Find PDF by Metadata')}
          </button>
        )
      )}
    </div>
  );
}

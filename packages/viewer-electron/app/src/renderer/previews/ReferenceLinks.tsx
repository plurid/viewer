import { useMemo, useState } from 'react';
import {
  citationTarget,
  connections,
  type ReferenceRow,
} from '../../domain/previews/bibliography/catalog';
import type { PreviewContext } from './contracts';
import { researchLabel, type ResearchFolders } from './research-files';
import { useNearby, type Nearby } from './nearby';
import { plural } from '../../domain/plural';

export function ReferenceLinks({
  context,
  index,
  current,
  follow,
  folders,
  research,
}: {
  research?: Nearby;
  folders: ResearchFolders;
  context: PreviewContext;
  index: ReferenceRow[];
  current: ReferenceRow;
  follow: (row: ReferenceRow) => void;
}) {
  const [enabled, setEnabled] = useState(false);
  const { result: scan, refresh } = useNearby(
    context,
    'manuscripts',
    enabled && !research,
    folders,
  );
  const result = enabled ? (research ?? scan) : undefined;
  const key = current.entry.key;
  const hits = useMemo(
    () =>
      result?.manuscripts.flatMap(({ file, result }) =>
        result.citations.filter((hit) => hit.key === key).map((hit) => ({ file, hit })),
      ) ?? [],
    [result, key],
  );
  const links = useMemo(() => connections(index, current), [index, current]);
  const canFind =
    key &&
    context.openEvidence &&
    context.resource.entry.kind === 'file' &&
    !context.resource.derivation;
  if (!links.length && !canFind) return null;
  return (
    <section className="reference-connections" aria-label="Reference links">
      {links.length > 0 && (
        <>
          <h3>Linked references</h3>
          {links.slice(0, 40).map(({ row, reason }) => (
            <button key={row.i} className="citation-link" onClick={() => follow(row)}>
              <strong>{row.entry.title || row.entry.key}</strong>
              <span>
                {reason} · {row.entry.key} ·{' '}
                {researchLabel(row.file, context.resource.entry.parent)}
              </span>
            </button>
          ))}
          {links.length > 40 && <p>Showing 40 of {links.length} linked references.</p>}
        </>
      )}
      {canFind && (
        <>
          <div className="reference-actions">
            <button
              className="button-secondary"
              aria-pressed={enabled}
              title="Check manuscripts in the selected folders for this key"
              onClick={() => setEnabled(!enabled)}
            >
              {enabled ? 'Hide Citations' : 'Find Citations'}
            </button>
            {enabled && (
              <span role="status">
                {result
                  ? plural(hits.length, 'citation') +
                    ' in ' +
                    plural(result.manuscripts.length, 'manuscript')
                  : 'Checking manuscripts…'}
              </span>
            )}
            {enabled && result && !research && <button onClick={refresh}>Refresh</button>}
          </div>
          {!research && result && !!result.warnings.length && (
            <p className="inline-warning">{result.warnings.join(' ')}</p>
          )}
          {hits.slice(0, 40).map(({ file, hit }) => (
            <button
              className="citation-link"
              key={file.path + '-' + hit.offset}
              onClick={() => context.openEvidence?.(citationTarget(file, hit))}
            >
              <strong>
                {researchLabel(file, context.resource.entry.parent)} · Line {hit.line}
              </strong>
              <span>{hit.excerpt}</span>
            </button>
          ))}
          {hits.length > 40 && <p>Showing the first 40 citations.</p>}
        </>
      )}
    </section>
  );
}

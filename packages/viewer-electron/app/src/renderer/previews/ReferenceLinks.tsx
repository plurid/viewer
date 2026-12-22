import { tr, trMessage } from '@/domain/language/text';
import { useMemo, useState } from 'react';
import {
  citationTarget,
  connections,
  type ReferenceRow,
} from '@/domain/previews/bibliography/catalog';
import {
  researchBase,
  type ResearchContext,
  researchLabel,
  type ResearchFolders,
} from './research-files';
import { useNearby, type Nearby } from './nearby';
import { plural } from '@/domain/plural';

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
  context: ResearchContext;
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
    (!context.resource || (context.resource.entry.kind === 'file' && !context.resource.derivation));
  if (!links.length && !canFind) return null;
  return (
    <section className="reference-connections" aria-label={tr('Reference links')}>
      {links.length > 0 && (
        <>
          <h3>{tr('Linked references')}</h3>
          {links.slice(0, 40).map(({ row, reason }) => (
            <button key={row.i} className="citation-link" onClick={() => follow(row)}>
              <strong>{row.entry.title || row.entry.key}</strong>
              <span>
                {trMessage(reason)} · {row.entry.key} ·{' '}
                {researchLabel(row.file, researchBase(context))}
              </span>
            </button>
          ))}
          {links.length > 40 && (
            <p>{tr('Showing 40 of {count} linked references.', { count: links.length })}</p>
          )}
        </>
      )}
      {canFind && (
        <>
          <div className="reference-actions">
            <button
              className="button-secondary"
              aria-pressed={enabled}
              title={tr('Check manuscripts in the selected folders for this key')}
              onClick={() => setEnabled(!enabled)}
            >
              {enabled ? tr('Hide Citations') : tr('Find Citations')}
            </button>
            {enabled && (
              <span role="status">
                {result
                  ? tr('{count} in {count2}', {
                      count: plural(hits.length, 'citation'),
                      count2: plural(result.manuscripts.length, 'manuscript'),
                    })
                  : tr('Checking manuscripts…')}
              </span>
            )}
            {enabled && result && !research && <button onClick={refresh}>{tr('Refresh')}</button>}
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
                {tr('{researchLabel} · Line {line}', {
                  researchLabel: researchLabel(file, researchBase(context)),
                  line: hit.line,
                })}
              </strong>
              <span>{hit.excerpt}</span>
            </button>
          ))}
          {hits.length > 40 && <p>{tr('Showing the first 40 citations.')}</p>}
        </>
      )}
    </section>
  );
}

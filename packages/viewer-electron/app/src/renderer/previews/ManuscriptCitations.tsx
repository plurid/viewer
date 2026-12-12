import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import {
  checkCitations,
  referenceTarget,
  type RecordLocation,
} from '../../domain/previews/bibliography/catalog';
import type { Manuscript } from '../../domain/previews/bibliography/manuscript';
import { plural } from '../../domain/plural';
import { ChoiceButton } from '../ui/ChoiceMenu';
import { Loading } from '../ui/primitives';
import { ResearchCollections, collectionFolders } from './ResearchCollections';
import { FolderControls } from './ResearchFolders';
import { localFolder, researchLabel } from './research-files';
import { parseManuscript, useNearby } from './nearby';
import type { PreviewContext } from './contracts';

const pageSize = 40;
const filters = ['Cited', 'Missing', 'Ambiguous', 'Uncited'] as const;
type Filter = (typeof filters)[number];

function Matches<T>({ items, render }: { items: T[]; render: (item: T) => ReactNode }) {
  const [limit, setLimit] = useState(pageSize);
  return (
    <>
      {items.slice(0, limit).map(render)}
      {items.length > limit && (
        <button onClick={() => setLimit(limit + pageSize)}>
          Show more ({items.length - limit} left)
        </button>
      )}
    </>
  );
}

export function ManuscriptCitations({
  context,
  text,
  onLine,
}: {
  context: PreviewContext;
  text: string;
  onLine: (line: number) => void;
}) {
  const { resource, signal, openEvidence } = context;
  const [folders, setFolders] = useState(localFolder);
  const { result, refresh } = useNearby(context, 'libraries', true, folders);
  const [manuscript, setManuscript] = useState<Manuscript>();
  const [library, setLibrary] = useState('');
  const [selectedFilter, setFilter] = useState<Filter>('Cited');
  const [page, setPage] = useState(0);
  const [error, setError] = useState(false);
  function changeFolders(next: typeof localFolder) {
    setFolders(next);
    setLibrary('');
    setFilter('Cited');
    setPage(0);
  }
  useEffect(() => {
    const controller = new AbortController();
    const active = AbortSignal.any([signal, controller.signal]);
    void parseManuscript(text, resource.entry.extension, active)
      .then((value) => {
        if (!active.aborted) setManuscript(value);
      })
      .catch(() => {
        if (!active.aborted) setError(true);
      });
    return () => controller.abort();
  }, [resource, signal, text]);

  const review = useMemo(() => {
    if (!manuscript || !result) return;
    const libraries = result.libraries.filter(({ file }) => !library || library === file.path);
    return checkCitations(manuscript, libraries);
  }, [manuscript, result, library]);
  if (error)
    return (
      <p role="alert" className="inline-warning">
        Could not check the citations in this file.
      </p>
    );
  if (!result || !manuscript || !review) return <Loading label="Checking citations…" />;
  const { cited, unused, unkeyed } = review;
  const noLibraries = !result.libraries.length;
  const filter = noLibraries ? 'Cited' : selectedFilter;
  const counts = {
    Cited: cited.length,
    Missing: cited.filter((item) => item.status === 'Missing').length,
    Ambiguous: cited.filter((item) => item.status === 'Ambiguous').length,
    Uncited: unused.length,
  };
  const rows = filter === 'Cited' ? cited : cited.filter((item) => item.status === filter);
  const total = counts[filter];
  const start = Math.min(page, Math.max(0, Math.ceil(total / pageSize) - 1)) * pageSize;
  const link = (row: RecordLocation) => (
    <button
      className="citation-link"
      key={row.file.path + '-' + row.index}
      onClick={() => openEvidence?.(referenceTarget(row))}
    >
      <strong>{row.entry.title || 'Untitled reference'}</strong>
      <span>
        {researchLabel(row.file, resource.entry.parent)} · {row.entry.key}
      </span>
    </button>
  );
  return (
    <section className="manuscript-citations" aria-label="Manuscript citations">
      <div className="reference-tools">
        <ChoiceButton
          label="Check against"
          value={library}
          choices={[
            { value: '', label: 'Folder libraries' },
            ...result.libraries.map(({ file }) => ({
              value: file.path,
              label: researchLabel(file, resource.entry.parent),
            })),
          ]}
          onChoose={(value) => {
            setLibrary(value);
            setPage(0);
          }}
        />
        <FolderControls context={context} folders={folders} change={changeFolders} />
        <ResearchCollections
          context={context}
          folders={folders}
          apply={(item) => changeFolders(collectionFolders(item))}
        />
        <button
          onClick={() => {
            setLibrary('');
            setPage(0);
            refresh();
          }}
        >
          Refresh
        </button>
        <span role="status">
          {plural(manuscript.citations.length, 'citation')} ·{' '}
          {noLibraries
            ? 'No libraries'
            : library
              ? '1 library'
              : result.libraries.length +
                ' ' +
                (result.libraries.length === 1 ? 'library' : 'libraries')}
        </span>
      </div>
      <div className="citation-scroll" key={filter + page + library}>
        {manuscript.notice && <p className="inline-warning">{manuscript.notice}</p>}
        {!!result.warnings.length && (
          <p className="inline-warning">Partial check. {result.warnings.join(' ')}</p>
        )}
        {noLibraries && (
          <p className="muted">
            Add a folder with a bibliography, or save a library beside this manuscript and choose
            Refresh.
          </p>
        )}
        {unkeyed > 0 && (
          <p className="muted">
            {plural(unkeyed, 'reference')} without a citation key. Suggested keys are excluded.
          </p>
        )}
        {manuscript.includeAll && <p className="muted">This manuscript includes all references.</p>}
        <div className="citation-filters">
          {filters.map((name) => (
            <button
              key={name}
              aria-pressed={name === filter}
              disabled={name !== 'Cited' && noLibraries}
              onClick={() => {
                setFilter(name);
                setPage(0);
              }}
            >
              {name} {noLibraries && name !== 'Cited' ? '' : counts[name]}
            </button>
          ))}
        </div>
        {!total && (
          <p className="reference-empty" role="status">
            {filter === 'Cited'
              ? 'No citation keys found in the manuscript.'
              : 'No results for this filter.'}
          </p>
        )}
        {filter === 'Uncited'
          ? unused.slice(start, start + pageSize).map(link)
          : rows.slice(start, start + pageSize).map(({ key, hits, candidates, status }) => (
              <article className="citation-result" key={key}>
                <div className="reference-type">
                  <code>{key}</code>
                  <span className={status !== 'Matched' ? 'citation-issue' : undefined}>
                    {noLibraries ? 'Unchecked' : status}
                  </span>
                </div>
                <p>{hits[0]!.excerpt}</p>
                <div className="citation-lines">
                  <Matches
                    items={hits}
                    render={(hit) => (
                      <button key={hit.offset} title={hit.excerpt} onClick={() => onLine(hit.line)}>
                        Line {hit.line}
                      </button>
                    )}
                  />
                </div>
                <Matches items={candidates} render={link} />
              </article>
            ))}
        {total > pageSize && (
          <div className="reference-actions">
            <button disabled={start === 0} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <span>
              {start + 1}–{Math.min(total, start + pageSize)} of {total}
            </span>
            <button disabled={start + pageSize >= total} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

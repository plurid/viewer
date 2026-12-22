import { tr, trMessage } from '@/domain/language/text';
import type { ReactNode } from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  checkCitations,
  matchCitations,
  referenceTarget,
  searchRow,
} from '@/domain/previews/bibliography/catalog';
import type { RecordLocation } from '@/domain/previews/bibliography/catalog';
import type { Reference } from '@/domain/previews/bibliography/reference';
import type { Manuscript } from '@/domain/previews/bibliography/manuscript';
import { plural } from '@/domain/plural';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { Icon } from '@/renderer/ui/Icon';
import { Loading } from '@/renderer/ui/primitives';
import { ExportCited } from './ExportCited';
import { ReferenceDetails } from './ReferenceBrowser';
import { ZoteroSource } from './ZoteroSource';
import { ResearchCollections, collectionFolders } from './ResearchCollections';
import { FolderControls } from './ResearchFolders';
import { localFolder, researchLabel } from './research-files';
import { parseManuscript, useNearby } from './nearby';
import type { PreviewContext } from './contracts';

const pageSize = 40;
const filters = ['Cited', 'Missing', 'Ambiguous', 'Resolved', 'Uncited'] as const;
type Filter = (typeof filters)[number];

function Matches<T>({
  items,
  render,
  choice,
}: {
  items: T[];
  choice?: T;
  render: (item: T, index: number) => ReactNode;
}) {
  const [limit, setLimit] = useState(pageSize);
  const visible = items.slice(0, limit);
  const extra = choice !== undefined && !visible.includes(choice);
  const remaining = items.length - visible.length - (extra ? 1 : 0);
  return (
    <>
      {extra && render(choice, items.indexOf(choice))}
      {visible.map(render)}
      {remaining > 0 && (
        <button onClick={() => setLimit(limit + pageSize)}>
          {tr('Show more ({remaining} left)', { remaining })}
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
  const [manuscript, setManuscript] = useState<Manuscript>();
  const [library, setLibrary] = useState('');
  const zotero = library === 'zotero' && context.services.zotero;
  const { result, refresh } = useNearby(context, 'libraries', !zotero, folders);
  const [error, setError] = useState(false);
  function changeFolders(next: typeof localFolder) {
    setFolders(next);
    setLibrary('');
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
        {tr('Could not check the citations in this file.')}
      </p>
    );
  if (!manuscript) return <Loading label={tr('Checking citations…')} />;

  const noLibraries = !result?.libraries.length;
  const link = (row: RecordLocation) => (
    <button
      className="citation-link"
      key={row.file.path + '-' + row.index}
      onClick={() => openEvidence?.(referenceTarget(row))}
    >
      <strong>{row.entry.title || tr('Untitled reference')}</strong>
      <span>
        {[
          researchLabel(row.file, resource.entry.parent),
          row.entry.authors,
          row.entry.date,
          row.entry.key,
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
    </button>
  );
  return (
    <section className="manuscript-citations" aria-label={tr('Manuscript citations')}>
      <div className="reference-tools">
        <ChoiceButton
          label={tr('Check against')}
          value={library}
          choices={[
            { value: '', label: tr('Folder libraries') },
            ...(context.services.zotero ? [{ value: 'zotero', label: tr('Zotero Library') }] : []),
            ...(result?.libraries ?? []).map(({ file }) => ({
              value: file.path,
              label: researchLabel(file, resource.entry.parent),
            })),
          ]}
          onChoose={setLibrary}
        />
        {!zotero && (
          <>
            <FolderControls context={context} folders={folders} change={changeFolders} />
            <ResearchCollections
              context={context}
              folders={folders}
              apply={(item) => changeFolders(collectionFolders(item))}
            />
            <button
              onClick={() => {
                setLibrary('');
                refresh();
              }}
            >
              {tr('Refresh')}
            </button>
          </>
        )}
        <span role="status">
          {plural(manuscript.citations.length, 'citation')}
          {!zotero &&
            result &&
            ' · ' +
              (noLibraries
                ? tr('No libraries')
                : library
                  ? '1 library'
                  : plural(result.libraries.length, 'library', 'libraries'))}
        </span>
      </div>
      {zotero ? (
        <ZoteroSource request={zotero} citations>
          {({ entries, limited }, session) => (
            <ZoteroCheck
              manuscript={manuscript}
              name={resource.entry.name}
              entries={entries}
              limited={limited}
              onLine={onLine}
              signal={session}
              services={context.services}
            />
          )}
        </ZoteroSource>
      ) : result && review ? (
        <CitationReview
          key={library}
          name={resource.entry.name}
          manuscript={manuscript}
          review={review}
          onLine={onLine}
          link={link}
          noLibraries={noLibraries}
          partial={!!result.warnings.length}
        >
          {!!result.warnings.length && (
            <p className="inline-warning">
              {tr('Partial check. {warnings}', { warnings: result.warnings.join(' ') })}
            </p>
          )}
          {noLibraries && (
            <p className="muted">
              {tr(
                'Add a folder with a bibliography, or save a library beside this manuscript and choose Refresh.',
              )}
            </p>
          )}
        </CitationReview>
      ) : (
        <Loading label={tr('Checking citations…')} />
      )}
    </section>
  );
}

interface CheckProps {
  name: string;
  manuscript: Manuscript;
  onLine: (line: number) => void;
}

type ZoteroContext = Pick<PreviewContext, 'signal' | 'services'>;

function ZoteroMatch({ entry, context }: { entry: Reference; context: ZoteroContext }) {
  const [expanded, setExpanded] = useState(false);
  const match = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (expanded) match.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [expanded]);
  const current = expanded && searchRow(entry, 0);
  return (
    <div ref={match}>
      <button
        className="citation-link zotero-match"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <Icon name={expanded ? 'down' : 'right'} size={14} />
        <strong>{entry.title || tr('Untitled reference')}</strong>
        <span>{[entry.authors, entry.date, entry.key].filter(Boolean).join(' · ')}</span>
      </button>
      {current && <ReferenceDetails context={context} current={current} rows={[current]} />}
    </div>
  );
}

function ZoteroCheck({
  name,
  manuscript,
  entries,
  limited,
  onLine,
  ...context
}: CheckProps & ZoteroContext & { entries: Reference[]; limited: boolean }) {
  const review = useMemo(
    () =>
      matchCitations(
        manuscript,
        entries.map((entry) => ({ entry })),
      ),
    [manuscript, entries],
  );
  return (
    <CitationReview
      name={name}
      manuscript={manuscript}
      review={review}
      onLine={onLine}
      limited={limited}
      noLibraries={review.unkeyed === entries.length}
      link={({ entry }) => <ZoteroMatch key={entry.citationKey} entry={entry} context={context} />}
    >
      {entries.length === 0 && (
        <p className="muted">
          {tr('No references in this selection. Choose My Library or a different collection.')}
        </p>
      )}
      {limited && (
        <p className="inline-warning">
          {tr(
            'Partial check. Viewer read the first 5,000 Zotero items. Other items may contain more matches. Choose a smaller collection to check every key.',
          )}
        </p>
      )}
    </CitationReview>
  );
}

function CitationReview<T extends { entry: Reference }>({
  name,
  manuscript,
  review,
  onLine,
  link,
  noLibraries = false,
  limited = false,
  partial = false,
  children,
}: CheckProps & {
  review: ReturnType<typeof matchCitations<T>>;
  link: (row: T) => ReactNode;
  noLibraries?: boolean;
  limited?: boolean;
  partial?: boolean;
  children?: ReactNode;
}) {
  const [selectedFilter, setFilter] = useState<Filter>('Cited');
  const [requestedPage, setPage] = useState(0);
  // A refresh can return different records under the same key. Bind a choice to this group only.
  const [choices, setChoices] = useState(() => new Map<T[], T>());
  // Finish the reset before the new results accept a selection. A passive effect
  // could otherwise clear the first choice made on the refreshed results.
  useLayoutEffect(() => {
    setChoices((previous) => (previous.size ? new Map() : previous));
    setFilter((previous) => (previous === 'Resolved' ? 'Cited' : previous));
  }, [review]);
  const checked = useMemo(() => {
    if (!choices.size) return review;
    const cited = review.cited.map((match) => {
      const choice = choices.get(match.candidates);
      return choice ? { ...match, status: 'Resolved' as const, choice } : match;
    });
    return { ...review, cited };
  }, [review, choices]);
  const { cited, unused, unkeyed } = checked;
  const filter = noLibraries ? 'Cited' : selectedFilter;
  const label = (name: string) => {
    if (limited && name === 'Missing') return tr('Unverified');
    if (limited && name === 'Matched') return tr('Found');
    return tr(name);
  };
  const counts = {
    Cited: cited.length,
    Missing: cited.filter((item) => item.status === 'Missing').length,
    Ambiguous: cited.filter((item) => item.status === 'Ambiguous').length,
    Resolved: choices.size,
    Uncited: unused.length,
  };
  function choose(candidates: T[], row: T) {
    const next = new Map(choices);
    if (choices.get(candidates) === row) next.delete(candidates);
    else next.set(candidates, row);
    setChoices(next);
    if (filter === 'Resolved' && !next.size) {
      setFilter('Ambiguous');
      setPage(0);
    } else if (filter === 'Ambiguous' && counts.Ambiguous === 1) {
      setFilter('Resolved');
      setPage(0);
    }
  }
  const rows = filter === 'Cited' ? cited : cited.filter((item) => item.status === filter);
  const total = counts[filter];
  const page = Math.min(requestedPage, Math.max(0, Math.ceil(total / pageSize) - 1));
  const start = page * pageSize;
  return (
    <div className="citation-scroll" key={filter + page}>
      {manuscript.notice && <p className="inline-warning">{trMessage(manuscript.notice)}</p>}
      {children}
      {unkeyed > 0 && (
        <p className="muted">
          {tr('{count} without a citation key. Suggested keys are excluded.', {
            count: plural(unkeyed, 'reference'),
          })}
        </p>
      )}
      {manuscript.includeAll && (
        <p className="muted">{tr('This manuscript includes all references.')}</p>
      )}
      <div className="citation-filters">
        {filters
          .filter((name) => name !== 'Resolved' || counts.Resolved > 0)
          .map((name) => (
            <button
              key={name}
              aria-pressed={name === filter}
              disabled={name !== 'Cited' && noLibraries}
              onClick={() => {
                setFilter(name);
                setPage(0);
              }}
            >
              {label(name)} {noLibraries && name !== 'Cited' ? '' : counts[name]}
            </button>
          ))}
        {!noLibraries && (!!cited.length || manuscript.includeAll) && (
          <ExportCited
            name={name}
            review={checked}
            partial={partial || limited || !!manuscript.notice}
          />
        )}
      </div>
      {!total && (
        <p className="reference-empty" role="status">
          {filter === 'Cited'
            ? tr('No citation keys found in the manuscript.')
            : tr('No results for this filter.')}
        </p>
      )}
      {filter === 'Uncited'
        ? unused.slice(start, start + pageSize).map(link)
        : rows.slice(start, start + pageSize).map(({ key, hits, candidates, status, choice }) => (
            <article className="citation-result" key={key}>
              <div className="reference-type">
                <code>{key}</code>
                <span
                  className={
                    status === 'Missing' || status === 'Ambiguous' ? 'citation-issue' : undefined
                  }
                >
                  {noLibraries ? tr('Unchecked') : label(status)}
                </span>
              </div>
              {hits.length > 0 && (
                <>
                  <p>{hits[0]!.excerpt}</p>
                  <div className="citation-lines">
                    <Matches
                      items={hits}
                      render={(hit) => (
                        <button
                          key={hit.offset}
                          title={hit.excerpt}
                          onClick={() => onLine(hit.line)}
                        >
                          {tr('Line {line}', { line: hit.line })}
                        </button>
                      )}
                    />
                  </div>
                </>
              )}
              <Matches
                items={candidates}
                choice={choice}
                render={(row, index) =>
                  candidates.length === 1 ? (
                    link(row)
                  ) : (
                    <div
                      className="citation-choice"
                      data-chosen={choice === row}
                      role="group"
                      aria-label={row.entry.title || tr('Untitled reference')}
                      key={index}
                    >
                      {link(row)}
                      <button className="button-secondary" onClick={() => choose(candidates, row)}>
                        {choice === row ? tr('Clear Choice') : tr('Use for Export')}
                      </button>
                    </div>
                  )
                }
              />
            </article>
          ))}
      {total > pageSize && (
        <div className="reference-actions">
          <button disabled={start === 0} onClick={() => setPage(page - 1)}>
            {tr('Previous')}
          </button>
          <span>
            {start + 1}
            {tr('–{min} of {total}', { min: Math.min(total, start + pageSize), total })}
          </span>
          <button disabled={start + pageSize >= total} onClick={() => setPage(page + 1)}>
            {tr('Next')}
          </button>
        </div>
      )}
    </div>
  );
}

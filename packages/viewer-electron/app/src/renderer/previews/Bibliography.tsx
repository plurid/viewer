import { tr } from '@/domain/language/text';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Reference } from '@/domain/previews/bibliography/reference';
import {
  libraryIndex,
  referenceTarget,
  type ReferenceRow,
} from '@/domain/previews/bibliography/catalog';
import {
  ReferenceDetails,
  ReferenceList,
  ReferenceTools,
  useReferenceSearch,
} from './ReferenceBrowser';
import { ReferenceLinks } from './ReferenceLinks';
import { useNearby } from './nearby';
import {
  localFolder,
  researchLabel,
  researchBase,
  type ResearchContext,
  type ResearchFolders,
} from './research-files';
import { ResearchCollections, collectionFolders } from './ResearchCollections';
import { FolderControls } from './ResearchFolders';
import { CitationGraph } from './CitationGraph';
import { plural } from '@/domain/plural';
import { LocalPapers } from './LocalPapers';
import type { ResearchCollection } from '@/domain/workspaces/collections';
import { usePreviewState } from './state';

const noEntries: Reference[] = [];
export function BibliographyView({
  context,
  entries = noEntries,
  onSource,
  collection,
}: {
  context: ResearchContext;
  entries?: Reference[];
  onSource?: (offset: number) => void;
  collection?: ResearchCollection;
}) {
  const [selected, selectLocal] = usePreviewState(context, 'bibliography.index', 0);
  const [scope, setScope] = useState<'local' | 'libraries' | 'research'>(
    collection ? 'libraries' : 'local',
  );
  const folder = scope !== 'local';
  const [graph, setGraph] = useState(false);
  const [folders, setFolders] = useState<ResearchFolders>(() =>
    collection ? collectionFolders(collection) : localFolder,
  );
  const [external, setExternal] = useState<{ path: string; index: number; key?: string }>();
  const { result, refresh } = useNearby(
    context,
    scope === 'research' ? 'research' : 'libraries',
    folder,
    folders,
  );
  const file = context.resource?.entry;
  const base = researchBase(context);
  const index = useMemo(
    () => libraryIndex([...(file ? [{ file, entries }] : []), ...(result?.libraries ?? [])]),
    [file, entries, result],
  );

  const search = useReferenceSearch(index, context, collection?.query);
  const { list, query, setQuery, setReview, rows } = search;
  function select(i: number) {
    const row = index[i];
    if (!row) return;
    if (row.file.path !== file?.path) {
      setExternal({ path: row.file.path, index: row.index, key: row.entry.citationKey });
      return;
    }
    setExternal(undefined);
    selectLocal(row.index);
  }
  function follow(row: ReferenceRow) {
    if (row.file.path !== file?.path) {
      context.openEvidence?.(referenceTarget(row));
      return;
    }
    setQuery('');
    setReview(false);
    select(row.i);
  }
  const [missing, setMissing] = useState(false);
  const lastTarget = useRef<ResearchContext['evidence']>(undefined);
  useEffect(() => {
    const target = context.evidence;
    const anchor = target?.anchor;
    if (!target || anchor?.kind !== 'reference' || target === lastTarget.current) return;
    lastTarget.current = target;
    const i = anchor.index ?? entries.findIndex((entry) => entry.citationKey === anchor.key);
    if (entries[i]?.citationKey !== anchor.key) {
      setMissing(true);
      return;
    }
    setExternal(undefined);
    setReview(false);
    setQuery('');
    setMissing(false);
    setGraph(false);
    selectLocal(i);
  }, [context.evidence, entries, selectLocal, setQuery, setReview]);

  const active = Math.max(
    0,
    rows.findIndex((row) =>
      external
        ? row.file.path === external.path &&
          row.index === external.index &&
          row.entry.citationKey === external.key
        : row.i === selected,
    ),
  );
  const current = rows[active];

  const local = current?.file.path === file?.path;
  return (
    <section className="bibliography" aria-label={tr('Bibliography')}>
      <ReferenceTools search={search} graph={graph}>
        {context.openEvidence &&
          (collection || (file?.kind === 'file' && !context.resource?.derivation)) && (
            <>
              {!collection && (
                <button
                  className="button-secondary"
                  aria-pressed={folder}
                  title={
                    folder
                      ? tr('Show only this bibliography')
                      : tr('Include bibliographies in the selected folders')
                  }
                  onClick={() => {
                    setScope(folder ? 'local' : 'libraries');
                    setGraph(false);
                    setExternal(undefined);
                    setReview(false);
                  }}
                >
                  {tr('Folder Libraries')}
                </button>
              )}
              <button
                className="button-secondary"
                aria-pressed={graph}
                title={
                  graph
                    ? tr('Return to the reference list')
                    : tr(
                        'Explore connected references, people, manuscripts and PDFs in these folders',
                      )
                }
                onClick={() => {
                  setScope('research');
                  setGraph(!graph);
                }}
              >
                {graph ? tr('Reference List') : tr('Citation Graph')}
              </button>
            </>
          )}
      </ReferenceTools>
      {missing && (
        <p className="inline-warning">{tr('The linked reference could not be found.')}</p>
      )}
      {folder && (
        <div className="reference-scope">
          <span role="status">
            {result
              ? plural(result.libraries.length + Number(!!file), 'library', 'libraries') +
                ' · ' +
                plural(result.folderCount, 'folder') +
                ' · ' +
                plural(result.pdfs.length, 'PDF') +
                (scope === 'research'
                  ? ' · ' + plural(result.manuscripts.length, 'manuscript')
                  : '')
              : tr('Indexing folders…')}
          </span>
          <FolderControls context={context} folders={folders} change={setFolders} />
          <ResearchCollections
            context={context}
            folders={folders}
            query={query}
            apply={(item) => {
              setExternal(undefined);
              setReview(false);
              setQuery(item.query ?? '');
              setFolders(collectionFolders(item));
            }}
          />
          {result && <button onClick={refresh}>{tr('Refresh')}</button>}
          {!!result?.warnings.length && (
            <span className="reference-warning">{result.warnings.join(' ')}</span>
          )}
        </div>
      )}
      {collection && !result ? (
        <p role="status" className="reference-empty">
          {tr('Reading bibliographies…')}
        </p>
      ) : graph && !result ? (
        <p role="status" className="reference-empty">
          {tr('Building citation graph…')}
        </p>
      ) : current && graph && result ? (
        <CitationGraph
          context={context}
          current={current}
          index={index}
          results={result}
          rows={rows}
          active={active}
          choose={(row) => {
            if (!rows.includes(row)) {
              setQuery('');
              setReview(false);
            }
            select(row.i);
          }}
          open={() => {
            if (current.file.path === file?.path) {
              select(current.i);
              setGraph(false);
            } else follow(current);
          }}
        />
      ) : current ? (
        <div className="reference-body">
          <ReferenceList
            list={list}
            rows={rows}
            active={active}
            select={select}
            label={folder ? (row) => researchLabel(row.file, base) : undefined}
          />
          <ReferenceDetails
            context={context}
            current={current}
            rows={rows}
            origin={
              !local && <span title={current.file.path}>{researchLabel(current.file, base)}</span>
            }
            open={!local ? () => follow(current) : undefined}
            attachment={
              (local || result) && (
                <LocalPapers
                  key={result ? 'indexed' : 'local'}
                  context={context}
                  entry={current.entry}
                  library={current.file}
                  indexed={result?.pdfs}
                />
              )
            }
            onSource={
              local && onSource
                ? (offset) => {
                    select(current.i);
                    onSource(offset);
                  }
                : undefined
            }
          >
            <ReferenceLinks
              context={context}
              index={index}
              current={current}
              follow={follow}
              folders={folder ? folders : localFolder}
              research={scope === 'research' ? result : undefined}
            />
          </ReferenceDetails>
        </div>
      ) : (
        <p className="reference-empty" role="status">
          {tr('No matching references')}
        </p>
      )}
    </section>
  );
}

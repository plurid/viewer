import { tr, trMessage } from '@/domain/language/text';
import type { IndexedQuery, IndexedResult } from '@/domain/services';
import { indexedCoverage } from '@/domain/search/coverage';
import { useViewer, report } from '@/renderer/state/store';
import type { SearchBatch } from '@/domain/contracts';
import { Disclosure } from '@/renderer/ui/Disclosure';
import { useHome } from '@/renderer/ui/PathLabel';
import { pathText } from '@/domain/files/path-label';
import { plural } from '@/domain/plural';
import { statusLabel } from '@/renderer/ui/status-labels';

/** How a search of a folder on a server stands, in its own words (domain/remote/search.ts). */
export interface ServerSearchCoverage {
  state: string;
  notes: readonly string[];
}

// a path in the exclusions is a place on this Mac: on a server only the names leave items out
const serverExclusions = (rules: readonly string[]) => {
  const names = rules.filter((rule) => rule && !rule.startsWith('/'));
  return names.length
    ? tr('Excluded names: {names}', { names: names.join(', ') })
    : tr('No configured exclusions.');
};

export function SearchCoverage({
  result,
  request,
  streamed,
  cancelled,
  server,
}: {
  result?: IndexedResult;
  request: IndexedQuery;
  streamed?: Omit<SearchBatch, 'id' | 'entries'>;
  cancelled?: boolean;
  /** A search on a server: a walk over SFTP, with no index and no paths of this Mac to leave out. */
  server?: ServerSearchCoverage;
}) {
  const settings = useViewer((state) => state.settings.settings.search);
  const coverage = result && indexedCoverage(result, request, settings);
  const home = useHome();
  return (
    <Disclosure
      variant="inline"
      className="search-coverage"
      summary={
        <>
          {request.content ? tr('Names and document text') : tr('Names')} ·{' '}
          {request.recursive === false ? tr('This folder') : tr('Including subfolders')} ·{' '}
          {server
            ? server.state
            : cancelled
              ? tr('Search stopped')
              : streamed
                ? !streamed.done
                  ? tr('Searching folders…')
                  : streamed.error || streamed.errors || streamed.truncated
                    ? tr('Partial coverage')
                    : tr('Search finished')
                : (coverage?.summary ?? tr('Searching…'))}
        </>
      }
    >
      <div>
        <p>
          {request.root || tr('All indexed locations')}
          {request.showHidden ? tr(' · Hidden files included') : tr(' · Hidden files excluded')}
        </p>
        {streamed && (
          <p>
            {tr('Live folder scan · {count} checked', { count: plural(streamed.visited, 'item') })}
            {streamed.errors
              ? tr(' · {count} not readable', { count: plural(streamed.errors, 'item') })
              : ''}
            {streamed.truncated ? tr(' · Stopped at the scan limit. Narrow the query.') : ''}
          </p>
        )}
        {server?.notes.map((note) => (
          <p key={note}>{trMessage(note)}</p>
        ))}
        {streamed?.error && <p>{trMessage(streamed.error)}</p>}
        {cancelled && <p>{tr('The search stopped before every folder was checked.')}</p>}
        {coverage?.roots.map((root) => (
          <p key={root.path}>
            {tr('{pathText} · {count} indexed · {statusLabel}', {
              pathText: pathText(root.path, home),
              count: plural(root.count, 'item'),
              statusLabel: statusLabel(root.status),
            })}
            {root.errors
              ? tr(' · {count} not readable', { count: plural(root.errors, 'item') })
              : ''}
          </p>
        ))}
        {coverage?.reasons.map((reason) => (
          <p key={reason}>{trMessage(reason)}</p>
        ))}
        {result?.more && <p>{tr('More matches are available on the next page.')}</p>}
        <p>
          {server
            ? serverExclusions(settings.exclusions)
            : settings.exclusions.length
              ? tr('Excluded names and paths: {exclusions}', {
                  exclusions: settings.exclusions.join(', '),
                })
              : tr('No configured exclusions.')}
        </p>
        {!server && !settings.includeIgnored && (
          <p>{tr('Files a repository’s .gitignore names are left out.')}</p>
        )}
        <button onClick={() => void window.viewer.openSettings('search').catch(report)}>
          {tr('Search Settings…')}
        </button>
      </div>
    </Disclosure>
  );
}

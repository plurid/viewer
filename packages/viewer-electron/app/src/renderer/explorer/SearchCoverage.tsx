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
  return names.length ? `Excluded names: ${names.join(', ')}` : 'No configured exclusions.';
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
  const coverage = result && indexedCoverage(result, request, settings.contentRoots);
  const home = useHome();
  return (
    <Disclosure
      variant="inline"
      className="search-coverage"
      summary={
        <>
          {request.content ? 'Names and document text' : 'Names'} ·{' '}
          {request.recursive === false ? 'This folder' : 'Including subfolders'} ·{' '}
          {server
            ? server.state
            : cancelled
              ? 'Search stopped'
              : streamed
                ? !streamed.done
                  ? 'Searching folders…'
                  : streamed.error || streamed.errors || streamed.truncated
                    ? 'Partial coverage'
                    : 'Search finished'
                : (coverage?.summary ?? 'Searching…')}
        </>
      }
    >
      <div>
        <p>
          {request.root || 'All indexed locations'}
          {request.showHidden ? ' · Hidden files included' : ' · Hidden files excluded'}
        </p>
        {streamed && (
          <p>
            Live folder scan · {plural(streamed.visited, 'item')} checked
            {streamed.errors ? ` · ${plural(streamed.errors, 'item')} not readable` : ''}
            {streamed.truncated ? ' · Stopped at the scan limit. Narrow the query.' : ''}
          </p>
        )}
        {server?.notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
        {streamed?.error && <p>{streamed.error}</p>}
        {cancelled && <p>The search stopped before every folder was checked.</p>}
        {coverage?.roots.map((root) => (
          <p key={root.path}>
            {pathText(root.path, home)} · {plural(root.count, 'item')} indexed ·{' '}
            {statusLabel(root.status)}
            {root.errors ? ` · ${plural(root.errors, 'item')} not readable` : ''}
          </p>
        ))}
        {coverage?.reasons.map((reason) => (
          <p key={reason}>{reason}</p>
        ))}
        {result?.more && <p>More matches are available on the next page.</p>}
        <p>
          {server
            ? serverExclusions(settings.exclusions)
            : settings.exclusions.length
              ? `Excluded names and paths: ${settings.exclusions.join(', ')}`
              : 'No configured exclusions.'}
        </p>
        {!server && !settings.includeIgnored && (
          <p>Files a repository’s .gitignore names are left out.</p>
        )}
        <button onClick={() => void window.viewer.openSettings('search').catch(report)}>
          Search Settings…
        </button>
      </div>
    </Disclosure>
  );
}

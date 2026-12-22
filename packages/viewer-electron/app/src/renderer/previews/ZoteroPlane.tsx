import { tr } from '@/domain/language/text';
import { useMemo, useState } from 'react';
import { searchRow } from '@/domain/previews/bibliography/catalog';
import type { ZoteroReply } from '@/domain/previews/bibliography/zotero';
import { ZoteroSource } from './ZoteroSource';
import {
  ReferenceDetails,
  ReferenceList,
  ReferenceTools,
  useReferenceSearch,
} from './ReferenceBrowser';
import { researchServices } from './research-services';

type Results = Extract<ZoteroReply, { kind: 'references' }>;

function References({ result, signal }: { result: Results; signal: AbortSignal }) {
  const index = useMemo(() => result.entries.map((entry, i) => searchRow(entry, i)), [result]);
  const search = useReferenceSearch(index, {});
  const [selected, select] = useState<string>();
  const { rows, list } = search;
  const active = Math.max(
    0,
    rows.findIndex((row) => row.entry.citationKey === selected),
  );
  const current = rows[active];
  return (
    <>
      <ReferenceTools search={search} order={tr('Zotero order')} />
      {result.limited && (
        <p className="inline-warning">
          {tr(
            'Showing the first 5,000 items. Choose a smaller collection to search all of its references.',
          )}
        </p>
      )}
      {current ? (
        <div className="reference-body">
          <ReferenceList
            list={list}
            rows={rows}
            active={active}
            select={(i) => select(index[i]?.entry.citationKey)}
          />
          <ReferenceDetails
            context={{ signal, services: researchServices }}
            current={current}
            rows={rows}
          />
        </div>
      ) : (
        <p className="reference-empty" role="status">
          {index.length ? tr('No matching references') : tr('No references in this selection.')}
        </p>
      )}
    </>
  );
}

export default function ZoteroPlane() {
  return (
    <ZoteroSource request={window.viewer.zotero}>
      {(result, signal) => <References result={result} signal={signal} />}
    </ZoteroSource>
  );
}

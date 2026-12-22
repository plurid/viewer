import { tr } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type { ResearchCollection } from '@/domain/workspaces/collections';
import { report } from '@/renderer/state/store';
import { useWorkspace } from '@/renderer/workspace/context';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { Icon } from '@/renderer/ui/Icon';
import { BibliographyView } from './Bibliography';
import { researchServices } from './research-services';
import type { ResearchContext } from './research-files';

export default function ResearchPlane({
  paneID,
  collection,
}: {
  paneID: string;
  collection: ResearchCollection;
}) {
  const workspace = useWorkspace();
  const [scan, setScan] = useState<AbortController>();
  useEffect(() => () => scan?.abort(), [scan]);
  // Restoring a plane or importing a project must not start reading saved folders.
  if (!scan)
    return (
      <section className="research-start">
        <div>
          <Icon name="network" size={28} />
          <h2>{collection.name}</h2>
          {collection.query && <code>{collection.query}</code>}
          <h3>{collection.recursive ? tr('Folders and subfolders') : tr('Folders')}</h3>
          <ul>
            {collection.sources.map((path, i) => (
              <li key={i}>
                <PathLabel path={path} layout="wrap" />
              </li>
            ))}
          </ul>
          <button className="primary" onClick={() => setScan(new AbortController())}>
            {tr('Search Folders')}
          </button>
        </div>
      </section>
    );
  const context: ResearchContext = {
    root: collection.sources[0]!,
    signal: scan.signal,
    services: researchServices,
    openEvidence: (target) => void workspace.openEvidence(target, paneID).catch(report),
    openRelated: (path, referenceKey, match) =>
      void workspace
        .openPath(path, { paneID, linked: true, activate: true, referenceKey, match })
        .catch(report),
  };
  return <BibliographyView context={context} collection={collection} />;
}

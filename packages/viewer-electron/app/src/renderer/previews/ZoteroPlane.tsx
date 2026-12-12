import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../../domain/errors';
import { searchRow } from '../../domain/previews/bibliography/catalog';
import type { ZoteroCollection, ZoteroReply } from '../../domain/previews/bibliography/zotero';
import { ChoiceButton } from '../ui/ChoiceMenu';
import { Icon } from '../ui/Icon';
import {
  ReferenceDetails,
  ReferenceList,
  ReferenceTools,
  useReferenceSearch,
} from './ReferenceBrowser';
import { researchServices } from './research-services';

type Collections = Extract<ZoteroReply, { kind: 'collections' }>;
type Results = Extract<ZoteroReply, { kind: 'references' }>;

function collectionChoices(items: ZoteroCollection[]) {
  const names = new Map(items.map((item) => [item.key, item]));
  const choices = items.map((item) => {
    const parts = [item.name];
    let parent = item.parent;
    const visited = new Set([item.key]);
    while (parent && !visited.has(parent) && parts.length < 16) {
      visited.add(parent);
      const next = names.get(parent);
      if (!next) break;
      parts.unshift(next.name);
      parent = next.parent;
    }
    const label = (parent ? '… / ' : '') + parts.join(' / ');
    return { value: item.key, label };
  });
  const labels = new Set<string>();
  const repeated = new Set<string>();
  for (const { label } of choices) {
    if (labels.has(label)) repeated.add(label);
    labels.add(label);
  }
  for (const choice of choices)
    if (repeated.has(choice.label) || choice.label === 'My Library')
      choice.label += ' · ' + choice.value;
  choices.sort((a, b) => a.label.localeCompare(b.label));
  return [{ value: 'all', label: 'My Library' }, ...choices];
}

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
      <ReferenceTools search={search} order="Zotero order" />
      {result.limited && (
        <p className="inline-warning">
          Showing the first 5,000 items. Choose a smaller collection to search all of its
          references.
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
          {index.length ? 'No matching references' : 'No references in this selection.'}
        </p>
      )}
    </>
  );
}

function cancel(requestID: string) {
  void window.viewer.zotero({ kind: 'cancel', requestID }).catch(() => {});
}

export default function ZoteroPlane() {
  const [catalog, setCatalog] = useState<Collections>();
  const [selected, setSelected] = useState('all');
  const [result, setResult] = useState<Results>();
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<string | undefined>(undefined);
  const [session, setSession] = useState(() => new AbortController());
  const choices = useMemo(() => collectionChoices(catalog?.collections ?? []), [catalog]);
  useEffect(
    () => () => {
      if (pending.current) cancel(pending.current);
      pending.current = undefined;
    },
    [],
  );
  useEffect(() => () => session.abort(), [session]);

  function clear() {
    setProblem('');
    setResult(undefined);
    setSession(new AbortController());
  }
  function disconnect() {
    if (pending.current) cancel(pending.current);
    pending.current = undefined;
    setBusy(false);
    setCatalog(undefined);
    setSelected('all');
    clear();
  }
  async function load() {
    if (pending.current) return;
    const requestID = crypto.randomUUID();
    pending.current = requestID;
    setProblem('');
    setBusy(true);
    try {
      const reply = await window.viewer.zotero(
        catalog
          ? { kind: 'references', collection: selected === 'all' ? undefined : selected, requestID }
          : { kind: 'collections', requestID },
      );
      if (pending.current !== requestID) return;
      if (reply.kind === 'collections') setCatalog(reply);
      if (reply.kind === 'references') {
        setSession(new AbortController());
        setResult(reply);
      }
    } catch (error) {
      if (pending.current === requestID) setProblem(errorMessage(error));
    } finally {
      if (pending.current === requestID) {
        pending.current = undefined;
        setBusy(false);
      }
    }
  }

  if (!catalog)
    return (
      <section className="research-start zotero-start">
        <div>
          <Icon name="folder" size={28} />
          <h2>Zotero Library</h2>
          <p>
            Open Zotero on this computer. In <strong>Settings → Advanced</strong>, enable{' '}
            <strong>Allow other applications on this computer to communicate with Zotero</strong>.
          </p>
          <p className="muted">
            Connect to list your personal collections. You choose which references to read. Viewer
            makes no changes to Zotero.
          </p>
          {problem && (
            <p role="alert" className="error">
              {problem}
            </p>
          )}
          <button className="primary" onClick={busy ? disconnect : () => void load()}>
            {busy ? 'Cancel' : problem ? 'Try Again' : 'Connect to Zotero'}
          </button>
        </div>
      </section>
    );
  return (
    <section className="bibliography" aria-label="Zotero Library">
      <div className="reference-scope zotero-scope">
        <ChoiceButton
          label="Zotero collection"
          choices={choices}
          value={selected}
          disabled={busy}
          onChoose={(key) => {
            if (selected === key) return;
            clear();
            setSelected(key);
          }}
        />
        <button
          className={result ? 'button-secondary' : 'primary'}
          disabled={busy}
          onClick={() => void load()}
        >
          {busy ? 'Reading…' : result ? 'Refresh' : 'Read References'}
        </button>
        <span className="muted">Local · Read only</span>
        <button onClick={disconnect}>Disconnect</button>
      </div>
      {catalog.limited && (
        <p className="inline-warning">Only the first 1,000 collections are available.</p>
      )}
      {problem && (
        <p role="alert" className="inline-warning">
          {problem}
          {result && ' Showing the previous results.'}
        </p>
      )}
      {result ? (
        <References result={result} signal={session.signal} />
      ) : (
        <p role="status" className="reference-empty">
          {busy
            ? 'Reading Zotero references…'
            : selected === 'all'
              ? 'Read your personal library or choose a collection.'
              : 'Read references directly assigned to this collection.'}
        </p>
      )}
    </section>
  );
}

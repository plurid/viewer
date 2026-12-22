import { trNodes } from '@/renderer/ui/tr-nodes';
import { tr, trMessage } from '@/domain/language/text';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ViewerAPI } from '@/domain/contracts';
import { errorText } from '@/renderer/ui/error-text';
import type { ZoteroCollection, ZoteroReply } from '@/domain/previews/bibliography/zotero';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { Icon } from '@/renderer/ui/Icon';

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
    if (repeated.has(choice.label) || choice.label === tr('My Library'))
      choice.label += ' · ' + choice.value;
  choices.sort((a, b) => a.label.localeCompare(b.label));
  return [{ value: 'all', label: tr('My Library') }, ...choices];
}

export function ZoteroSource({
  request,
  citations = false,
  children,
}: {
  request: ViewerAPI['zotero'];
  citations?: boolean;
  children: (result: Results, signal: AbortSignal) => ReactNode;
}) {
  const [catalog, setCatalog] = useState<Collections>();
  const [selected, setSelected] = useState('all');
  const [result, setResult] = useState<Results>();
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<string | undefined>(undefined);
  const [session, setSession] = useState(() => new AbortController());
  const choices = useMemo(() => collectionChoices(catalog?.collections ?? []), [catalog]);
  const cancel = useCallback(() => {
    const requestID = pending.current;
    pending.current = undefined;
    if (requestID) void request({ kind: 'cancel', requestID }).catch(() => {});
  }, [request]);
  useEffect(() => cancel, [cancel]);
  useEffect(() => () => session.abort(), [session]);

  function clear() {
    setProblem('');
    setResult(undefined);
    setSession(new AbortController());
  }
  function disconnect() {
    cancel();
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
      const reply = await request(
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
      if (pending.current === requestID) setProblem(errorText(error));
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
          {!citations && <Icon name="folder" size={28} />}
          <h2>{citations ? tr('Check citations with Zotero') : tr('Zotero Library')}</h2>
          <p>
            {trNodes('Open Zotero on this computer. In {place}, enable {option}.', {
              place: <strong>{tr('Settings → Advanced')}</strong>,
              option: (
                <strong>
                  {tr('Allow other applications on this computer to communicate with Zotero')}
                </strong>
              ),
            })}
          </p>
          <p className="muted">
            {citations
              ? tr(
                  'Choose a personal collection after connecting. Your manuscript stays in Viewer. Zotero access is read only.',
                )
              : tr(
                  'Connect to list your personal collections. You choose which references to read. Viewer makes no changes to Zotero.',
                )}
          </p>
          {problem && (
            <p role="alert" className="error">
              {trMessage(problem)}
            </p>
          )}
          <button className="primary" onClick={busy ? disconnect : () => void load()}>
            {busy ? tr('Cancel') : problem ? tr('Try Again') : tr('Connect to Zotero')}
          </button>
        </div>
      </section>
    );
  return (
    <section className="bibliography" aria-label={tr('Zotero Library')}>
      <div className="reference-scope zotero-scope">
        <ChoiceButton
          label={tr('Zotero collection')}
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
          {busy
            ? tr('Reading…')
            : result
              ? tr('Refresh')
              : citations
                ? tr('Check Citations')
                : tr('Read References')}
        </button>
        <span className="muted">{tr('Local · Read only')}</span>
        <button onClick={disconnect}>{tr('Disconnect')}</button>
      </div>
      {catalog.limited && (
        <p className="inline-warning">{tr('Only the first 1,000 collections are available.')}</p>
      )}
      {problem && (
        <p role="alert" className="inline-warning">
          {trMessage(problem)}
          {result && tr(' Showing the previous results.')}
        </p>
      )}
      {result ? (
        children(result, session.signal)
      ) : (
        <p role="status" className="reference-empty">
          {busy
            ? tr('Reading Zotero references…')
            : selected === 'all'
              ? tr('Read your personal library or choose a collection.')
              : tr('Read references directly assigned to this collection.')}
        </p>
      )}
    </section>
  );
}

import { tr } from '@/domain/language/text';
import { useEffect, useMemo, useRef, useState } from 'react';
import { IconButton } from '@/renderer/ui/primitives';
import { plural } from '@/domain/plural';
import type { ModelInspection, ModelPart } from '@/domain/previews/models/parts';
import { partMatches, type Assembly } from './inspection';
import './inspection.css';

interface InspectorProps {
  assembly: Assembly;
  selected?: ModelPart;
  view: ModelInspection;
  change(value: ModelInspection): void;
  close(): void;
}

function ElementDetails({ selected, view, change }: InspectorProps & { selected: ModelPart }) {
  return (
    <div className="model-part-details">
      <div className="model-part-heading">
        <strong>{selected.name}</strong>
        <button
          aria-pressed={!!view.isolated}
          onClick={() => change({ ...view, isolated: !view.isolated })}
        >
          {view.isolated ? tr('Show all') : tr('Isolate')}
        </button>
      </div>
      <span>
        {selected.type} · #{selected.id}
      </span>
      {selected.path.length > 0 && <span>{selected.path.join(' / ')}</span>}
      {selected.globalId && (
        <span className="muted" title={tr('Global ID')}>
          {selected.globalId}
        </span>
      )}
      {selected.properties.length > 0 && (
        <dl>
          {selected.properties.map(({ group, name, value }, index) => (
            <div key={index}>
              {selected.properties[index - 1]?.group !== group && (
                <dt className="muted">{group}</dt>
              )}
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {selected.globalId && selected.properties.length > 0 && (
        <span className="muted">{tr('Values use source units.')}</span>
      )}
    </div>
  );
}

export function ModelInspector(props: InspectorProps) {
  const { assembly, selected, view, change, close } = props;
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(50);
  const panel = useRef<HTMLElement>(null);
  const results = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    return search ? assembly.parts.filter((part) => partMatches(part, search)) : assembly.parts;
  }, [assembly.parts, query]);
  const { section } = view;
  useEffect(() => {
    panel.current
      ?.querySelector<HTMLElement>('input[type=search],[data-section-axis]')
      ?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (selected && panel.current) panel.current.scrollTop = 0;
  }, [selected]);
  return (
    <aside
      ref={panel}
      className="model-inspector"
      aria-label={tr('Inspect model')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onWheel={(event) => event.stopPropagation()}
    >
      <div className="model-inspector-actions">
        <strong>{tr('Section')}</strong>
        {(['x', 'y', 'z'] as const).map((axis) => (
          <button
            key={axis}
            data-section-axis={axis}
            aria-label={tr('Section {toUpperCase}', { toUpperCase: axis.toUpperCase() })}
            aria-pressed={section?.axis === axis}
            onClick={() =>
              change({
                ...view,
                section:
                  section?.axis === axis
                    ? undefined
                    : { axis, offset: section?.offset ?? 50, reverse: section?.reverse ?? false },
              })
            }
          >
            {axis.toUpperCase()}
          </button>
        ))}
        <IconButton icon="close" label={tr('Close model inspector')} onClick={close} />
      </div>
      {section && (
        <div className="model-inspector-actions">
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            value={section.offset}
            aria-label={tr('Section position')}
            onChange={(event) =>
              change({
                ...view,
                section: { ...section, offset: event.currentTarget.valueAsNumber },
              })
            }
          />
          <output>{section.offset}%</output>
          <button
            aria-pressed={section.reverse}
            onClick={() => change({ ...view, section: { ...section, reverse: !section.reverse } })}
          >
            {tr('Flip')}
          </button>
        </div>
      )}
      {(section || selected) && (
        <button className="model-clear-inspection" onClick={() => change({})}>
          {tr('Reset view filters')}
        </button>
      )}
      {assembly.parts.length > 0 && (
        <>
          <label className="model-part-search">
            <strong>
              {[assembly.schema, plural(results.length, 'part')].filter(Boolean).join(' · ')}
            </strong>
            <input
              type="search"
              value={query}
              aria-label={tr('Find parts')}
              placeholder={tr('Find parts or properties')}
              maxLength={256}
              onChange={(event) => {
                setQuery(event.target.value);
                setLimit(50);
              }}
            />
          </label>
          {assembly.partial && (
            <span className="muted">{tr('Some properties could not be listed.')}</span>
          )}
          {selected && <ElementDetails {...props} selected={selected} />}
          {!results.length && <span className="muted">{tr('No matching parts')}</span>}
          <div className="model-part-list">
            {results.slice(0, limit).map((part) => (
              <button
                key={part.id}
                aria-label={part.name + ' #' + part.id}
                aria-pressed={part.id === selected?.id}
                onClick={() =>
                  change(part.id === selected?.id ? { section } : { ...view, part: part.id })
                }
              >
                <span>{part.name}</span>
                <span>
                  {part.type} · #{part.id}
                </span>
              </button>
            ))}
            {limit < results.length && (
              <button onClick={() => setLimit(limit + 50)}>{tr('More parts')}</button>
            )}
          </div>
        </>
      )}
    </aside>
  );
}

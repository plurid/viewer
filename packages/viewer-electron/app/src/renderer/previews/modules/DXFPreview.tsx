import { restoreReaderError } from '@/domain/previews/reader-problem';
import { previewProblem } from '@/renderer/previews/preview-problem';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PreviewContext } from '@/renderer/previews/contracts';
import {
  PreviewToolbar,
  usePreviewCommands,
  useSelectionReader,
} from '@/renderer/previews/controls';
import { headerItem } from '@/renderer/workspace/header-overflow';
import { pinchZooms } from '@/renderer/workspace/pinch';
import { usePreviewState } from '@/renderer/previews/state';
import { IconButton, Loading } from '@/renderer/ui/primitives';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import { plural } from '@/domain/plural';
import { titleCase } from '@/domain/title-case';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import {
  createDrawingCanvas,
  type CanvasOptions,
  type DrawingCanvas,
  type DrawingFocus,
  type DrawingView,
} from '@/renderer/previews/dxf/canvas';
import type { EvidenceAnchor } from '@/domain/files/inspection';
import type { Drawing, DrawingEntity } from '@/domain/previews/drawings/dxf/math';
import { DXF_MAX_BYTES } from '@/domain/previews/drawings/dxf/math';
import {
  convertUnits,
  formatMeasure,
  measurementValue,
  unitInfo,
  units,
  type Measurement,
  type Tool,
} from '@/domain/previews/drawings/dxf/units';
import { circuitFormats } from '@/domain/previews/drawings/circuits/formats';
import { circuitIndex } from '@/domain/previews/drawings/circuits/inspect';
import type { DrawingResult } from '@/renderer/previews/dxf/dxf.worker.ts';

type DrawingAnchor = Extract<EvidenceAnchor, { kind: 'dxf' }>;
const point = ([x, y]: readonly [number, number]) => ({ x, y });
/** An anchor's entities, view and measurements, in the canvas's terms. */
function drawingFocus(anchor: DrawingAnchor): DrawingFocus {
  return {
    entities: anchor.entities,
    view: anchor.view && { min: point(anchor.view.min), max: point(anchor.view.max) },
    measurements: anchor.measure?.map((item, index) => ({
      id: -(index + 1),
      tool: item.tool,
      points: item.points.map(point),
    })),
  };
}

/** Extend the established preview header: the drawing leads, tools and evidence stay compact. */
export default function DXFPreview(context: PreviewContext) {
  const { resource, signal, active, interactive, look } = context;
  const circuit = circuitFormats.includes(resource.entry.extension.toLowerCase())
    ? resource.entry.extension
    : undefined;
  const [target, setTarget] = useState('');
  const stage = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    session = useRef<DrawingCanvas | null>(null);
  const [drawing, setDrawing] = useState<Drawing>(),
    [error, setError] = useState('');
  const [selected, setSelected] = useState<DrawingEntity>(),
    [draft, setDraft] = useState(0);
  const [tool, setTool] = usePreviewState<Tool>(context, 'dxf.tool', 'inspect');
  const [grid, setGrid] = usePreviewState(context, 'dxf.grid', !circuit),
    [snap, setSnap] = usePreviewState(context, 'dxf.snap', true);
  const [panel, setPanel] = usePreviewState(context, 'dxf.panel', false);
  const [hidden, setHidden] = usePreviewState<string[] | null>(context, 'dxf.hidden', null);
  const [measurements, setMeasurements] = usePreviewState<Measurement[]>(
    context,
    'dxf.measurements',
    [],
  );
  const [display, setDisplay] = usePreviewState(context, 'dxf.units', 'drawing');
  const sourceUnit = unitInfo(drawing?.units ?? 0).id;
  const displayUnit = display === 'drawing' ? sourceUnit : Number(display);
  const options: CanvasOptions = {
    active,
    interactive,
    look,
    tool,
    grid,
    snap,
    hiddenLayers: hidden ?? drawing?.layers.filter((l) => !l.visible).map((l) => l.name) ?? [],
    measurements,
    unit: sourceUnit,
    displayUnit,
  };
  const current = useRef(options);
  current.current = options;
  const callbacks = useRef({ setMeasurements, context });
  callbacks.current = { setMeasurements, context };
  useEffect(() => {
    setDrawing(undefined);
    setTarget('');
    setError('');
    setSelected(undefined);
    if (resource.entry.size > DXF_MAX_BYTES) {
      setError('This drawing exceeds the preview limit (32 MB).');
      return;
    }
    if (signal.aborted) return;
    const worker = new Worker(new URL('../dxf/dxf.worker.ts', import.meta.url), { type: 'module' });
    let disposed = false;
    const stop = () => {
      disposed = true;
      clearTimeout(timeout);
      worker.terminate();
    };
    const timeout = setTimeout(() => {
      if (!disposed) {
        setError(
          'Drawing preview took too long. Simplify the drawing or export its 2D model space and reopen it.',
        );
        stop();
      }
    }, 20000);
    worker.onmessage = (event: MessageEvent<DrawingResult>) => {
      if (disposed || signal.aborted) return;
      const result = event.data;
      if (result.kind === 'drawing') setDrawing(result.drawing);
      else
        setError(
          previewProblem(
            restoreReaderError(result.message, result),
            "Viewer couldn't read the shapes in this drawing.",
          ),
        );
      stop();
    };
    worker.onerror = (event) => {
      if (!disposed && !signal.aborted)
        setError(
          previewProblem(event.error ?? event.message, "Viewer couldn't load this drawing."),
        );
      stop();
    };
    signal.addEventListener('abort', stop, { once: true });
    worker.postMessage({ url: resource.url, circuit });
    return () => {
      signal.removeEventListener('abort', stop);
      stop();
    };
  }, [resource.id, resource.url, resource.entry.size, signal, circuit]);
  useEffect(() => {
    if (!drawing || !stage.current || !canvas.current) return;
    try {
      session.current = createDrawingCanvas(
        stage.current,
        canvas.current,
        drawing,
        current.current,
        {
          selected: setSelected,
          measurements: (value) => callbacks.current.setMeasurements(value),
          draft: setDraft,
          view: (value) => callbacks.current.context.state?.set('dxf.view', value),
        },
        context.state?.get('dxf.view') as DrawingView | undefined,
      );
    } catch (error) {
      setError(previewProblem(error, "Viewer couldn't draw this file."));
    }
    return () => {
      session.current?.dispose();
      session.current = null;
    };
  }, [drawing, context.state]);
  useEffect(() => {
    session.current?.set(current.current);
  }, [active, interactive, look, tool, grid, snap, hidden, measurements, display, drawing]);
  // Evidence applies whenever it changes, not only when the drawing opens: a tour's next stop
  // in the same drawing highlights its own entities.
  const anchor = context.evidence?.anchor.kind === 'dxf' ? context.evidence.anchor : undefined;
  const groups = useMemo(() => (drawing?.format ? circuitIndex(drawing) : []), [drawing]);
  const group = groups.find((item) => item.value === target);
  const focus = useMemo(
    () => (group ? { entities: group.ids } : anchor && drawingFocus(anchor)),
    [anchor, group],
  );
  useEffect(() => {
    setTarget('');
  }, [anchor]);
  useEffect(() => {
    session.current?.focus(focus);
  }, [drawing, focus]);
  const ready = !!drawing && !error;
  usePreviewCommands(
    context,
    useMemo(
      () => [
        {
          id: 'dxf-frame',
          label: 'Fit Drawing',
          aliases: ['fit dxf', 'fd'],
          primary: true,
          available: ready,
          run: () => session.current?.frame(),
        },
        ...(['inspect', 'distance', 'angle', 'area'] as const).map((value) => ({
          id: `dxf-${value}`,
          label: value === 'inspect' ? 'Select Drawing Geometry' : `Measure ${titleCase(value)}`,
          aliases: ['dxf', `drawing ${value}`],
          available: ready,
          run: () => setTool(value),
        })),
        {
          id: 'dxf-grid',
          label: grid ? 'Hide Drawing Grid' : 'Show Drawing Grid',
          available: ready,
          run: () => setGrid((value) => !value),
        },
        {
          id: 'dxf-snap',
          label: snap ? 'Disable Drawing Snap' : 'Enable Drawing Snap',
          available: ready,
          run: () => setSnap((value) => !value),
        },
        {
          id: 'dxf-panel',
          label: panel ? 'Hide Drawing Details' : 'Show Drawing Details',
          aliases: ['dxf layers', 'measurements', 'board layers', 'find component', 'find net'],
          available: ready,
          run: () => setPanel((value) => !value),
        },
        {
          id: 'dxf-clear',
          label: 'Clear Drawing Measurements',
          available: ready && measurements.length > 0,
          run: () => setMeasurements([]),
        },
      ],
      [
        ready,
        grid,
        snap,
        panel,
        measurements.length,
        setTool,
        setGrid,
        setSnap,
        setPanel,
        setMeasurements,
      ],
    ),
  );
  const measure = (value: number, squared = false) =>
    formatMeasure(convertUnits(value, sourceUnit, displayUnit, squared), displayUnit, squared);
  const instructions =
    tool === 'inspect'
      ? 'Click geometry to select it · drag to pan · scroll to zoom'
      : tool === 'distance'
        ? 'Pick two points · hold ⇧ to turn off snap'
        : tool === 'angle'
          ? 'Pick first point, vertex, then last point'
          : 'Pick boundary points · ↩ or double-click to finish · Esc cancels';
  const latest = measurements.at(-1);
  useSelectionReader(() => {
    if (!drawing || (!selected && !latest && !group)) return;
    const value = latest && measurementValue(latest);
    const lines = [
      selected && 'Entity ' + selected.id + ' · ' + selected.type + ' · Layer ' + selected.layer,
      drawing.format && 'Format ' + drawing.format,
      group && group.label + ' · ' + group.description,
      selected?.plot?.description,
      selected?.plot?.ref && 'Component ' + selected.plot.ref,
      selected?.plot?.net && 'Net ' + selected.plot.net,
      selected?.plot?.width && 'Width ' + measure(selected.plot.width),
      selected?.text?.value,
      selected?.length !== undefined && 'Length ' + measure(selected.length),
      selected?.radius !== undefined && 'Radius ' + measure(selected.radius),
      selected?.area !== undefined && 'Area ' + measure(selected.area, true),
      selected?.approximate && 'Dimensions are approximate.',
      latest &&
        value !== undefined &&
        'Latest ' +
          latest.tool +
          ' · ' +
          (latest.tool === 'angle'
            ? value.toFixed(2) + '°'
            : measure(value, latest.tool === 'area')),
    ];
    return {
      name: (drawing.format ?? 'DXF') + ' selection',
      text: lines.filter(Boolean).join('\n'),
      anchor: {
        kind: 'dxf',
        entities: selected ? [selected.id] : (group?.ids.slice(0, 5000) ?? []),
        measure: latest
          ? [
              {
                tool: latest.tool,
                points: latest.points.map((p) => [p.x, p.y] as [number, number]),
              },
            ]
          : undefined,
      },
    };
  });
  return (
    <div
      className="dxf-viewer"
      data-drawing-format={drawing?.format}
      data-dxf-units={sourceUnit}
      data-dxf-entities={drawing?.entities.length}
    >
      <PreviewToolbar context={context}>
        <IconButton
          {...headerItem('fit', 3, ['preview.dxf-frame'])}
          icon="fit"
          label="Fit drawing"
          disabled={!ready}
          onClick={() => session.current?.frame()}
        />
        <ChoiceButton
          label="Drawing tool"
          disabled={!ready}
          value={tool}
          choices={[
            { value: 'inspect', label: 'Select' },
            { value: 'distance', label: 'Distance' },
            { value: 'angle', label: 'Angle' },
            { value: 'area', label: 'Area' },
          ]}
          onChoose={(value) => setTool(value as Tool)}
        />
        <button
          {...headerItem('snap', 5, ['preview.dxf-snap'])}
          aria-pressed={snap}
          className={snap ? 'selected' : ''}
          disabled={!ready}
          onClick={() => setSnap(!snap)}
        >
          Snap
        </button>
        {/* Essential leaves the drawing grid to "…" */}
        {context.toolbar !== 'essential' && (
          <IconButton
            {...headerItem('grid', 7, ['preview.dxf-grid'])}
            icon="grid-lines"
            label={grid ? 'Hide drawing grid' : 'Show drawing grid'}
            aria-pressed={grid}
            disabled={!ready}
            onClick={() => setGrid(!grid)}
          />
        )}
        <IconButton
          {...headerItem('details', 6, ['preview.dxf-panel'])}
          icon="details"
          label={panel ? 'Hide drawing details' : 'Show drawing details'}
          aria-pressed={panel}
          disabled={!ready}
          onClick={() => setPanel(!panel)}
        />
      </PreviewToolbar>
      <div className="dxf-content">
        <div className="dxf-stage" ref={stage} {...pinchZooms}>
          <canvas
            ref={canvas}
            tabIndex={0}
            aria-label={
              (drawing?.format ?? 'DXF drawing') +
              '. Click to select or measure, drag to pan, scroll to zoom. Home fits the drawing. Return finishes an area and Esc cancels.'
            }
          />
          {!drawing && !error && (
            <div className="preview-overlay">
              <Loading label="Loading drawing…" />
            </div>
          )}
          {error && (
            <div className="preview-overlay">
              <PreviewFailure
                context={context}
                icon="drawing"
                title="Can't show this drawing"
                detail={error}
              />
            </div>
          )}
          {ready && (selected || measurements.length > 0 || draft > 0) && (
            <div className="dxf-readout" aria-live="polite">
              {selected && (
                <span>
                  <strong>{selected.type}</strong> · {selected.layer}
                  {selected.plot?.description && ' · ' + selected.plot.description}
                  {selected.plot?.net && ' · Net ' + selected.plot.net}
                  {!!selected.plot?.width && ' · Width ' + measure(selected.plot.width)}
                  {selected.length !== undefined
                    ? ` · ${selected.approximate ? '≈ ' : ''}${measure(selected.length)}`
                    : ''}
                  {selected.radius !== undefined ? ` · R ${measure(selected.radius)}` : ''}
                  {selected.axes
                    ? ` · axes ${measure(selected.axes[0] * 2)} × ${measure(selected.axes[1] * 2)}`
                    : ''}
                  {selected.area !== undefined ? ` · ${measure(selected.area, true)}` : ''}
                </span>
              )}
              {latest && (
                <span data-dxf-last-measurement>
                  <strong>
                    {latest.tool === 'angle'
                      ? 'Angle'
                      : latest.tool === 'area'
                        ? 'Area'
                        : 'Distance'}
                  </strong>{' '}
                  ·{' '}
                  {(() => {
                    const value = measurementValue(latest);
                    return value === undefined
                      ? 'Pick distinct points'
                      : latest.tool === 'angle'
                        ? `${value.toFixed(2)}°`
                        : measure(value, latest.tool === 'area');
                  })()}
                </span>
              )}
              {draft > 0 && <span>{plural(draft, 'point')}</span>}
            </div>
          )}
        </div>
        {panel && ready && (
          <aside className="dxf-details" aria-label="Drawing details">
            <header>
              <strong>{drawing.format ?? 'Drawing'}</strong>
              <IconButton
                icon="close"
                label="Close drawing details"
                onClick={() => setPanel(false)}
              />
            </header>
            {!!groups.length && (
              <label className="drawing-find">
                Find component or net
                <ChoiceButton
                  label="Find component or net"
                  value={target}
                  choices={[{ value: '', label: 'All geometry' }, ...groups]}
                  onChoose={(value) => {
                    const item = groups.find((g) => g.value === value);
                    if (item)
                      setHidden(
                        options.hiddenLayers.filter((layer) => !item.layers.includes(layer)),
                      );
                    else session.current?.frame();
                    setTarget(value);
                  }}
                />
                {group && <span className="muted">{group.description}</span>}
              </label>
            )}
            <label>
              Measurement units
              <ChoiceButton
                label="Drawing measurement units"
                value={display}
                choices={[
                  { value: 'drawing', label: `From file (${unitInfo(sourceUnit).symbol})` },
                  ...units
                    .filter((u) => [1, 2, 4, 5, 6].includes(u.id))
                    .map((u) => ({ value: String(u.id), label: u.label })),
                ]}
                onChoose={setDisplay}
              />
            </label>
            {!sourceUnit && (
              <p className="muted">
                This file doesn't name its units. Choosing a unit labels its coordinates; the
                drawing keeps its size.
              </p>
            )}
            <p className="muted">
              {plural(drawing.entities.length, 'object')} ·{' '}
              {measure(drawing.bounds.max.x - drawing.bounds.min.x)} ×{' '}
              {measure(drawing.bounds.max.y - drawing.bounds.min.y)}
            </p>
            <strong>Layers</strong>
            {drawing.layers.map((layer) => (
              <label className="dxf-layer" key={layer.name}>
                <input
                  type="checkbox"
                  checked={!options.hiddenLayers.includes(layer.name)}
                  onChange={(event) =>
                    setHidden(
                      event.target.checked
                        ? options.hiddenLayers.filter((name) => name !== layer.name)
                        : [...options.hiddenLayers, layer.name],
                    )
                  }
                />
                <span title={layer.name}>{layer.name}</span>
                <span className="muted">{layer.count}</span>
              </label>
            ))}
            <div className="dxf-section-heading">
              <strong>Measurements</strong>
              <button disabled={!measurements.length} onClick={() => setMeasurements([])}>
                Clear
              </button>
            </div>
            {!measurements.length && (
              <p className="muted">
                Choose Distance, Angle or Area and pick points on the drawing.
              </p>
            )}
            {measurements.map((item, index) => {
              const value = measurementValue(item);
              return (
                <div className="dxf-measurement" key={item.id}>
                  <span>
                    <strong>
                      {index + 1}.{' '}
                      {item.tool === 'angle' ? 'Angle' : item.tool === 'area' ? 'Area' : 'Distance'}
                    </strong>
                    <span>
                      {value === undefined
                        ? 'Undefined'
                        : item.tool === 'angle'
                          ? `${value.toFixed(2)}°`
                          : measure(value, item.tool === 'area')}
                    </span>
                    {item.tool === 'distance' && (
                      <small className="muted">
                        ΔX {measure(Math.abs((item.points[1]?.x ?? 0) - (item.points[0]?.x ?? 0)))}{' '}
                        · ΔY{' '}
                        {measure(Math.abs((item.points[1]?.y ?? 0) - (item.points[0]?.y ?? 0)))}
                      </small>
                    )}
                  </span>
                  <IconButton
                    icon="close"
                    label={`Remove measurement ${index + 1}`}
                    onClick={() =>
                      setMeasurements((items) => items.filter((m) => m.id !== item.id))
                    }
                  />
                </div>
              );
            })}
            {measurements.length >= 100 && (
              <p className="muted">
                You can keep up to 100 measurements. Remove one or choose Clear to add more.
              </p>
            )}
            {drawing.warnings.length > 0 && (
              <>
                <strong>Not shown</strong>
                {drawing.warnings.map((warning) => (
                  <p className="muted" key={warning}>
                    {warning}
                  </p>
                ))}
              </>
            )}
          </aside>
        )}
      </div>
      {ready && (
        <footer className="dxf-info">
          <div className="dxf-guidance">
            <span title={instructions}>
              {drawing.format ? (group?.label ?? drawing.format) + ' · ' : ''}
              {instructions}
            </span>
            <span className="dxf-units">
              {unitInfo(displayUnit).symbol}
              {displayUnit !== sourceUnit &&
                sourceUnit !== 0 &&
                ` · file ${unitInfo(sourceUnit).symbol}`}
            </span>
          </div>
          {draft > 0 && (
            <span className="dxf-draft-controls">
              {tool === 'area' && (
                <button disabled={draft < 3} onClick={() => session.current?.finish()}>
                  Finish area
                </button>
              )}
              <IconButton
                icon="close"
                label="Cancel measurement"
                onClick={() => session.current?.cancel()}
              />
            </span>
          )}
          {drawing.warnings.length > 0 && (
            <button onClick={() => setPanel(true)}>
              {drawing.warnings.length}{' '}
              {drawing.warnings.length === 1 ? 'limitation' : 'limitations'}
            </button>
          )}
        </footer>
      )}
    </div>
  );
}

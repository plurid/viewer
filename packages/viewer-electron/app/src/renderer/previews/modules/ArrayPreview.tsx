import { measured, tr } from '@/domain/language/text';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { useEffect, useMemo, useState } from 'react';
import type { GridInfo, GridSlice } from '@/domain/previews/arrays/grid';
import type { PreviewContext } from '@/renderer/previews/contracts';
import {
  PreviewToolbar,
  usePreviewCommands,
  useSelectionReader,
} from '@/renderer/previews/controls';
import { usePreviewState } from '@/renderer/previews/state';
import { Loading } from '@/renderer/ui/primitives';
import { PreviewFailure } from '@/renderer/previews/PreviewFailure';
import { Field, type Palette } from '@/renderer/previews/arrays/Field';
import type { ArraySession } from '@/renderer/previews/arrays/session';
import { useArrays, useSlice } from '@/renderer/previews/arrays/use-arrays';
import '@/renderer/previews/arrays/array.css';

const initial = { dataset: 0, slice: 0, x: 0, y: 0 };
type Position = typeof initial;
const within = (n: number, max: number) => (Number.isInteger(n) && n >= 0 && n < max ? n : 0);
const valueLabel = (n: number) => (Number.isFinite(n) ? String(n) : 'Missing');
function Value({
  info,
  position,
  data,
  palette,
}: {
  info: GridInfo;
  position: Position;
  data: GridSlice;
  palette: Palette;
}) {
  const { x, y } = position;
  const value = valueLabel(data.values[y * info.width + x]!);
  useSelectionReader(() => ({
    name: info.format + ' · ' + info.label,
    text: [
      info.format +
        ' · ' +
        info.label +
        ' · ' +
        info.type +
        ' · ' +
        measured(info.shape.join(' × ')),
      tr('Slice {slice} of {total}, x = {x}, y = {y} (counted from 0)', {
        slice: position.slice + 1,
        total: info.frames,
        x,
        y,
      }),
      tr('Value = {value}', { value: [value, info.units].filter(Boolean).join(' ') }),
    ].join('\n'),
    anchor: { kind: 'array', ...position },
  }));
  const low = info.inverted ? data.max : data.min,
    high = info.inverted ? data.min : data.max;
  return (
    <div className="array-values tabular">
      <output aria-label={tr('Selected value')}>
        <span className="muted">
          x {x} · y {y}
        </span>
        <strong>{value}</strong> {info.units}
      </output>
      {data.finite ? (
        <span className="array-range" aria-label={tr('Slice range')}>
          {valueLabel(low)}
          <span className={'array-scale ' + palette.toLowerCase()} />
          {valueLabel(high)}
        </span>
      ) : (
        <span>{tr('No finite values')}</span>
      )}
    </div>
  );
}

function ArrayView({
  context,
  session,
  fields,
}: {
  context: PreviewContext;
  session: ArraySession;
  fields: GridInfo[];
}) {
  const anchor = context.evidence?.anchor;
  const [saved, save] = usePreviewState(context, 'array.view', initial);
  const [color, setColor] = useState<Palette>(fields[0]!.medical ? 'Grayscale' : 'Color');
  useEffect(() => {
    if (anchor?.kind === 'array') {
      const { dataset, slice, x, y } = anchor;
      save({ dataset, slice, x, y });
    }
  }, [anchor, save]);
  const dataset = within(saved?.dataset, fields.length);
  const info = fields[dataset]!;
  const slice = within(saved?.slice, info.frames);
  const position = {
    dataset,
    slice,
    x: within(saved?.x, info.width),
    y: within(saved?.y, info.height),
  };
  const result = useSlice(session, dataset, slice, context.signal);
  const change = (n: number) => save({ ...position, slice: n });
  const palette = info.medical ? 'Grayscale' : color;
  usePreviewCommands(
    context,
    useMemo(
      () => [
        {
          id: 'array-previous',
          label: 'Previous Slice',
          available: slice > 0,
          run: () => save((view) => ({ ...view, slice: slice - 1 })),
        },
        {
          id: 'array-next',
          label: 'Next Slice',
          available: slice + 1 < info.frames,
          run: () => save((view) => ({ ...view, slice: slice + 1 })),
        },
      ],
      [slice, info.frames, save],
    ),
  );
  return (
    <section className="array-reader" aria-label={tr('Numeric array')}>
      <PreviewToolbar context={context}>
        {fields.length > 1 && (
          <ChoiceButton
            label={tr('Dataset')}
            value={String(dataset)}
            choices={fields.map((field, index) => ({ value: String(index), label: field.label }))}
            onChoose={(value) => save({ ...initial, dataset: Number(value) })}
          />
        )}
        {info.frames > 1 && (
          <>
            <button
              aria-label={tr('Previous slice')}
              title={tr('Previous slice')}
              disabled={!slice}
              onClick={() => change(slice - 1)}
            >
              {tr('Previous')}
            </button>
            <span className="array-current tabular">
              {tr('Slice')} {slice + 1} / {info.frames}
            </span>
            <button
              aria-label={tr('Next slice')}
              title={tr('Next slice')}
              disabled={slice + 1 >= info.frames}
              onClick={() => change(slice + 1)}
            >
              {tr('Next')}
            </button>
          </>
        )}
        {info.height > 1 && !info.medical && (
          <button
            aria-pressed={palette === 'Grayscale'}
            onClick={() => setColor(palette === 'Grayscale' ? 'Color' : 'Grayscale')}
          >
            {tr('Grayscale')}
          </button>
        )}
        <span data-header-detail="">
          {info.format + ' · ' + info.type + ' · ' + measured(info.shape.join(' × '))}
        </span>
      </PreviewToolbar>
      {info.medical && (
        <p className="inline-warning">
          {tr(
            'For reference only. Unsuitable for diagnosis. Stored pixel order, automatic contrast. Pixels may contain identifiers.',
          )}
        </p>
      )}
      <div className="array-heading">
        <strong>
          {info.format} · {info.label}
        </strong>
        <span className="muted tabular">
          {measured(info.shape.join(' × '))} · {info.type}
        </span>
      </div>
      {!result ? (
        <Loading label={tr('Reading slice…')} />
      ) : 'error' in result ? (
        <PreviewFailure context={context} title={tr('Can’t read slice')} detail={result.error} />
      ) : (
        <>
          <Field
            info={info}
            position={position}
            slice={result.data}
            palette={palette}
            choose={(cell) => save({ ...position, ...cell })}
          />
          <Value info={info} position={position} data={result.data} palette={palette} />
        </>
      )}
      {info.frames > 1 && (
        <input
          className="array-scrub"
          type="range"
          min={1}
          max={info.frames}
          step={1}
          value={slice + 1}
          aria-label={tr('Slice')}
          onChange={(event) => change(Number(event.target.value) - 1)}
        />
      )}
    </section>
  );
}
export default function ArrayPreview(context: PreviewContext) {
  const opened = useArrays(context);
  if (!opened) return <Loading label={tr('Reading array…')} />;
  if ('error' in opened)
    return (
      <PreviewFailure context={context} title={tr('Can’t read array')} detail={opened.error} />
    );
  return (
    <ArrayView key={opened.id} context={context} fields={opened.info} session={opened.session} />
  );
}

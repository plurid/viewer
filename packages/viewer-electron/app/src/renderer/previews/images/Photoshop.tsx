import { measured, tr, trMessage } from '@/domain/language/text';
import type { ReactNode } from 'react';
import { useEffect, useMemo } from 'react';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { IconButton, Loading } from '@/renderer/ui/primitives';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { usePreviewState } from '@/renderer/previews/state';
import { useSeries, useSeriesItem } from '@/renderer/previews/binary/use-series';
import { openLayers, type LayerInfo } from './layer-session';
import { BitmapView } from './BitmapView';
import './photoshop.css';

function describe(item: LayerInfo) {
  return [
    ...(!item.visible ? [tr('Hidden')] : []),
    item.raster
      ? measured(item.width + ' × ' + item.height + ' px')
      : item.section
        ? tr('Group')
        : tr('No saved pixels'),
    Math.round((100 * item.opacity) / 255) + '%',
    ...(item.mask ? [tr('Mask')] : []),
    ...(item.clipped ? [tr('Clipping')] : []),
  ].join(' · ');
}

function Raster({
  context,
  session,
  index,
  label,
}: {
  context: PreviewContext;
  session: ReturnType<typeof openLayers>;
  index: number;
  label: string;
}) {
  const item = useSeriesItem(
    session,
    0,
    index,
    context.signal,
    tr('Viewer couldn’t read this layer.'),
  );
  if (!item) return <Loading label={tr('Reading layer…')} />;
  if ('error' in item) return <p className="layer-message">{trMessage(item.error)}</p>;
  return (
    <BitmapView
      context={context}
      bitmap={item.data}
      part={{ kind: 'layer', index: index + 1 }}
      label={label}
    />
  );
}

export function Photoshop({ context, children }: { context: PreviewContext; children: ReactNode }) {
  const opened = useSeries(context, openLayers, tr('Viewer couldn’t read these layers.'));
  const layers = opened && 'info' in opened ? opened.info : undefined;
  const [stored, save] = usePreviewState(context, 'image.layer', 0);
  const target = context.evidence?.anchor;
  useEffect(() => {
    if (target?.kind === 'image') save(target.part?.kind === 'layer' ? target.part.index : 0);
  }, [target, save]);
  const choices = useMemo(
    () => [
      { label: tr('Saved composite'), value: '0' },
      ...(layers ?? []).map((item, index) => ({
        label: item.name || tr('Layer {value}', { value: index + 1 }),
        value: String(index + 1),
        detail: describe(item),
      })),
    ],
    [layers],
  );
  const selected = Number.isInteger(stored) && choices[stored] ? stored : 0;
  const layer = layers?.[selected - 1];
  const label = choices[selected]!.label;
  return (
    <div className="photoshop-view" data-layer={selected}>
      {opened && 'error' in opened && (
        <p className="layer-message muted">{trMessage(opened.error)}</p>
      )}
      {!!layers?.length && (
        <div className="layer-toolbar">
          <IconButton
            icon="left"
            label={tr('Previous layer')}
            disabled={!selected}
            onClick={() => save(selected - 1)}
          />
          <ChoiceButton
            label={tr('Layer')}
            value={String(selected)}
            choices={choices}
            onChoose={(value) => save(Number(value))}
          />
          <IconButton
            icon="right"
            label={tr('Next layer')}
            disabled={selected >= layers.length}
            onClick={() => save(selected + 1)}
          />
          {layer ? (
            <button onClick={() => save(0)}>{tr('Show Composite')}</button>
          ) : (
            <span className="muted">
              {layers.length === 1 ? tr('1 layer') : tr('{count} layers', { count: layers.length })}
            </span>
          )}
        </div>
      )}
      {layer && opened && 'session' in opened ? (
        <>
          <div className="layer-description muted">
            {describe(layer)}
            {layer.raster && tr(' · Isolated pixels')}
          </div>
          {layer.raster ? (
            <Raster
              context={context}
              session={opened.session}
              index={selected - 1}
              label={tr('Layer {selected} · {label} · {describe}', {
                selected,
                label,
                describe: describe(layer),
              })}
            />
          ) : (
            <p className="layer-message">
              {tr('This layer has no saved pixels to show separately.')}
            </p>
          )}
        </>
      ) : (
        children
      )}
    </div>
  );
}

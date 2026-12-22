import { tr } from '@/domain/language/text';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { useMemo } from 'react';
import {
  featureMetrics,
  projectMap,
  readMap,
  type MapDocument,
  type MapFeature,
} from '@/domain/previews/maps/geometry';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { useSelectionReader } from '@/renderer/previews/controls';
import { usePreviewState } from '@/renderer/previews/state';
import { plural } from '@/domain/plural';
import { copyText, report } from '@/renderer/state/store';
import TextPreview from './TextPreview';
import { MapCanvas } from '@/renderer/previews/maps/MapCanvas';
import './map.css';

const distance = (n: number) => (n >= 1000 ? (n / 1000).toFixed(2) + ' km' : n.toFixed(1) + ' m');
const coordinates = ([x, y]: readonly number[] | readonly [number, number, number?]) =>
  y!.toFixed(5) + '°, ' + x!.toFixed(5) + '°';

function summary(feature: MapFeature) {
  const metrics = featureMetrics(feature);
  const position = coordinates(feature.paths[0]![0]!);
  const facts = [plural(metrics.points, 'point', 'points')];
  if (metrics.distance)
    facts.push(
      (feature.kind === 'polygon' ? tr('Boundary ≈ ') : '≈ ') + distance(metrics.distance),
    );
  if (metrics.elevation) {
    const { low, high } = metrics.elevation;
    facts.push(
      low === high
        ? tr('Elevation {low} m', { low: low.toFixed(1) })
        : tr('Elevation {low} to {high} m', { low: low.toFixed(1), high: high.toFixed(1) }),
    );
  }
  const text = [
    feature.name,
    feature.kind,
    ...facts,
    tr('First point (lat, lon) ') + position,
    ...feature.details.map(([k, v]) => k + ' = ' + v),
  ].join('\n');
  return { text, facts, position };
}

function Inspector({ map, context }: { map: MapDocument; context: PreviewContext }) {
  const { features } = map;
  const [index, select] = usePreviewState(context, 'map.feature', 0);
  const selected = Number.isInteger(index) && features[index] ? index : 0;
  const feature = features[selected]!;
  const choices = useMemo(
    () =>
      features.map((item, index) => ({
        label: item.name,
        value: String(index),
        detail: coordinates(item.paths[0]![0]!),
      })),
    [features],
  );
  const projection = useMemo(() => projectMap(features), [features]);
  const { text, facts, position } = useMemo(() => summary(feature), [feature]);
  useSelectionReader(() => ({ name: 'Map feature', text }));
  return (
    <section className="map-viewer" aria-label={tr('Map')}>
      <div className="map-bar">
        <ChoiceButton
          label={tr('Map feature')}
          value={String(selected)}
          choices={choices}
          onChoose={(value) => select(Number(value))}
        />
        <span className="muted">{plural(features.length, 'feature', 'features')}</span>
      </div>
      <MapCanvas features={features} selected={selected} select={select} projection={projection} />
      <div className="map-details">
        <div>
          <strong>{feature.name}</strong>
          <span className="muted tabular">{facts.join(' · ')}</span>
        </div>
        <div>
          <span className="tabular">
            {feature.kind === 'point' ? '' : tr('Start · ')}
            {position}
          </span>
          <button onClick={() => void copyText(text).catch(report)}>{tr('Copy Details')}</button>
        </div>
        {feature.details.length > 0 && (
          <details>
            <summary>{tr('Properties')}</summary>
            <dl>
              {feature.details.map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </details>
        )}
        {map.omitted > 0 && (
          <p className="muted">
            {tr('{count} · External content stays offline.', {
              count: plural(map.omitted, 'item omitted', 'items omitted'),
            })}
          </p>
        )}
      </div>
    </section>
  );
}
function MapBody({ text, context }: { text: string; context: PreviewContext }) {
  const extension = context.resource.entry.extension;
  const map = useMemo(() => {
    try {
      return readMap(text, extension);
    } catch {
      return undefined;
    }
  }, [text, extension]);
  if (!map)
    return (
      <p className="inline-warning">
        {tr(
          'Viewer couldn’t draw these coordinates. Open Source to check the file. Maps support up to 3,000 features and 80,000 positions in longitude and latitude.',
        )}
      </p>
    );
  return <Inspector map={map} context={context} />;
}
const readingView = { name: tr('Map'), Body: MapBody };
export default function MapPreview(context: PreviewContext) {
  return <TextPreview {...context} readingView={readingView} />;
}

// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { show } from './support/readers';
import MapPreview from '../src/renderer/previews/modules/MapPreview';

it('lets the user select a feature, zoom and return to it from the tree and source', async () => {
  const text =
    '<gpx><wpt lat="10" lon="12"><name>Trailhead</name></wpt><trk><name>Overlook</name><trkseg><trkpt lat="10" lon="12"/><trkpt lat="11" lon="12"/></trkseg></trk></gpx>';
  const { container } = show(MapPreview, 'Walk.gpx', text);
  const control = await screen.findByRole('button', { name: 'Map feature Trailhead' });
  fireEvent.click(control);
  fireEvent.click(screen.getByRole('menuitemradio', { name: /^Overlook/ }));
  expect(container.querySelector('.map-details')?.textContent).toContain('111.20 km');
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
  expect(container.querySelector('.map-canvas svg')?.getAttribute('viewBox')).not.toBe(
    '0 0 800 450',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Tree' }));
  expect(screen.queryByRole('button', { name: /^Map feature / })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Source' }));
  expect(await screen.findByLabelText('File text')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Map' }));
  expect(await screen.findByRole('button', { name: 'Map feature Overlook' })).toBeTruthy();
});
it('keeps the source reachable when the geometry is unsupported', async () => {
  show(MapPreview, 'Plot.geojson', '{"type":"Point","coordinates":[999,1]}');
  expect(await screen.findByText(/couldn.t draw/i)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Source' }));
  expect(screen.getByLabelText('File text')).toBeTruthy();
});

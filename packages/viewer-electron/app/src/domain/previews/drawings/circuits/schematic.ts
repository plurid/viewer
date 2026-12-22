import type { PlotStyle, Point } from '@/domain/previews/drawings/dxf/math';
import { complex, degrees, Plot, polygon, rectangle, transform } from './plot';
import { atom, child, children, tag, type Form } from './sexpr';
import { position, shape, value } from './kicad-geometry';

const ink = '#bc5948';
const wire = '#168573';
const bus = '#427ac4';
function hidden(item: Form | undefined) {
  return item?.includes('hide') || atom(child(item, 'hide')) === 'yes';
}
function note(plot: Plot, form: Form, style: PlotStyle = {}) {
  const effects = child(form, 'effects');
  const at = child(form, 'at');
  if (!at || hidden(form) || hidden(effects)) return;
  const text = atom(form, tag(form) === 'property' ? 2 : 1).slice(0, 300);
  if (!text) return;
  const center = position(at);
  const height = value(child(child(effects, 'font'), 'size'), 1, 1.27);
  if (height <= 0) return;
  const width = Math.min(300, text.length) * height * 0.6;
  const rotation = value(at, 3, 0) * degrees;
  const align = child(effects, 'justify');
  const x = align?.includes('left') ? 0 : align?.includes('right') ? -width : -width / 2;
  const start = transform(center, rotation, x, -height * 0.36);
  plot.add({
    type: 'Label',
    layer: 'Labels',
    center,
    points: [start, transform(start, rotation, width, height)],
    text: { value: text, height, rotation },
    ...style,
  });
}

function drawSymbol(plot: Plot, symbol: Form, library?: Form) {
  const id = atom(child(symbol, 'lib_id'));
  const properties = children(symbol, 'property');
  const ref = atom(
    properties.find((entry) => atom(entry) === 'Reference'),
    2,
  );
  const part = atom(
    properties.find((entry) => atom(entry) === 'Value'),
    2,
  );
  const at = child(symbol, 'at');
  const center = position(at);
  const angle = value(at, 3, 0) * degrees;
  const mirror = atom(child(symbol, 'mirror'));
  const unit = value(child(symbol, 'unit'), 1, 1);
  const variant = value(child(symbol, 'convert'), 1, 1);
  const local = (x: number, y: number) => {
    const p = transform(center, angle, x, y);
    if (mirror === 'x') p.y = 2 * center.y - p.y;
    if (mirror === 'y') p.x = 2 * center.x - p.x;
    return p;
  };
  const description = [ref, part, id].filter(Boolean).join(' · ');
  for (const field of properties) note(plot, field, { ref, description });
  if (!library) {
    plot.warnings.add('Some symbol definitions are missing. Their positions use markers.');
    plot.add({
      type: 'Missing symbol',
      layer: 'Symbols',
      ref,
      description,
      color: ink,
      points: rectangle(center, 2, 2),
      closed: true,
    });
    return;
  }
  for (const section of children(library, 'symbol')) {
    const fields = /_(\d+)_(\d+)$/u.exec(atom(section));
    if (fields && ![0, unit].includes(Number(fields[1]))) continue;
    if (fields && ![0, variant].includes(Number(fields[2]))) continue;
    for (const item of children(section)) {
      if (tag(item) === 'pin') {
        if (hidden(item)) continue;
        const pos = child(item, 'at');
        const x = value(pos),
          y = value(pos, 2);
        const length = value(child(item, 'length'));
        if (length <= 0) continue;
        const rotation = value(pos, 3, 0) * degrees;
        const number = atom(child(item, 'number')),
          name = atom(child(item, 'name'));
        const points = [
          local(x, y),
          local(x + length * Math.cos(rotation), y + length * Math.sin(rotation)),
        ];
        plot.add({
          type: 'Pin',
          layer: 'Pins',
          points,
          width: 0.18,
          color: ink,
          ref,
          description: [ref, number, name, part].filter(Boolean).join(' · '),
        });
      } else
        shape(plot, item, (p) => local(value(p), value(p, 2)), { ref, description }, 'Symbols');
    }
  }
}

export function readSchematic(root: Form) {
  const plot = new Plot('KiCad schematic');
  const lib = child(root, 'lib_symbols') ?? [];
  const library = new Map(children(lib, 'symbol').map((form) => [atom(form), form]));
  let operations = 0;
  for (const item of children(root)) {
    const type = tag(item);
    const at = child(item, 'at');
    const size = child(item, 'size');
    if (type === 'symbol') {
      const component = library.get(atom(child(item, 'lib_id')));
      operations += component?.length ?? 0;
      if (operations > 1_000_000) throw complex();
      drawSymbol(plot, item, component);
    } else if (type === 'wire' || type === 'bus' || type === 'polyline') {
      const points = children(child(item, 'pts') ?? [], 'xy').map(position);
      const heavy = type === 'bus';
      plot.add({
        type: heavy ? 'Bus' : 'Wire',
        layer: heavy ? 'Buses' : 'Wires',
        points,
        width: heavy ? 0.5 : 0.17,
        color: heavy ? bus : wire,
      });
    } else if (type === 'bus_entry' && size) {
      const start = position(at);
      plot.add({
        type: 'Bus entry',
        layer: 'Buses',
        color: bus,
        points: [start, { x: start.x + value(size), y: start.y - value(size, 2) }],
      });
    } else if (type === 'junction') {
      const center = position(at);
      plot.add({
        type: 'Junction',
        layer: 'Wires',
        center,
        points: polygon(center, value(child(item, 'diameter'), 1, 0) || 0.95),
        color: wire,
        fill: true,
      });
    } else if (type === 'no_connect') {
      const center = position(at);
      for (const dy of [-0.5, 0.5]) {
        const points: Point[] = [
          { x: center.x - 0.5, y: center.y - dy },
          { x: center.x + 0.5, y: center.y + dy },
        ];
        plot.add({ type: 'No connection', layer: 'Pins', color: bus, points });
      }
    } else if (type.endsWith('label')) note(plot, item, { net: atom(item) });
    else if (type === 'text') note(plot, item);
    else if (type === 'sheet' && size) {
      const start = position(at);
      const w = value(size),
        h = value(size, 2);
      plot.add({
        type: 'Sheet',
        layer: 'Sheets',
        closed: true,
        color: ink,
        points: rectangle({ x: start.x + w / 2, y: start.y - h / 2 }, w, h),
      });
      for (const label of children(item))
        if (['pin', 'property'].includes(tag(label))) note(plot, label);
      plot.warnings.add('Linked sheets appear by name. Open each sheet separately.');
    } else if (['rectangle', 'circle', 'arc'].includes(type)) shape(plot, item, position);
    else if (['image', 'text_box', 'bezier'].includes(type))
      plot.warnings.add('Some additional graphics are omitted.');
  }
  return plot.finish();
}

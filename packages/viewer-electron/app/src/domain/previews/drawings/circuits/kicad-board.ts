import type { Point } from '@/domain/previews/drawings/dxf/math';
import { degrees, dimension, Plot, polygon, rectangle, transform } from './plot';
import { atom, child, children, tag, type Form } from './sexpr';
import { frame, padOutline, palette, position, shape, value, type Frame } from './kicad-geometry';

function drillHole(item: Form, center: Point, angle: number) {
  const drill = child(item, 'drill');
  if (!drill || !atom(drill) || atom(drill) === '0') return;
  const offset = child(drill, 'offset');
  const at = offset ? transform(center, angle, value(offset), -value(offset, 2)) : center;
  if (atom(drill) === 'oval') {
    const w = value(drill, 2),
      h = value(drill, 3);
    return [rectangle(at, w, h, angle, Math.min(w, h) / 2)];
  }
  return [polygon(at, value(drill))];
}

function label(plot: Plot, form: Form, point: Frame, ref?: string) {
  const at = child(form, 'at');
  const layer = atom(child(form, 'layer'));
  const text = atom(form, tag(form) === 'gr_text' ? 1 : 2);
  if (
    !at ||
    !layer ||
    !text ||
    form.includes('hide') ||
    atom(child(form, 'hide')) === 'yes' ||
    atom(child(child(form, 'effects'), 'hide')) === 'yes'
  )
    return;
  const height = value(child(child(child(form, 'effects'), 'font'), 'size'), 1, 1);
  if (height <= 0) return;
  const rotation = value(at, 3, 0) * degrees;
  const start = point(at);
  const title = text.slice(0, 140);
  const width = title.length * height * 0.6;
  plot.add({
    type: 'Label',
    layer,
    ref,
    color: palette(layer),
    points: [
      transform(start, rotation, -width / 2, -height * 0.4),
      transform(start, rotation, width / 2, height * 0.6),
    ],
    center: start,
    text: { value: title, height, rotation },
  });
}

export function readBoard(root: Form) {
  const board = tag(root) === 'kicad_pcb';
  const plot = new Plot(board ? 'KiCad board' : 'KiCad footprint');
  const names = new Map(children(root, 'net').map((n) => [atom(n), atom(n, 2)]));
  const netName = (item: Form) => {
    const name = child(item, 'net');
    return atom(name, 2) || atom(child(item, 'net_name')) || names.get(atom(name)) || undefined;
  };
  const footprint = (item: Form) => {
    const point = frame(child(item, 'at'));
    const property = (key: string) =>
      atom(
        children(item, 'property').find((p) => atom(p) === key),
        2,
      ) ||
      atom(
        children(item, 'fp_text').find((p) => atom(p) === key.toLowerCase()),
        2,
      );
    const ref = property('Reference') || atom(item);
    const part = property('Value') || atom(item);
    for (const graphic of children(item)) {
      if (tag(graphic).startsWith('fp_') && tag(graphic) !== 'fp_text')
        shape(plot, graphic, point, { ref });
      if (tag(graphic) === 'fp_text' || tag(graphic) === 'property')
        label(plot, graphic, point, ref);
    }
    for (const pad of children(item, 'pad')) {
      const size = child(pad, 'size');
      const w = dimension(value(size)),
        h = dimension(value(size, 2));
      const kind = atom(pad, 3);
      if (!['rect', 'oval', 'roundrect', 'circle'].includes(kind))
        plot.warnings.add('Custom and trapezoid pads use their base rectangles.');
      const at = child(pad, 'at');
      const angle = value(at, 3, 0) * degrees;
      const center = point(at);
      const points = padOutline(
        kind,
        center,
        w,
        h,
        angle,
        value(child(pad, 'roundrect_rratio'), 1, 0.25),
      );
      const layers = child(pad, 'layers');
      const copper = layers?.find((key) => typeof key === 'string' && key.endsWith('.Cu'));
      const layer =
        copper === '*.Cu'
          ? 'Through holes'
          : typeof copper === 'string'
            ? copper
            : atom(layers) || 'Pads';
      const holes = drillHole(pad, center, angle);
      const description = [ref, atom(pad), part].filter(Boolean).join(' · ');
      plot.add({
        type: 'Pad',
        layer,
        center,
        points,
        holes,
        color: '#c9942c',
        fill: true,
        ref,
        net: netName(pad),
        description,
      });
    }
  };

  if (!board) footprint(root);
  else {
    for (const zone of children(root, 'zone')) {
      const filled = children(zone, 'filled_polygon');
      const layer = atom(child(zone, 'layer')) || atom(child(zone, 'layers')) || 'Zones';
      const net = netName(zone);
      if (!filled.length) plot.warnings.add('Zones without saved fills show outlines only.');
      for (const polygon of filled.length ? filled : children(zone, 'polygon'))
        shape(plot, polygon, position, { net }, layer);
    }
    for (const form of children(root)) {
      const what = tag(form);
      if (what === 'segment' || what === 'arc') shape(plot, form, position, { net: netName(form) });
      else if (what === 'via') {
        const center = position(child(form, 'at'));
        const diameter = value(child(form, 'size'));
        const holes = drillHole(form, center, 0);
        plot.add({
          type: 'Via',
          layer: 'Vias',
          center,
          points: polygon(center, diameter),
          net: netName(form),
          fill: true,
          holes,
          color: '#bd8b28',
        });
      } else if (what === 'gr_text') label(plot, form, position);
      else if (what.startsWith('gr_')) shape(plot, form, position);
      else if (['dimension', 'image', 'target', 'generated'].includes(what))
        plot.warnings.add('Additional annotations or generated objects may be omitted.');
    }
    for (const form of children(root))
      if (['footprint', 'module'].includes(tag(form))) footprint(form);
  }
  return plot.finish();
}

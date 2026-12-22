import { tr } from '@/domain/language/text';
import type { Point } from '@/domain/previews/drawings/dxf/math';
import { complex, dimension, invalid, Plot, polygon, unsupported } from './plot';
import { badFormat, incomplete, PlotFormat, units } from './plot-format';

export function readDrill(text: string) {
  if (/[\u0000-\u0008\u000e-\u001f]/u.test(text)) throw unsupported();
  const plot = new Plot('Excellon drill');
  const tools = new Map<number, { width: number; layer: string }>();
  const format = new PlotFormat();
  let type = 'Drills',
    tool = -1;
  let header = false,
    complete = false,
    explicit = false;
  let mode = 5,
    cutting = false;
  let pos: Point = { x: 0, y: 0 };
  const at = (data: string) => {
    const coords = /^(?:X([+-]?[\d.]+))?(?:Y([+-]?[\d.]+))?$/u.exec(data);
    if (!coords || (!coords[1] && !coords[2])) throw badFormat();
    if (!explicit && coords.slice(1).some((n) => n && n !== '0' && !n.includes('.'))) {
      plot.warnings.add(
        'The file omits decimal precision. Fixed coordinates use ' +
          format.integer +
          '.' +
          format.precision +
          ' format.',
      );
    }
    return { x: format.number(coords[1], pos.x), y: format.number(coords[2], pos.y) };
  };
  let count = 0;
  for (const match of text.matchAll(/[^\r\n]+/gu)) {
    if (++count > 300000 || match[0].length > 16000) throw complex();
    let line = match[0].toUpperCase().replace(/\s/gu, '');
    if (line.startsWith(';')) {
      const decimal = /^;(?:FILE_FORMAT|FORMAT)[:=]([1-6])[.:]([1-7])(?:\/|$)/u.exec(line);
      if (decimal) {
        format.integer = Number(decimal[1]);
        format.precision = Number(decimal[2]);
        explicit = true;
      }
      if (line.startsWith(';TYPE=')) type = line.slice(6, 80).replaceAll('_', ' ');
      continue;
    }
    line = line.split(';')[0]!;
    if (line === 'M48') {
      header = true;
      continue;
    }
    if (!line || ['%', 'M95', 'G90', 'ICI,OFF', 'G93X0Y0', 'FMAT,2', 'FMAT,1'].includes(line))
      continue;
    if (line === 'M30' || line === 'M00') {
      complete = true;
      break;
    }
    const unit = /^(INCH|METRIC|M71|M72)(?:,(LZ|TZ))?(?:,(0+)\.(0+))?$/u.exec(line);
    if (unit) {
      format.scale = units(unit[1] === 'M72' ? 'INCH' : unit[1]!);
      if (unit[2]) format.trailing = unit[2] === 'LZ';
      if (unit[3] && unit[4]) {
        format.integer = unit[3].length;
        format.precision = unit[4].length;
        if (format.integer > 6 || format.precision > 7) throw badFormat();
        explicit = true;
      } else if (!explicit) {
        format.integer = format.scale === 1 ? 3 : 2;
        format.precision = format.scale === 1 ? 3 : 4;
      }
      continue;
    }
    const selected = /^T(\d{1,5})(?:[FS][\d.]+)*(?:C([\d.]+))?(?:[FS][\d.]+)*$/u.exec(line);
    if (selected) {
      tool = Number(selected[1]);
      if (selected[2])
        tools.set(tool, { width: dimension(Number(selected[2]) * format.scale), layer: type });
      continue;
    }
    if (['M15', 'M16', 'M17'].includes(line)) {
      cutting = line === 'M15';
      continue;
    }
    const code = /^G0?([015])(?=[XY]|$)/u.exec(line);
    if (code) {
      mode = Number(code[1]);
      line = line.slice(code[0].length);
      if (!line) continue;
    }
    const bit = tools.get(tool);
    if (!header || !bit) throw invalid();
    const [first, slot, extra] = line.split('G85');
    if (extra !== undefined) throw invalid();
    let start = pos;
    if (first) pos = at(first);
    if (slot !== undefined) {
      start = pos;
      pos = at(slot);
    } else if (mode === 0 || (mode === 1 && !cutting)) continue;
    const style = {
      layer: bit.layer,
      color: '#308d99',
      description: tr('Tool T{tool} · {Number} mm', { tool, Number: Number(bit.width.toFixed(5)) }),
    };
    if (slot !== undefined || mode === 1) {
      plot.add({ type: 'Slot', ...style, points: [start, pos], width: bit.width });
    } else {
      plot.add({
        type: 'Hole',
        ...style,
        points: polygon(pos, bit.width),
        fill: true,
        center: pos,
        radius: bit.width / 2,
      });
    }
  }
  if (!complete) throw incomplete();
  return plot.finish();
}

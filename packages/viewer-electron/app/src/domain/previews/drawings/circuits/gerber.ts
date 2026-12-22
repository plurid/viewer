import { tr } from '@/domain/language/text';
import { distance, type Point } from '@/domain/previews/drawings/dxf/math';
import { aperture, flash } from './apertures';
import { arc, complex, invalid, Plot } from './plot';
import { badFormat, incomplete, PlotFormat, units } from './plot-format';

function* commands(text: string) {
  let index = 0;
  let count = 0;
  while (index < text.length) {
    if (/\s/u.test(text[index]!)) {
      index++;
      continue;
    }
    const parameter = text[index] === '%';
    const end = text.indexOf(parameter ? '%' : '*', index + 1);
    if (end < 0) throw incomplete();
    const block = text.slice(parameter ? index + 1 : index, end).trim();
    index = end + 1;
    if (/^(?:G0?4|AM)/u.test(block)) continue;
    if (block.length > 65536) throw complex();
    for (const token of block.split('*')) {
      if (++count > 600000) throw complex();
      const command = token.trim();
      if (command) yield command;
    }
  }
}

function interpolate(
  start: Point,
  end: Point,
  center: Point,
  cw: boolean,
  format: PlotFormat,
  plot: Plot,
) {
  const a = distance(start, center),
    b = distance(end, center);
  const mismatch = Math.abs(a - b);
  if (mismatch < 1e-8) return arc(start, end, center, cw);
  if (mismatch > Math.min(0.1, (2.5 * format.scale) / 10 ** format.precision)) throw invalid();
  plot.warnings.add('Some arc radii are approximate due to coordinate rounding.');
  return { ...arc(start, end, center, cw, mismatch), approximate: true };
}

export function readGerber(text: string) {
  const format = new PlotFormat();
  const plot = new Plot('Gerber');
  const tools = new Map<number, ReturnType<typeof aperture>>();
  let layer = 'Plot',
    net: string | undefined,
    ref: string | undefined;
  let negative = false,
    clear = false,
    complete = false;
  let pos: Point = { x: 0, y: 0 };
  let mode = 1,
    toolID = 0,
    last = 2,
    single = false;
  let region: Point[][] | undefined;
  let regionPoints = 0;
  for (let command of commands(text)) {
    if (/^M0?2$/u.test(command)) {
      complete = true;
      break;
    }
    const unit = /^MO(MM|IN)$/u.exec(command);
    if (unit) {
      format.scale = units(unit[1]!);
      continue;
    }
    if (command.startsWith('FS')) {
      const match = /^FS([LT]?)A(?:N\d+)?X([1-6])([1-7])Y([1-6])([1-7])(?:D\d+)?$/u.exec(command);
      if (!match || match[2] !== match[4] || match[3] !== match[5]) throw badFormat();
      format.trailing = match[1] === 'T';
      format.integer = Number(match[2]);
      format.precision = Number(match[3]);
      continue;
    }
    const definition = /^ADD(\d{1,8})([^,]+)(?:,(.*))?$/u.exec(command);
    if (definition) {
      if (tools.size >= 10000) throw complex();
      tools.set(Number(definition[1]), aperture(definition[2]!, definition[3], format.scale));
      continue;
    }
    if (command.startsWith('TF.FileFunction,')) {
      layer = command.slice(16).split(',').join(' · ').slice(0, 200);
      continue;
    }
    if (command.startsWith('TO.N,')) {
      net = command.slice(5, 205);
      continue;
    }
    if (command.startsWith('TO.C,')) {
      ref = command.slice(5, 205);
      continue;
    }
    if (command.startsWith('TD')) {
      if (command === 'TD' || command === 'TD.N') net = undefined;
      if (command === 'TD' || command === 'TD.C') ref = undefined;
      continue;
    }
    if (command.startsWith('LN')) {
      layer = command.slice(2, 202) || layer;
      continue;
    }
    if (
      /^(?:IN|TF|TA|TO|ASAXBY|OF[A0.]+B0(?:\.0+)?$|SFA1(?:\.0+)?B1(?:\.0+)?$|MIA0B0$|IR0$|LMN$|LR0$|LS1$)/u.test(
        command,
      )
    )
      continue;
    if (command === 'IPPOS' || command === 'IPNEG') {
      negative = command === 'IPNEG';
      if (negative) plot.warnings.add('Negative film is shown within the plotted bounds.');
      continue;
    }
    if (command === 'LPD' || command === 'LPC') {
      clear = command === 'LPC';
      continue;
    }
    while (command.startsWith('G')) {
      const code = /^G(\d{1,3})/u.exec(command);
      if (!code) throw badFormat();
      command = command.slice(code[0].length);
      const n = Number(code[1]);
      if (n >= 1 && n <= 3) mode = n;
      else if (n === 74 || n === 75) single = n === 74;
      else if (n === 70 || n === 71) format.scale = n === 70 ? 25.4 : 1;
      else if (n === 36 && !region) {
        region = [];
        regionPoints = 0;
      } else if (n === 37 && region) {
        const [points, ...holes] = region.filter((path) => path.length >= 3);
        if (!points) throw invalid();
        plot.add({
          type: 'Region',
          layer,
          points,
          holes,
          color: '#c48929',
          fill: true,
          clear,
          ref,
          net,
        });
        region = undefined;
      } else if (![54, 90].includes(n)) throw badFormat();
    }
    if (!command) continue;
    const match =
      /^(?:X([+-]?[\d.]+))?(?:Y([+-]?[\d.]+))?(?:I([+-]?[\d.]+))?(?:J([+-]?[\d.]+))?(?:D(\d+))?$/u.exec(
        command,
      );
    if (!match) throw badFormat();
    const [, x, y, i, j, d] = match;
    const action = d === undefined ? last : Number(d);
    if (action >= 10 && !x && !y) {
      toolID = action;
      continue;
    }
    if (![1, 2, 3].includes(action)) throw badFormat();
    last = action;
    const start = pos;
    pos = { x: format.number(x, start.x), y: format.number(y, start.y) };
    if (action === 2) {
      if (region) region.push([pos]);
      continue;
    }
    const center = { x: start.x + format.number(i, 0), y: start.y + format.number(j, 0) };
    const tool = tools.get(toolID);
    if (!region && !tool) {
      if (!tools.has(toolID)) throw invalid();
      plot.warnings.add('Custom aperture macros are omitted.');
      continue;
    }
    const style = {
      layer,
      color: '#c48929',
      clear,
      net,
      ref,
      description: tr('Aperture D{toolID}', { toolID }),
    };
    if (action === 3 && tool && !region) {
      plot.add({ type: 'Flash', ...style, ...flash(pos, tool) });
      continue;
    }
    if (action !== 1 || (mode !== 1 && single)) throw badFormat();
    if (
      mode !== 1 &&
      start.x === center.x &&
      start.y === center.y &&
      start.x === pos.x &&
      start.y === pos.y &&
      !region &&
      tool
    ) {
      plot.warnings.add('Zero radius arcs appear as aperture marks.');
      plot.add({ type: 'Flash', ...style, ...flash(pos, tool), approximate: true });
      continue;
    }
    const line =
      mode === 1
        ? { points: [start, pos] }
        : interpolate(start, pos, center, mode === 2, format, plot);
    if (region) {
      if (!region.length) region.push([start]);
      region.at(-1)!.push(...line.points.slice(1));
      regionPoints += line.points.length;
      if (regionPoints > 300000) throw complex();
    } else if (tool) {
      if (tool.shape !== 'C') plot.warnings.add('Some strokes use an approximate circular width.');
      plot.add({ type: mode === 1 ? 'Track' : 'Arc', ...style, ...line, width: tool.width });
    }
  }
  if (!complete || region) throw incomplete();
  const drawing = plot.finish();
  drawing.negative = negative;
  return drawing;
}

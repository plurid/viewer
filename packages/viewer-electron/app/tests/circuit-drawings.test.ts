import { expect, it } from 'vitest';
import { circuitIndex, insidePlot } from '../src/domain/previews/drawings/circuits/inspect';
import { readCircuit } from '../src/domain/previews/drawings/circuits/read';

it('keeps KiCad pads, footprint transforms, nets, vias and board outlines in millimetres', () => {
  const board = readCircuit(
    `(kicad_pcb (version 20240108)
    (net 1 "VCC") (net 2 "GND")
    (gr_rect (start 0 0) (end 32 22) (stroke (width 0.1)) (layer "Edge.Cuts"))
    (footprint "Example:LED" (at 14.5 10 90) (layer "F.Cu")
      (property "Reference" "D1")
      (property "Value" "Green")
      (pad "A" smd rect (at 2 0 90) (size 2 1) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "VCC"))
      (pad "K" thru_hole circle (at -2 0) (size 2 2) (drill 1) (layers "*.Cu" "*.Mask") (net 2 "GND")))
    (segment (start 14.5 8) (end 18.5 8) (width 0.5) (layer "F.Cu") (net 1))
    (via (at 14.5 12) (size 0.9) (drill 0.4) (layers "F.Cu" "B.Cu") (net 2))
    (arc (start 0 10) (mid 5 5) (end 10 10) (width 0.3) (layer "B.Cu") (net 2))
  )`,
    'kicad_pcb',
  );
  expect(board.units).toBe(4);
  const a = board.entities.find(
    (e) => e.plot?.ref === 'D1' && e.plot.net === 'VCC' && e.type === 'Pad',
  );
  expect(a).toMatchObject({
    layer: 'F.Cu',
    plot: { fill: true, description: expect.stringMatching(/D1.*A.*Green/) },
  });
  expect(a?.bounds.min.x).toBeCloseTo(14);
  expect(a?.bounds.max.y).toBeCloseTo(-7);
  expect(a?.snaps[0]).toEqual({ point: { x: 14.5, y: -8 }, kind: 'Center' });
  expect(board.entities.find((e) => e.type === 'Via')?.plot?.holes).toHaveLength(1);
  expect(board.entities.find((e) => e.type === 'Track')).toMatchObject({
    length: 4,
    plot: { net: 'VCC', width: 0.5 },
  });
  expect(board.entities.find((e) => e.type === 'Arc')?.length).toBeCloseTo(5 * Math.PI);
  expect(board.layers.map((l) => l.name)).toEqual(
    expect.arrayContaining(['Edge.Cuts', 'F.Cu', 'B.Cu']),
  );
  expect(board.warnings).toEqual([]);
  const groups = circuitIndex(board);
  expect(groups.find((row) => row.label === 'Component D1')?.ids).toHaveLength(2);
  const power = groups.find((row) => row.label === 'Net VCC');
  expect(power?.ids).toHaveLength(2);
  expect(power?.description).toContain('4 mm');
  expect(insidePlot(a!, { x: 14.5, y: -8 })).toBe(true);
  const pin = board.entities.find((e) => e.type === 'Pad' && e.plot?.net === 'GND')!;
  expect(insidePlot(pin, { x: 14.5, y: -12 })).toBe(false);
  expect(insidePlot(pin, { x: 14.5, y: -12.8 })).toBe(true);
});

it('bounds malformed circuit input and rejects wrong formats before rendering', () => {
  for (const text of [
    '(kicad_pcb)',
    '(kicad_pcb (segment',
    '(other (net 2 "A"))',
    '('.repeat(2000),
    '(kicad_pcb (gr_rect (start 1e99 1) (end 0 1)))',
  ])
    expect(() => readCircuit(text, 'kicad_pcb')).toThrow();
});

it('shows silkscreen polygons saved with KiCad’s no-stroke width', () => {
  const plot = readCircuit(
    `(kicad_pcb
    (gr_poly (pts (xy 0 0) (xy 0 3) (xy 1 4)) (fill yes) (stroke (width -0.000001)) (layer "F.SilkS")))`,
    'kicad_pcb',
  );
  expect(plot.entities[0]?.plot).toMatchObject({ fill: true, width: 0 });
});

it('renders embedded schematic symbols with transformed pins, wires and labels without opening other sheets', () => {
  const schematic = readCircuit(
    `(kicad_sch (version 20240108)
    (lib_symbols (symbol "Example:R"
      (symbol "R_0_1" (rectangle (start -2 -1) (end 2 1)))
      (symbol "R_1_1" (pin passive line (at -4 0 0) (length 2) (name "Left") (number "1")))
      (symbol "R_2_1" (pin passive line (at 4 0 180) (length 2) (name "Right") (number "2")))))
    (symbol (lib_id "Example:R") (at 10 10 90) (unit 1)
      (property "Reference" "R1" (at 14 10 0)) (property "Value" "1K" (at 16 10 0)))
    (wire (pts (xy 10 14) (xy 10 20)))
    (label "POWER" (at 10 20 0))
    (sheet (at 30 20) (size 10 10) (property "Sheetfile" "other.kicad_sch"))
  )`,
    'kicad_sch',
  );
  expect(schematic.format).toBe('KiCad schematic');
  const pins = schematic.entities.filter((e) => e.type === 'Pin');
  expect(pins).toHaveLength(1);
  expect(pins[0]).toMatchObject({
    points: [
      { x: 10, y: -14 },
      { x: 10, y: -12 },
    ],
    plot: { ref: 'R1', description: expect.stringMatching(/Left/) },
  });
  expect(schematic.entities.some((e) => e.text?.value === 'POWER' && e.plot?.net === 'POWER')).toBe(
    true,
  );
  expect(schematic.entities.some((e) => e.type === 'Wire')).toBe(true);
  expect(schematic.warnings.join(' ')).toMatch(/sheet/i);
});

it('plots Gerber apertures and attributes, clockwise arcs, regions and clear polarity in order', () => {
  const film = readCircuit(
    `G04 registration test*
    %FSLAX36Y36*%
    %MOMM*%
    %TF.FileFunction,Copper,L1,Top*%
    %ADD10C,0.2*%
    %ADD11R,2X1*%
    %TO.N,LED_OUT*%
    %TO.C,D1*%
    D11*X009000000Y007000000D03*
    %TD*%
    D10*G01X9000000Y7000000D02*X13000000D01*
    G75*G02X16000000Y4000000I0J-3000000D01*
    G01*G36*X0Y0D02*X5000000D01*Y6000000D01*X0D01*Y0D01*G37*
    %LPC*%
    X2000000Y2000000D03*
    M02*`,
    'gbr',
  );
  expect(film.format).toBe('Gerber');
  expect(film.entities).toHaveLength(5);
  expect(film.entities[0]).toMatchObject({
    type: 'Flash',
    layer: 'Copper · L1 · Top',
    bounds: { min: { x: 8, y: 6.5 }, max: { x: 10, y: 7.5 } },
    plot: { net: 'LED_OUT', ref: 'D1' },
  });
  expect(film.entities[1]).toMatchObject({ type: 'Track', length: 4, plot: { width: 0.2 } });
  expect(film.entities[1]?.plot?.net).toBeUndefined();
  expect(film.entities[2]?.length).toBeCloseTo(1.5 * Math.PI);
  expect(film.entities[3]).toMatchObject({ type: 'Region', plot: { fill: true } });
  expect(film.entities[4]?.plot?.clear).toBe(true);
});

it('converts Gerber inch coordinates, skips macros explicitly and rejects incomplete or ambiguous plots', () => {
  const source =
    '%MOIN*%%FSLAX24Y24*%%ADD10C,0.1*%%AMMAC*1,1,1,0,0*%%ADD11MAC*%D11*X0Y0D03*D10*X10000Y20000D03*M02*';
  const film = readCircuit(source, 'gtl');
  expect(film.entities).toHaveLength(1);
  expect(film.entities[0]?.snaps[0]?.point.x).toBeCloseTo(25.4);
  expect(film.warnings.join(' ')).toMatch(/macro/i);
  for (const bad of [
    source.split('M02')[0]!,
    source.replace('FSLAX', 'FSLIX'),
    source.replace('MOIN', 'IPNEG'),
    'G00 X1 Y2 M02*',
  ])
    expect(() => readCircuit(bad, 'gbr')).toThrow();
});

it('keeps coarse Gerber arcs on their endpoints and flags zero radius marks without accepting broken geometry', () => {
  const film =
    '%FSLAX23Y23*%%MOIN*%%ADD10C,0.01*%D10*G75*X2642Y1577D02*G03*X2703Y1560I27J-17D01*G01*X3611Y1313D02*G03*X3611Y1313I0J0D01*M02*';
  const plot = readCircuit(film, 'gbl');
  expect(plot.entities[0]?.approximate).toBe(true);
  expect(plot.entities[0]?.points.at(-1)?.x).toBeCloseTo(2703 * 0.0254);
  expect(plot.entities[1]?.type).toBe('Flash');
  expect(plot.warnings.join(' ')).toMatch(/rounding/i);
  expect(() => readCircuit(film.replace('X2703', 'X2903'), 'gbl')).toThrow();
});

it('reads decimal Excellon holes and slots and honors explicit zero suppression', () => {
  const pattern = `M48
METRIC,TZ
T01C0.60
%
G90
T01
X3.5Y4.25
X4.0Y4.0G85X10.5Y4.0
M30`;
  const film = readCircuit(pattern, 'drl');
  expect(film.entities).toHaveLength(2);
  expect(film.entities[0]).toMatchObject({
    type: 'Hole',
    snaps: [{ point: { x: 3.5, y: 4.25 } }],
    radius: 0.3,
  });
  expect(film.entities[1]).toMatchObject({ type: 'Slot', plot: { width: 0.6 }, length: 6.5 });
  const metric = pattern
    .replace('METRIC,TZ', 'METRIC,TZ,000.000')
    .replace('X3.5Y4.25', 'X3500Y4250');
  expect(readCircuit(metric, 'xln').entities[0]?.snaps).toEqual(film.entities[0]?.snaps);
  const leading = metric.replace('TZ', 'LZ').replace('X3500Y4250', 'X0035Y00425');
  expect(readCircuit(leading, 'exc').entities[0]?.snaps).toEqual(film.entities[0]?.snaps);
  expect(() => readCircuit(metric.replace('G90', 'G91'), 'drl')).toThrow();
  expect(() => readCircuit(metric.replace('METRIC,TZ,000.000', ''), 'drl')).toThrow();
});

it('opens every circuit sample with non-empty shapes and visible geometry', async () => {
  const { circuitSamples } = await import('../tools/playground/samples/circuits');
  for (const sample of circuitSamples()) {
    const drawing = readCircuit(String(sample.bytes), sample.formats[0]!);
    expect(drawing.entities.length, sample.path).toBeGreaterThan(0);
    expect(drawing.bounds.max.x).toBeGreaterThan(drawing.bounds.min.x);
    expect(drawing.bounds.max.y).toBeGreaterThan(drawing.bounds.min.y);
  }
});

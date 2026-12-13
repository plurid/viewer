import {
  boardFormats,
  drillFormats,
  gerberFormats,
} from '../../../src/domain/previews/drawings/circuits/formats';
import { sample } from './documents';

const rows = [12, 20, 28, 36];
function device(ref: string, value: string, x: number, y: number, net1: number, net2: number) {
  const net = (n: number) => (n === 1 ? 'VCC' : n === 2 ? 'GND' : 'LED' + (n - 2));
  return `(footprint "Indicator:${value}" (layer "F.Cu") (at ${x} ${y})
    (fp_text reference "${ref}" (at 0 -2.6) (layer "F.SilkS") (effects (font (size 1.2 1.2) (thickness 0.15))))
    (fp_text value "${value}" (at 0 0) (layer "F.Fab") hide (effects (font (size 1 1) (thickness 0.15))))
    (fp_rect (start -4.5 -1.6) (end 4.5 1.6) (stroke (width 0.22) (type default)) (fill none) (layer "F.SilkS"))
    (pad "1" smd roundrect (at -2.75 0) (size 2.4 2) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.2) (net ${net1} "${net(net1)}"))
    (pad "2" smd roundrect (at 2.75 0) (size 2.4 2) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.2) (net ${net2} "${net(net2)}")))`;
}

const track = (x: number, y: number, x2: number, y2: number, net: number) =>
  `(segment (start ${x} ${y}) (end ${x2} ${y2}) (width 0.85) (layer "${net === 2 ? 'B.Cu' : 'F.Cu'}") (net ${net}))`;

function board() {
  const circuit = rows.flatMap((y, i) => [
    '(net ' + (3 + i) + ' "LED' + (i + 1) + '")',
    device('R' + (i + 1), '330R', 22, y, 1, i + 3),
    device('D' + (i + 1), 'LED', 43, y, i + 3, 2),
    track(10, y, 19.25, y, 1),
    track(24.75, y, 40.25, y, i + 3),
    track(45.75, y, 55, y, 2),
    `(via (at 45.75 ${y}) (size 1.5) (drill 0.5) (layers "F.Cu" "B.Cu") (net 2))`,
  ]);
  return `(kicad_pcb (version 20240108) (generator viewer)
    (general (thickness 1.6)) (paper "A4")
    (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (37 "F.SilkS" user) (44 "Edge.Cuts" user))
    (setup (pad_to_mask_clearance 0))
    (net 0 "") (net 1 "VCC") (net 2 "GND")
    (gr_rect (start 0 0) (end 65 44) (stroke (width 0.22) (type default)) (fill none) (layer "Edge.Cuts"))
    (gr_text "INDICATORS    /    04" (at 32.5 4) (layer "F.SilkS") (effects (font (size 1.8 1.8) (thickness 0.2))))
    ${[4, 61].flatMap((x) => [4, 40].map((y) => `(gr_circle (center ${x} ${y}) (end ${x + 1.5} ${y}) (stroke (width 0.12) (type default)) (fill none) (layer "Edge.Cuts"))`)).join('\n')}
    ${track(10, 12, 10, 36, 1)}
    ${track(55, 12, 55, 36, 2)}
    ${circuit.join('\n')})`;
}

const resistor = `(symbol "Examples:R"
  (symbol "R_0_1" (rectangle (start -4 1.5) (end 4 -1.5) (stroke (width 0.25) (type default)) (fill (type none))))
  (symbol "R_1_1" (pin passive line (at -7 0 0) (length 3) (name "~") (number "1"))
    (pin passive line (at 7 0 180) (length 3) (name "~") (number "2"))))`;
const schematic = `(kicad_sch (version 20231120) (generator viewer) (paper "A4")
  (lib_symbols ${resistor})
  (wire (pts (xy 10 12) (xy 10 36)))
  (label "VCC" (at 10 9 0) (effects (font (size 1.27 1.27))))
  ${rows
    .map(
      (y, i) => `(symbol (lib_id "Examples:R") (at 26 ${y} 0) (unit 1)
      (property "Reference" "R${i + 1}" (at 26 ${y - 2.8} 0)) (property "Value" "330R" (at 26 ${y} 0)))
    (wire (pts (xy 10 ${y}) (xy 19 ${y})))
    (junction (at 10 ${y}) (diameter 0.8))
    (wire (pts (xy 33 ${y}) (xy 46 ${y})))
    (label "LED${i + 1}" (at 49 ${y} 0) (effects (font (size 1.27 1.27))))`,
    )
    .join('\n')})`;
function gerber(extension: string) {
  const side = extension.startsWith('gb') ? 'Bot' : 'Top';
  const fn = ['gbo', 'gto'].includes(extension)
    ? 'Legend'
    : ['gts', 'gbs'].includes(extension)
      ? 'Soldermask'
      : ['gbp', 'gtp'].includes(extension)
        ? 'Paste'
        : 'Copper';
  const outline = ['gko', 'gm1'].includes(extension);
  const layer = outline
    ? 'Profile,NP'
    : fn + ',' + (fn === 'Copper' ? (side === 'Bot' ? 'L2,' : 'L1,') : '') + side;
  return `G04 Indicator board*
%FSLAX36Y36*%
%MOMM*%
%TF.FileFunction,${layer}*%
%ADD10C,0.65*%
%ADD11R,2.4X2*%
%LPD*%
G01*
${
  outline
    ? 'D10*X0Y0D02*X65000000D01*Y44000000D01*X0D01*Y0D01*'
    : rows
        .map(
          (n) =>
            'D11*X19250000Y' +
            n +
            '000000D03*X24750000D03*X40250000D03*X45750000D03*' +
            (fn === 'Copper' ? 'D10*X24750000D02*X40250000D01*' : ''),
        )
        .join('\n')
}
M02*
`;
}
const drills = [
  'M48',
  'METRIC,TZ',
  'T01C3.0',
  'T02C0.5',
  '%',
  'G90',
  'T01',
  'X4.0Y4.0',
  'X61.0',
  'Y40.0',
  'X4.0',
  'T02',
  ...rows.map((n) => 'X45.75Y' + n + '.0'),
  'M30',
  '',
].join('\n');

export function circuitSamples() {
  const file = (ext: string, bytes: string) =>
    sample(
      'previews/circuits/Indicators.' + ext,
      [ext],
      'Circuit drawing',
      'Four indicator channels on a small demonstration board.',
      bytes,
    );
  return [
    ...boardFormats.map((ext) =>
      file(
        ext,
        ext === 'kicad_pcb'
          ? board()
          : ext === 'kicad_sch'
            ? schematic
            : device('D1', 'LED', 0, 0, 1, 2),
      ),
    ),
    ...gerberFormats.map((ext) => file(ext, gerber(ext))),
    ...drillFormats.map((ext) => file(ext, drills)),
  ];
}

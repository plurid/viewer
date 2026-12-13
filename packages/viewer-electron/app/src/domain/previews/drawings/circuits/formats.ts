export const boardFormats = ['kicad_pcb', 'kicad_mod', 'kicad_sch'];
export const drillFormats = ['drl', 'xln', 'exc'];
export const gerberFormats = [
  'gbr',
  'ger',
  'gerber',
  'gtl',
  'gbl',
  'gto',
  'gbo',
  'gts',
  'gbs',
  'gtp',
  'gbp',
  'gko',
  'gm1',
];
export const circuitFormats = [...boardFormats, ...gerberFormats, ...drillFormats];

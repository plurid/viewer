import { drillFormats, gerberFormats } from './formats';
import { readDrill } from './drill';
import { readGerber } from './gerber';
import { readSchematic } from './schematic';
import { readBoard } from './kicad-board';
import { complex, unsupported } from './plot';
import { parseForm, tag } from './sexpr';

export function readCircuit(text: string, extension: string) {
  if (text.length > 32_000_000) throw complex();
  if (extension.toLowerCase() === 'kicad_sch') {
    const root = parseForm(text);
    if (tag(root) !== 'kicad_sch') throw unsupported();
    return readSchematic(root);
  }
  if (['kicad_pcb', 'kicad_mod'].includes(extension.toLowerCase())) {
    const root = parseForm(text);
    if (!['kicad_pcb', 'module', 'footprint'].includes(tag(root))) throw unsupported();
    return readBoard(root);
  }
  if (drillFormats.includes(extension.toLowerCase())) return readDrill(text);
  if (gerberFormats.includes(extension.toLowerCase())) return readGerber(text);
  throw unsupported();
}

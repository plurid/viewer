import type { Point } from '@/domain/previews/drawings/dxf/math';
import { badFormat } from './plot-format';
import { degrees, dimension, invalid, polygon, rectangle } from './plot';

interface Aperture {
  shape: string;
  width: number;
  height: number;
  hole?: number;
  edges?: number;
  rotation?: number;
}
export function aperture(
  kind: string,
  args: string | undefined,
  scale: number,
): Aperture | undefined {
  if (!scale) throw badFormat();
  if (!['C', 'O', 'R', 'P'].includes(kind)) return;
  const [a, b, c, d] = (args ?? '').split('X').map(Number);
  const width = dimension((a ?? 0) * scale);
  const height = kind === 'R' || kind === 'O' ? dimension((b ?? 0) * scale) : width;
  const hole = kind === 'C' ? b : kind === 'P' ? d : c;
  const result: Aperture = {
    shape: kind,
    width,
    height,
    hole: hole ? dimension(hole * scale) : undefined,
  };
  if (kind === 'P') {
    if (!b || !Number.isInteger(b) || b < 3 || b > 12) throw invalid();
    result.edges = b;
    result.rotation = (c ?? 0) * degrees;
  }
  return result;
}
export function flash(center: Point, tool: Aperture) {
  const { width, height, shape, hole } = tool;
  const points =
    shape === 'P' || shape === 'C'
      ? polygon(center, width, tool.edges, tool.rotation)
      : rectangle(center, width, height, 0, shape === 'O' ? Math.min(width, height) / 2 : 0);
  const holes = hole ? [polygon(center, hole)] : undefined;
  return { points, center, holes, fill: true };
}

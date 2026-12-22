import { tr } from '@/domain/language/text';
import type { TypedArray } from 'three';

export type MeshFormat = 'obj' | 'stl' | 'ply' | 'off';
export interface MeshMaterial {
  name: string;
  kind: 'phong' | 'standard' | 'line' | 'points';
  color: number[];
  opacity: number;
  transparent: boolean;
  vertexColors: boolean;
  flatShading: boolean;
  side: number;
  roughness?: number;
  metalness?: number;
  size?: number;
  sizeAttenuation?: boolean;
}
export interface MeshPacket {
  name: string;
  kind: 'mesh' | 'line' | 'points';
  attributes: Record<string, { array: TypedArray; itemSize: number; normalized: boolean }>;
  index?: TypedArray;
  groups: { start: number; count: number; materialIndex?: number }[];
  materials: MeshMaterial[];
}
export interface MeshResult {
  meshes: MeshPacket[];
  libraries: string[];
}
export const meshByteLimit = 128_000_000;
export const isMeshFormat = (extension: string): extension is MeshFormat =>
  extension === 'obj' || extension === 'off' || extension === 'ply' || extension === 'stl';

/** Decoding a byte of ASCII mesh data can take two bytes in the parser. */
export function meshSizeProblem(extension: MeshFormat, bytes: number) {
  if ((extension === 'obj' || extension === 'off') && bytes > meshByteLimit / 2)
    return 'OBJ and OFF previews support files up to 64 MB.';
  if (bytes > meshByteLimit) return tr('This mesh exceeds the 128 MB parsing limit.');
}
export const meshVertexLimit = 4000000;
export const meshTriangleLimit = 2000000;
/** Objects a scene may build. Collada, VRML and X3D reuse nodes by reference, and each reuse
 * is a copy, so a small file could otherwise expand without bound. */
export const sceneObjectLimit = 100000;

/** Count shared buffers once; these are decoded geometry bytes, not file sizes. */
export function meshTransfers(result: MeshResult): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  for (const mesh of result.meshes) {
    for (const attribute of Object.values(mesh.attributes)) {
      if (!(attribute.array.buffer instanceof ArrayBuffer))
        throw new Error(tr('Unsupported mesh buffer.'));
      buffers.add(attribute.array.buffer);
    }
    if (mesh.index) {
      if (!(mesh.index.buffer instanceof ArrayBuffer))
        throw new Error(tr('Unsupported mesh index.'));
      buffers.add(mesh.index.buffer);
    }
  }
  if ([...buffers].reduce((size, buffer) => size + buffer.byteLength, 0) > meshByteLimit)
    throw new Error(tr('This model exceeds the 128 MB decoded geometry limit.'));
  return [...buffers];
}

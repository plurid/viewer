import { tr } from '@/domain/language/text';
import type { ReaderProblemFields } from '@/domain/previews/reader-problem';
interface AssemblyNode {
  name: string;
  meshes: number[];
  children: AssemblyNode[];
}
export interface ImportedCad {
  root?: AssemblyNode;
  success: boolean;
  meshes: {
    name: string;
    color?: number[];
    attributes: { position: { array: number[] }; normal?: { array: number[] } };
    index: { array: number[] };
  }[];
}
export interface CadMesh {
  name: string;
  part?: number;
  path?: string[];
  color?: number[];
  positions: Float32Array;
  normals?: Float32Array;
  indices: Uint32Array;
}
export type CadReply =
  { meshes: CadMesh[]; error?: never } | ({ error: string; meshes?: never } & ReaderProblemFields);

export interface CadRequest {
  id: number;
  buffer: ArrayBuffer;
  extension: string;
  /** OCCT compiled once in the window: a new worker instantiates it instead of compiling. */
  module?: WebAssembly.Module;
}

/** `heap` is OCCT's memory in bytes after the conversion; it only grows. */
export type CadResponse = CadReply & { id: number; heap?: number };

function assemblyPaths(root?: AssemblyNode) {
  const paths = new Map<number, string[]>();
  if (!root) return paths;
  const stack: { node: AssemblyNode; path: string[] }[] = [{ node: root, path: [] }];
  let remaining = 50000;
  while (stack.length && remaining-- > 0) {
    const { node, path } = stack.pop()!;
    const label = node.name?.trim().slice(0, 160);
    const next = label ? [...path, label].slice(-16) : path;
    for (const index of node.meshes) paths.set(index, next);
    for (const child of node.children) {
      if (stack.length >= remaining) break;
      stack.push({ node: child, path: next });
    }
  }
  return paths;
}

/** Validate converter output before allocating GPU geometry. A worker owns the converter's heap. */
export function cadMeshes(result: ImportedCad): CadMesh[] {
  if (!result.success || !result.meshes?.length)
    throw new Error(tr('No geometry could be read from this CAD file.'));
  if (result.meshes.length > 10000)
    throw new Error(tr('This CAD assembly has too many parts to preview.'));
  let vertices = 0,
    triangles = 0;
  const paths = assemblyPaths(result.root);
  return result.meshes.map((mesh, index) => {
    const positions = mesh.attributes.position.array,
      normals = mesh.attributes.normal?.array,
      indices = mesh.index.array;
    vertices += positions.length / 3;
    triangles += indices.length / 3;
    if (vertices > 4000000 || triangles > 2000000)
      throw new Error(tr('This CAD model exceeds the geometry limit for previews.'));
    if (
      !positions.length ||
      positions.length % 3 ||
      indices.length % 3 ||
      positions.some((value) => !Number.isFinite(value)) ||
      indices.some(
        (value) => !Number.isInteger(value) || value < 0 || value >= positions.length / 3,
      ) ||
      (normals &&
        (normals.length !== positions.length || normals.some((value) => !Number.isFinite(value))))
    )
      throw new Error(tr('This CAD file produced invalid geometry.'));
    return {
      name: mesh.name?.slice(0, 256) || paths.get(index)?.at(-1) || tr('Part ') + (index + 1),
      path: paths.get(index),
      part: index + 1,
      color:
        mesh.color?.length === 3 &&
        mesh.color.every((value) => Number.isFinite(value) && value >= 0 && value <= 1)
          ? mesh.color
          : undefined,
      positions: new Float32Array(positions),
      normals: normals ? new Float32Array(normals) : undefined,
      indices: new Uint32Array(indices),
    };
  });
}

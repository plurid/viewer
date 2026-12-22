import { tr } from '@/domain/language/text';
import { unzipSync } from 'fflate';
import { Matrix3, Matrix4, Vector3 } from 'three';
import { IfcAPI, GEOM_TRIANGLES, LogLevel, type PlacedGeometry } from 'web-ifc';
import { cadConversionBytes } from '@/domain/previews/models/formats';
import type { Building } from '@/domain/previews/models/parts';
import type { CadMesh } from './cad-data';
import { buildingProperties } from './ifc-properties';

export interface BuildingModel {
  kind: 'cad';
  meshes: CadMesh[];
  building: Building;
}

function checkSize(bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes > cadConversionBytes || bytes < 1)
    throw new Error(tr('IFC preview needs a nonempty file up to 64 MB.'));
}

function unpack(source: Uint8Array) {
  let name = '',
    seen = 0;
  const files = unzipSync(source, {
    filter(entry) {
      if (++seen > 2048) throw new Error(tr('This IFC package has too many entries.'));
      if (!/\.ifc$/iu.test(entry.name)) return false;
      if (name) throw new Error(tr('Choose a package containing one IFC model.'));
      name = entry.name;
      if (
        name.length > 1024 ||
        /[\\:\p{Cc}]/u.test(name) ||
        name.split('/').some((item) => !item || item === '..' || item === '.')
      )
        throw new Error(tr('Invalid IFC file name in this package.'));
      checkSize(entry.originalSize);
      return true;
    },
  });
  const result = files[name];
  if (!result || !ArrayBuffer.isView(result)) throw new Error(tr('This package has no IFC model.'));
  return result;
}

function readMesh(
  api: IfcAPI,
  id: number,
  part: number,
  placement: PlacedGeometry,
  limits: { vertices: number; faces: number },
): CadMesh | undefined {
  const shape = api.GetGeometry(id, placement.geometryExpressID);
  try {
    const count = shape.GetVertexDataSize() / 6;
    const faces = shape.GetIndexDataSize() / 3;
    if (!count || !faces) return;
    if (
      !Number.isInteger(count) ||
      !Number.isInteger(faces) ||
      (limits.vertices -= count) < 0 ||
      (limits.faces -= faces) < 0
    )
      throw new Error(tr('This building exceeds the geometry limit for previews.'));
    const vertices = api.GetVertexArray(shape.GetVertexData(), count * 6);
    const indices = api.GetIndexArray(shape.GetIndexData(), faces * 3);
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const transform = new Matrix4().fromArray(placement.flatTransformation);
    const normal = new Matrix3().getNormalMatrix(transform);
    const vector = new Vector3();
    for (let i = 0; i < count; i++) {
      // The placed mesh is in metres with Y up. Match the CAD viewer's millimetres.
      vector
        .fromArray(vertices, i * 6)
        .applyMatrix4(transform)
        .multiplyScalar(1000)
        .toArray(positions, i * 3);
      vector
        .fromArray(vertices, i * 6 + 3)
        .applyNormalMatrix(normal)
        .toArray(normals, i * 3);
    }
    if (
      vertices.length !== count * 6 ||
      indices.length !== faces * 3 ||
      indices.some((value) => value >= count) ||
      !positions.every(Number.isFinite) ||
      !normals.every(Number.isFinite)
    )
      throw new Error(tr('This IFC model produced invalid geometry.'));
    if (transform.determinant() < 0) {
      for (let i = 0; i < indices.length; i += 3)
        [indices[i], indices[i + 1]] = [indices[i + 1]!, indices[i]!];
    }
    const { x, y, z } = placement.color;
    const color =
      placement.hasColor && [x, y, z].every((v) => v >= 0 && v <= 1) ? [x, y, z] : undefined;
    return { name: '', part, positions, normals, indices, color };
  } finally {
    shape.delete();
  }
}

export async function readBuilding(
  source: Uint8Array,
  extension: string,
  wasm?: string,
): Promise<BuildingModel> {
  checkSize(source.length);
  const bytes = extension === 'ifczip' ? unpack(source) : source;
  checkSize(bytes.length);
  const header = new TextDecoder().decode(bytes.subarray(0, 64000));
  if (
    !/^\s*ISO-10303-21\s*;/iu.test(header) ||
    !/\bFILE_SCHEMA\s*\(\s*\(\s*'IFC(?:2X3|4(?:X3(?:_ADD2)?)?)'/iu.test(header)
  )
    throw new Error(tr('Choose a supported IFC2x3, IFC4 or IFC4.3 model.'));
  const api = new IfcAPI();
  await api.Init(wasm ? () => wasm : undefined, true);
  api.SetLogLevel(LogLevel.LOG_LEVEL_OFF);
  let id = -1;
  try {
    id = api.OpenModel(bytes, {
      COORDINATE_TO_ORIGIN: true,
      MEMORY_LIMIT: 512 * 1024 * 1024,
      ALLOW_INCOMPATIBLE_SCHEMA_ALIASES: false,
    });
    if (id < 0) throw new Error(tr('Unable to open this IFC model.'));
    if (api.GetAllLines(id).size() > 1000000)
      throw new Error(tr('This IFC model has too many records to preview.'));
    const elements = new Set<number>();
    const meshes: CadMesh[] = [];
    const limits = { vertices: 4000000, faces: 2000000 };
    api.StreamAllMeshes(id, (mesh) => {
      for (let index = 0; index < mesh.geometries.size(); index++) {
        const placement = mesh.geometries.get(index);
        if (placement.geomType !== GEOM_TRIANGLES) continue;
        if (meshes.length >= 10000)
          throw new Error(tr('This IFC model has too many parts to preview.'));
        const piece = readMesh(api, id, mesh.expressID, placement, limits);
        if (piece) {
          meshes.push(piece);
          elements.add(mesh.expressID);
        }
      }
    });
    if (!meshes.length) throw new Error(tr('No solid geometry could be read from this IFC model.'));
    const building = buildingProperties(api, id, elements);
    const names = new Map(building.parts.map((part) => [part.id, part.name]));
    for (const mesh of meshes) mesh.name = names.get(mesh.part!) ?? 'Element';
    return { kind: 'cad', meshes, building };
  } finally {
    if (id >= 0) api.CloseModel(id);
    api.Dispose();
  }
}

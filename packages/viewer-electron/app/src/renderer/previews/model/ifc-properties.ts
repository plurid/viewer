import {
  IFCRELAGGREGATES,
  IFCRELNESTS,
  IFCRELCONTAINEDINSPATIALSTRUCTURE,
  IFCRELDEFINESBYPROPERTIES,
  IFCRELASSOCIATESMATERIAL,
  IFCRELDEFINESBYTYPE,
  type IfcAPI,
} from 'web-ifc';
import type { Building, ModelPart, PartDetail } from '../../../domain/previews/models/parts';

type Line = Record<string, unknown>;
function field(source: unknown): unknown {
  return typeof source === 'object' && source && 'value' in source ? source.value : source;
}
function label(source: unknown): string {
  const value = field(source);
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'string') return value.slice(0, 512).trim();
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

function reference(source: unknown) {
  const value = field(source);
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

const quantityFields = [
  'NominalValue',
  'LengthValue',
  'AreaValue',
  'VolumeValue',
  'WeightValue',
  'TimeValue',
  'CountValue',
  'NumberValue',
];
function detail(group: string, line: Line): PartDetail | undefined {
  const name = label(line.Name);
  for (const key of quantityFields) {
    const value = label(line[key]);
    if (name && value) return { group, name, value };
  }
}

/** Read links without flattening the full graph. Property values stay in the source units. */
export function buildingProperties(api: IfcAPI, model: number, elements: Set<number>): Building {
  const building: Building = {
    schema: api.GetModelSchema(model),
    parts: [],
    partial: false,
    bytes: 0,
  };
  const parents = new Map<number, number>();
  const byID = new Map<number, ModelPart>();
  let reads = 0,
    links = 0,
    properties = 0;
  function limited() {
    const exhausted =
      reads > 150000 || links > 250000 || properties > 50000 || building.bytes > 8000000;
    if (exhausted) building.partial = true;
    return exhausted;
  }
  function line(id: number | undefined): Line {
    if (!id || limited()) return {};
    reads++;
    return (api.GetLine(model, id) as Line | null) ?? {};
  }
  function* refs(value: unknown): Generator<number> {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (limited()) return;
      links++;
      const id = reference(item);
      if (id) yield id;
    }
  }
  function* rows(type: number) {
    const ids = api.GetLineIDsWithType(model, type);
    for (let i = 0; i < ids.size() && !limited(); i++) yield line(ids.get(i));
  }
  for (const id of elements) {
    const item = line(id);
    const type = typeof item.type === 'number' ? api.GetNameFromTypeCode(item.type) : 'Element';
    const name = label(item.Name) || label(item.ObjectType) || type + ' #' + id;
    const globalId = label(item.GlobalId) || undefined;
    const part: ModelPart = { id, name, type, globalId, path: [], properties: [] };
    building.bytes += 192 + (name.length + type.length + (globalId?.length ?? 0)) * 2;
    building.parts.push(part);
    byID.set(id, part);
  }
  for (const type of [IFCRELCONTAINEDINSPATIALSTRUCTURE, IFCRELAGGREGATES, IFCRELNESTS]) {
    for (const rel of rows(type)) {
      const parent = reference(rel.RelatingStructure ?? rel.RelatingObject);
      if (parent)
        for (const child of refs(rel.RelatedElements ?? rel.RelatedObjects))
          parents.set(child, parent);
    }
  }
  const names = new Map<number, string>();
  for (const part of building.parts) {
    let parent = parents.get(part.id);
    const visited = new Set([part.id]);
    while (parent && !visited.has(parent) && visited.size <= 16 && !limited()) {
      visited.add(parent);
      let name = names.get(parent);
      if (!name) {
        const node = line(parent);
        name = label(node.Name) || label(node.LongName) || '#' + parent;
        names.set(parent, name);
      }
      building.bytes += 16 + name.length * 2;
      part.path.unshift(name);
      parent = parents.get(parent);
    }
    if (parent) building.partial = true;
  }
  function add(part: ModelPart, value?: PartDetail) {
    if (!value || limited()) return;
    if (part.properties.length >= 512) {
      building.partial = true;
      return;
    }
    building.bytes += 80 + (value.group.length + value.name.length + value.value.length) * 2;
    properties++;
    part.properties.push(value);
  }
  function addSet(part: ModelPart, item: Line) {
    const group = label(item.Name) || 'Properties';
    for (const id of refs(item.HasProperties ?? item.Quantities))
      add(part, detail(group, line(id)));
  }
  function addMaterial(part: ModelPart, id: number, depth = 0) {
    if (depth > 4 || limited()) return;
    const material = line(id);
    const value = label(material.Name) || label(material.LayerSetName);
    if (value) add(part, { group: 'Material', name: 'Name', value });
    for (const child of refs(
      material.Material ??
        material.ForLayerSet ??
        material.MaterialLayers ??
        material.Materials ??
        material.MaterialConstituents ??
        material.MaterialProfiles ??
        material.ForProfileSet,
    ))
      addMaterial(part, child, depth + 1);
  }
  for (const type of [IFCRELDEFINESBYPROPERTIES, IFCRELASSOCIATESMATERIAL, IFCRELDEFINESBYTYPE]) {
    for (const rel of rows(type)) {
      for (const id of refs(rel.RelatedObjects)) {
        const part = byID.get(id);
        if (!part) continue;
        for (const set of refs(rel.RelatingPropertyDefinition)) addSet(part, line(set));
        for (const material of refs(rel.RelatingMaterial)) addMaterial(part, material);
        for (const product of refs(rel.RelatingType)) {
          const item = line(product);
          const value = label(item.Name);
          if (value) add(part, { group: 'Type', name: 'Name', value });
          for (const set of refs(item.HasPropertySets)) addSet(part, line(set));
        }
      }
    }
  }
  return building;
}

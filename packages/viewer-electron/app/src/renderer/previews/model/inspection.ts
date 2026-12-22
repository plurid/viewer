import { tr } from '@/domain/language/text';
import * as THREE from 'three';
import type { ModelInspection, ModelPart } from '@/domain/previews/models/parts';
import type { ParsedModel } from './cache';

export interface Assembly {
  parts: ModelPart[];
  schema?: string;
  partial?: boolean;
}

export function assemblyParts(model?: ParsedModel): Assembly {
  if (model?.kind !== 'cad') return { parts: [] };
  if (model.building) return model.building;
  return {
    parts: model.meshes.map((mesh, index) => {
      const name = mesh.name || tr('Part ') + (index + 1);
      const path = mesh.path ?? [];
      return {
        id: mesh.part ?? index + 1,
        name,
        type: 'Part',
        path: path.at(-1) === name ? path.slice(0, -1) : path,
        properties: [
          { group: tr('Geometry'), name: tr('Triangles'), value: String(mesh.indices.length / 3) },
          { group: tr('Geometry'), name: tr('Vertices'), value: String(mesh.positions.length / 3) },
        ],
      };
    }),
  };
}

export function partMatches(part: ModelPart, search: string) {
  const match = (value: string) => value.toLocaleLowerCase().includes(search);
  return (
    !search ||
    [part.name, part.type, '#' + part.id, part.globalId ?? '', ...part.path].some(match) ||
    part.properties.some((row) => [row.group, row.name, row.value].some(match))
  );
}

export function sectionPlanes(bounds: THREE.Box3, section: ModelInspection['section']) {
  if (!section) return [];
  const { axis, offset, reverse } = section;
  const normal = new THREE.Vector3();
  normal[axis] = reverse ? 1 : -1;
  const at = bounds.min[axis] + (bounds.max[axis] - bounds.min[axis]) * (offset / 100);
  return [new THREE.Plane(normal, -at * normal[axis])];
}

export function inspectionText(part: ModelPart | undefined, view: ModelInspection) {
  const section = view.section;
  return [
    section &&
      tr('Section ') +
        section.axis.toUpperCase() +
        ' at ' +
        section.offset +
        '% · ' +
        (section.reverse ? 'upper' : 'lower') +
        ' side visible',
    part &&
      [part.type + ' #' + part.id, part.name, part.globalId, view.isolated && tr('Isolated')]
        .filter(Boolean)
        .join(' · '),
    part?.path.join(' / '),
    part?.properties.length && tr('Properties in source units'),
    ...(part?.properties.map((p) => p.group + ' · ' + p.name + ' = ' + p.value) ?? []),
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 6000);
}

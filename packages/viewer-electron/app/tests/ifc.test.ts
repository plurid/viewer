import { zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { readBuilding } from '../src/renderer/previews/model/ifc-build';
import { buildingSamples } from '../tools/playground/samples/buildings';

it.each(['ifc', 'ifczip'])(
  'keeps element identity, storeys, properties and measurements from %s',
  async (extension) => {
    const sample = buildingSamples().find((entry) => entry.formats.includes(extension))!;
    const bytes =
      typeof sample.bytes === 'string' ? new TextEncoder().encode(sample.bytes) : sample.bytes;
    const { meshes, building } = await readBuilding(bytes, extension);
    expect(building.schema).toBe('IFC4');
    const wall = building.parts.find((part) => part.name === 'North wall')!;
    expect(wall).toMatchObject({
      type: 'IfcWall',
      path: ['Courtyard', 'Plot', 'Studio', 'Entry level'],
      properties: expect.arrayContaining([
        { group: 'Pset_WallCommon', name: 'IsExternal', value: 'True' },
        { group: 'Qto_WallBaseQuantities', name: 'Length', value: '6200' },
        { group: 'Material', name: 'Name', value: 'Cedar' },
      ]),
    });
    expect(wall.globalId).toHaveLength(22);
    const piece = meshes.find((mesh) => mesh.part === wall.id)!;
    expect(piece.name).toBe('North wall');
    expect(piece.indices.length).toBeGreaterThanOrEqual(36);
    const extents = [0, 1, 2].map((axis) => {
      const values = piece.positions.filter((_, offset) => offset % 3 === axis);
      return Math.max(...values) - Math.min(...values);
    });
    expect(extents).toEqual([6200, 2800, 180]);
    expect(building.parts.find((part) => part.name === 'Canopy')?.path.at(-1)).toBe('Roof');
  },
);

it('rejects ambiguous packages and unrelated STEP files before opening any geometry', async () => {
  const bytes = new TextEncoder().encode(
    "ISO-10303-21;HEADER;FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));ENDSEC;DATA;ENDSEC;END-ISO-10303-21;",
  );
  await expect(readBuilding(bytes, 'ifc')).rejects.toThrow(/IFC/);
  await expect(readBuilding(zipSync({ 'a.ifc': bytes, 'b.ifc': bytes }), 'ifczip')).rejects.toThrow(
    /one IFC/,
  );
  await expect(readBuilding(zipSync({ '../a.ifc': bytes }), 'ifczip')).rejects.toThrow(/IFC/);
});

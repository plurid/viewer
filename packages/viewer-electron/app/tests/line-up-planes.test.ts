/** Arrange Planes Horizontally and Vertically: a row or a column in which no plane covers another. */
import { expect, it } from 'vitest';
import { lineLocations, resizedLink } from '@/renderer/workspace/plane-layout';

const plane = (planeID: string, x: number, y: number, width: number, height: number) => ({
  planeID,
  width,
  height,
  location: { translateX: x, translateY: y, translateZ: 90, rotateX: 5, rotateY: 80 },
});
const folder = plane('folder', 100, 200, 800, 500);
const file = plane('file', 950, 240, 600, 700);

it('puts two planes one under the other, the upper one first', () => {
  const places = lineLocations([file, folder], 'y');
  expect(places.get('folder')).toMatchObject({ translateX: 100, translateY: 200 });
  expect(places.get('file')).toMatchObject({ translateX: 100, translateY: 200 + 500 + 48 });
});

it('puts planes in a row, level, whatever their sizes and however they overlapped', () => {
  const places = lineLocations([plane('third', 960, 0, 50, 50), file, folder], 'x');
  expect(
    [...places].map(([id, { translateX, translateY }]) => [id, translateX, translateY]),
  ).toEqual([
    ['folder', 100, 0],
    ['file', 100 + 800 + 48, 0],
    ['third', 100 + 800 + 48 + 600 + 48, 0],
  ]);
});

it('turns every plane to face the front', () => {
  for (const place of lineLocations([folder, file], 'x').values())
    expect(place).toMatchObject({ translateZ: 0, rotateX: 0, rotateY: 0 });
});

it('keeps a line on its row when the plane it starts from gets narrower', () => {
  const link = { x: 780, y: 232 };
  const from = { width: 800, height: 700 };
  expect(resizedLink(link, from, { width: 400, height: 900 })).toEqual({ x: 390, y: 232 });
  expect(resizedLink(link, from, { width: 800, height: 200 })).toEqual({ x: 780, y: 200 });
});

import * as THREE from 'three';
import { expect, it } from 'vitest';
import { pickModelSurface, pickModelDetail } from '../src/renderer/previews/model/pick-surface';

const rect = { left: 0, top: 0, width: 800, height: 600 };
const pointer = { clientX: 400, clientY: 300 };

it('picks a freshly framed model before the first renderer frame', () => {
  const camera = new THREE.PerspectiveCamera(40, 800 / 600, 0.01, 10000);
  camera.up.set(0, 0, 1);
  camera.position.set(600, 400, 900);
  camera.lookAt(0, 0, 0);
  const model = new THREE.Mesh(new THREE.BoxGeometry(300, 300, 300), new THREE.MeshBasicMaterial());
  try {
    const point = pickModelSurface(model, camera, pointer, rect);
    expect(point).toBeDefined();
    expect(point!.z).toBeCloseTo(150);
    expect(point!.x).toBeCloseTo(100);
    expect(point!.y).toBeCloseTo(200 / 3);
  } finally {
    model.geometry.dispose();
    model.material.dispose();
  }
});

it('picks the current model transform even when a render is still queued', () => {
  const camera = new THREE.PerspectiveCamera(40, 800 / 600, 0.01, 100);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const model = new THREE.Group(),
    mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
  model.add(mesh);
  model.position.x = 10;
  model.updateMatrixWorld(true);
  model.position.x = 0;
  try {
    const point = pickModelSurface(model, camera, pointer, rect);
    expect(point).toBeDefined();
    expect(point!.toArray()).toEqual([0, 0, 1]);
  } finally {
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
});

it('captures a named visible mesh, selected triangle and model point for the brief', () => {
  const camera = new THREE.PerspectiveCamera(40, 4 / 3, 0.01, 100);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  const object = new THREE.Group(),
    visible = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial()),
    hidden = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), new THREE.MeshBasicMaterial());
  visible.name = 'Support';
  hidden.name = 'Cover';
  hidden.visible = false;
  object.add(hidden, visible);
  try {
    const hit = pickModelDetail(object, camera, pointer, rect);
    expect(hit).toMatchObject({
      name: 'Support',
      face: expect.any(Number),
      triangle: expect.any(Array),
    });
    expect(hit?.point.toArray()).toEqual([0, 0, 1]);
    expect(hit?.triangle?.map((p) => p[2])).toEqual([1, 1, 1]);
  } finally {
    visible.geometry.dispose();
    visible.material.dispose();
    hidden.geometry.dispose();
    hidden.material.dispose();
  }
});

it('ignores a surface cut away between the camera and a visible internal part', () => {
  const camera = new THREE.PerspectiveCamera(40, 4 / 3, 0.01, 100);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  const model = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
  );
  const clip = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  try {
    expect(pickModelDetail(model, camera, pointer, rect, [clip])?.point.z).toBeCloseTo(-1);
  } finally {
    model.geometry.dispose();
    model.material.dispose();
  }
});

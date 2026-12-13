import * as THREE from 'three';

export interface ModelHit {
  name: string;
  part?: number;
  point: THREE.Vector3;
  face?: number;
  triangle?: number[][];
}
export function pickModelSurface(...args: Parameters<typeof pickModelDetail>) {
  return pickModelDetail(...args)?.point;
}
export function pickModelDetail(
  object: THREE.Object3D,
  camera: THREE.Camera,
  pointer: { clientX: number; clientY: number },
  rect: { left: number; top: number; width: number; height: number },
  clipping: readonly THREE.Plane[] = [],
): ModelHit | undefined {
  if (rect.width <= 0 || rect.height <= 0) return;
  // Picking can precede the first GPU frame after fitting or changing a model.
  camera.updateWorldMatrix(true, false);
  object.updateWorldMatrix(true, true);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(
    new THREE.Vector2(
      ((pointer.clientX - rect.left) / rect.width) * 2 - 1,
      (-(pointer.clientY - rect.top) / rect.height) * 2 + 1,
    ),
    camera,
  );
  for (const hit of ray.intersectObject(object, true)) {
    const mesh = hit.object;
    if (
      !(mesh instanceof THREE.Mesh) ||
      clipping.some((plane) => plane.distanceToPoint(hit.point) < 0)
    )
      continue;
    let visible = true;
    let name = '';
    for (let item: THREE.Object3D | null = mesh; item; item = item.parent) {
      if (!item.visible) {
        visible = false;
        break;
      }
      if (!name && item.name) name = item.name;
    }
    const material = Array.isArray(mesh.material)
      ? mesh.material[hit.face?.materialIndex ?? 0]
      : mesh.material;
    if (!visible || !material?.visible) continue;
    const matrix = mesh.matrixWorld.clone();
    if (hit.instanceId !== undefined && mesh instanceof THREE.InstancedMesh) {
      const transform = new THREE.Matrix4();
      mesh.getMatrixAt(hit.instanceId, transform);
      matrix.multiply(transform);
    }
    const face = hit.face;
    const triangle = face
      ? [face.a, face.b, face.c].map((index) =>
          mesh.getVertexPosition(index, new THREE.Vector3()).applyMatrix4(matrix).toArray(),
        )
      : undefined;
    return {
      name: name.slice(0, 200),
      part: typeof mesh.userData.viewerPart === 'number' ? mesh.userData.viewerPart : undefined,
      point: hit.point,
      face: hit.faceIndex ?? undefined,
      triangle,
    };
  }
}

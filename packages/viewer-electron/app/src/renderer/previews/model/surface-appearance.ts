import { tr } from '@/domain/language/text';
import * as THREE from 'three';
import type { ModelInspection } from '@/domain/previews/models/parts';
import type { ModelAppearance } from './appearance';

/** Display overrides retain the source materials, textures, animation and mesh geometry. */
export function modelSurfaceAppearance(object: THREE.Object3D) {
  const meshes = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) meshes.set(child, child.material);
  });
  const selected = new THREE.MeshStandardMaterial({
    color: 0x46b1df,
    emissive: 0x062b3d,
    roughness: 0.6,
    side: THREE.DoubleSide,
  });
  const visibility = new Map<THREE.Mesh, boolean>();
  const clay = new THREE.MeshStandardMaterial({
    color: 0x9ca9b5,
    roughness: 0.9,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const normals = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide, toneMapped: false });
  const edgeMaterial = new THREE.LineBasicMaterial({
    color: 0x18232d,
    transparent: true,
    opacity: 0.75,
    toneMapped: false,
  });
  const edgeGeometry = new Map<THREE.BufferGeometry, THREE.EdgesGeometry>();
  const edges = new Map<THREE.Mesh, THREE.LineSegments>();
  const rigid = (mesh: THREE.Mesh) =>
    !(mesh instanceof THREE.SkinnedMesh) && !mesh.morphTargetInfluences?.length;
  const hasDeformingMeshes = [...meshes.keys()].some((mesh) => !rigid(mesh));
  return {
    hasDeformingMeshes,
    apply(value: ModelAppearance, wireframe: boolean, view: ModelInspection = {}) {
      clay.wireframe = wireframe;
      normals.wireframe = wireframe;
      for (const [mesh, original] of meshes) {
        const active = view.part !== undefined && mesh.userData.viewerPart === view.part;
        if (view.isolated && view.part !== undefined && !active) {
          if (!visibility.has(mesh)) visibility.set(mesh, mesh.visible);
          mesh.visible = false;
        } else if (visibility.has(mesh)) {
          mesh.visible = visibility.get(mesh)!;
          visibility.delete(mesh);
        }
        mesh.material = active
          ? selected
          : value.shading === 'clay'
            ? clay
            : value.shading === 'normals'
              ? normals
              : original;
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material])
          if ('wireframe' in material)
            (material as THREE.MeshStandardMaterial).wireframe = wireframe;
        mesh.castShadow = mesh.receiveShadow =
          value.shadows && value.shading !== 'normals' && !wireframe;
        const visible = value.edges && !wireframe && rigid(mesh);
        let line = edges.get(mesh);
        if (visible && !line) {
          let geometry = edgeGeometry.get(mesh.geometry);
          if (!geometry) {
            geometry = new THREE.EdgesGeometry(mesh.geometry, 30);
            edgeGeometry.set(mesh.geometry, geometry);
          }
          line = new THREE.LineSegments(geometry, edgeMaterial);
          line.name = tr('Viewer surface edges');
          line.renderOrder = 1;
          mesh.add(line);
          edges.set(mesh, line);
        }
        if (line) line.visible = visible;
      }
    },
    dispose() {
      for (const [mesh, original] of meshes) mesh.material = original;
      for (const [mesh, line] of edges) mesh.remove(line);
      for (const geometry of edgeGeometry.values()) geometry.dispose();
      for (const [mesh, visible] of visibility) mesh.visible = visible;
      selected.dispose();
      clay.dispose();
      normals.dispose();
      edgeMaterial.dispose();
    },
  };
}

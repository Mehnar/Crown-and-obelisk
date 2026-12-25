import * as THREE from 'three';

/**
 * Recursively disposes Three.js geometries and materials inside an Object3D tree,
 * skipping any explicitly shared/cached resources.
 */
export function disposeObject3D(
  obj: THREE.Object3D,
  skipGeometries?: ReadonlySet<THREE.BufferGeometry>,
  skipMaterials?: ReadonlySet<THREE.Material>,
): void {
  obj.traverse((child) => {
    const anyChild = child as {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    if (
      anyChild.geometry &&
      (!skipGeometries || !skipGeometries.has(anyChild.geometry)) &&
      !(anyChild.geometry.userData as { sharedAsset?: boolean } | undefined)?.sharedAsset
    ) {
      anyChild.geometry.dispose();
    }
    if (anyChild.material) {
      if (Array.isArray(anyChild.material)) {
        for (const m of anyChild.material) {
          if (
            (!skipMaterials || !skipMaterials.has(m)) &&
            !(m.userData as { sharedAsset?: boolean } | undefined)?.sharedAsset
          ) {
            const tex = (m as { userData?: { ownedTexture?: THREE.Texture } }).userData?.ownedTexture;
            if (tex) tex.dispose();
            m.dispose();
          }
        }
      } else if (
        (!skipMaterials || !skipMaterials.has(anyChild.material)) &&
        !(anyChild.material.userData as { sharedAsset?: boolean } | undefined)?.sharedAsset
      ) {
        const tex = (anyChild.material as { userData?: { ownedTexture?: THREE.Texture } }).userData?.ownedTexture;
        if (tex) tex.dispose();
        anyChild.material.dispose();
      }
    }
  });
}

/**
 * Disposes all children of a Group and clears it.
 */
export function clearAndDisposeGroup(
  group: THREE.Group,
  skipGeometries?: ReadonlySet<THREE.BufferGeometry>,
  skipMaterials?: ReadonlySet<THREE.Material>,
): void {
  for (const child of group.children) {
    disposeObject3D(child, skipGeometries, skipMaterials);
  }
  group.clear();
}

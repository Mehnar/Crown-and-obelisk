import type { Group } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const loader = new GLTFLoader();
const cache = new Map<string, Promise<Group | null>>();

/**
 * Optional async hook for dropping custom stylized `.glb` hero models into
 * `packages/client/public/models/<heroDefId>.glb`.
 * Returns null cleanly when no external model exists.
 */
export function loadCustomHeroModel(heroDefId: string): Promise<Group | null> {
  const existing = cache.get(heroDefId);
  if (existing) return existing;

  const promise = new Promise<Group | null>((resolve) => {
    loader.load(
      `/models/${heroDefId}.glb`,
      (gltf) => resolve(gltf.scene),
      undefined,
      () => resolve(null),
    );
  });
  cache.set(heroDefId, promise);
  return promise;
}

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const ENV_MODEL_IDS = [
  'obelisk',
  'obj_gold_mine',
  'obj_barracks',
  'obj_stables',
  'obj_mage_tower',
  'obj_obelisk_shard',
  'obj_magic_carpet',
  'castle_light',
  'castle_dark',
  'castle_undead',
  'tower',
  'rock_cluster_1',
  'rock_cluster_2',
  'cliff_mountain_1',
  'cliff_mountain_2',
  'tree_light_1',
  'tree_light_2',
  'tree_dark_1',
  'tree_dark_2',
  'tree_undead_1',
  'tree_undead_2',
  'ruin_col_1',
  'ruin_col_2',
] as const;

export type EnvModelId = (typeof ENV_MODEL_IDS)[number];

interface CachedEnvModel {
  scene: THREE.Group;
  size: THREE.Vector3;
  center: THREE.Vector3;
  minY: number;
}

const cache = new Map<string, CachedEnvModel>();
let loadPromise: Promise<string[]> | null = null;

function markSharedTextures(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      const texKeys: Array<keyof THREE.MeshStandardMaterial> = [
        'map',
        'normalMap',
        'roughnessMap',
        'metalnessMap',
        'emissiveMap',
        'bumpMap',
      ];
      for (const k of texKeys) {
        const tex = std[k] as THREE.Texture | null | undefined;
        if (tex && typeof tex === 'object' && 'isTexture' in tex) {
          tex.userData = { ...tex.userData, sharedAsset: true };
        }
      }
    }
  });
}

const ENV_MODEL_VERSION = 'v2';

export function preloadEnvModels(): Promise<string[]> {
  if (loadPromise) return loadPromise;
  const loader = new GLTFLoader();
  loadPromise = Promise.all(
    ENV_MODEL_IDS.map(
      (id) =>
        new Promise<string | null>((resolve) => {
          loader.load(
            `/models/env/${id}.glb?v=${ENV_MODEL_VERSION}`,
            (gltf) => {
              const root = gltf.scene;
              root.updateMatrixWorld(true);
              const box = new THREE.Box3().setFromObject(root);
              const size = new THREE.Vector3();
              const center = new THREE.Vector3();
              box.getSize(size);
              box.getCenter(center);

              // Ensure every mesh casts/receives shadows smoothly and shares geometry
              root.traverse((obj) => {
                const mesh = obj as THREE.Mesh;
                if (!mesh.isMesh) return;
                mesh.castShadow = true;
                mesh.receiveShadow = true;
                if (mesh.geometry) {
                  mesh.geometry.userData = { ...mesh.geometry.userData, sharedAsset: true };
                }
              });
              markSharedTextures(root);

              cache.set(id, { scene: root, size, center, minY: box.min.y });
              resolve(id);
            },
            undefined,
            () => resolve(null),
          );
        }),
    ),
  ).then((results) => results.filter((id): id is string => id !== null));

  return loadPromise;
}

export function hasEnvModel(id: string): boolean {
  return cache.has(id);
}

export interface InstantiateEnvOptions {
  targetHeight?: number;
  maxFootprintXZ?: number;
  scale?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

/**
 * Instantiates a cached environment GLB with cloned materials (so dynamic
 * emissive/color animations never leak across instances), centered in X/Z
 * and grounded cleanly at y = 0.
 */
export function instantiateEnvModel(id: string, opts: InstantiateEnvOptions = {}): THREE.Group | null {
  const entry = cache.get(id);
  if (!entry) return null;

  const wrapper = new THREE.Group();
  wrapper.name = `env_${id}`;
  const clone = entry.scene.clone(true);

  const castShadow = opts.castShadow ?? true;
  const receiveShadow = opts.receiveShadow ?? true;

  // Clone materials per instance so tint/emissive updates stay isolated
  const matMap = new Map<THREE.Material, THREE.Material>();
  clone.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map((m) => {
        let cm = matMap.get(m);
        if (!cm) {
          cm = m.clone();
          matMap.set(m, cm);
        }
        return cm;
      });
    } else if (mesh.material) {
      let cm = matMap.get(mesh.material);
      if (!cm) {
        cm = mesh.material.clone();
        matMap.set(mesh.material, cm);
      }
      mesh.material = cm;
    }
  });

  // Ground cleanly at y = 0 and center X/Z
  clone.position.set(-entry.center.x, -entry.minY, -entry.center.z);
  wrapper.add(clone);

  let s = opts.scale ?? 1;
  if (opts.targetHeight && entry.size.y > 0.001) {
    s = opts.targetHeight / entry.size.y;
  }
  if (opts.maxFootprintXZ) {
    const maxXZ = Math.max(entry.size.x, entry.size.z) * s;
    if (maxXZ > opts.maxFootprintXZ && maxXZ > 0.001) {
      s *= opts.maxFootprintXZ / maxXZ;
    }
  }
  wrapper.scale.setScalar(s);
  return wrapper;
}

import * as THREE from 'three';
import type { ClassId } from '@crown/data';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

export type AnimStyle = 'shield' | 'heavy' | 'claw' | 'ranged' | 'cast' | 'throw';

export interface ModelManifestEntry {
  file: string;
  scale?: number;
  rotationY?: number;
  yOffset?: number;
  tint?: string;
  emissiveTint?: string;
  emissiveIntensity?: number;
  wings?: 'angel' | 'demon';
  animStyle?: AnimStyle;
}

interface ModelManifest {
  models?: Record<string, ModelManifestEntry>;
  anims?: Record<string, string>;
}

export interface LoadedModelTemplate {
  id: string;
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
  isFbx: boolean;
  baseHeight: number;
  baseCenter: THREE.Vector3;
  baseMinY: number;
  entry: ModelManifestEntry;
}

export interface ModelActionMap {
  idle?: THREE.AnimationAction;
  walk?: THREE.AnimationAction;
  attack?: THREE.AnimationAction;
  attacks?: THREE.AnimationAction[];
  death?: THREE.AnimationAction;
  dances?: THREE.AnimationAction[];
  ensureDances?: () => THREE.AnimationAction[];
}

export interface InstantiatedModel {
  wrapper: THREE.Group;
  mixer: THREE.AnimationMixer | null;
  actions: ModelActionMap;
  hitFlashMaterials: THREE.MeshStandardMaterial[];
  baseEmissiveColors: number[];
  baseEmissiveIntensities: number[];
}

export interface InstantiateModelOptions {
  targetHeight: number;
  isGhost?: boolean;
  isSummon?: boolean;
  playerColorHex?: string;
  classId?: ClassId;
}

interface CachedRawModel {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
  isFbx: boolean;
  baseHeight: number;
  baseCenter: THREE.Vector3;
  baseMinY: number;
}

const MODEL_ASSET_VERSION = 'v2';
const gltfLoader = new GLTFLoader();
const fbxLoader = new FBXLoader();
const loadedTemplates = new Map<string, LoadedModelTemplate>();
const rawModelCache = new Map<string, Promise<CachedRawModel | null>>();
const sharedAnims = new Map<string, THREE.AnimationClip>();
const retargetedClipCache = new Map<string, THREE.AnimationClip | null>();
const fbxBoundsCache = new Map<string, { scaleRatio: number; footYUnit: number }>();
let preloadPromise: Promise<string[]> | null = null;

function capTextureSize(tex: THREE.Texture, maxDim: number): THREE.Texture {
  const img = tex.image as (HTMLImageElement | ImageBitmap | HTMLCanvasElement) | undefined;
  if (!img || typeof document === 'undefined') return tex;
  const w = (img as HTMLImageElement).naturalWidth || img.width || 0;
  const h = (img as HTMLImageElement).naturalHeight || img.height || 0;
  if (w <= maxDim && h <= maxDim) return tex;

  const scale = maxDim / Math.max(w, h);
  const nw = Math.max(1, Math.round(w * scale));
  const nh = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = nw;
  canvas.height = nh;
  const ctx = canvas.getContext('2d');
  if (!ctx) return tex;
  ctx.drawImage(img as CanvasImageSource, 0, 0, nw, nh);

  const next = new THREE.CanvasTexture(canvas);
  next.colorSpace = tex.colorSpace;
  next.flipY = tex.flipY;
  next.wrapS = tex.wrapS;
  next.wrapT = tex.wrapT;
  next.repeat.copy(tex.repeat);
  next.offset.copy(tex.offset);
  next.minFilter = THREE.LinearMipmapLinearFilter;
  next.magFilter = THREE.LinearFilter;
  next.generateMipmaps = true;
  next.needsUpdate = true;
  return next;
}

function isFbxUrl(url: string): boolean {
  return /\.fbx(\?|$)/i.test(url);
}

function loadRawAsset(url: string): Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] } | null> {
  return new Promise((resolve) => {
    if (isFbxUrl(url)) {
      fbxLoader.load(
        url,
        (group) => resolve({ scene: group, animations: group.animations ?? [] }),
        undefined,
        () => resolve(null),
      );
    } else {
      gltfLoader.load(
        url,
        (gltf) => resolve({ scene: gltf.scene, animations: gltf.animations ?? [] }),
        undefined,
        () => resolve(null),
      );
    }
  });
}

function convertToStandardMaterial(src: THREE.Material): THREE.Material {
  const anyMat = src as THREE.MeshPhongMaterial & { isMeshPhongMaterial?: boolean; isMeshLambertMaterial?: boolean };
  if (!anyMat.isMeshPhongMaterial && !anyMat.isMeshLambertMaterial) {
    return src;
  }

  const map = anyMat.map ?? null;
  if (map) {
    map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;
  }

  const next = new THREE.MeshStandardMaterial({
    color: map ? new THREE.Color(0xffffff) : anyMat.color ? anyMat.color.clone() : new THREE.Color(0xffffff),
    map,
    normalMap: anyMat.normalMap ?? null,
    bumpMap: anyMat.bumpMap ?? null,
    bumpScale: anyMat.bumpScale ?? 1,
    emissive: anyMat.emissive && anyMat.emissive.getHex() !== 0 ? anyMat.emissive.clone() : map ? new THREE.Color(0xffffff) : new THREE.Color(0x000000),
    emissiveMap: anyMat.emissiveMap ?? map,
    emissiveIntensity: anyMat.emissive && anyMat.emissive.getHex() !== 0 ? (anyMat.emissiveIntensity ?? 1) : map ? 0.08 : 0,
    roughness: 0.56,
    metalness: 0.22,
    transparent: anyMat.transparent,
    opacity: anyMat.opacity,
    alphaTest: anyMat.alphaTest,
    side: anyMat.side,
    vertexColors: anyMat.vertexColors,
  });
  next.needsUpdate = true;
  src.dispose();
  return next;
}

async function waitForTexturesLoaded(root: THREE.Object3D): Promise<void> {
  const pending: Array<Promise<void>> = [];
  const seen = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of mats) {
      const anyM = m as unknown as Record<string, unknown>;
      for (const k of ['map', 'normalMap', 'bumpMap', 'emissiveMap', 'roughnessMap', 'metalnessMap']) {
        const tex = anyM[k] as THREE.Texture | undefined;
        if (!tex || !tex.isTexture || seen.has(tex)) continue;
        seen.add(tex);
        const img = tex.image as HTMLImageElement | ImageBitmap | undefined;
        if (img && typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement && !img.complete) {
          pending.push(
            new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, 3000);
              const done = () => {
                clearTimeout(timer);
                tex.needsUpdate = true;
                resolve();
              };
              img.addEventListener('load', done, { once: true });
              img.addEventListener('error', done, { once: true });
            }),
          );
        }
      }
    }
  });

  if (pending.length > 0) {
    await Promise.all(pending);
  }
}

function brightenDiffuseTexture(tex: THREE.Texture): THREE.Texture {
  if (typeof document === 'undefined') return tex;
  const img = tex.image as (HTMLImageElement & { naturalWidth?: number; naturalHeight?: number }) | HTMLCanvasElement | ImageBitmap | undefined;
  if (!img) return tex;

  const srcW = (img as HTMLImageElement).naturalWidth || (img as { width?: number }).width || 0;
  const srcH = (img as HTMLImageElement).naturalHeight || (img as { height?: number }).height || 0;
  if (srcW <= 0 || srcH <= 0) return tex;

  const maxDim = 1024;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const dstW = Math.max(1, Math.round(srcW * scale));
  const dstH = Math.max(1, Math.round(srcH * scale));

  try {
    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return tex;
    ctx.filter = 'brightness(1.08) contrast(1.10) saturate(0.88)';
    ctx.drawImage(img as CanvasImageSource, 0, 0, dstW, dstH);

    const graded = new THREE.CanvasTexture(canvas);
    graded.colorSpace = THREE.SRGBColorSpace;
    graded.anisotropy = 4;
    graded.wrapS = tex.wrapS;
    graded.wrapT = tex.wrapT;
    graded.flipY = tex.flipY;
    graded.userData = { ...tex.userData, sharedAsset: true };
    graded.needsUpdate = true;
    tex.dispose();
    return graded;
  } catch {
    return tex;
  }
}

function disposeTempSceneAndTextures(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry) mesh.geometry.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of mats) {
      const anyM = m as unknown as Record<string, unknown>;
      for (const k of ['map', 'normalMap', 'bumpMap', 'emissiveMap', 'specularMap', 'roughnessMap', 'metalnessMap', 'aoMap']) {
        const tex = anyM[k] as THREE.Texture | undefined;
        if (tex && tex.isTexture) tex.dispose();
      }
      m.dispose();
    }
  });
}

function stripHorizontalRootMotion(clip: THREE.AnimationClip): THREE.AnimationClip {
  const cloned = clip.clone();
  for (const track of cloned.tracks) {
    if (!/hips\.position$/i.test(track.name)) continue;
    const vals = track.values;
    if (vals.length >= 3) {
      const x0 = vals[0];
      const z0 = vals[2];
      for (let i = 0; i < vals.length; i += 3) {
        vals[i] = x0;
        vals[i + 2] = z0;
      }
    }
  }
  return cloned;
}

function normalizeBoneName(name: string): string {
  return name.replace(/^mixamorig\d*:?/i, '').toLowerCase();
}

function retargetClipForRig(
  clip: THREE.AnimationClip,
  rigRoot: THREE.Object3D,
  isDeath = false,
): THREE.AnimationClip | null {
  const rigNodesByNorm = new Map<string, THREE.Object3D>();
  rigRoot.traverse((obj) => {
    if (!obj.name) return;
    const norm = normalizeBoneName(obj.name);
    if (!rigNodesByNorm.has(norm)) {
      rigNodesByNorm.set(norm, obj);
    }
  });

  const tracks: THREE.KeyframeTrack[] = [];
  for (const srcTrack of clip.tracks) {
    const dotIdx = srcTrack.name.indexOf('.');
    if (dotIdx === -1) continue;
    const srcNode = srcTrack.name.slice(0, dotIdx);
    const prop = srcTrack.name.slice(dotIdx + 1);
    const norm = normalizeBoneName(srcNode);
    const targetObj = rigNodesByNorm.get(norm);
    if (!targetObj) continue;

    const clonedTrack = srcTrack.clone();
    clonedTrack.name = `${targetObj.name}.${prop}`;

    // Never let cross-character Mixamo Hips.position tracks yank heroes underground!
    // Skip Hips.position completely on all non-death clips (rotations alone animate cleanly).
    if (norm === 'hips' && /^position$/i.test(prop)) {
      if (!isDeath || clonedTrack.values.length < 3) continue;
      const restX = targetObj.position.x;
      const restY = targetObj.position.y;
      const restZ = targetObj.position.z;
      const restMag = Math.max(Math.abs(restX), Math.abs(restY), Math.abs(restZ), 0.01);
      const srcY0 = Math.max(1, Math.abs(clonedTrack.values[1]));
      const yScale = restY > 0.01 ? restY / srcY0 : restMag / srcY0;
      const minY = Math.max(0, restY * 0.18);
      const vals = clonedTrack.values;
      for (let i = 0; i < vals.length; i += 3) {
        vals[i] = restX;
        vals[i + 1] = restY > 0.01 ? Math.max(minY, vals[i + 1] * yScale) : vals[i + 1];
        vals[i + 2] = restZ;
      }
    }

    tracks.push(clonedTrack);
  }

  if (tracks.length === 0) return null;
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

/**
 * Fetches `/models/manifest.json` once and preloads every declared `.glb`/`.fbx` model
 * and shared Mixamo animation clip in parallel without emitting 404 console spam when empty.
 */
export function preloadManifestModels(): Promise<string[]> {
  if (preloadPromise) return preloadPromise;

  preloadPromise = (async () => {
    let manifest: ModelManifest | null = null;
    try {
      const res = await fetch('/models/manifest.json', { cache: 'no-cache' });
      if (!res.ok) return [];
      manifest = (await res.json()) as ModelManifest;
    } catch {
      return [];
    }

    const modelEntries = Object.entries(manifest?.models ?? {});
    const animEntries = Object.entries(manifest?.anims ?? {});
    if (modelEntries.length === 0 && animEntries.length === 0) return [];

    // Load shared animation clips first (discarding duplicate FBX meshes/textures immediately)
    await Promise.all(
      animEntries.map(async ([animId, relPath]) => {
        if (!relPath) return;
        const raw = await loadRawAsset(`/models/${relPath}?v=${MODEL_ASSET_VERSION}`);
        if (!raw) return;
        if (raw.animations.length > 0) {
          sharedAnims.set(animId, stripHorizontalRootMotion(raw.animations[0]));
        }
        disposeTempSceneAndTextures(raw.scene);
      }),
    );

    const loadedIds: string[] = [];
    await Promise.all(
      modelEntries.map(async ([id, entry]) => {
        if (!entry?.file) return;
        let cachedPromise = rawModelCache.get(entry.file);
        if (!cachedPromise) {
          const url = `/models/${entry.file}?v=${MODEL_ASSET_VERSION}`;
          cachedPromise = (async (): Promise<CachedRawModel | null> => {
            const raw = await loadRawAsset(url);
            if (!raw) return null;

            const isFbx = isFbxUrl(url);
            raw.scene.updateMatrixWorld(true);
            raw.scene.traverse((obj) => {
              const mesh = obj as THREE.Mesh;
              if (!mesh.isMesh) return;
              if (mesh.geometry) {
                mesh.geometry.userData = { ...mesh.geometry.userData, sharedAsset: true };
              }
              if (isFbx && mesh.material) {
                mesh.material = Array.isArray(mesh.material)
                  ? mesh.material.map(convertToStandardMaterial)
                  : convertToStandardMaterial(mesh.material);
              } else if (!isFbx && mesh.material) {
                const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                for (const m of mats) {
                  const std = m as THREE.MeshStandardMaterial;
                  if (std.isMeshStandardMaterial) {
                    std.envMapIntensity = 1.65;
                    std.needsUpdate = true;
                  }
                }
              }
              mesh.castShadow = true;
              mesh.receiveShadow = true;
            });

            // Ensure embedded blob PNG textures finish decoding before first portrait/arena render
            await waitForTexturesLoaded(raw.scene);

            // Auto color-grade & cap Mixamo FBX diffuse textures at 1024px so armor & colors pop
            if (isFbx) {
              const gradedCache = new Map<THREE.Texture, THREE.Texture>();
              raw.scene.traverse((obj) => {
                const mesh = obj as THREE.Mesh;
                if (!mesh.isMesh || !mesh.material) return;
                const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                for (const m of mats) {
                  const std = m as THREE.MeshStandardMaterial;
                  if (!std.isMeshStandardMaterial || !std.map) continue;
                  let graded = gradedCache.get(std.map);
                  if (!graded) {
                    graded = brightenDiffuseTexture(std.map);
                    gradedCache.set(std.map, graded);
                  }
                  std.map = graded;
                  std.emissiveMap = graded;
                  std.emissive.setHex(0xffffff);
                  std.emissiveIntensity = 0.08;
                  std.roughness = 0.56;
                  std.metalness = 0.24;
                  std.needsUpdate = true;
                }
              });
            } else {
              // Cap oversized Tripo/GLB textures to reduce VRAM & GPU texture bandwidth
              const cappedCache = new Map<THREE.Texture, THREE.Texture>();
              const capField = (std: THREE.MeshStandardMaterial, key: 'map' | 'emissiveMap' | 'normalMap' | 'roughnessMap' | 'metalnessMap', maxDim: number) => {
                const src = std[key];
                if (!src) return;
                let capped = cappedCache.get(src);
                if (!capped) {
                  capped = capTextureSize(src, maxDim);
                  cappedCache.set(src, capped);
                }
                if (capped !== src) {
                  std[key] = capped;
                  src.dispose();
                  std.needsUpdate = true;
                }
              };
              raw.scene.traverse((obj) => {
                const mesh = obj as THREE.Mesh;
                if (!mesh.isMesh || !mesh.material) return;
                const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                for (const m of mats) {
                  const std = m as THREE.MeshStandardMaterial;
                  if (!std.isMeshStandardMaterial) continue;
                  capField(std, 'map', 1024);
                  capField(std, 'emissiveMap', 1024);
                  capField(std, 'normalMap', 512);
                  capField(std, 'roughnessMap', 512);
                  capField(std, 'metalnessMap', 512);
                }
              });
            }

            const box = new THREE.Box3().setFromObject(raw.scene);
            const size = new THREE.Vector3();
            const center = new THREE.Vector3();
            if (box.isEmpty()) {
              size.set(1, 1, 1);
              center.set(0, 0.5, 0);
            } else {
              box.getSize(size);
              box.getCenter(center);
            }

            return {
              scene: raw.scene,
              animations: raw.animations,
              isFbx,
              baseHeight: Math.max(0.01, size.y),
              baseCenter: center,
              baseMinY: box.isEmpty() ? 0 : box.min.y,
            };
          })();
          rawModelCache.set(entry.file, cachedPromise);
        }

        const cached = await cachedPromise;
        if (!cached) return;

        loadedTemplates.set(id, {
          id,
          scene: cached.scene,
          animations: cached.animations,
          isFbx: cached.isFbx,
          baseHeight: cached.baseHeight,
          baseCenter: cached.baseCenter,
          baseMinY: cached.baseMinY,
          entry,
        });
        loadedIds.push(id);
      }),
    );

    return loadedIds;
  })();

  return preloadPromise;
}

export function hasLoadedModel(id: string): boolean {
  return loadedTemplates.has(id);
}

export function getModelManifestEntry(id: string): ModelManifestEntry | undefined {
  return loadedTemplates.get(id)?.entry;
}

/**
 * Instantiates a preloaded `.glb`/`.fbx` template centered on XZ with its feet at `y = 0`.
 * Uses `SkeletonUtils.clone` so skinned rigs animate independently, retargets shared Mixamo
 * clips when no embedded clips are present, and clones materials per instance cleanly.
 */
export function instantiateModel(id: string, opts: InstantiateModelOptions): InstantiatedModel | null {
  const tpl = loadedTemplates.get(id);
  if (!tpl) return null;

  const isGhost = Boolean(opts.isGhost);
  const clonedScene = cloneSkinned(tpl.scene) as THREE.Group;

  let hasSkinnedOrBones = false;
  const hitFlashMaterials: THREE.MeshStandardMaterial[] = [];
  clonedScene.traverse((obj) => {
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh || (obj as THREE.Bone).isBone) {
      hasSkinnedOrBones = true;
    }
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = !isGhost && !opts.isSummon;
    mesh.receiveShadow = !isGhost;

    if (mesh.material) {
      const cloneMat = (src: THREE.Material): THREE.Material => {
        const next = src.clone();
        if (isGhost) {
          next.transparent = true;
          next.opacity = Math.min(next.opacity ?? 1, 0.44);
        }
        if ((next as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
          const std = next as THREE.MeshStandardMaterial;
          if (tpl.entry.tint) {
            std.color.multiply(new THREE.Color(tpl.entry.tint));
          }
          if (tpl.entry.emissiveTint) {
            std.emissive.set(tpl.entry.emissiveTint);
            std.emissiveIntensity = tpl.entry.emissiveIntensity ?? 0.36;
          } else if (tpl.entry.emissiveIntensity !== undefined) {
            std.emissiveIntensity = tpl.entry.emissiveIntensity;
          }
          if (!isGhost) {
            hitFlashMaterials.push(std);
          }
        }
        return next;
      };

      mesh.material = Array.isArray(mesh.material)
        ? mesh.material.map(cloneMat)
        : cloneMat(mesh.material);
    }
  });

  // Shift geometry center to origin & feet cleanly ON y = 0 (+0.05 clearance) before rotating/scaling
  const offsetGroup = new THREE.Group();
  clonedScene.position.set(
    -tpl.baseCenter.x,
    -tpl.baseMinY + (tpl.entry.yOffset ?? 0) + 0.05,
    -tpl.baseCenter.z,
  );
  offsetGroup.add(clonedScene);

  const rotGroup = new THREE.Group();
  rotGroup.rotation.y = tpl.entry.rotationY ?? 0;
  rotGroup.add(offsetGroup);

  const wrapper = new THREE.Group();
  const s = (opts.targetHeight / tpl.baseHeight) * (tpl.entry.scale ?? 1.0);
  rotGroup.scale.setScalar(s);
  wrapper.add(rotGroup);

  let mixer: THREE.AnimationMixer | null = null;
  const actions: ModelActionMap = {};

  // Mixamo FBX character files often ship with a dummy embedded T-pose clip ("mixamo.com");
  // always bind shared retargeted Mixamo clips for FBX rigs when available.
  const hasRealEmbeddedClips =
    !tpl.isFbx &&
    (tpl.animations.length > 1 ||
      tpl.animations.some((c) => /idle|walk|run|attack|slash|swing|cast|shoot|death|die/i.test(c.name) && c.duration > 0.25));

  if (hasRealEmbeddedClips) {
    mixer = new THREE.AnimationMixer(clonedScene);
    const pick = (re: RegExp): THREE.AnimationClip | undefined =>
      tpl.animations.find((c) => re.test(c.name));

    const idleClip = pick(/hover|fly|idle|stand|breath/i) ?? tpl.animations[0];
    const walkClip = pick(/fly|walk|run|move|locomotion|jog/i);
    const attackClip = pick(/attack|slash|swing|cast|shoot|hit|punch|bite|flame|fire|claw/i);
    const deathClip = pick(/die|death|dead|fall/i);

    if (idleClip) actions.idle = mixer.clipAction(idleClip);
    if (walkClip) actions.walk = mixer.clipAction(walkClip);
    if (attackClip) actions.attack = mixer.clipAction(attackClip);
    if (deathClip) actions.death = mixer.clipAction(deathClip);
  } else if (hasSkinnedOrBones && sharedAnims.size > 0) {
    const classId = opts.classId;
    const style: AnimStyle =
      tpl.entry.animStyle ??
      (classId === 'ranged' || classId === 'siege'
        ? 'ranged'
        : classId === 'mage' || classId === 'summoner'
          ? 'cast'
          : classId === 'assassin'
            ? 'claw'
            : 'shield');

    const neutralIdle = sharedAnims.get('idle_neutral') ?? sharedAnims.get('idle');
    const fallbackWalk = sharedAnims.get('walk_cast') ?? sharedAnims.get('walk');

    const idleSrc =
      style === 'heavy'
        ? sharedAnims.get('idle_heavy') ?? sharedAnims.get('idle') ?? neutralIdle
        : style === 'shield'
          ? sharedAnims.get('idle') ?? neutralIdle
          : style === 'ranged'
            ? sharedAnims.get('idle_ranged') ?? neutralIdle
            : style === 'cast'
              ? sharedAnims.get('idle_staff') ?? neutralIdle
              : neutralIdle;
    const walkSrc =
      style === 'heavy'
        ? sharedAnims.get('walk_heavy') ?? sharedAnims.get('walk') ?? fallbackWalk
        : style === 'shield'
          ? sharedAnims.get('walk') ?? fallbackWalk
          : style === 'ranged'
            ? sharedAnims.get('walk_ranged') ?? fallbackWalk
            : fallbackWalk;
    const deathSrc = sharedAnims.get('death');

    let attackSrcs: Array<THREE.AnimationClip | undefined> = [];
    if (style === 'shield') {
      attackSrcs = [sharedAnims.get('attack_melee'), sharedAnims.get('attack_melee_2')];
    } else if (style === 'heavy') {
      attackSrcs = [
        sharedAnims.get('attack_heavy_1'),
        sharedAnims.get('attack_heavy_2'),
        sharedAnims.get('attack_melee'),
      ];
    } else if (style === 'claw') {
      attackSrcs = [
        sharedAnims.get('attack_claw_1'),
        sharedAnims.get('attack_claw_2'),
        sharedAnims.get('attack_melee'),
      ];
    } else if (style === 'ranged') {
      attackSrcs = [sharedAnims.get('attack_ranged'), sharedAnims.get('attack_ranged_2')];
    } else if (style === 'throw') {
      attackSrcs = [sharedAnims.get('attack_throw'), sharedAnims.get('attack_cast')];
    } else {
      attackSrcs = [sharedAnims.get('attack_cast'), sharedAnims.get('attack_cast_2')];
    }
    const validAttackSrcs = attackSrcs.filter((c): c is THREE.AnimationClip => Boolean(c));
    if (validAttackSrcs.length === 0) {
      const fb = sharedAnims.get('attack_melee') ?? sharedAnims.get('attack');
      if (fb) validAttackSrcs.push(fb);
    }

    const getCachedRetarget = (key: string, clip: THREE.AnimationClip | undefined, isDeath = false): THREE.AnimationClip | null => {
      if (!clip) return null;
      const cacheKey = `${tpl.id}|${key}|${isDeath ? 1 : 0}`;
      if (retargetedClipCache.has(cacheKey)) return retargetedClipCache.get(cacheKey)!;
      const ret = retargetClipForRig(clip, tpl.scene, isDeath);
      retargetedClipCache.set(cacheKey, ret);
      return ret;
    };

    const idleRet = getCachedRetarget(`idle_${style}`, idleSrc, false);
    const walkRet = getCachedRetarget(`walk_${style}`, walkSrc, false);
    const deathRet = getCachedRetarget('death', deathSrc, true);
    const atkRets = validAttackSrcs
      .map((c, idx) => getCachedRetarget(`atk_${style}_${idx}`, c, false))
      .filter((c): c is THREE.AnimationClip => Boolean(c));

    if (idleRet || walkRet || atkRets.length > 0 || deathRet) {
      mixer = new THREE.AnimationMixer(clonedScene);
      if (idleRet) actions.idle = mixer.clipAction(idleRet);
      if (walkRet) actions.walk = mixer.clipAction(walkRet);
      if (deathRet) actions.death = mixer.clipAction(deathRet);
      if (atkRets.length > 0) {
        actions.attacks = atkRets.map((clip) => {
          const act = mixer!.clipAction(clip);
          act.setLoop(THREE.LoopOnce, 1);
          act.clampWhenFinished = true;
          return act;
        });
        actions.attack = actions.attacks[0];
      }
      // Lazily retarget & bind dance clips ONLY when a player triggers an emote/victory/merge dance!
      if (!isGhost && !opts.isSummon) {
        const danceMixer = mixer;
        actions.ensureDances = () => {
          if (actions.dances && actions.dances.length > 0) return actions.dances;
          const danceKeys = [...sharedAnims.keys()].filter((k) => k.startsWith('dance_')).sort();
          const built: THREE.AnimationAction[] = [];
          for (const dk of danceKeys) {
            const ret = getCachedRetarget(dk, sharedAnims.get(dk), false);
            if (!ret) continue;
            const act = danceMixer.clipAction(ret);
            act.setLoop(THREE.LoopRepeat, Infinity);
            built.push(act);
          }
          actions.dances = built;
          return built;
        };
      }
    }
  }

  if (actions.attack && !actions.attacks) {
    actions.attack.setLoop(THREE.LoopOnce, 1);
    actions.attack.clampWhenFinished = true;
    actions.attacks = [actions.attack];
  }
  if (actions.death) {
    actions.death.setLoop(THREE.LoopOnce, 1);
    actions.death.clampWhenFinished = true;
  }
  if (actions.idle) {
    actions.idle.play();
    mixer?.update(0.12);
    wrapper.updateMatrixWorld(true);
  }

  // Live foot-bone grounding & posed-skeleton height normalization (cached per FBX template!)
  if (hasSkinnedOrBones && tpl.isFbx) {
    const cachedBounds = fbxBoundsCache.get(tpl.id);
    if (cachedBounds) {
      const targetS = (opts.targetHeight / tpl.baseHeight) * (tpl.entry.scale ?? 1.0) * cachedBounds.scaleRatio;
      rotGroup.scale.setScalar(targetS);
      rotGroup.position.y += 0.08 + (tpl.entry.yOffset ?? 0) - cachedBounds.footYUnit * targetS;
    } else {
      const initialS = rotGroup.scale.x || 1;
      const wp = new THREE.Vector3();
      const measureBones = (): { minFootY: number; maxHeadY: number } => {
        wrapper.updateMatrixWorld(true);
        let minFootY = Infinity;
        let maxHeadY = -Infinity;
        clonedScene.traverse((obj) => {
          if (!obj.name) return;
          const norm = normalizeBoneName(obj.name);
          if (/^(lefttoebase|righttoebase|leftfoot|rightfoot|lefttoe|righttoe)/i.test(norm)) {
            obj.getWorldPosition(wp);
            if (wp.y < minFootY) minFootY = wp.y;
          } else if (/^(headtop_end|headtop|head)$/i.test(norm)) {
            obj.getWorldPosition(wp);
            if (wp.y > maxHeadY) maxHeadY = wp.y;
          }
        });
        return { minFootY, maxHeadY };
      };

      let { minFootY, maxHeadY } = measureBones();
      let scaleRatio = 1;
      if (Number.isFinite(minFootY) && Number.isFinite(maxHeadY) && maxHeadY - minFootY > 0.05) {
        const posedHeight = (maxHeadY - minFootY) * 1.12;
        const desiredHeight = opts.targetHeight * (tpl.entry.scale ?? 1.0);
        scaleRatio = desiredHeight / posedHeight;
        rotGroup.scale.multiplyScalar(scaleRatio);
        ({ minFootY } = measureBones());
      }
      const finalS = rotGroup.scale.x || initialS;
      const footYUnit = Number.isFinite(minFootY) ? minFootY / finalS : 0;
      fbxBoundsCache.set(tpl.id, { scaleRatio, footYUnit });
      if (Number.isFinite(minFootY)) {
        rotGroup.position.y += 0.08 + (tpl.entry.yOffset ?? 0) - minFootY;
      }
    }
  }

  return {
    wrapper,
    mixer,
    actions,
    hitFlashMaterials,
    baseEmissiveColors: hitFlashMaterials.map((m) => m.emissive.getHex()),
    baseEmissiveIntensities: hitFlashMaterials.map((m) => m.emissiveIntensity),
  };
}

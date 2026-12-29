import * as THREE from 'three';
import { MAP_OBJECT_MAP, PLAYER_COLORS } from '@crown/data';
import type { MapObjectKind } from '@crown/data';
import type { ArenaMap, MapObjectPlacement, MapObjectRuntimeState } from '../clientTypes.js';
import { clearAndDisposeGroup } from './dispose.js';
import { hasEnvModel, instantiateEnvModel } from './EnvModelLoader.js';
import { getFlameTexture, getMistTexture, getWeatheredStoneTextures } from './ProceduralTextures.js';

export interface MapObjectVisual {
  id: string;
  kind: MapObjectKind;
  root: THREE.Group;
  modelRoot: THREE.Group | null;
  ring: THREE.Mesh;
  progressMesh: THREE.Mesh;
  beaconLight: THREE.PointLight | null;
  glowDecalMat: THREE.MeshBasicMaterial;
  collider: THREE.Mesh;
  dynamicMats: THREE.MeshStandardMaterial[];
  floatingParts: THREE.Object3D[];
  carpetMesh: THREE.Object3D | null;
  flames: THREE.Sprite[];
  defaultAccentHex: number;
  baseFloatY: number[];
  labelSprite: THREE.Sprite;
  labelText: string;
  lastLabelColor: string;
}

function drawObjLabelCanvas(canvas: HTMLCanvasElement, text: string, accentHex: string): void {
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.font = 'bold 21px system-ui, -apple-system, sans-serif';
  const tw = Math.min(W - 24, ctx.measureText(text).width);
  const pillW = Math.max(82, tw + 24);
  const pillH = 34;
  const px = (W - pillW) / 2;
  const py = (H - pillH) / 2;

  ctx.fillStyle = 'rgba(8, 12, 20, 0.84)';
  ctx.beginPath();
  ctx.roundRect(px, py, pillW, pillH, 9);
  ctx.fill();

  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 2.6;
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, W / 2, H / 2 + 1, pillW - 14);
}

function createObjectLabelSprite(text: string, accentHex: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = 46;
  drawObjLabelCanvas(canvas, text, accentHex);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  mat.userData.ownedTexture = tex;
  mat.userData.labelCanvas = canvas;
  const sprite = new THREE.Sprite(mat);
  sprite.renderOrder = 19;
  sprite.scale.set(5.8, 1.12, 1);
  return sprite;
}

export interface MapObjectBuilder {
  envModelId: string;
  targetHeight: number;
  maxFootprintXZ: number;
  defaultAccentHex: number;
  lightIntensity: number;
  flameOffsets?: Array<[number, number, number]>;
  onMount?: (vis: MapObjectVisual) => void;
  onUpdate?: (vis: MapObjectVisual, timeSec: number, ownerHex: number | null, contested: boolean) => void;
}

const DEFAULT_OBJ_GLB_OPTS = (id: string, h: number, fp: number, accent: number, light = 4.5): MapObjectBuilder => ({
  envModelId: id,
  targetHeight: h,
  maxFootprintXZ: fp,
  defaultAccentHex: accent,
  lightIntensity: light,
});

/**
 * Extensible registry of 3D builders for neutral map objects.
 * To add a new neutral map object in the future:
 *   1) Add its `.glb` to `public/models/env/obj_<kind>.glb` (and ENV_MODEL_IDS)
 *   2) Register an entry here with height, accent color, flame sockets, and ambient animation!
 */
export const MAP_OBJECT_BUILDERS: Record<string, MapObjectBuilder> = {
  gold_mine: {
    ...DEFAULT_OBJ_GLB_OPTS('obj_gold_mine', 4.9, 5.4, 0xfbbf24, 5.2),
    flameOffsets: [[0.95, 2.35, -0.35]],
  },
  barracks: {
    ...DEFAULT_OBJ_GLB_OPTS('obj_barracks', 5.2, 5.6, 0xf97316, 5.4),
    flameOffsets: [
      [-1.85, 1.85, 1.25],
      [1.85, 1.85, 1.25],
    ],
  },
  stables: {
    ...DEFAULT_OBJ_GLB_OPTS('obj_stables', 4.5, 5.8, 0x4ade80, 4.2),
    flameOffsets: [[-1.0, 2.05, 1.35]],
  },
  mage_tower: {
    ...DEFAULT_OBJ_GLB_OPTS('obj_mage_tower', 8.4, 4.4, 0xa855f7, 7.2),
    onUpdate: (vis, timeSec) => {
      for (let i = 0; i < vis.floatingParts.length; i++) {
        const p = vis.floatingParts[i];
        p.rotation.y = timeSec * 1.4;
        p.position.y = vis.baseFloatY[i] + Math.sin(timeSec * 2.4 + i) * 0.14;
      }
    },
  },
  obelisk_shard: {
    ...DEFAULT_OBJ_GLB_OPTS('obj_obelisk_shard', 6.4, 4.6, 0x38bdf8, 7.5),
    onUpdate: (vis, timeSec) => {
      for (let i = 0; i < vis.floatingParts.length; i++) {
        const p = vis.floatingParts[i];
        p.rotation.y = timeSec * (i === 0 ? 1.1 : -0.65);
        p.position.y = vis.baseFloatY[i] + Math.sin(timeSec * 2.6 + i * 1.2) * 0.18;
      }
    },
  },
  magic_carpet: {
    ...DEFAULT_OBJ_GLB_OPTS('obj_magic_carpet', 6.2, 5.4, 0xe879f9, 6.8),
    onUpdate: (vis, timeSec) => {
      for (let i = 0; i < vis.floatingParts.length; i++) {
        const p = vis.floatingParts[i];
        const nm = (p.name || '').toLowerCase();
        if (nm.includes('crystalcore')) {
          p.rotation.y = timeSec * 1.15;
          p.position.y = vis.baseFloatY[i] + Math.sin(timeSec * 2.4) * 0.18;
        } else if (nm.includes('levitring_halo')) {
          p.rotation.y = timeSec * 0.35;
          p.position.y = vis.baseFloatY[i] + Math.sin(timeSec * 1.6) * 0.1;
        } else if (nm.includes('levitring_0')) {
          p.rotation.y = timeSec * 0.8;
          p.rotation.x = Math.sin(timeSec * 0.9) * 0.25 + 0.66;
          p.position.y = vis.baseFloatY[i] + Math.sin(timeSec * 2.2) * 0.14;
        } else if (nm.includes('levitring_1')) {
          p.rotation.y = -timeSec * 1.1;
          p.rotation.z = Math.cos(timeSec * 1.0) * 0.28 - 0.82;
          p.position.y = vis.baseFloatY[i] + Math.sin(timeSec * 2.2 + 0.8) * 0.14;
        } else {
          p.position.y = vis.baseFloatY[i] + Math.sin(timeSec * 2.0 + i * 0.9) * 0.1;
        }
      }
    },
  },
};

function isDynamicEmissiveMatName(name: string): boolean {
  const n = name.toLowerCase();
  return n.includes('runeglow') || n.includes('crystalcore') || n.includes('accentglow');
}

function createFlameSprite(colorHex: number, size = 0.72): THREE.Sprite {
  const mat = new THREE.SpriteMaterial({
    map: getFlameTexture(),
    color: colorHex,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const s = new THREE.Sprite(mat);
  s.scale.set(size, size * 1.35, 1);
  return s;
}

export class MapObjects3DManager {
  public readonly group = new THREE.Group();
  private visuals: MapObjectVisual[] = [];
  private builtKey = '';
  private modelReadyStamp = '';

  public getPickables(): THREE.Object3D[] {
    return this.visuals.map((v) => v.collider);
  }

  public rebuild(map: ArenaMap, force = false): void {
    const objs = map.mapObjects ?? [];
    const readyStamp = Object.values(MAP_OBJECT_BUILDERS)
      .map((b) => (hasEnvModel(b.envModelId) ? '1' : '0'))
      .join('');
    const key = `${map.playerCount}:${map.seed}:${objs.map((o) => o.id).join(',')}`;
    if (!force && key === this.builtKey && readyStamp === this.modelReadyStamp) return;
    this.builtKey = key;
    this.modelReadyStamp = readyStamp;

    clearAndDisposeGroup(this.group);
    this.visuals = [];

    const stone = getWeatheredStoneTextures();
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x626c76,
      map: stone.map,
      normalMap: stone.normalMap,
      roughnessMap: stone.roughnessMap,
      roughness: 0.82,
      metalness: 0.08,
    });

    for (const obj of objs) {
      this.visuals.push(this.buildOne(obj, plinthMat));
    }
  }

  private buildOne(obj: MapObjectPlacement, plinthMat: THREE.MeshStandardMaterial): MapObjectVisual {
    const def = MAP_OBJECT_MAP[obj.kind];
    const builder = MAP_OBJECT_BUILDERS[obj.kind] ?? {
      envModelId: `obj_${obj.kind}`,
      targetHeight: 5.0,
      maxFootprintXZ: 5.0,
      defaultAccentHex: new THREE.Color(def?.color ?? '#fbbf24').getHex(),
      lightIntensity: 4.5,
    };

    const root = new THREE.Group();
    root.position.set(obj.x, 0, obj.z);
    // Face subtly toward arena center so entrances look great
    root.rotation.y = Math.atan2(-obj.x, -obj.z);

    // Carved stone island pedestal grounding the object cleanly on object_pad
    const base = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.85, 0.34, 8), plinthMat);
    base.position.y = 0.04;
    base.receiveShadow = true;
    base.castShadow = true;
    root.add(base);

    // Capture radius perimeter ring + smooth progress fill
    const ringGeo = new THREE.RingGeometry(obj.captureRadius - 0.36, obj.captureRadius, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: builder.defaultAccentHex,
        transparent: true,
        opacity: 0.68,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    ring.position.y = 0.14;
    root.add(ring);

    const progGeo = new THREE.CircleGeometry(obj.captureRadius - 0.38, 48);
    progGeo.rotateX(-Math.PI / 2);
    const progressMesh = new THREE.Mesh(
      progGeo,
      new THREE.MeshBasicMaterial({
        color: builder.defaultAccentHex,
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    progressMesh.position.y = 0.11;
    progressMesh.scale.set(0.01, 1, 0.01);
    root.add(progressMesh);

    const dynamicMats: THREE.MeshStandardMaterial[] = [];
    const floatingParts: THREE.Object3D[] = [];
    const baseFloatY: number[] = [];
    let carpetMesh: THREE.Object3D | null = null;
    let modelRoot: THREE.Group | null = null;

    if (hasEnvModel(builder.envModelId)) {
      modelRoot = instantiateEnvModel(builder.envModelId, {
        targetHeight: builder.targetHeight,
        maxFootprintXZ: builder.maxFootprintXZ,
      });
      if (modelRoot) {
        modelRoot.position.y = 0.18;
        modelRoot.traverse((child) => {
          const nm = (child.name || '').toLowerCase();
          if (nm.includes('carpetmesh')) {
            carpetMesh = child;
            baseFloatY.push(child.position.y);
          } else if (
            nm.includes('crystalcore') ||
            nm.includes('levitring') ||
            nm.includes('levitstone') ||
            (obj.kind === 'obelisk_shard' && (nm.includes('shard_') || nm.includes('subcrystal')))
          ) {
            floatingParts.push(child);
            baseFloatY.push(child.position.y);
          }
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh || !mesh.material) return;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            const std = m as THREE.MeshStandardMaterial;
            if (std.isMeshStandardMaterial && isDynamicEmissiveMatName(std.name || '')) {
              dynamicMats.push(std);
            }
          }
        });
        root.add(modelRoot);
      }
    } else {
      // Clean temporary stone & crystal placeholder while env GLB finishes loading
      const ph = new THREE.Mesh(
        new THREE.OctahedronGeometry(1.15, 0),
        new THREE.MeshStandardMaterial({
          color: builder.defaultAccentHex,
          emissive: builder.defaultAccentHex,
          emissiveIntensity: 1.4,
          roughness: 0.25,
        }),
      );
      ph.position.y = 2.2;
      root.add(ph);
      floatingParts.push(ph);
      baseFloatY.push(2.2);
    }

    // Zero-cost soft additive ground glow decal replacing per-object PointLight
    const glowGeo = new THREE.CircleGeometry(4.4, 24);
    glowGeo.rotateX(-Math.PI / 2);
    const glowDecalMat = new THREE.MeshBasicMaterial({
      map: getMistTexture(),
      color: builder.defaultAccentHex,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glowDecal = new THREE.Mesh(glowGeo, glowDecalMat);
    glowDecal.position.y = 0.14;
    root.add(glowDecal);
    const beaconLight: THREE.PointLight | null = null;

    // Optional animated flickering brazier/lantern flames
    const flames: THREE.Sprite[] = [];
    for (const [fx, fy, fz] of builder.flameOffsets ?? []) {
      const sp = createFlameSprite(builder.defaultAccentHex, 0.78);
      sp.position.set(fx, fy, fz);
      root.add(sp);
      flames.push(sp);
    }

    // Invisible picking cylinder for hover tooltips & RMB waypoints
    const collider = new THREE.Mesh(
      new THREE.CylinderGeometry(3.8, 3.8, builder.targetHeight + 1.0, 10),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    collider.position.y = builder.targetHeight * 0.5;
    collider.userData = { isMapObject: true, objectId: obj.id, objectKind: obj.kind };
    root.add(collider);

    const labelText = def ? `${def.icon} ${def.shortName}` : obj.kind;
    const defaultAccentStr = `#${builder.defaultAccentHex.toString(16).padStart(6, '0')}`;
    const labelSprite = createObjectLabelSprite(labelText, defaultAccentStr);
    labelSprite.position.set(0, builder.targetHeight + 1.15, 0);
    root.add(labelSprite);

    this.group.add(root);

    const vis: MapObjectVisual = {
      id: obj.id,
      kind: obj.kind,
      root,
      modelRoot,
      ring,
      progressMesh,
      beaconLight,
      glowDecalMat,
      collider,
      dynamicMats,
      floatingParts,
      carpetMesh,
      flames,
      defaultAccentHex: builder.defaultAccentHex,
      baseFloatY,
      labelSprite,
      labelText,
      lastLabelColor: defaultAccentStr,
    };
    builder.onMount?.(vis);
    return vis;
  }

  public update(
    timeSec: number,
    states: MapObjectRuntimeState[],
    playerIndexById: Map<string, number>,
  ): void {
    const byId = new Map(states.map((s) => [s.id, s]));

    for (let i = 0; i < this.visuals.length; i++) {
      const vis = this.visuals[i];
      const st = byId.get(vis.id);
      const builder = MAP_OBJECT_BUILDERS[vis.kind];

      let colorHex = vis.defaultAccentHex;
      let ownerHex: number | null = null;
      let progress = 0;
      let contested = false;

      if (st) {
        contested = st.contested;
        if (st.contested) {
          colorHex = 0xf59e0b;
        } else if (st.ownerPlayerId) {
          const idx = playerIndexById.get(st.ownerPlayerId);
          if (idx !== undefined) {
            ownerHex = new THREE.Color(PLAYER_COLORS[idx] ?? '#fbbf24').getHex();
            colorHex = ownerHex;
          }
        } else if (st.capturingPlayerId) {
          const idx = playerIndexById.get(st.capturingPlayerId);
          if (idx !== undefined) colorHex = new THREE.Color(PLAYER_COLORS[idx] ?? '#fbbf24').getHex();
        }
        progress = st.ownerPlayerId ? 1 : Math.max(0, Math.min(1, st.progress));
      }

      const rMat = vis.ring.material as THREE.MeshBasicMaterial;
      const pMat = vis.progressMesh.material as THREE.MeshBasicMaterial;
      rMat.color.setHex(colorHex);
      rMat.opacity = contested ? 0.65 + Math.sin(timeSec * 8) * 0.25 : 0.72;
      pMat.color.setHex(colorHex);
      const s = Math.max(0.01, progress);
      vis.progressMesh.scale.set(s, 1, s);

      const labelColorStr = `#${colorHex.toString(16).padStart(6, '0')}`;
      if (vis.lastLabelColor !== labelColorStr) {
        vis.lastLabelColor = labelColorStr;
        const mat = vis.labelSprite.material as THREE.SpriteMaterial;
        drawObjLabelCanvas(mat.userData.labelCanvas as HTMLCanvasElement, vis.labelText, labelColorStr);
        (mat.userData.ownedTexture as THREE.CanvasTexture).needsUpdate = true;
      }

      if (vis.beaconLight) {
        vis.beaconLight.color.setHex(colorHex);
      }
      vis.glowDecalMat.color.setHex(colorHex);
      vis.glowDecalMat.opacity = contested ? 0.34 + Math.sin(timeSec * 8) * 0.1 : 0.24 + Math.sin(timeSec * 2 + i) * 0.04;

      for (const m of vis.dynamicMats) {
        m.emissive.setHex(ownerHex !== null || contested ? colorHex : vis.defaultAccentHex);
        m.emissiveIntensity = contested ? 2.4 + Math.sin(timeSec * 9) * 0.9 : 2.1 + Math.sin(timeSec * 2.2 + i) * 0.35;
      }

      for (let f = 0; f < vis.flames.length; f++) {
        const fl = vis.flames[f];
        const flick = 0.85 + Math.sin(timeSec * 11.5 + i * 2.1 + f * 3.3) * 0.16;
        fl.scale.set(0.76 * flick, 1.05 * flick, 1);
      }

      builder?.onUpdate?.(vis, timeSec, ownerHex, contested);
    }
  }
}

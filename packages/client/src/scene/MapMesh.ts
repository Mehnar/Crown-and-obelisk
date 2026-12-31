import * as THREE from 'three';
import { BALANCE, HERO_MAP, MAP_OBJECT_MAP, PLAYER_COLORS } from '@crown/data';
import type { WaypointTarget } from '@crown/data';
import type { ArenaMap, BattleFrame, ClientSnapshot, MapObjectRuntimeState, SquadId, Vec2 } from '../clientTypes.js';
type ArenaHexTile = ArenaMap['hexTiles'][number];
import { clearAndDisposeGroup } from './dispose.js';
import { LAYER_OVERLAY, LAYER_WORLD } from './SpriteRig.js';
import { computeClientPreviewPath } from './hexPathPreview.js';
import { buildHexBridges } from './BridgeBuilder.js';
import { NEW_YEAR_EVENT_ENABLED } from './newYear/config.js';
import {
  createPerimeterFillGeometry,
  createPerimeterOutlineGeometry,
  getHexClusterPerimeter,
  getNineteenHexPerimeter,
  getSevenHexPerimeter,
  getSingleHexPerimeter,
} from './hexPerimeter.js';

const SQUAD_COLORS_NUM: Record<SquadId, number> = {
  1: 0x38bdf8,
  2: 0xfbbf24,
  3: 0xc084fc,
};
const SQUAD_COLORS_CSS: Record<SquadId, string> = {
  1: '#38bdf8',
  2: '#fbbf24',
  3: '#c084fc',
};
const SQUAD_ZONE_NAMES: Record<SquadId, string> = {
  1: 'Отряд 1',
  2: 'Отряд 2',
  3: 'Отряд 3',
};

interface BattleSquadVisual {
  line: THREE.Line;
  lineGeo: THREE.BufferGeometry;
  lineMat: THREE.LineBasicMaterial;
  flagSprite: THREE.Sprite;
  holdRing: THREE.Mesh;
  holdMat: THREE.MeshBasicMaterial;
  idleRing: THREE.Mesh;
  idleMat: THREE.MeshBasicMaterial;
}

const ENV_SPRITE_VERSION = 'hex3';

// Exact projective alignment matching the Blender camera (camPitch = 0.80 rad, uncropped 512x512 PNGs).
const CAM_PITCH = 0.80;
const COS_P = Math.cos(CAM_PITCH);
const SIN_P = Math.sin(CAM_PITCH);

export const OBJ_Z_OFF = 2.00;
const OBJ_PLANE_W = 7.4;
const OBJ_PLANE_H = OBJ_PLANE_W / COS_P;
const OBJ_V_MID = 1.65;
const OBJ_CENTER_Y = (OBJ_V_MID + OBJ_Z_OFF * SIN_P) / COS_P;

export const OBELISK_Z_OFF = 5.20;
const OBELISK_PLANE_W = 15.6;
const OBELISK_PLANE_H = OBELISK_PLANE_W / COS_P;
const OBELISK_V_MID = 3.30;
const OBELISK_CENTER_Y = (OBELISK_V_MID + OBELISK_Z_OFF * SIN_P) / COS_P;

// Calibrated from measured post-processed visTop / worldTopY of each uncropped 1-hex sprite
const OBJ_LABEL_Y_BY_KIND: Record<string, number> = {
  gold_mine: 7.85,
  barracks: 7.95,
  stables: 7.80,
  mage_tower: 10.05,
  obelisk_shard: 9.45,
  magic_carpet: 9.15,
};
const envLoader = new THREE.TextureLoader();
const envCache = new Map<string, THREE.Texture>();
const envDepthMatCache = new Map<string, THREE.MeshDepthMaterial>();
let groundBumpTexCache: THREE.CanvasTexture | null = null;
let envContactShadowTexCache: THREE.CanvasTexture | null = null;
let mistWispTexCache: THREE.CanvasTexture | null = null;

function loadEnvTex(name: string): THREE.Texture {
  const existing = envCache.get(name);
  if (existing) return existing;
  const tex = envLoader.load(`/sprites/hd2d/${name}.png?v=${ENV_SPRITE_VERSION}`);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  envCache.set(name, tex);
  return tex;
}

function loadEnvDepthMat(name: string, tex: THREE.Texture): THREE.MeshDepthMaterial {
  const existing = envDepthMatCache.get(name);
  if (existing) return existing;
  const mat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: tex,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
  });
  envDepthMatCache.set(name, mat);
  return mat;
}

function getEnvContactShadowTex(): THREE.CanvasTexture {
  if (envContactShadowTexCache) return envContactShadowTexCache;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(S / 2, S / 2, 6, S / 2, S / 2, S / 2);
  grad.addColorStop(0.0, 'rgba(5, 7, 11, 0.58)');
  grad.addColorStop(0.5, 'rgba(5, 7, 11, 0.26)');
  grad.addColorStop(1.0, 'rgba(5, 7, 11, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  envContactShadowTexCache = tex;
  return tex;
}

function getGroundDetailBumpTexture(): THREE.CanvasTexture {
  if (groundBumpTexCache) return groundBumpTexCache;
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, S, S);

  // Deterministic tileable grit / damp soil micro-texture
  for (let i = 0; i < 2400; i++) {
    const x = (i * 73 + (i % 19) * 11) % S;
    const y = (i * 137 + (i % 23) * 7) % S;
    const r = 1 + (i % 3);
    const v = 92 + ((i * 29) % 72);
    ctx.fillStyle = `rgba(${v},${v},${v},0.42)`;
    ctx.fillRect(x, y, r, r);
  }
  for (let i = 0; i < 260; i++) {
    const x = (i * 97 + 13) % S;
    const y = (i * 61 + 29) % S;
    const rw = 4 + (i % 9);
    const rh = 2 + (i % 5);
    const v = i % 2 === 0 ? 64 : 182;
    ctx.fillStyle = `rgba(${v},${v},${v},0.16)`;
    ctx.beginPath();
    ctx.ellipse(x, y, rw, rh, (i % 7) * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 22);
  groundBumpTexCache = tex;
  return tex;
}

function getMistWispTexture(): THREE.CanvasTexture {
  if (mistWispTexCache) return mistWispTexCache;
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(S / 2, S / 2, 12, S / 2, S / 2, S / 2);
  grad.addColorStop(0.0, 'rgba(130, 152, 174, 0.85)');
  grad.addColorStop(0.45, 'rgba(92, 114, 136, 0.42)');
  grad.addColorStop(1.0, 'rgba(42, 56, 70, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  mistWispTexCache = tex;
  return tex;
}

const badgeTexCache = new Map<string, THREE.CanvasTexture>();
function getBadgeTexture(label: string, bgHex: string): THREE.CanvasTexture {
  const k = `${label}|${bgHex}`;
  const existing = badgeTexCache.get(k);
  if (existing) return existing;
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.beginPath();
  ctx.arc(48, 48, 40, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 7;
  ctx.stroke();
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 52px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 48, 51);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  badgeTexCache.set(k, tex);
  return tex;
}

function drawHexPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  for (let k = 0; k < 6; k++) {
    const ang = Math.PI / 6 + (Math.PI / 3) * k;
    const hx = cx + Math.cos(ang) * r;
    const hy = cy + Math.sin(ang) * r;
    if (k === 0) ctx.moveTo(hx, hy);
    else ctx.lineTo(hx, hy);
  }
  ctx.closePath();
}

/**
 * Generates a high-detail 2048x2048 grimdark highland battlefield texture aligned 1-to-1 with world coordinates:
 * muted olive-slate turf, damp peat mud, worn trails, cracked flagstone plazas, dark stormy river & bronze hex grid.
 */
function buildIllustratedBattlefieldTexture(map: ArenaMap): THREE.CanvasTexture {
  const S = 2048;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const R = map.arenaRadius + 1.4;
  const toU = (wx: number) => ((wx + R) / (R * 2)) * S;
  const toV = (wz: number) => ((wz + R) / (R * 2)) * S;
  const pxHexR = (map.hexRadius / (R * 2)) * S;

  // Base sunlit highland meadow radial gradient
  const grad = ctx.createRadialGradient(S / 2, S / 2, 80, S / 2, S / 2, S * 0.52);
  grad.addColorStop(0, '#728858');
  grad.addColorStop(0.55, '#5e7348');
  grad.addColorStop(0.88, '#4b5e3b');
  grad.addColorStop(1, '#3a4930');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  // Broad painterly loam & sunlit turf variation patches
  for (let i = 0; i < 420; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const rad = Math.sqrt((i % 389) / 389) * (S * 0.48);
    const px = S / 2 + Math.cos(a) * rad;
    const py = S / 2 + Math.sin(a) * rad;
    const rw = 44 + (i % 72);
    const rh = 24 + (i % 46);
    ctx.fillStyle =
      i % 3 === 0
        ? 'rgba(116, 102, 74, 0.24)'
        : i % 3 === 1
          ? 'rgba(128, 150, 94, 0.26)'
          : 'rgba(68, 86, 54, 0.20)';
    ctx.beginPath();
    ctx.ellipse(px, py, rw, rh, (i % 11) * 0.32, 0, Math.PI * 2);
    ctx.fill();
  }

  // Worn dirt road trails connecting castles -> bridges -> objects -> Obelisk
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const drawTrail = (x0: number, z0: number, x1: number, z1: number, w: number) => {
    ctx.strokeStyle = 'rgba(118, 100, 74, 0.46)';
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(toU(x0), toV(z0));
    ctx.lineTo(toU(x1), toV(z1));
    ctx.stroke();
    ctx.strokeStyle = 'rgba(154, 134, 100, 0.34)';
    ctx.lineWidth = w * 0.56;
    ctx.beginPath();
    ctx.moveTo(toU(x0), toV(z0));
    ctx.lineTo(toU(x1), toV(z1));
    ctx.stroke();
  };
  for (const corner of map.corners) {
    drawTrail(corner.castlePos.x, corner.castlePos.z, 0, 0, 62);
  }
  for (const obj of map.mapObjects ?? []) {
    drawTrail(obj.x, obj.z, 0, 0, 38);
  }
  ctx.restore();

  // Fine sunlit grass tufts, crushed rock & soil grain
  for (let i = 0; i < 4200; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const rad = Math.sqrt((i % 1999) / 1999) * (S * 0.49);
    const px = S / 2 + Math.cos(a) * rad;
    const py = S / 2 + Math.sin(a) * rad;
    const rw = 6 + (i % 16);
    const rh = 3 + (i % 9);
    ctx.fillStyle =
      i % 5 === 0
        ? 'rgba(148, 166, 106, 0.20)'
        : i % 5 === 1
          ? 'rgba(74, 88, 58, 0.18)'
          : i % 5 === 2
            ? 'rgba(124, 110, 82, 0.18)'
            : 'rgba(132, 148, 96, 0.18)';
    ctx.beginPath();
    ctx.ellipse(px, py, rw, rh, (i % 7) * 0.42, 0, Math.PI * 2);
    ctx.fill();
  }

  // Exact axial neighbor deltas matching drawHexPath edge k (k = 0..5)
  const HEX_EDGE_NEIGHBORS: ReadonlyArray<readonly [number, number]> = [
    [0, 1],   // edge 0 (normal 60°)
    [-1, 1],  // edge 1 (normal 120°)
    [-1, 0],  // edge 2 (normal 180°)
    [0, -1],  // edge 3 (normal 240°)
    [1, -1],  // edge 4 (normal 300°)
    [1, 0],   // edge 5 (normal 0°)
  ];

  const traceHexSubpath = (cx: number, cy: number, r: number) => {
    for (let k = 0; k < 6; k++) {
      const ang = Math.PI / 6 + (Math.PI / 3) * k;
      const hx = cx + Math.cos(ang) * r;
      const hy = cy + Math.sin(ang) * r;
      if (k === 0) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.closePath();
  };

  const drawHexClusterFlagstone = (
    tiles: ArenaHexTile[],
    centerX: number,
    centerZ: number,
    opts: {
      baseHex: string;
      rimHex: string;
      curbHex: string;
      slabStroke: string;
      innerGridStroke: string;
      excludeGridKeys?: Set<string>;
      vignetteRadiusWorld: number;
    },
  ) => {
    if (tiles.length === 0) return;
    const tileSet = new Set(tiles.map((t) => `${t.q},${t.r}`));
    const excludeKeys = opts.excludeGridKeys ?? new Set<string>();

    // Pass 1: Outer foundation footing so adjacent hexes fuse cleanly
    ctx.fillStyle = opts.rimHex;
    for (const t of tiles) {
      drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 1.07);
      ctx.fill();
    }

    // Bounds for masonry clipping strokes
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const t of tiles) {
      const u = toU(t.x);
      const v = toV(t.z);
      if (u - pxHexR < minX) minX = u - pxHexR;
      if (u + pxHexR > maxX) maxX = u + pxHexR;
      if (v - pxHexR < minY) minY = v - pxHexR;
      if (v + pxHexR > maxY) maxY = v + pxHexR;
    }

    // Pass 2: Compound clipped masonry surface
    ctx.save();
    ctx.beginPath();
    for (const t of tiles) {
      traceHexSubpath(toU(t.x), toV(t.z), pxHexR * 0.99);
    }
    ctx.fillStyle = opts.baseHex;
    ctx.fill();
    ctx.clip();

    // Running-bond flagstone slab lines
    ctx.strokeStyle = opts.slabStroke;
    ctx.lineWidth = 2.4;
    const step = 26;
    for (let y = Math.floor(minY / step) * step; y <= maxY + step; y += step) {
      ctx.beginPath();
      ctx.moveTo(minX - step, y);
      ctx.lineTo(maxX + step, y);
      ctx.stroke();
      const offset = (Math.round(y / step) % 2) * (step * 0.5);
      for (let x = Math.floor(minX / step) * step + offset; x <= maxX + step; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + step);
        ctx.stroke();
      }
    }

    // Deterministic stone-block tone dabs & mossy mortar specks
    for (const t of tiles) {
      const cx = toU(t.x);
      const cy = toV(t.z);
      const seed = Math.abs(t.q * 61 + t.r * 131 + 23);
      for (let k = 0; k < 6; k++) {
        const ang = ((seed + k * 41) * 2.1) % (Math.PI * 2);
        const rad = pxHexR * (0.14 + ((seed + k * 17) % 62) * 0.01);
        const px = cx + Math.cos(ang) * rad;
        const py = cy + Math.sin(ang) * rad;
        ctx.fillStyle =
          k % 3 === 0
            ? 'rgba(220, 224, 222, 0.14)'
            : k % 3 === 1
              ? 'rgba(42, 48, 54, 0.16)'
              : 'rgba(92, 114, 62, 0.16)';
        ctx.beginPath();
        ctx.ellipse(px, py, pxHexR * 0.16, pxHexR * 0.10, ang * 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Radial AO shading under building center -> sunlit courtyard edges
    const vcx = toU(centerX);
    const vcy = toV(centerZ);
    const vr = (opts.vignetteRadiusWorld / (R * 2)) * S;
    const vg = ctx.createRadialGradient(vcx, vcy, vr * 0.15, vcx, vcy, vr);
    vg.addColorStop(0, 'rgba(30, 36, 42, 0.28)');
    vg.addColorStop(0.55, 'rgba(182, 186, 184, 0.14)');
    vg.addColorStop(1, 'rgba(46, 52, 60, 0.24)');
    ctx.fillStyle = vg;
    ctx.fillRect(minX - 10, minY - 10, maxX - minX + 20, maxY - minY + 20);

    // Subtle interior stone-mortar hex grid lines (skip building plinth hexes)
    ctx.strokeStyle = opts.innerGridStroke;
    ctx.lineWidth = 1.6;
    for (const t of tiles) {
      if (excludeKeys.has(`${t.q},${t.r}`)) continue;
      drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR);
      ctx.stroke();
    }
    ctx.restore();

    // Pass 3: Carved exterior stone curb along outer cluster boundary ONLY
    ctx.lineCap = 'round';
    for (const t of tiles) {
      const cx = toU(t.x);
      const cy = toV(t.z);
      for (let k = 0; k < 6; k++) {
        const [dq, dr] = HEX_EDGE_NEIGHBORS[k];
        if (tileSet.has(`${t.q + dq},${t.r + dr}`)) continue;
        const a0 = Math.PI / 6 + (Math.PI / 3) * k;
        const a1 = Math.PI / 6 + (Math.PI / 3) * ((k + 1) % 6);
        // Outer dark curb
        ctx.strokeStyle = opts.curbHex;
        ctx.lineWidth = 5.5;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a0) * pxHexR * 0.99, cy + Math.sin(a0) * pxHexR * 0.99);
        ctx.lineTo(cx + Math.cos(a1) * pxHexR * 0.99, cy + Math.sin(a1) * pxHexR * 0.99);
        ctx.stroke();
        // Inner stone chamfer highlight
        ctx.strokeStyle = 'rgba(225, 230, 235, 0.28)';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a0) * pxHexR * 0.94, cy + Math.sin(a0) * pxHexR * 0.94);
        ctx.lineTo(cx + Math.cos(a1) * pxHexR * 0.94, cy + Math.sin(a1) * pxHexR * 0.94);
        ctx.stroke();
      }
    }
  };

  const drawBuildingPlinthHex = (cx: number, cy: number, accentStroke?: string) => {
    ctx.fillStyle = '#686f76';
    drawHexPath(ctx, cx, cy, pxHexR * 0.95);
    ctx.fill();
    ctx.strokeStyle = '#393f46';
    ctx.lineWidth = 4.0;
    ctx.stroke();
    if (accentStroke) {
      ctx.strokeStyle = accentStroke;
      ctx.lineWidth = 3.0;
      drawHexPath(ctx, cx, cy, pxHexR * 0.78);
      ctx.stroke();
    }
  };

  // Subtle dark grounded shadow bed under exact 7 castle hexes (no harsh black hole, zero sliced neighbor hexes)
  ctx.fillStyle = '#333a35';
  for (const t of map.hexTiles) {
    if (t.kind !== 'castle') continue;
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 1.02);
    ctx.fill();
  }

  // Clear highland river & central moat ring
  const riverAndBridgeTiles = map.hexTiles.filter((t) => t.kind === 'river' || t.kind === 'bridge');
  // 1) Bank rim
  ctx.fillStyle = '#6c5e48';
  for (const t of riverAndBridgeTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 1.24);
    ctx.fill();
  }
  // 2) Shallows
  ctx.fillStyle = '#3d768e';
  for (const t of riverAndBridgeTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 1.12);
    ctx.fill();
  }
  // 3) Deep channel
  ctx.fillStyle = '#26536d';
  for (const t of riverAndBridgeTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 0.98);
    ctx.fill();
  }
  // 4) Daylight water ripples
  ctx.strokeStyle = 'rgba(205, 232, 248, 0.34)';
  ctx.lineWidth = 3;
  for (const t of riverAndBridgeTiles) {
    const cx = toU(t.x);
    const cy = toV(t.z);
    const phase = (t.q * 13 + t.r * 7) % 5;
    ctx.beginPath();
    ctx.arc(cx + (phase - 2) * 5, cy + ((phase % 3) - 1) * 6, pxHexR * 0.35, 0.2, 2.2);
    ctx.stroke();
  }

  // Neutral object island 7-hex carved stone courtyards (exact 1-hex shadow bed under monument, zero square plinth)
  for (const obj of map.mapObjects ?? []) {
    const objTiles = map.hexTiles.filter((t) => t.kind === 'object_pad' && t.objectId === obj.id);
    const centerKey = `${obj.q},${obj.r}`;
    drawHexClusterFlagstone(objTiles, obj.x, obj.z, {
      baseHex: '#808589',
      rimHex: '#4c535a',
      curbHex: '#394047',
      slabStroke: 'rgba(42, 48, 54, 0.38)',
      innerGridStroke: 'rgba(40, 46, 52, 0.24)',
      excludeGridKeys: new Set([centerKey]),
      vignetteRadiusWorld: 5.4,
    });
    ctx.fillStyle = '#363d42';
    drawHexPath(ctx, toU(obj.x), toV(obj.z), pxHexR * 1.02);
    ctx.fill();
  }

  // Central Obelisk 19-hex carved stone plaza (exact 7-hex shadow bed under monument, zero square plinth)
  const obTiles = map.hexTiles.filter((t) => t.kind === 'obelisk');
  const obCoreKeys = new Set(
    obTiles.filter((t) => Math.hypot(t.x, t.z) < 4.6).map((t) => `${t.q},${t.r}`),
  );
  drawHexClusterFlagstone(obTiles, 0, 0, {
    baseHex: '#6f7883',
    rimHex: '#454f5b',
    curbHex: '#323a44',
    slabStroke: 'rgba(34, 42, 50, 0.42)',
    innerGridStroke: 'rgba(40, 52, 64, 0.26)',
    excludeGridKeys: obCoreKeys,
    vignetteRadiusWorld: 8.6,
  });
  ctx.fillStyle = '#363d42';
  for (const t of obTiles) {
    if (Math.hypot(t.x, t.z) >= 4.6) continue;
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 1.02);
    ctx.fill();
  }

  // Full-hex impassable rocky bedrock & rubble beds for rock tiles (matches river hex ownership)
  const rockTiles = map.hexTiles.filter((t) => t.kind === 'rock');
  // 1) Outer scree rim (merges contiguous 2–3 hex rock clusters smoothly)
  ctx.fillStyle = '#686458';
  for (const t of rockTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 1.07);
    ctx.fill();
  }
  // 2) Full rocky bedrock hex body
  for (const t of rockTiles) {
    const cx = toU(t.x);
    const cy = toV(t.z);
    const rGrad = ctx.createRadialGradient(cx, cy, pxHexR * 0.12, cx, cy, pxHexR);
    rGrad.addColorStop(0, '#5e6264');
    rGrad.addColorStop(1, '#454a4d');
    ctx.fillStyle = rGrad;
    drawHexPath(ctx, cx, cy, pxHexR * 0.99);
    ctx.fill();
  }
  // 3) Deterministic rocky rubble, stone slabs & moss crevices filling the whole hex
  for (const t of rockTiles) {
    const cx = toU(t.x);
    const cy = toV(t.z);
    const seed = Math.abs(t.q * 73 + t.r * 137 + 17);
    ctx.save();
    drawHexPath(ctx, cx, cy, pxHexR * 0.97);
    ctx.clip();
    const stoneColors = ['#6f726e', '#383d40', '#7a7467'];
    for (let k = 0; k < 12; k++) {
      const ang = ((seed + k * 53) * 2.39996) % (Math.PI * 2);
      const rad = pxHexR * (0.15 + ((seed + k * 29) % 100) / 100 * 0.70);
      const px = cx + Math.cos(ang) * rad;
      const py = cy + Math.sin(ang) * rad;
      const rw = pxHexR * (0.16 + ((seed + k * 13) % 14) * 0.014);
      const rh = rw * (0.52 + ((seed + k * 7) % 10) * 0.03);
      ctx.fillStyle = stoneColors[(seed + k) % stoneColors.length];
      ctx.beginPath();
      ctx.ellipse(px, py, rw, rh, ((seed + k * 19) % 12) * 0.26, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(84, 110, 50, 0.50)';
    for (let k = 0; k < 4; k++) {
      const ang = ((seed + k * 97 + 11) * 1.9) % (Math.PI * 2);
      const rad = pxHexR * (0.28 + ((seed + k * 41) % 55) * 0.01);
      const px = cx + Math.cos(ang) * rad;
      const py = cy + Math.sin(ang) * rad;
      ctx.beginPath();
      ctx.ellipse(px, py, pxHexR * 0.22, pxHexR * 0.13, ang * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  // 4) Clear impassable rocky hex outline
  ctx.strokeStyle = 'rgba(32, 36, 40, 0.64)';
  ctx.lineWidth = 3.0;
  for (const t of rockTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 0.99);
    ctx.stroke();
  }

  // Full-hex impassable woodland floor beds for tree tiles (matches river hex ownership)
  const treeTiles = map.hexTiles.filter((t) => t.kind === 'tree');
  // 1) Outer mossy woodland verge (merges contiguous forest groves smoothly)
  ctx.fillStyle = '#3d522d';
  for (const t of treeTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 1.07);
    ctx.fill();
  }
  // 2) Deep shaded forest floor filling 100% of the hex
  for (const t of treeTiles) {
    const cx = toU(t.x);
    const cy = toV(t.z);
    const tGrad = ctx.createRadialGradient(cx, cy, pxHexR * 0.12, cx, cy, pxHexR);
    tGrad.addColorStop(0, '#22331b');
    tGrad.addColorStop(1, '#2f4424');
    ctx.fillStyle = tGrad;
    drawHexPath(ctx, cx, cy, pxHexR * 0.99);
    ctx.fill();
  }
  // 3) Deterministic undergrowth, moss, leaf loam & canopy shadow pools filling all 6 hex corners
  for (const t of treeTiles) {
    const cx = toU(t.x);
    const cy = toV(t.z);
    const seed = Math.abs(t.q * 89 + t.r * 149 + 31);
    ctx.save();
    drawHexPath(ctx, cx, cy, pxHexR * 0.97);
    ctx.clip();
    const forestColors = [
      'rgba(74, 58, 38, 0.42)',
      'rgba(66, 94, 42, 0.50)',
      'rgba(16, 26, 15, 0.42)',
    ];
    for (let k = 0; k < 14; k++) {
      const ang = ((seed + k * 47) * 2.39996) % (Math.PI * 2);
      const rad = pxHexR * (0.12 + ((seed + k * 31) % 100) / 100 * 0.72);
      const px = cx + Math.cos(ang) * rad;
      const py = cy + Math.sin(ang) * rad;
      const rw = pxHexR * (0.18 + ((seed + k * 11) % 15) * 0.015);
      const rh = rw * (0.58 + ((seed + k * 17) % 10) * 0.03);
      ctx.fillStyle = forestColors[(seed + k) % forestColors.length];
      ctx.beginPath();
      ctx.ellipse(px, py, rw, rh, ((seed + k * 23) % 12) * 0.26, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  // 4) Clear impassable forest hex outline
  ctx.strokeStyle = 'rgba(22, 36, 18, 0.58)';
  ctx.lineWidth = 2.8;
  for (const t of treeTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 0.99);
    ctx.stroke();
  }

  // Subtle ivory-bronze etched hex grid drawn 1-to-1 from map.hexTiles (walkable meadow tiles only)
  ctx.strokeStyle = 'rgba(235, 224, 190, 0.18)';
  ctx.lineWidth = 1.6;
  for (const tile of map.hexTiles) {
    if (
      tile.kind === 'river' ||
      tile.kind === 'rock' ||
      tile.kind === 'tree' ||
      tile.kind === 'castle' ||
      tile.kind === 'object_pad' ||
      tile.kind === 'obelisk'
    ) {
      continue;
    }
    drawHexPath(ctx, toU(tile.x), toV(tile.z), pxHexR);
    ctx.stroke();
  }

  // Small weathered pebbles & muted grass tufts on arena tiles
  for (let i = 0; i < map.hexTiles.length; i++) {
    const t = map.hexTiles[i];
    if (t.kind !== 'arena') continue;
    const h = Math.abs(t.q * 31 + t.r * 17);
    if (h % 3 === 0) {
      const fx = toU(t.x) + ((i % 7) - 3) * 6;
      const fy = toV(t.z) + ((i % 5) - 2) * 6;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(118, 124, 116, 0.48)' : 'rgba(148, 150, 138, 0.42)';
      ctx.beginPath();
      ctx.ellipse(fx, fy, 4 + (i % 4), 2.5 + (i % 3), (i % 6) * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (h % 5 === 0) {
      const tx = toU(t.x) + ((i % 9) - 4) * 5;
      const ty = toV(t.z) + ((i % 7) - 3) * 5;
      ctx.strokeStyle = 'rgba(142, 154, 98, 0.36)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx - 4, ty - 7);
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx + 3, ty - 8);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

interface MapObjectVisual {
  id: string;
  root: THREE.Group;
  billboard: THREE.Group;
  ring: THREE.Mesh;
  progressMesh: THREE.Mesh;
  collider: THREE.Mesh;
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
  sprite.scale.set(6.4, 1.25, 1);
  return sprite;
}

export class MapMesh {
  public readonly group = new THREE.Group();
  private obstaclesGroup = new THREE.Group();
  private bridgesGroup = new THREE.Group();
  private mapObjectsGroup = new THREE.Group();
  private obstacleBillboards: THREE.Group[] = [];
  private mapObjectVisuals: MapObjectVisual[] = [];
  private slotsGroup = new THREE.Group();
  private arrowsGroup = new THREE.Group();
  private movePreviewGroup = new THREE.Group();
  private battleSquadsGroup = new THREE.Group();
  private cloudsGroup = new THREE.Group();
  private slotMeshes: Array<{ slotIndex: number; squadId: SquadId; mesh: THREE.Mesh; ring: THREE.Mesh }> = [];
  private squadZoneLabels = new Map<SquadId, { sprite: THREE.Sprite; canvas: HTMLCanvasElement; tex: THREE.CanvasTexture; lastText: string }>();
  private battleSquadVisuals = new Map<SquadId, BattleSquadVisual>();
  private selectedSlotIndex: number | null = null;
  private hoveredSlotIndex: number | null = null;
  private placementReady = false;
  private fieldIsFull = false;
  private occupiedSlots = new Set<number>();
  private benchPlacementActive = false;
  private islandKey = '';
  private obstacleKey = '';
  private bridgesKey = '';
  private mapObjectsKey = '';
  private slotsKey = '';
  private routesKey = '';
  private newUnitArrowMats: THREE.MeshBasicMaterial[] = [];

  private obeliskBillboard: THREE.Group;
  private obeliskRing: THREE.Mesh;
  private obeliskInnerOutline: THREE.Mesh;
  private obeliskProgressMesh: THREE.Mesh;
  private obeliskCollider: THREE.Mesh;
  private obeliskHexR = 2.2;
  private suddenDeathRing: THREE.Mesh;
  private dustPoints: THREE.Points;

  constructor() {
    this.group.add(this.bridgesGroup);
    this.group.add(this.obstaclesGroup);
    this.group.add(this.mapObjectsGroup);
    this.group.add(this.slotsGroup);
    this.group.add(this.arrowsGroup);
    this.group.add(this.movePreviewGroup);
    this.group.add(this.battleSquadsGroup);
    this.group.add(this.cloudsGroup);

    // Pre-allocate O(1) reusable battle visuals for squads 1..3
    const sharedHoldRingGeo = new THREE.RingGeometry(0.94, 1.0, 48);
    sharedHoldRingGeo.rotateX(-Math.PI / 2);
    const sharedIdleRingGeo = new THREE.RingGeometry(1.15, 1.75, 32);
    sharedIdleRingGeo.rotateX(-Math.PI / 2);
    for (const sqId of [1, 2, 3] as SquadId[]) {
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const lineMat = new THREE.LineBasicMaterial({
        color: SQUAD_COLORS_NUM[sqId],
        transparent: true,
        opacity: 0.72,
        depthTest: false,
      });
      const line = new THREE.Line(lineGeo, lineMat);
      line.layers.set(LAYER_OVERLAY);
      line.visible = false;
      this.battleSquadsGroup.add(line);

      const flagSprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: getBadgeTexture(String(sqId), SQUAD_COLORS_CSS[sqId]),
          transparent: true,
          depthTest: false,
        }),
      );
      flagSprite.scale.set(2.3, 2.3, 1);
      flagSprite.layers.set(LAYER_OVERLAY);
      flagSprite.visible = false;
      this.battleSquadsGroup.add(flagSprite);

      const holdMat = new THREE.MeshBasicMaterial({
        color: SQUAD_COLORS_NUM[sqId],
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const holdRing = new THREE.Mesh(sharedHoldRingGeo, holdMat);
      holdRing.position.y = 0.15;
      holdRing.layers.set(LAYER_WORLD);
      holdRing.visible = false;
      this.battleSquadsGroup.add(holdRing);

      const idleMat = new THREE.MeshBasicMaterial({
        color: 0xfde047,
        transparent: true,
        opacity: 0.5,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const idleRing = new THREE.Mesh(sharedIdleRingGeo, idleMat);
      idleRing.position.y = 0.24;
      idleRing.layers.set(LAYER_OVERLAY);
      idleRing.visible = false;
      this.battleSquadsGroup.add(idleRing);

      this.battleSquadVisuals.set(sqId, {
        line,
        lineGeo,
        lineMat,
        flagSprite,
        holdRing,
        holdMat,
        idleRing,
        idleMat,
      });
    }
    this.battleSquadsGroup.visible = false;

    // Overcast twilight sky dome
    const skyGeo = new THREE.SphereGeometry(280, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x2c4764) },
        midColor: { value: new THREE.Color(0x4b6c89) },
        horizonColor: { value: new THREE.Color(0x7694ad) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 horizonColor;
        varying vec3 vWorldPos;
        void main() {
          float h = normalize(vWorldPos).y;
          vec3 col = mix(horizonColor, midColor, smoothstep(-0.15, 0.28, h));
          col = mix(col, topColor, smoothstep(0.22, 0.85, h));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.group.add(new THREE.Mesh(skyGeo, skyMat));

    // Low slow-drifting storm-mist wisps hovering gently around outer rim
    const mistTex = getMistWispTexture();
    const mistMat = new THREE.MeshBasicMaterial({
      map: mistTex,
      color: 0x7a96b0,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mistGeo = new THREE.PlaneGeometry(34, 18);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const dist = 54 + (i % 4) * 12;
      const wisp = new THREE.Mesh(mistGeo, mistMat);
      wisp.position.set(Math.cos(a) * dist, 0.5 + (i % 4) * 1.4, Math.sin(a) * dist);
      wisp.rotation.x = -Math.PI * 0.36;
      wisp.rotation.z = a;
      this.cloudsGroup.add(wisp);
    }

    // Subtle overcast ash / mist motes
    const count = 80;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 70;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = 1.0 + Math.random() * 11;
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dustPoints = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({ color: 0xdbe6f0, size: 0.28, transparent: true, opacity: 0.24, depthWrite: false }),
    );
    this.group.add(this.dustPoints);

    // Ancient Runic Obelisk billboard standee locked to exact 7-hex 18-edge footprint
    this.obeliskBillboard = new THREE.Group();
    const obShadow = new THREE.Mesh(
      new THREE.CircleGeometry(6.1, 24),
      new THREE.MeshBasicMaterial({ map: getEnvContactShadowTex(), transparent: true, opacity: 0.44, depthWrite: false }),
    );
    obShadow.rotation.x = -Math.PI / 2;
    obShadow.position.y = 0.032;
    this.group.add(obShadow);

    const obTex = loadEnvTex('obelisk_hd2d');
    const obPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(OBELISK_PLANE_W, OBELISK_PLANE_H),
      new THREE.MeshStandardMaterial({
        map: obTex,
        color: 0xf2f5f8,
        alphaTest: 0.42,
        roughness: 0.85,
        side: THREE.DoubleSide,
      }),
    );
    obPlane.position.set(0, OBELISK_CENTER_Y, OBELISK_Z_OFF);
    obPlane.castShadow = true;
    obPlane.customDepthMaterial = loadEnvDepthMat('obelisk_hd2d', obTex);
    this.obeliskBillboard.add(obPlane);
    this.group.add(this.obeliskBillboard);

    this.obeliskCollider = new THREE.Mesh(
      new THREE.CylinderGeometry(5.6, 5.6, 15.0, 12),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this.obeliskCollider.position.y = 7.5;
    this.obeliskCollider.userData = { isObelisk: true };
    this.group.add(this.obeliskCollider);

    // Subtle 18-edge 7-hex inner sanctuary outline hugging the Obelisk monument
    const ob7Pts = getSevenHexPerimeter(this.obeliskHexR * 0.996);
    this.obeliskInnerOutline = new THREE.Mesh(
      createPerimeterOutlineGeometry(ob7Pts, 1.032, 0.985),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.obeliskInnerOutline.position.y = 0.042;
    this.group.add(this.obeliskInnerOutline);

    // Exact 30-edge 19-hex capture perimeter ring + progress fill matching the Obelisk stone plaza
    const ob19Pts = getNineteenHexPerimeter(this.obeliskHexR * 0.996);
    this.obeliskRing = new THREE.Mesh(
      createPerimeterOutlineGeometry(ob19Pts, 1.028, 0.972),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.62, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.obeliskRing.position.y = 0.10;
    this.group.add(this.obeliskRing);

    this.obeliskProgressMesh = new THREE.Mesh(
      createPerimeterFillGeometry(ob19Pts, 0.98),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.19, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.obeliskProgressMesh.position.y = 0.068;
    this.obeliskProgressMesh.scale.set(0.01, 1, 0.01);
    this.group.add(this.obeliskProgressMesh);

    this.suddenDeathRing = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.0, 64),
      new THREE.MeshBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 0.95, side: THREE.DoubleSide }),
    );
    this.suddenDeathRing.visible = false;
    this.group.add(this.suddenDeathRing);
  }

  public syncMap(map: ArenaMap, selfPlayerIndex: number): void {
    if (Math.abs(map.hexRadius - this.obeliskHexR) > 0.001) {
      this.obeliskHexR = map.hexRadius;
      const ob7Pts = getSevenHexPerimeter(map.hexRadius * 0.996);
      const ob19Pts = getNineteenHexPerimeter(map.hexRadius * 0.996);
      this.obeliskInnerOutline.geometry.dispose();
      this.obeliskInnerOutline.geometry = createPerimeterOutlineGeometry(ob7Pts, 1.032, 0.985);
      this.obeliskRing.geometry.dispose();
      this.obeliskRing.geometry = createPerimeterOutlineGeometry(ob19Pts, 1.028, 0.972);
      this.obeliskProgressMesh.geometry.dispose();
      this.obeliskProgressMesh.geometry = createPerimeterFillGeometry(ob19Pts, 0.98);
    }

    const newIslandKey = `${map.playerCount}:${map.seed}:${map.arenaRadius}`;
    if (newIslandKey !== this.islandKey) {
      this.islandKey = newIslandKey;
      this.rebuildIsland(map);
    }

    const newBridgesKey = `${map.playerCount}:${map.seed}:${map.bridges?.length ?? 0}`;
    if (newBridgesKey !== this.bridgesKey) {
      this.bridgesKey = newBridgesKey;
      this.rebuildBridges(map);
    }

    const newObsKey = `${map.playerCount}:${map.seed}:${map.obstacles.length}`;
    if (newObsKey !== this.obstacleKey) {
      this.obstacleKey = newObsKey;
      this.rebuildObstacles(map);
    }

    const newObjsKey = `${map.playerCount}:${map.seed}:${(map.mapObjects ?? []).map((o) => o.id).join(',')}`;
    if (newObjsKey !== this.mapObjectsKey) {
      this.mapObjectsKey = newObjsKey;
      this.rebuildMapObjects(map);
    }

    const newSlotKey = `${map.playerCount}:${map.seed}:${selfPlayerIndex}`;
    if (newSlotKey !== this.slotsKey) {
      this.slotsKey = newSlotKey;
      this.rebuildSlots(map, selfPlayerIndex);
    }
  }

  private rebuildIsland(map: ArenaMap): void {
    const old = this.group.children.filter((c) => c.userData.isIsland);
    for (const o of old) {
      o.traverse((child) => {
        const ac = child as { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
        ac.geometry?.dispose();
        if (Array.isArray(ac.material)) {
          ac.material.forEach((m) => {
            (m as { userData?: { ownedTexture?: THREE.Texture } }).userData?.ownedTexture?.dispose();
            m.dispose();
          });
        } else if (ac.material) {
          (ac.material as { userData?: { ownedTexture?: THREE.Texture } }).userData?.ownedTexture?.dispose();
          ac.material.dispose();
        }
      });
      this.group.remove(o);
    }

    const rimCylinder = new THREE.Mesh(
      new THREE.CylinderGeometry(map.arenaRadius + 1.4, map.arenaRadius + 0.6, 2.2, 56),
      new THREE.MeshStandardMaterial({ color: 0x555b62, roughness: 0.96, flatShading: true }),
    );
    rimCylinder.position.y = -1.14;
    rimCylinder.receiveShadow = true;
    rimCylinder.userData.isIsland = true;
    this.group.add(rimCylinder);

    const battlefieldTex = buildIllustratedBattlefieldTexture(map);
    const bumpTex = getGroundDetailBumpTexture();
    const discGeo = new THREE.CircleGeometry(map.arenaRadius + 1.4, 72);
    const discMat = new THREE.MeshStandardMaterial({
      map: battlefieldTex,
      bumpMap: bumpTex,
      bumpScale: 0.18,
      roughness: 0.90,
      metalness: 0.02,
    });
    // Only tag battlefieldTex as ownedTexture; bumpTex is cached and shared!
    discMat.userData.ownedTexture = battlefieldTex;
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.01;
    disc.receiveShadow = true;
    disc.userData.isIsland = true;
    this.group.add(disc);

    const trim = new THREE.Mesh(
      new THREE.TorusGeometry(map.arenaRadius + 1.3, 0.85, 6, 56),
      new THREE.MeshStandardMaterial({ color: 0x646b72, roughness: 0.92, flatShading: true }),
    );
    trim.rotation.x = Math.PI / 2;
    trim.position.y = -0.32;
    trim.userData.isIsland = true;
    this.group.add(trim);

    // Extended misty borderland floor grounding the plateau in a highland gorge
    const borderland = new THREE.Mesh(
      new THREE.CircleGeometry(240, 48),
      new THREE.MeshStandardMaterial({ color: 0x2b3e50, roughness: 1.0, metalness: 0.0 }),
    );
    borderland.rotation.x = -Math.PI / 2;
    borderland.position.y = -1.6;
    borderland.userData.isIsland = true;
    this.group.add(borderland);
  }

  private rebuildBridges(map: ArenaMap): void {
    clearAndDisposeGroup(this.bridgesGroup);
    buildHexBridges(map, this.bridgesGroup);
  }

  private rebuildObstacles(map: ArenaMap): void {
    clearAndDisposeGroup(this.obstaclesGroup);
    this.obstacleBillboards = [];
    const obsSuffix = NEW_YEAR_EVENT_ENABLED ? '_winter' : '';
    const ROCK_VARIANTS = [`obs_rock${obsSuffix}`, `obs_rock_2${obsSuffix}`, `obs_rock_3${obsSuffix}`] as const;
    const TREE_VARIANTS = [`obs_tree${obsSuffix}`, `obs_tree_2${obsSuffix}`, `obs_tree_3${obsSuffix}`] as const;

    const addBillboard = (
      parent: THREE.Group,
      texName: string,
      dx: number,
      dz: number,
      subSize: number,
      flip: boolean,
      yRatio = 0.455,
    ) => {
      const tex = loadEnvTex(texName);
      const bill = new THREE.Group();
      bill.position.set(dx, 0, dz);
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(subSize, subSize),
        new THREE.MeshStandardMaterial({
          map: tex,
          color: 0xedf2f7,
          alphaTest: 0.42,
          roughness: 0.85,
          side: THREE.DoubleSide,
        }),
      );
      mesh.position.y = subSize * yRatio;
      mesh.castShadow = true;
      mesh.customDepthMaterial = loadEnvDepthMat(texName, tex);
      if (flip) mesh.scale.x = -1;
      bill.add(mesh);
      parent.add(bill);
      this.obstacleBillboards.push(bill);
    };

    for (let i = 0; i < map.obstacles.length; i++) {
      const obs = map.obstacles[i];
      const hash = Math.abs((obs.q ?? i) * 73 + (obs.r ?? i * 3) * 137 + i * 19);
      const jitter = 0.95 + ((i * 37) % 10) * 0.02;
      const jitterA = 0.94 + (((hash + 11) * 29) % 10) * 0.02;
      const jitterB = 0.94 + (((hash + 23) * 41) % 10) * 0.02;
      const jitterC = 0.94 + (((hash + 37) * 53) % 10) * 0.02;
      const jx = (k: number) => (((hash + k * 17) % 7) - 3) * 0.05;
      const jz = (k: number) => (((hash + k * 23) % 7) - 3) * 0.04;

      const root = new THREE.Group();
      root.position.set(obs.x, 0, obs.z);

      if (obs.kind === 'rock' || obs.kind === 'tree') {
        const hexShadow = new THREE.Mesh(
          new THREE.CircleGeometry(map.hexRadius * 1.01, 6),
          new THREE.MeshBasicMaterial({
            color: obs.kind === 'rock' ? 0x101317 : 0x0d160c,
            transparent: true,
            opacity: 0.24,
            depthWrite: false,
          }),
        );
        hexShadow.rotation.x = -Math.PI / 2;
        hexShadow.rotation.z = Math.PI / 6;
        hexShadow.position.y = 0.045;
        root.add(hexShadow);

        const radialShadow = new THREE.Mesh(
          new THREE.CircleGeometry(map.hexRadius * 0.96, 18),
          new THREE.MeshBasicMaterial({
            map: getEnvContactShadowTex(),
            transparent: true,
            opacity: 0.52,
            depthWrite: false,
          }),
        );
        radialShadow.rotation.x = -Math.PI / 2;
        radialShadow.position.y = 0.055;
        root.add(radialShadow);

        // Deterministic hex-quadrant coverage anchored to south-front (+Z), back (-Z), left, and right
        // so rock/forest hexes fill cleanly to every hex corner with zero bare front triangle.
        if (obs.kind === 'rock') {
          const placements = [
            { dx: jx(1), dz: -0.32 + jz(1), size: obs.radius * 3.35 * jitter, v: hash % 3, flip: i % 2 === 1 },
            { dx: -0.96 + jx(2), dz: 0.16 + jz(2), size: obs.radius * 2.45 * jitterA, v: (hash + 1) % 3, flip: hash % 2 === 0 },
            { dx: 0.96 + jx(3), dz: 0.16 + jz(3), size: obs.radius * 2.45 * jitterB, v: (hash + 2) % 3, flip: (hash + 1) % 2 === 0 },
            { dx: jx(4), dz: 0.92 + jz(4), size: obs.radius * 2.25 * jitterC, v: (hash + 1) % 3, flip: hash % 3 === 0 },
          ];
          for (const p of placements) {
            addBillboard(root, ROCK_VARIANTS[p.v], p.dx, p.dz, p.size, p.flip, 0.435);
          }
        } else {
          const placements = [
            { dx: jx(1), dz: -0.32 + jz(1), size: obs.radius * 4.05 * jitter, v: hash % 3, flip: i % 2 === 1 },
            { dx: -0.96 + jx(2), dz: 0.16 + jz(2), size: obs.radius * 3.30 * jitterA, v: (hash + 1) % 3, flip: hash % 2 === 0 },
            { dx: 0.96 + jx(3), dz: 0.16 + jz(3), size: obs.radius * 3.30 * jitterB, v: (hash + 2) % 3, flip: (hash + 1) % 2 === 0 },
            { dx: jx(4), dz: 0.92 + jz(4), size: obs.radius * 2.75 * jitterC, v: (hash + 1) % 3, flip: hash % 3 === 0 },
          ];
          for (const p of placements) {
            addBillboard(root, TREE_VARIANTS[p.v], p.dx, p.dz, p.size, p.flip, 0.455);
          }
        }
      } else {
        const shadow = new THREE.Mesh(
          new THREE.CircleGeometry(obs.radius * 1.24, 16),
          new THREE.MeshBasicMaterial({
            map: getEnvContactShadowTex(),
            transparent: true,
            opacity: 0.56,
            depthWrite: false,
          }),
        );
        shadow.rotation.x = -Math.PI / 2;
        shadow.position.y = 0.05;
        root.add(shadow);

        addBillboard(root, 'obs_pillar', 0, 0, obs.radius * 3.1 * jitter, i % 2 === 1);
      }

      this.obstaclesGroup.add(root);
    }
  }

  private rebuildMapObjects(map: ArenaMap): void {
    clearAndDisposeGroup(this.mapObjectsGroup);
    this.mapObjectVisuals = [];

    const singleHexPts = getSingleHexPerimeter(map.hexRadius * 0.992);
    const baseOutlineGeo = createPerimeterOutlineGeometry(singleHexPts, 1.045, 0.955);
    const cluster7Pts = getSevenHexPerimeter(map.hexRadius * 0.996);
    const captureRingGeo = createPerimeterOutlineGeometry(cluster7Pts, 1.032, 0.972);
    const captureFillGeo = createPerimeterFillGeometry(cluster7Pts, 0.985);
    const shadowTex = getEnvContactShadowTex();

    for (const obj of map.mapObjects ?? []) {
      const def = MAP_OBJECT_MAP[obj.kind];
      if (!def) continue;

      const root = new THREE.Group();
      root.position.set(obj.x, 0, obj.z);

      const shadow = new THREE.Mesh(
        new THREE.CircleGeometry(2.35, 18),
        new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.44, depthWrite: false }),
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.032;
      root.add(shadow);

      // Subtle 6-edge 1-hex base perimeter outline hugging the exact painted sprite footprint
      const baseOutline = new THREE.Mesh(
        baseOutlineGeo.clone(),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(def.color).getHex(),
          transparent: true,
          opacity: 0.44,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      baseOutline.position.y = 0.04;
      root.add(baseOutline);

      // Exact 18-edge 7-hex capture perimeter ring + progress fill matching the object island plaza
      const ring = new THREE.Mesh(
        captureRingGeo.clone(),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(def.color).getHex(),
          transparent: true,
          opacity: 0.62,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      ring.position.y = 0.10;
      root.add(ring);

      const progressMesh = new THREE.Mesh(
        captureFillGeo.clone(),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(def.color).getHex(),
          transparent: true,
          opacity: 0.19,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      progressMesh.position.y = 0.068;
      progressMesh.scale.set(0.01, 1, 0.01);
      root.add(progressMesh);

      const billboard = new THREE.Group();
      const tex = loadEnvTex(def.spriteId);
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(OBJ_PLANE_W, OBJ_PLANE_H),
        new THREE.MeshStandardMaterial({
          map: tex,
          color: 0xf2f5f8,
          alphaTest: 0.42,
          roughness: 0.85,
          side: THREE.DoubleSide,
        }),
      );
      plane.position.set(0, OBJ_CENTER_Y, OBJ_Z_OFF);
      plane.castShadow = true;
      plane.customDepthMaterial = loadEnvDepthMat(def.spriteId, tex);
      billboard.add(plane);

      const labelText = `${def.icon} ${def.shortName}`;
      const labelSprite = createObjectLabelSprite(labelText, def.color);
      labelSprite.position.set(0, OBJ_LABEL_Y_BY_KIND[obj.kind] ?? 8.5, OBJ_Z_OFF);
      labelSprite.layers.set(LAYER_OVERLAY);
      billboard.add(labelSprite);

      root.add(billboard);

      const collider = new THREE.Mesh(
        new THREE.CylinderGeometry(4.2, 4.2, 9.2, 10),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      collider.position.y = 4.5;
      collider.userData = { isMapObject: true, objectId: obj.id, objectKind: obj.kind };
      root.add(collider);

      this.mapObjectsGroup.add(root);
      this.mapObjectVisuals.push({
        id: obj.id,
        root,
        billboard,
        ring,
        progressMesh,
        collider,
        labelSprite,
        labelText,
        lastLabelColor: def.color,
      });
    }
    baseOutlineGeo.dispose();
    captureRingGeo.dispose();
    captureFillGeo.dispose();
  }

  public getMapObjectPickables(): THREE.Object3D[] {
    return [...this.mapObjectVisuals.map((v) => v.collider), this.obeliskCollider];
  }

  private rebuildSlots(map: ArenaMap, selfPlayerIndex: number): void {
    clearAndDisposeGroup(this.slotsGroup);
    this.slotMeshes = [];
    this.squadZoneLabels.clear();
    const corner = map.corners[selfPlayerIndex];
    if (!corner) return;

    const fillR = map.hexRadius * 0.89;
    const innerRingR = map.hexRadius * 0.81;
    const outerRingR = map.hexRadius * 0.92;

    for (const sqId of [1, 2, 3] as SquadId[]) {
      const sqSlots = corner.slots.filter((s) => s.squadId === sqId);
      if (sqSlots.length === 0) continue;
      const sqColor = SQUAD_COLORS_NUM[sqId];
      const sqCss = SQUAD_COLORS_CSS[sqId];

      // Colored hex discs & rings per slot
      for (const slot of sqSlots) {
        const disc = new THREE.Mesh(
          new THREE.CircleGeometry(fillR, 6),
          new THREE.MeshBasicMaterial({ color: sqColor, transparent: true, opacity: 0.14, side: THREE.DoubleSide }),
        );
        disc.rotation.x = -Math.PI / 2;
        disc.rotation.z = Math.PI / 6;
        disc.position.set(slot.x, 0.09, slot.z);
        disc.userData = { isSlot: true, slotIndex: slot.slotIndex, squadId: sqId };
        this.slotsGroup.add(disc);

        const ring = new THREE.Mesh(
          new THREE.RingGeometry(innerRingR, outerRingR, 6),
          new THREE.MeshBasicMaterial({ color: sqColor, transparent: true, opacity: 0.65, side: THREE.DoubleSide }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.rotation.z = Math.PI / 6;
        ring.position.set(slot.x, 0.11, slot.z);
        this.slotsGroup.add(ring);

        this.slotMeshes.push({ slotIndex: slot.slotIndex, squadId: sqId, mesh: disc, ring });
      }

      // Outer 5-hex cluster perimeter outline — centered around centroid BEFORE scaling!
      const cx = sqSlots.reduce((a, s) => a + s.x, 0) / sqSlots.length;
      const cz = sqSlots.reduce((a, s) => a + s.z, 0) / sqSlots.length;
      const axialCoords = sqSlots.map((s) => [s.q ?? 0, s.r ?? 0] as const);
      const rawPerim = getHexClusterPerimeter(axialCoords, map.hexRadius);
      if (rawPerim.length >= 3) {
        const centeredPts = rawPerim.map(([px, pz]) => [px - cx, pz - cz] as [number, number]);
        const outline = new THREE.Mesh(
          createPerimeterOutlineGeometry(centeredPts, 1.03, 0.96),
          new THREE.MeshBasicMaterial({
            color: sqColor,
            transparent: true,
            opacity: 0.85,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        outline.position.set(cx, 0.125, cz);
        this.slotsGroup.add(outline);
      }

      // Floating squad zone label sprite placed slightly inward toward the Obelisk for all 4 player seats
      const inLen = Math.hypot(cx, cz) || 1;
      const inX = -cx / inLen;
      const inZ = -cz / inLen;
      const labelText = `${SQUAD_ZONE_NAMES[sqId]} • 0/${BALANCE.maxSquadSize}`;
      const labelSprite = createObjectLabelSprite(labelText, sqCss);
      labelSprite.scale.set(7.4, 1.42, 1);
      labelSprite.position.set(cx + inX * (map.hexRadius * 1.9), 0.9, cz + inZ * (map.hexRadius * 1.9));
      labelSprite.layers.set(LAYER_OVERLAY);
      this.slotsGroup.add(labelSprite);
      const mat = labelSprite.material as THREE.SpriteMaterial;
      this.squadZoneLabels.set(sqId, {
        sprite: labelSprite,
        canvas: mat.userData.labelCanvas as HTMLCanvasElement,
        tex: mat.userData.ownedTexture as THREE.CanvasTexture,
        lastText: labelText,
      });
    }
    this.refreshSlotVisuals();
  }

  public setSlotsVisible(
    visible: boolean,
    selectedSlotIndices: Set<number> | number | null,
    fieldIsFull = false,
    occupiedSlots?: Set<number>,
    benchPlacementActive = false,
  ): void {
    this.slotsGroup.visible = visible;
    this.arrowsGroup.visible = visible;
    this.movePreviewGroup.visible = visible;
    if (!visible) clearAndDisposeGroup(this.movePreviewGroup);
    if (typeof selectedSlotIndices === 'number') {
      this.selectedSlotIndex = selectedSlotIndices;
    } else if (selectedSlotIndices && selectedSlotIndices.size === 1) {
      this.selectedSlotIndex = [...selectedSlotIndices][0];
    } else {
      this.selectedSlotIndex = null;
    }
    this.fieldIsFull = fieldIsFull;
    this.occupiedSlots = occupiedSlots ?? new Set();
    this.benchPlacementActive = benchPlacementActive;
    this.refreshSlotVisuals();
  }

  public setHoveredSlot(slotIndex: number | null, placementReady: boolean): void {
    if (this.hoveredSlotIndex === slotIndex && this.placementReady === placementReady) return;
    this.hoveredSlotIndex = slotIndex;
    this.placementReady = placementReady;
    this.refreshSlotVisuals();
  }

  private refreshSlotVisuals(): void {
    for (const s of this.slotMeshes) {
      const isSelected = s.slotIndex === this.selectedSlotIndex;
      const isHovered = s.slotIndex === this.hoveredSlotIndex;
      const isOccupied = this.occupiedSlots.has(s.slotIndex);
      const sqColor = SQUAD_COLORS_NUM[s.squadId];
      const fMat = s.mesh.material as THREE.MeshBasicMaterial;
      const rMat = s.ring.material as THREE.MeshBasicMaterial;
      if (isHovered && this.placementReady) {
        if (this.benchPlacementActive && this.fieldIsFull && !isOccupied) {
          fMat.color.setHex(0xef4444);
          fMat.opacity = 0.42;
          rMat.color.setHex(0xf87171);
          rMat.opacity = 0.96;
        } else if (isOccupied) {
          fMat.color.setHex(0x38bdf8);
          fMat.opacity = 0.42;
          rMat.color.setHex(0x7dd3fc);
          rMat.opacity = 0.98;
        } else {
          fMat.color.setHex(0x4ade80);
          fMat.opacity = 0.45;
          rMat.color.setHex(0xfef9c3);
          rMat.opacity = 1.0;
        }
      } else if (isSelected) {
        fMat.color.setHex(sqColor);
        fMat.opacity = 0.42;
        rMat.color.setHex(0xfde047);
        rMat.opacity = 1.0;
      } else if (this.fieldIsFull) {
        if (this.benchPlacementActive && isOccupied) {
          fMat.color.setHex(sqColor);
          fMat.opacity = 0.16;
          rMat.color.setHex(sqColor);
          rMat.opacity = 0.72;
        } else if (!isOccupied) {
          fMat.color.setHex(0x94a3b8);
          fMat.opacity = 0.05;
          rMat.color.setHex(0x94a3b8);
          rMat.opacity = 0.32;
        } else {
          fMat.color.setHex(sqColor);
          fMat.opacity = 0.09;
          rMat.color.setHex(sqColor);
          rMat.opacity = 0.45;
        }
      } else if (this.placementReady) {
        fMat.color.setHex(sqColor);
        fMat.opacity = 0.24;
        rMat.color.setHex(sqColor);
        rMat.opacity = 0.85;
      } else if (isHovered) {
        fMat.color.setHex(sqColor);
        fMat.opacity = 0.24;
        rMat.color.setHex(0xfde68a);
        rMat.opacity = 0.86;
      } else {
        fMat.color.setHex(sqColor);
        fMat.opacity = 0.12;
        rMat.color.setHex(sqColor);
        rMat.opacity = 0.56;
      }
    }
    this.refreshMovePreview();
  }

  private refreshMovePreview(): void {
    clearAndDisposeGroup(this.movePreviewGroup);
    if (
      !this.slotsGroup.visible ||
      !this.placementReady ||
      this.selectedSlotIndex === null ||
      this.hoveredSlotIndex === null ||
      this.hoveredSlotIndex === this.selectedSlotIndex
    ) {
      return;
    }
    const fromSlot = this.slotMeshes.find((s) => s.slotIndex === this.selectedSlotIndex);
    const toSlot = this.slotMeshes.find((s) => s.slotIndex === this.hoveredSlotIndex);
    if (!fromSlot || !toSlot) return;

    const isOccupied = this.occupiedSlots.has(this.hoveredSlotIndex);
    const color = isOccupied ? 0x38bdf8 : 0x4ade80;
    const start = new THREE.Vector3(fromSlot.mesh.position.x, 0.45, fromSlot.mesh.position.z);
    const end = new THREE.Vector3(toSlot.mesh.position.x, 0.45, toSlot.mesh.position.z);
    const mid = new THREE.Vector3().lerpVectors(start, end, 0.5);
    mid.y = 0.92;
    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const len = curve.getLength();
    const count = Math.max(4, Math.min(6, Math.round(len / 1.8)));
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 });

    for (let i = 1; i <= count; i++) {
      const t = i / (count + 1);
      const pt = curve.getPoint(t);
      const tan = curve.getTangent(t);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.4, 0.88, 3), mat);
      cone.scale.set(1.0, 1.0, 0.34);
      cone.rotation.x = Math.PI / 2;
      cone.rotation.z = -Math.atan2(tan.x, tan.z);
      cone.position.copy(pt);
      this.movePreviewGroup.add(cone);
    }
  }

  public getSlotPickables(): THREE.Object3D[] {
    return this.slotMeshes.map((s) => s.mesh);
  }

  private resolveWpPos(snapshot: ClientSnapshot, wp: WaypointTarget): { x: number; z: number; ringR: number } {
    const corner = snapshot.map.corners[snapshot.self.playerIndex];
    if (wp.kind === 'obelisk') return { x: 0, z: 0, ringR: snapshot.map.obeliskCaptureRadius };
    if (wp.kind === 'guard') {
      return { x: corner.castlePos.x * 0.72, z: corner.castlePos.z * 0.72, ringR: 2.2 };
    }
    if (wp.kind === 'map_object') {
      const obj = snapshot.map.mapObjects.find((o) => o.id === wp.objectId);
      if (obj) return { x: obj.x, z: obj.z, ringR: obj.captureRadius };
    }
    if (wp.kind === 'castle') {
      const c = snapshot.map.corners[wp.playerIndex];
      if (c) return { x: c.castlePos.x, z: c.castlePos.z, ringR: 4.5 };
    }
    if (wp.kind === 'position') {
      return { x: wp.x, z: wp.z, ringR: BALANCE.commandOrders.patrolRadius };
    }
    return { x: 0, z: 0, ringR: snapshot.map.obeliskCaptureRadius };
  }

  private buildRouteRibbonGeo(pts: Vec2[], isFlying: boolean, baseY: number, halfWidth: number): THREE.BufferGeometry {
    const sampled: Array<{ x: number; y: number; z: number }> = [];
    if (isFlying && pts.length >= 2) {
      const a = pts[0];
      const b = pts[pts.length - 1];
      const steps = 14;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        sampled.push({
          x: a.x + (b.x - a.x) * t,
          y: 0.72 + Math.sin(t * Math.PI) * 1.45,
          z: a.z + (b.z - a.z) * t,
        });
      }
    } else {
      for (const p of pts) {
        sampled.push({ x: p.x, y: baseY, z: p.z });
      }
    }

    const positions: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i < sampled.length; i++) {
      const prev = sampled[Math.max(0, i - 1)];
      const next = sampled[Math.min(sampled.length - 1, i + 1)];
      let dx = next.x - prev.x;
      let dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
      const nx = -dz * halfWidth;
      const nz = dx * halfWidth;
      const cur = sampled[i];
      positions.push(cur.x + nx, cur.y, cur.z + nz);
      positions.push(cur.x - nx, cur.y, cur.z - nz);
      if (i > 0) {
        const b = (i - 1) * 2;
        indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  public updateRouteArrows(
    snapshot: ClientSnapshot,
    selectedHeroUids: Set<string>,
  ): void {
    if (snapshot.phase !== 'PLANNING') {
      if (this.routesKey !== '') {
        this.routesKey = '';
        this.newUnitArrowMats = [];
        clearAndDisposeGroup(this.arrowsGroup);
      }
      return;
    }

    const ownsCarpet = (snapshot.mapObjectStates ?? []).some(
      (o) => o.kind === 'magic_carpet' && o.ownerPlayerId === snapshot.self.id,
    );
    const selKey = [...selectedHeroUids].sort().join(',');
    const squadOrdersKey = JSON.stringify(snapshot.self.squadOrders ?? {});
    const newKey =
      `${snapshot.map.seed}|${snapshot.round}|${snapshot.self.playerIndex}|${ownsCarpet ? 1 : 0}|${selKey}|${squadOrdersKey}|` +
      snapshot.self.heroes
        .filter((s) => s.slotIndex !== null)
        .map((s) => `${s.uid}:${s.slotIndex}:${s.squadId ?? ''}`)
        .join(',');
    if (newKey === this.routesKey) return;
    this.routesKey = newKey;

    this.newUnitArrowMats = [];
    clearAndDisposeGroup(this.arrowsGroup);

    const corner = snapshot.map.corners[snapshot.self.playerIndex];
    if (!corner) return;

    // 1 clean tactical arrow + numbered flag per occupied squad zone (1..3)
    for (const sqId of [1, 2, 3] as SquadId[]) {
      const sqSlots = corner.slots.filter((s) => s.squadId === sqId);
      const members = snapshot.self.heroes.filter(
        (h) => h.slotIndex !== null && (h.squadId ?? (h.slotIndex < 5 ? 1 : h.slotIndex < 10 ? 2 : 3)) === sqId,
      );

      // Keep floating zone header count in sync
      const lbl = this.squadZoneLabels.get(sqId);
      if (lbl) {
        const nextText = `${SQUAD_ZONE_NAMES[sqId]} • ${members.length}/${BALANCE.maxSquadSize}`;
        if (nextText !== lbl.lastText) {
          lbl.lastText = nextText;
          drawObjLabelCanvas(lbl.canvas, nextText, SQUAD_COLORS_CSS[sqId]);
          lbl.tex.needsUpdate = true;
        }
      }

      if (members.length === 0 || sqSlots.length === 0) continue;

      const isSelected = members.some((m) => selectedHeroUids.has(m.uid));
      const allFlying =
        ownsCarpet || members.every((m) => HERO_MAP[m.defId]?.movementType === 'flying');
      const cx = sqSlots.reduce((a, s) => a + s.x, 0) / sqSlots.length;
      const cz = sqSlots.reduce((a, s) => a + s.z, 0) / sqSlots.length;
      const order: WaypointTarget = snapshot.self.squadOrders?.[sqId] ?? { kind: 'obelisk' };
      const target = this.resolveWpPos(snapshot, order);
      const color = SQUAD_COLORS_NUM[sqId];
      const cssColor = SQUAD_COLORS_CSS[sqId];
      const opacity = isSelected ? 0.96 : 0.38;

      const pts: Vec2[] = allFlying
        ? [{ x: cx, z: cz }, { x: target.x, z: target.z }]
        : computeClientPreviewPath(snapshot.map, cx, cz, target.x, target.z);

      const segMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity });
      if (isSelected) {
        segMat.userData.baseOpacity = 0.96;
        this.newUnitArrowMats.push(segMat);
      }

      const segLenTotal = pts.reduce(
        (acc, p, idx) => (idx === 0 ? 0 : acc + Math.hypot(p.x - pts[idx - 1].x, p.z - pts[idx - 1].z)),
        0,
      );

      if (isSelected && pts.length >= 2 && segLenTotal > 1.2) {
        const ribbonMat = new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.45,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        ribbonMat.userData.baseOpacity = 0.45;
        this.newUnitArrowMats.push(ribbonMat);
        const ribbon = new THREE.Mesh(
          this.buildRouteRibbonGeo(pts, allFlying, 0.2, 0.28),
          ribbonMat,
        );
        this.arrowsGroup.add(ribbon);
      }

      if (segLenTotal > 2.2) {
        const stepDist = isSelected ? 2.4 : 4.2;
        let accum = stepDist * 0.5;
        for (let si = 1; si < pts.length; si++) {
          const a = pts[si - 1];
          const b = pts[si];
          const slen = Math.hypot(b.x - a.x, b.z - a.z);
          if (slen < 0.1) continue;
          const ang = Math.atan2(b.x - a.x, b.z - a.z);
          let along = accum;
          while (along < slen - 0.8) {
            const t = along / slen;
            const px = a.x + (b.x - a.x) * t;
            const pz = a.z + (b.z - a.z) * t;
            const py = allFlying ? 0.95 + Math.sin(Math.min(1, t) * Math.PI) * 1.4 : 0.3;
            const cone = new THREE.Mesh(
              new THREE.ConeGeometry(isSelected ? 0.52 : 0.36, isSelected ? 1.2 : 0.82, 3),
              segMat,
            );
            cone.scale.set(1.0, 1.0, 0.34);
            cone.rotation.x = Math.PI / 2;
            cone.rotation.z = -ang;
            cone.position.set(px, py, pz);
            this.arrowsGroup.add(cone);
            along += stepDist;
          }
          accum = Math.max(0.4, along - slen);
        }
      }

      // Target ring & numbered squad flag sprite
      const ringMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: isSelected ? 0.9 : 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      if (isSelected) {
        ringMat.userData.baseOpacity = 0.9;
        this.newUnitArrowMats.push(ringMat);
      }
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(Math.max(1.25, target.ringR - 0.45), Math.max(1.7, target.ringR + 0.15), 32),
        ringMat,
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(target.x, 0.16 + sqId * 0.02, target.z);
      this.arrowsGroup.add(ring);

      const badge = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: getBadgeTexture(String(sqId), cssColor),
          transparent: true,
          opacity: isSelected ? 1.0 : 0.7,
          depthTest: false,
        }),
      );
      badge.scale.set(2.3, 2.3, 1);
      badge.position.set(
        target.x + (sqId === 1 ? -1.9 : sqId === 3 ? 1.9 : 0),
        3.3 + (isSelected ? 0.35 : 0),
        target.z,
      );
      badge.layers.set(LAYER_OVERLAY);
      this.arrowsGroup.add(badge);
    }
  }

  public updateBattleSquadVisuals(
    snapshot: ClientSnapshot | null,
    frame: BattleFrame | null,
    selectedSquadId: SquadId | null,
    timeSec: number,
  ): void {
    if (!snapshot || !frame || snapshot.phase !== 'BATTLE') {
      this.battleSquadsGroup.visible = false;
      return;
    }
    this.battleSquadsGroup.visible = true;
    const selfId = snapshot.self.id;
    const squadsById = new Map<SquadId, NonNullable<BattleFrame['squads']>[number]>();
    for (const s of frame.squads ?? []) {
      if (s.playerId === selfId && s.aliveUnitCount > 0) squadsById.set(s.squadId, s);
    }

    for (const sqId of [1, 2, 3] as SquadId[]) {
      const vis = this.battleSquadVisuals.get(sqId);
      if (!vis) continue;
      const sq = squadsById.get(sqId);
      if (!sq) {
        vis.line.visible = false;
        vis.flagSprite.visible = false;
        vis.holdRing.visible = false;
        vis.idleRing.visible = false;
        continue;
      }

      const isSelected = selectedSquadId === sqId;
      const isAssist = sq.orderKind === 'assist_squad';
      const colorHex = isAssist ? 0x34d399 : SQUAD_COLORS_NUM[sqId];
      const tx = sq.holdX ?? sq.targetX;
      const tz = sq.holdZ ?? sq.targetZ;
      const dToOrder = Math.hypot(sq.targetX - sq.x, sq.targetZ - sq.z);

      // Live order tether line (emerald for assist_squad)
      const showLine = dToOrder > 1.8 && (isSelected || isAssist || sq.status === 'marching' || sq.status === 'retreating');
      vis.line.visible = showLine;
      if (showLine) {
        const attr = vis.lineGeo.getAttribute('position') as THREE.BufferAttribute;
        attr.setXYZ(0, sq.x, 0.35, sq.z);
        attr.setXYZ(1, sq.targetX, 0.35, sq.targetZ);
        attr.needsUpdate = true;
        vis.lineMat.color.setHex(colorHex);
        vis.lineMat.opacity = isSelected ? 0.92 : isAssist ? 0.72 : 0.34;
      }

      // Target flag sprite (hidden when standing right on top of holding anchor)
      const showFlag = dToOrder > 2.4 || sq.status === 'marching' || sq.status === 'retreating';
      vis.flagSprite.visible = showFlag;
      if (showFlag) {
        vis.flagSprite.position.set(sq.targetX, 3.0 + Math.sin(timeSec * 3.5 + sqId) * 0.14, sq.targetZ);
        (vis.flagSprite.material as THREE.SpriteMaterial).opacity = isSelected ? 1.0 : 0.6;
      }

      // Patrol / Guard / Hold perimeter ring
      const showHold =
        sq.orderKind === 'patrol' ||
        sq.orderKind === 'retreat' ||
        sq.status === 'holding' ||
        sq.status === 'idle';
      vis.holdRing.visible = showHold;
      if (showHold) {
        const r = Math.max(2.5, sq.holdRadius || BALANCE.commandOrders.patrolRadius);
        vis.holdRing.position.set(tx, 0.15, tz);
        vis.holdRing.scale.set(r, r, 1);
        vis.holdMat.color.setHex(colorHex);
        const pulse = isSelected ? 0.62 + 0.24 * (0.5 + 0.5 * Math.sin(timeSec * 4.0)) : 0.28;
        vis.holdMat.opacity = pulse;
      }

      // Gentle idle pulse ring at squad centroid
      const showIdle = sq.status === 'idle';
      vis.idleRing.visible = showIdle;
      if (showIdle) {
        const s = 1.0 + 0.6 * ((timeSec * 0.9 + sqId * 0.33) % 1);
        vis.idleRing.position.set(sq.x, 0.24, sq.z);
        vis.idleRing.scale.set(s, s, 1);
        vis.idleMat.opacity = (1 - ((timeSec * 0.9 + sqId * 0.33) % 1)) * 0.72;
      }
    }
  }

  public updateObeliskVisual(
    ownerPlayerIndex: number | null,
    capturingPlayerIndex: number | null,
    progress: number,
    contested: boolean,
    timeSec: number,
    cameraYaw = 0,
    mapObjectStates?: MapObjectRuntimeState[],
    playerIndexById?: Map<string, number>,
  ): void {
    this.obeliskBillboard.rotation.y = cameraYaw;
    for (const bill of this.obstacleBillboards) {
      bill.rotation.y = cameraYaw;
    }

    this.cloudsGroup.rotation.y = timeSec * 0.014;
    this.dustPoints.rotation.y = timeSec * 0.025;

    const isRecapturing =
      ownerPlayerIndex !== null &&
      capturingPlayerIndex !== null &&
      capturingPlayerIndex !== ownerPlayerIndex;

    let ringColorHex = 0x38bdf8;
    let progressColorHex = 0x38bdf8;
    if (contested) {
      ringColorHex = 0xf59e0b;
      progressColorHex = 0xf59e0b;
    } else if (isRecapturing) {
      ringColorHex = new THREE.Color(PLAYER_COLORS[ownerPlayerIndex] ?? '#38bdf8').getHex();
      progressColorHex = new THREE.Color(PLAYER_COLORS[capturingPlayerIndex] ?? '#38bdf8').getHex();
    } else if (ownerPlayerIndex !== null) {
      ringColorHex = new THREE.Color(PLAYER_COLORS[ownerPlayerIndex] ?? '#38bdf8').getHex();
      progressColorHex = ringColorHex;
    } else if (capturingPlayerIndex !== null) {
      ringColorHex = new THREE.Color(PLAYER_COLORS[capturingPlayerIndex] ?? '#38bdf8').getHex();
      progressColorHex = ringColorHex;
    }

    (this.obeliskRing.material as THREE.MeshBasicMaterial).color.setHex(ringColorHex);
    (this.obeliskInnerOutline.material as THREE.MeshBasicMaterial).color.setHex(ringColorHex);
    (this.obeliskProgressMesh.material as THREE.MeshBasicMaterial).color.setHex(progressColorHex);

    const s = Math.max(0.01, ownerPlayerIndex !== null && !isRecapturing ? 1 : progress);
    this.obeliskProgressMesh.scale.set(s, 1, s);

    if (this.newUnitArrowMats.length > 0) {
      const pulse = 0.72 + 0.28 * (0.5 + 0.5 * Math.sin(timeSec * 6.0));
      for (const m of this.newUnitArrowMats) {
        const base = (m.userData.baseOpacity as number | undefined) ?? 0.96;
        m.opacity = base * pulse;
      }
    }

    // Rotate neutral object billboards & update capture rings
    const stateById = new Map((mapObjectStates ?? []).map((st) => [st.id, st]));
    for (const vis of this.mapObjectVisuals) {
      vis.billboard.rotation.y = cameraYaw;
      const st = stateById.get(vis.id);
      if (!st) continue;
      const def = MAP_OBJECT_MAP[st.kind];
      let cHex = new THREE.Color(def?.color ?? '#fbbf24').getHex();
      if (st.contested) {
        cHex = 0xf59e0b;
      } else if (st.ownerPlayerId && playerIndexById) {
        const idx = playerIndexById.get(st.ownerPlayerId);
        if (idx !== undefined) cHex = new THREE.Color(PLAYER_COLORS[idx] ?? '#fbbf24').getHex();
      } else if (st.capturingPlayerId && playerIndexById) {
        const idx = playerIndexById.get(st.capturingPlayerId);
        if (idx !== undefined) cHex = new THREE.Color(PLAYER_COLORS[idx] ?? '#fbbf24').getHex();
      }
      (vis.ring.material as THREE.MeshBasicMaterial).color.setHex(cHex);
      (vis.progressMesh.material as THREE.MeshBasicMaterial).color.setHex(cHex);
      const os = Math.max(0.01, st.ownerPlayerId ? 1 : st.progress);
      vis.progressMesh.scale.set(os, 1, os);

      const labelColorStr = `#${cHex.toString(16).padStart(6, '0')}`;
      if (vis.lastLabelColor !== labelColorStr) {
        vis.lastLabelColor = labelColorStr;
        const mat = vis.labelSprite.material as THREE.SpriteMaterial;
        drawObjLabelCanvas(mat.userData.labelCanvas as HTMLCanvasElement, vis.labelText, labelColorStr);
        (mat.userData.ownedTexture as THREE.CanvasTexture).needsUpdate = true;
      }
    }
  }

  public updateSuddenDeath(_active: boolean, _radius: number): void {
    this.suddenDeathRing.visible = false;
  }
}

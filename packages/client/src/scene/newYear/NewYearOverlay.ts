import * as THREE from 'three';
import type { ArenaMap, BattleFrame, ClientSnapshot } from '../../clientTypes.js';
import { clearAndDisposeGroup, disposeObject3D } from '../dispose.js';
import { setNewYearInMatch } from './hudDecor.js';

type ArenaHexTile = ArenaMap['hexTiles'][number];

const BULB_PALETTE = [0xffd166, 0xff4d5a, 0x4cc9f0, 0x4ade80];

interface AnimatedBulb {
  sprite: THREE.Sprite;
  phase: number;
  baseScale: number;
  speed: number;
}

interface CastleHolidayRig {
  playerIndex: number;
  castleBill: THREE.Group;
  towerBills: THREE.Group[];
  treeRoot: THREE.Group;
  starHalo: THREE.Sprite;
}

interface SnowLayer {
  points: THREE.Points;
  positions: Float32Array;
  speeds: Float32Array;
  drifts: Float32Array;
  phases: Float32Array;
  count: number;
  areaRadius: number;
  maxY: number;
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

function createRadialGlowTex(innerRgba: string, midRgba: string): THREE.CanvasTexture {
  const S = 64;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(S / 2, S / 2, 1, S / 2, S / 2, S / 2);
  g.addColorStop(0.0, innerRgba);
  g.addColorStop(0.32, midRgba);
  g.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createContactShadowTex(): THREE.CanvasTexture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(S / 2, S / 2, 6, S / 2, S / 2, S / 2);
  g.addColorStop(0.0, 'rgba(20, 36, 58, 0.56)');
  g.addColorStop(0.55, 'rgba(28, 48, 74, 0.24)');
  g.addColorStop(1.0, 'rgba(28, 48, 74, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSnowflakeTex(): THREE.CanvasTexture {
  const S = 64;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const cx = S / 2;
  const cy = S / 2;

  const halo = ctx.createRadialGradient(cx, cy, 1, cx, cy, S * 0.46);
  halo.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  halo.addColorStop(0.45, 'rgba(224, 242, 255, 0.72)');
  halo.addColorStop(1.0, 'rgba(200, 230, 255, 0.0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, S, S);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * 18, cy + Math.sin(a) * 18);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 100% hex-native winter snow blanket aligned 1-to-1 with MapMesh.ts (R = map.arenaRadius + 1.4).
 * Preserves full-hex courtyards, obstacle rubble/woodland beds, and crisp frozen hex rivers.
 */
function buildSnowBlanketTexture(map: ArenaMap): THREE.CanvasTexture {
  const S = 2048;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const R = map.arenaRadius + 1.4;
  const toU = (wx: number) => ((wx + R) / (R * 2)) * S;
  const toV = (wz: number) => ((wz + R) / (R * 2)) * S;
  const pxHexR = (map.hexRadius / (R * 2)) * S;

  // Match MapMesh.ts watchtower bastion hex selection so stone plazas stay fused and unburied
  const watchtowerHexKeys = new Set<string>();
  for (const corner of map.corners) {
    for (const tp of corner.towerPositions) {
      let bestTile: ArenaHexTile | null = null;
      let bestDist = map.hexRadius * 1.15;
      for (const t of map.hexTiles) {
        if (t.kind !== 'arena') continue;
        const d = Math.hypot(t.x - tp.x, t.z - tp.z);
        if (d < bestDist) {
          bestDist = d;
          bestTile = t;
        }
      }
      if (bestTile) {
        watchtowerHexKeys.add(`${bestTile.q},${bestTile.r}`);
      }
    }
  }

  // Base winter meadow snow cover (semi-opaque so underlying terrain grain & shadows still breathe)
  const baseGrad = ctx.createRadialGradient(S / 2, S / 2, 90, S / 2, S / 2, S * 0.52);
  baseGrad.addColorStop(0.0, 'rgba(222, 236, 250, 0.72)');
  baseGrad.addColorStop(0.62, 'rgba(204, 224, 242, 0.70)');
  baseGrad.addColorStop(0.92, 'rgba(186, 208, 234, 0.66)');
  baseGrad.addColorStop(1.0, 'rgba(164, 190, 222, 0.0)');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, S, S);

  // Subtle wind-swept snowdrifts and icy-blue hollows across the arena
  for (let i = 0; i < 420; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const rad = Math.sqrt((i % 389) / 389) * (S * 0.48);
    const px = S / 2 + Math.cos(a) * rad;
    const py = S / 2 + Math.sin(a) * rad;
    const rw = 44 + (i % 76);
    const rh = 18 + (i % 36);
    ctx.fillStyle =
      i % 3 === 0
        ? 'rgba(246, 251, 255, 0.22)'
        : i % 3 === 1
          ? 'rgba(148, 178, 214, 0.14)'
          : 'rgba(216, 234, 252, 0.16)';
    ctx.beginPath();
    ctx.ellipse(px, py, rw, rh, (i % 9) * 0.34, 0, Math.PI * 2);
    ctx.fill();
  }

  // Delicate frost glints on open snowfields
  for (let i = 0; i < 580; i++) {
    const a = (i * 2.39996 + 0.7) % (Math.PI * 2);
    const rad = Math.sqrt((i % 547) / 547) * (S * 0.47);
    const px = S / 2 + Math.cos(a) * rad;
    const py = S / 2 + Math.sin(a) * rad;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.58)' : 'rgba(186,230,255,0.44)';
    ctx.fillRect(px, py, 2.4, 2.4);
  }

  // Carve out roads softly & clear exact non-meadow hexes completely
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.lineCap = 'round';
  const thinRoad = (x0: number, z0: number, x1: number, z1: number, w: number) => {
    ctx.strokeStyle = 'rgba(0,0,0,0.38)';
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(toU(x0), toV(z0));
    ctx.lineTo(toU(x1), toV(z1));
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.24)';
    ctx.lineWidth = w * 1.4;
    ctx.beginPath();
    ctx.moveTo(toU(x0), toV(z0));
    ctx.lineTo(toU(x1), toV(z1));
    ctx.stroke();
  };
  for (const corner of map.corners) {
    thinRoad(corner.castlePos.x, corner.castlePos.z, 0, 0, 48);
  }
  for (const obj of map.mapObjects ?? []) {
    thinRoad(obj.x, obj.z, 0, 0, 30);
  }

  // Exact full-hex clearings (zero white circles or washed-out courtyards!)
  ctx.fillStyle = 'rgba(0,0,0,1.0)';
  for (const tile of map.hexTiles) {
    const key = `${tile.q},${tile.r}`;
    if (tile.kind === 'river' || tile.kind === 'bridge') {
      drawHexPath(ctx, toU(tile.x), toV(tile.z), pxHexR * 1.24);
      ctx.fill();
    } else if (tile.kind === 'rock' || tile.kind === 'tree') {
      drawHexPath(ctx, toU(tile.x), toV(tile.z), pxHexR * 1.05);
      ctx.fill();
    } else if (
      tile.kind === 'castle' ||
      tile.kind === 'object_pad' ||
      tile.kind === 'obelisk' ||
      watchtowerHexKeys.has(key)
    ) {
      drawHexPath(ctx, toU(tile.x), toV(tile.z), pxHexR * 1.04);
      ctx.fill();
    }
  }
  ctx.restore();

  // Repaint river & bridge hexes as crisp frozen glacier ice with snowy banks
  const riverAndBridgeTiles = map.hexTiles.filter((t) => t.kind === 'river' || t.kind === 'bridge');
  ctx.fillStyle = '#cfe4f6';
  for (const t of riverAndBridgeTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 1.22);
    ctx.fill();
  }
  ctx.fillStyle = '#7cb8de';
  for (const t of riverAndBridgeTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 1.10);
    ctx.fill();
  }
  ctx.fillStyle = '#4682ad';
  for (const t of riverAndBridgeTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 0.97);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(232, 248, 255, 0.44)';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  for (const t of riverAndBridgeTiles) {
    const cx = toU(t.x);
    const cy = toV(t.z);
    const phase = (t.q * 13 + t.r * 7) % 5;
    ctx.beginPath();
    ctx.moveTo(cx - pxHexR * 0.46 + phase * 3, cy - pxHexR * 0.14);
    ctx.lineTo(cx + pxHexR * 0.24 + phase * 2, cy + pxHexR * 0.22);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - pxHexR * 0.20, cy - pxHexR * 0.34);
    ctx.lineTo(cx + pxHexR * 0.34, cy - pxHexR * 0.08);
    ctx.stroke();
  }

  // Light frost glaze on full-hex rock rubble beds (keeps underlying MapMesh rocks/beds crisp)
  const rockTiles = map.hexTiles.filter((t) => t.kind === 'rock');
  ctx.fillStyle = 'rgba(202, 224, 246, 0.24)';
  ctx.strokeStyle = 'rgba(44, 62, 82, 0.62)';
  ctx.lineWidth = 3.0;
  for (const t of rockTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 1.0);
    ctx.fill();
    ctx.stroke();
  }

  // Light frost glaze on full-hex woodland floor beds (keeps underlying dark forest contrast crisp)
  const treeTiles = map.hexTiles.filter((t) => t.kind === 'tree');
  ctx.fillStyle = 'rgba(190, 222, 246, 0.18)';
  ctx.strokeStyle = 'rgba(28, 48, 54, 0.60)';
  ctx.lineWidth = 2.8;
  for (const t of treeTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 1.0);
    ctx.fill();
    ctx.stroke();
  }

  // Subtle frost sheen over carved flagstone plazas (castles, bastions, object islands, Obelisk)
  ctx.fillStyle = 'rgba(222, 238, 255, 0.20)';
  for (const t of map.hexTiles) {
    const key = `${t.q},${t.r}`;
    if (
      t.kind === 'castle' ||
      t.kind === 'object_pad' ||
      t.kind === 'obelisk' ||
      watchtowerHexKeys.has(key)
    ) {
      drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 0.99);
      ctx.fill();
    }
  }

  // Crisp wintry-slate hex grid etched across walkable arena & slot tiles
  ctx.strokeStyle = 'rgba(92, 128, 166, 0.34)';
  ctx.lineWidth = 1.6;
  for (const tile of map.hexTiles) {
    const key = `${tile.q},${tile.r}`;
    if (
      tile.kind === 'river' ||
      tile.kind === 'bridge' ||
      tile.kind === 'rock' ||
      tile.kind === 'tree' ||
      tile.kind === 'castle' ||
      tile.kind === 'object_pad' ||
      tile.kind === 'obelisk' ||
      watchtowerHexKeys.has(key)
    ) {
      continue;
    }
    drawHexPath(ctx, toU(tile.x), toV(tile.z), pxHexR);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createStarGeometry(outerR: number, innerR: number, depth: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    const r = i % 2 === 0 ? outerR : innerR;
    const x = Math.cos(a) * r;
    const y = -Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.35,
    bevelSize: outerR * 0.08,
    bevelSegments: 1,
  });
  geo.center();
  return geo;
}

/**
 * Self-contained New Year holiday overlay for the HD-2D scene.
 * Adds hex-native snow blanket, frozen hex rivers, painted HD-2D Christmas trees beside castles,
 * animated garlands on castles/towers/objects, Obelisk golden star & plinth lights, and 3D falling snow.
 * Zero white pancake snowdrifts and zero floating umbrella snow caps.
 */
export class NewYearOverlay {
  public readonly group = new THREE.Group();

  private mapDecoGroup = new THREE.Group();
  private builtKey = '';

  private glowTex: THREE.CanvasTexture;
  private starGlowTex: THREE.CanvasTexture;
  private flakeTex: THREE.CanvasTexture;
  private contactShadowTex: THREE.CanvasTexture;
  private xmasTreeTex: THREE.Texture;
  private xmasTreeDepthMat: THREE.MeshDepthMaterial;

  private bulbs: AnimatedBulb[] = [];
  private billboards: THREE.Group[] = [];
  private castleRigs: CastleHolidayRig[] = [];
  private obeliskStar: THREE.Mesh | null = null;
  private obeliskHalo: THREE.Sprite | null = null;
  private snowLayers: SnowLayer[] = [];

  constructor() {
    this.glowTex = createRadialGlowTex('rgba(255,255,255,1.0)', 'rgba(255,255,255,0.58)');
    this.starGlowTex = createRadialGlowTex('rgba(255,244,184,0.95)', 'rgba(251,191,36,0.42)');
    this.flakeTex = createSnowflakeTex();
    this.contactShadowTex = createContactShadowTex();

    const loader = new THREE.TextureLoader();
    this.xmasTreeTex = loader.load('/sprites/hd2d/ny_christmas_tree.png');
    this.xmasTreeTex.colorSpace = THREE.SRGBColorSpace;
    this.xmasTreeTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.xmasTreeTex.magFilter = THREE.LinearFilter;
    this.xmasTreeTex.generateMipmaps = true;
    this.xmasTreeTex.anisotropy = 4;

    this.xmasTreeDepthMat = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: this.xmasTreeTex,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
    });

    this.group.add(this.mapDecoGroup);
    this.buildSnowfall();
  }

  public applyWinterAtmosphere(scene: THREE.Scene): void {
    scene.background = new THREE.Color(0x20354b);
    scene.fog = new THREE.Fog(0x2a4159, 200, 440);

    for (const child of scene.children) {
      if (child instanceof THREE.HemisphereLight) {
        child.color.setHex(0xdceeff);
        child.groundColor.setHex(0x3b4d63);
        child.intensity = 1.24;
      } else if (child instanceof THREE.DirectionalLight) {
        if (child.castShadow) {
          child.color.setHex(0xf4f7ff);
          child.intensity = 2.45;
        } else {
          child.color.setHex(0x99d6ff);
          child.intensity = 1.05;
        }
      }
    }
  }

  public syncFromSnapshot(snapshot: ClientSnapshot): void {
    setNewYearInMatch(snapshot.phase !== 'LOBBY');
    this.ensureBuilt(snapshot.map);

    for (const p of snapshot.players) {
      const rig = this.castleRigs.find((r) => r.playerIndex === p.playerIndex);
      if (!rig) continue;
      const thScale = 1 + (p.townHallLevel - 1) * 0.05;
      rig.castleBill.visible = p.alive;
      rig.castleBill.scale.setScalar(thScale);
      rig.treeRoot.visible = p.alive;

      const towerCount = p.fortificationsLevel >= 2 ? 2 : 1;
      for (let i = 0; i < rig.towerBills.length; i++) {
        rig.towerBills[i].visible = p.alive && i < towerCount;
      }
    }
  }

  public syncFromBattleFrame(frame: BattleFrame): void {
    for (const c of frame.castles) {
      const rig = this.castleRigs.find((r) => r.playerIndex === c.playerIndex);
      if (!rig) continue;
      rig.castleBill.visible = c.alive;
      rig.treeRoot.visible = c.alive;
    }
    for (const rig of this.castleRigs) {
      for (const tb of rig.towerBills) tb.visible = false;
    }
    for (const t of frame.towers) {
      const rig = this.castleRigs.find((r) => r.playerIndex === t.playerIndex);
      if (!rig) continue;
      const idx = t.id.endsWith('_1') ? 1 : 0;
      if (rig.towerBills[idx]) rig.towerBills[idx].visible = t.alive;
    }
  }

  public update(dt: number, timeSec: number, currentYaw: number): void {
    for (const bb of this.billboards) {
      bb.rotation.y = currentYaw;
    }

    for (let i = 0; i < this.bulbs.length; i++) {
      const b = this.bulbs[i];
      const wave = 0.5 + 0.5 * Math.sin(timeSec * b.speed + b.phase);
      const s = b.baseScale * (0.82 + wave * 0.36);
      b.sprite.scale.set(s, s, 1);
      (b.sprite.material as THREE.SpriteMaterial).opacity = 0.52 + wave * 0.48;
    }

    if (this.obeliskStar) {
      const bobY = 10.95 + Math.sin(timeSec * 1.8) * 0.14;
      this.obeliskStar.rotation.y = timeSec * 1.1;
      this.obeliskStar.position.y = bobY;
      if (this.obeliskHalo) {
        this.obeliskHalo.position.y = bobY;
        const hs = 4.6 + Math.sin(timeSec * 2.2) * 0.32;
        this.obeliskHalo.scale.set(hs, hs, 1);
      }
    }

    for (const rig of this.castleRigs) {
      const pulse = 2.4 + Math.sin(timeSec * 2.4 + rig.playerIndex * 1.3) * 0.28;
      rig.starHalo.scale.set(pulse, pulse, 1);
    }

    // Animate 3D falling snow particles
    for (const layer of this.snowLayers) {
      const { positions, speeds, drifts, phases, count, areaRadius, maxY } = layer;
      for (let i = 0; i < count; i++) {
        const idx = i * 3;
        positions[idx + 1] -= speeds[i] * dt;
        positions[idx] += Math.sin(timeSec * 0.65 + phases[i]) * drifts[i] * dt;
        positions[idx + 2] += Math.cos(timeSec * 0.5 + phases[i] * 1.3) * drifts[i] * 0.6 * dt;

        if (positions[idx + 1] < 0.25) {
          positions[idx + 1] = maxY;
          positions[idx] = (Math.random() - 0.5) * areaRadius * 2;
          positions[idx + 2] = (Math.random() - 0.5) * areaRadius * 2;
        }
        if (positions[idx] > areaRadius) positions[idx] = -areaRadius;
        else if (positions[idx] < -areaRadius) positions[idx] = areaRadius;
        if (positions[idx + 2] > areaRadius) positions[idx + 2] = -areaRadius;
        else if (positions[idx + 2] < -areaRadius) positions[idx + 2] = areaRadius;
      }
      layer.points.geometry.attributes.position.needsUpdate = true;
    }
  }

  private buildSnowfall(): void {
    const configs = [
      { count: 950, size: 0.72, opacity: 0.76, speedMin: 3.4, speedMax: 5.8, drift: 1.4 },
      { count: 450, size: 1.38, opacity: 0.56, speedMin: 4.8, speedMax: 7.4, drift: 2.3 },
    ];
    const areaRadius = 96;
    const maxY = 58;

    for (const cfg of configs) {
      const positions = new Float32Array(cfg.count * 3);
      const speeds = new Float32Array(cfg.count);
      const drifts = new Float32Array(cfg.count);
      const phases = new Float32Array(cfg.count);

      for (let i = 0; i < cfg.count; i++) {
        positions[i * 3] = (Math.random() - 0.5) * areaRadius * 2;
        positions[i * 3 + 1] = 0.5 + Math.random() * maxY;
        positions[i * 3 + 2] = (Math.random() - 0.5) * areaRadius * 2;
        speeds[i] = cfg.speedMin + Math.random() * (cfg.speedMax - cfg.speedMin);
        drifts[i] = 0.5 + Math.random() * cfg.drift;
        phases[i] = Math.random() * Math.PI * 2;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const mat = new THREE.PointsMaterial({
        map: this.flakeTex,
        color: 0xffffff,
        size: cfg.size,
        transparent: true,
        opacity: cfg.opacity,
        depthWrite: false,
      });
      const points = new THREE.Points(geo, mat);
      points.frustumCulled = false;
      this.group.add(points);
      this.snowLayers.push({
        points,
        positions,
        speeds,
        drifts,
        phases,
        count: cfg.count,
        areaRadius,
        maxY,
      });
    }
  }

  private addBulbSprite(
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    colorHex: number,
    baseScale: number,
    phase: number,
    speed = 2.6,
  ): void {
    const mat = new THREE.SpriteMaterial({
      map: this.glowTex,
      color: colorHex,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, y, z);
    sprite.scale.set(baseScale, baseScale, 1);
    parent.add(sprite);
    this.bulbs.push({ sprite, phase, baseScale, speed });
  }

  private addGarlandSpan(
    parent: THREE.Object3D,
    x0: number,
    x1: number,
    yTop: number,
    sag: number,
    z: number,
    bulbCount: number,
    bulbScale: number,
    phaseOffset: number,
  ): void {
    const curvePts: THREE.Vector3[] = [];
    const segs = 18;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const x = x0 + (x1 - x0) * t;
      const y = yTop - Math.sin(t * Math.PI) * sag;
      curvePts.push(new THREE.Vector3(x, y, z));
    }
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(curvePts),
      new THREE.LineBasicMaterial({ color: 0x162230, transparent: true, opacity: 0.85 }),
    );
    parent.add(line);

    for (let i = 0; i < bulbCount; i++) {
      const t = (i + 0.5) / bulbCount;
      const x = x0 + (x1 - x0) * t;
      const y = yTop - Math.sin(t * Math.PI) * sag - 0.12;
      const color = BULB_PALETTE[(i + phaseOffset) % BULB_PALETTE.length];
      this.addBulbSprite(parent, x, y, z + 0.06, color, bulbScale, phaseOffset * 0.9 + i * 0.72, 2.3 + (i % 3) * 0.55);
    }
  }

  private buildPaintedChristmasTree(
    parent: THREE.Group,
    x: number,
    z: number,
    seedIdx: number,
  ): { root: THREE.Group; starHalo: THREE.Sprite } {
    const root = new THREE.Group();
    root.position.set(x, 0, z);

    // Soft cool-blue radial contact shadow on snow (no white pancake!)
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(2.4, 18),
      new THREE.MeshBasicMaterial({
        map: this.contactShadowTex,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
      }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.045;
    root.add(shadow);

    const bill = new THREE.Group();
    const treePlane = new THREE.Mesh(
      new THREE.PlaneGeometry(6.8, 6.8),
      new THREE.MeshStandardMaterial({
        map: this.xmasTreeTex,
        color: 0xf4f8fc,
        alphaTest: 0.42,
        roughness: 0.85,
        side: THREE.DoubleSide,
      }),
    );
    treePlane.position.y = 3.16;
    treePlane.castShadow = true;
    treePlane.customDepthMaterial = this.xmasTreeDepthMat;
    if (seedIdx % 2 === 1) treePlane.scale.x = -1;
    bill.add(treePlane);

    // 6 subtle twinkling bulbs nestled across the painted boughs
    const bulbPts: Array<[number, number, number]> = [
      [-1.05, 1.85, 0],
      [0.98, 2.15, 1],
      [-0.68, 3.15, 2],
      [0.72, 3.45, 3],
      [-0.36, 4.35, 1],
      [0.32, 4.72, 0],
    ];
    for (let i = 0; i < bulbPts.length; i++) {
      const [bx, by, cIdx] = bulbPts[i];
      const flip = seedIdx % 2 === 1 ? -1 : 1;
      this.addBulbSprite(
        bill,
        bx * flip,
        by,
        0.18,
        BULB_PALETTE[(cIdx + seedIdx) % BULB_PALETTE.length],
        0.72,
        seedIdx * 1.1 + i * 0.85,
        2.6 + (i % 2) * 0.5,
      );
    }

    // Gentle radiant golden halo around the painted star topper
    const starHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.starGlowTex,
        transparent: true,
        opacity: 0.86,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    starHalo.position.set(0, 5.82, 0.16);
    starHalo.scale.set(2.4, 2.4, 1);
    bill.add(starHalo);

    root.add(bill);
    this.billboards.push(bill);
    parent.add(root);
    return { root, starHalo };
  }

  private ensureBuilt(map: ArenaMap): void {
    const key = `${map.seed}|${map.playerCount}|${map.arenaRadius}|${map.obstacles.length}`;
    if (key === this.builtKey) return;
    this.builtKey = key;

    clearAndDisposeGroup(this.mapDecoGroup);
    this.bulbs = [];
    this.billboards = [];
    this.castleRigs = [];
    this.obeliskStar = null;
    this.obeliskHalo = null;

    // 1. Hex-native snow blanket with crisp frozen hex rivers & cleared courtyards/beds
    const blanketTex = buildSnowBlanketTexture(map);
    const blanketMat = new THREE.MeshStandardMaterial({
      map: blanketTex,
      transparent: true,
      roughness: 0.9,
      metalness: 0.04,
      depthWrite: false,
    });
    blanketMat.userData.ownedTexture = blanketTex;
    const blanket = new THREE.Mesh(new THREE.CircleGeometry(map.arenaRadius + 1.4, 72), blanketMat);
    blanket.rotation.x = -Math.PI / 2;
    blanket.position.y = 0.025;
    blanket.receiveShadow = true;
    blanket.renderOrder = 1;
    this.mapDecoGroup.add(blanket);

    // 2. Subtle festive fairy lights on selected pine groves (snow is baked directly into *_winter sprites!)
    for (let i = 0; i < map.obstacles.length; i++) {
      const obs = map.obstacles[i];
      if (obs.kind !== 'tree' || i % 3 !== 0) continue;
      const hash = Math.abs((obs.q ?? i) * 73 + (obs.r ?? i * 3) * 137 + i * 19);
      const baseAng = ((hash % 360) * Math.PI) / 180;
      const jitter = 0.92 + ((i * 37) % 10) * 0.025;
      const mainSize = obs.radius * 3.85 * jitter;

      const treeLights = new THREE.Group();
      treeLights.position.set(obs.x + Math.cos(baseAng) * 0.22, 0, obs.z + Math.sin(baseAng) * 0.22);
      this.addBulbSprite(treeLights, -mainSize * 0.14, mainSize * 0.44, 0.24, BULB_PALETTE[0], 0.68, i * 0.7, 2.1);
      this.addBulbSprite(treeLights, mainSize * 0.13, mainSize * 0.54, 0.24, BULB_PALETTE[2], 0.64, i * 1.1, 2.5);
      this.addBulbSprite(treeLights, 0.02, mainSize * 0.34, 0.24, BULB_PALETTE[1], 0.64, i * 1.5, 2.0);
      this.billboards.push(treeLights);
      this.mapDecoGroup.add(treeLights);
    }

    // 3. Festive facade garlands on neutral Map Objects (zero floating caps, zero drifts)
    for (let i = 0; i < (map.mapObjects?.length ?? 0); i++) {
      const obj = map.mapObjects[i];
      const spriteSize = obj.kind === 'mage_tower' ? 9.4 : obj.kind === 'obelisk_shard' ? 8.8 : 8.4;

      const bill = new THREE.Group();
      bill.position.set(obj.x, 0, obj.z);
      this.addGarlandSpan(
        bill,
        -spriteSize * 0.26,
        spriteSize * 0.26,
        spriteSize * 0.48,
        0.55,
        0.24,
        5,
        0.74,
        i * 2,
      );
      this.billboards.push(bill);
      this.mapDecoGroup.add(bill);
    }

    // 4. Central Obelisk Holiday Dress-Up (golden star + plinth fairy light ring)
    const ox = map.obeliskPos.x;
    const oz = map.obeliskPos.z;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const r = 2.45;
      this.addBulbSprite(
        this.mapDecoGroup,
        ox + Math.cos(a) * r,
        0.55 + (i % 2) * 0.16,
        oz + Math.sin(a) * r,
        BULB_PALETTE[i % BULB_PALETTE.length],
        0.88,
        i * 0.65,
        2.5,
      );
    }

    this.obeliskStar = new THREE.Mesh(
      createStarGeometry(1.12, 0.46, 0.26),
      new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.0,
        roughness: 0.3,
        metalness: 0.25,
      }),
    );
    this.obeliskStar.position.set(ox, 10.95, oz);
    this.mapDecoGroup.add(this.obeliskStar);

    this.obeliskHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.starGlowTex,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.obeliskHalo.position.set(ox, 10.95, oz);
    this.obeliskHalo.scale.set(4.6, 4.6, 1);
    this.mapDecoGroup.add(this.obeliskHalo);

    // 5. Castles, Watchtowers & Painted HD-2D Christmas Trees (zero white pancakes, zero empty Lv2 circle)
    for (const corner of map.corners) {
      const cx = corner.castlePos.x;
      const cz = corner.castlePos.z;

      const castleBill = new THREE.Group();
      castleBill.position.set(cx, 0, cz);
      this.addGarlandSpan(castleBill, -4.4, 4.4, 8.4, 1.15, 0.34, 9, 1.0, corner.playerIndex);
      this.addGarlandSpan(castleBill, -5.0, 5.0, 4.9, 0.95, 0.34, 11, 0.92, corner.playerIndex + 2);
      this.billboards.push(castleBill);
      this.mapDecoGroup.add(castleBill);

      const towerBills: THREE.Group[] = [];
      for (let ti = 0; ti < corner.towerPositions.length; ti++) {
        const tp = corner.towerPositions[ti];
        const tBill = new THREE.Group();
        tBill.position.set(tp.x, 0, tp.z);
        this.addGarlandSpan(tBill, -1.8, 1.8, 3.95, 0.50, 0.28, 5, 0.72, corner.playerIndex + ti);
        this.billboards.push(tBill);
        this.mapDecoGroup.add(tBill);
        towerBills.push(tBill);
      }

      // Place painted HD-2D Christmas tree in the clearest spot flanking the castle
      // (avoiding random rock/tree obstacles, watchtowers, rivers, and unit spawn slots)
      const len = Math.hypot(cx, cz) || 1;
      const outX = cx / len;
      const outZ = cz / len;
      const sideX = -outZ;
      const sideZ = outX;

      const candidates: Array<{ x: number; z: number; pref: number }> = [
        { x: cx + sideX * 6.8 + outX * 0.4, z: cz + sideZ * 6.8 + outZ * 0.4, pref: 0.0 },
        { x: cx - sideX * 6.8 + outX * 0.4, z: cz - sideZ * 6.8 + outZ * 0.4, pref: 0.2 },
        { x: cx + sideX * 6.2 - outX * 1.4, z: cz + sideZ * 6.2 - outZ * 1.4, pref: 0.4 },
        { x: cx - sideX * 6.2 - outX * 1.4, z: cz - sideZ * 6.2 - outZ * 1.4, pref: 0.5 },
        { x: cx + sideX * 8.4 + outX * 1.4, z: cz + sideZ * 8.4 + outZ * 1.4, pref: 0.7 },
        { x: cx - sideX * 8.4 + outX * 1.4, z: cz - sideZ * 8.4 + outZ * 1.4, pref: 0.8 },
        { x: cx + sideX * 5.6 + outX * 3.8, z: cz + sideZ * 5.6 + outZ * 3.8, pref: 1.1 },
        { x: cx - sideX * 5.6 + outX * 3.8, z: cz - sideZ * 5.6 + outZ * 3.8, pref: 1.2 },
      ];

      let bestPos = candidates[0];
      let bestScore = -Infinity;
      for (const cand of candidates) {
        const distFromOrigin = Math.hypot(cand.x, cand.z);
        if (distFromOrigin > map.arenaRadius - 2.0) continue;

        let minTowerDist = Infinity;
        for (const tp of corner.towerPositions) {
          minTowerDist = Math.min(minTowerDist, Math.hypot(cand.x - tp.x, cand.z - tp.z));
        }
        let minSlotDist = Infinity;
        for (const sp of corner.slots) {
          minSlotDist = Math.min(minSlotDist, Math.hypot(cand.x - sp.x, cand.z - sp.z));
        }
        let minObsDist = Infinity;
        for (const obs of map.obstacles) {
          minObsDist = Math.min(minObsDist, Math.hypot(cand.x - obs.x, cand.z - obs.z));
        }

        const clearance = Math.min(minTowerDist * 1.0, minSlotDist * 1.1, minObsDist * 1.0);
        const hardPenalty =
          (minTowerDist < 4.2 ? -20 : 0) +
          (minSlotDist < 3.4 ? -20 : 0) +
          (minObsDist < 4.8 ? -20 : 0);
        const score = clearance + hardPenalty - cand.pref;
        if (score > bestScore) {
          bestScore = score;
          bestPos = cand;
        }
      }

      const { root: treeRoot, starHalo } = this.buildPaintedChristmasTree(
        this.mapDecoGroup,
        bestPos.x,
        bestPos.z,
        corner.playerIndex,
      );

      this.castleRigs.push({
        playerIndex: corner.playerIndex,
        castleBill,
        towerBills,
        treeRoot,
        starHalo,
      });
    }
  }

  public dispose(): void {
    clearAndDisposeGroup(this.mapDecoGroup);
    disposeObject3D(this.group);
    this.glowTex.dispose();
    this.starGlowTex.dispose();
    this.flakeTex.dispose();
    this.contactShadowTex.dispose();
    this.xmasTreeTex.dispose();
    this.xmasTreeDepthMat.dispose();
  }
}

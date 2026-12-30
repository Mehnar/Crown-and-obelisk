import * as THREE from 'three';
import type { ArenaMap, BattleFrame, ClientSnapshot } from '../../clientTypes.js';
import { clearAndDisposeGroup, disposeObject3D } from '../dispose.js';
import { setNewYearInMatch } from './hudDecor.js';

const BULB_PALETTE = [0xffd166, 0xff4d5a, 0x4cc9f0, 0x4ade80];
const GIFT_PALETTE = [0xdc2626, 0x2563eb, 0xf59e0b, 0x16a34a];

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
  starMesh: THREE.Mesh;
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

/** Painterly snow-cap sprite with soft blue underside and optional icicles. */
function createSnowCapTex(style: 'tree' | 'roof' | 'rock'): THREE.CanvasTexture {
  const W = 256;
  const H = 128;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);

  if (style === 'tree') {
    // Tiered fluffy snow pillows draped across a pine canopy
    const puffs: Array<[number, number, number, number]> = [
      [128, 30, 32, 16],
      [96, 52, 34, 15],
      [160, 52, 34, 15],
      [128, 56, 40, 17],
      [70, 78, 36, 15],
      [186, 78, 36, 15],
      [108, 82, 42, 16],
      [148, 82, 42, 16],
    ];
    for (const [x, y, rx, ry] of puffs) {
      const g = ctx.createRadialGradient(x, y - ry * 0.25, 2, x, y, Math.max(rx, ry));
      g.addColorStop(0.0, 'rgba(250, 253, 255, 0.96)');
      g.addColorStop(0.62, 'rgba(218, 236, 252, 0.88)');
      g.addColorStop(1.0, 'rgba(148, 186, 224, 0.0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Thick roof/rock snowbank cap with delicate hanging icicles
    ctx.beginPath();
    ctx.moveTo(22, 66);
    if (style === 'roof') {
      ctx.quadraticCurveTo(68, 22, 128, 20);
      ctx.quadraticCurveTo(188, 22, 234, 66);
    } else {
      ctx.bezierCurveTo(54, 18, 110, 16, 128, 26);
      ctx.bezierCurveTo(156, 14, 208, 22, 234, 66);
    }
    ctx.quadraticCurveTo(212, 86, 182, 76);
    ctx.quadraticCurveTo(152, 92, 128, 78);
    ctx.quadraticCurveTo(104, 92, 74, 76);
    ctx.quadraticCurveTo(44, 86, 22, 66);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, 18, 0, 90);
    grad.addColorStop(0.0, 'rgba(252, 254, 255, 0.97)');
    grad.addColorStop(0.68, 'rgba(222, 238, 252, 0.94)');
    grad.addColorStop(1.0, 'rgba(155, 192, 228, 0.84)');
    ctx.fillStyle = grad;
    ctx.fill();

    // Subtle crisp icicles along lower lip
    ctx.fillStyle = 'rgba(206, 238, 255, 0.84)';
    const icicleXs = style === 'roof' ? [52, 78, 108, 146, 178, 204] : [62, 102, 152, 194];
    icicleXs.forEach((ix, idx) => {
      const len = 14 + (idx % 3) * 9;
      ctx.beginPath();
      ctx.moveTo(ix - 5, 76);
      ctx.lineTo(ix + 5, 76);
      ctx.lineTo(ix, 76 + len);
      ctx.closePath();
      ctx.fill();
    });
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Full-arena painterly snow blanket aligned to MapMesh.ts (R = map.arenaRadius + 1.4).
 * Thins snow over roads and castle courtyards and turns rivers into frosted ice so readability stays crisp.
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

  // Base winter snow cover (semi-opaque so underlying terrain grain & shadows still breathe)
  const baseGrad = ctx.createRadialGradient(S / 2, S / 2, 90, S / 2, S / 2, S * 0.52);
  baseGrad.addColorStop(0.0, 'rgba(226, 239, 252, 0.80)');
  baseGrad.addColorStop(0.62, 'rgba(208, 226, 244, 0.78)');
  baseGrad.addColorStop(0.92, 'rgba(182, 206, 232, 0.72)');
  baseGrad.addColorStop(1.0, 'rgba(154, 182, 214, 0.0)');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, S, S);

  // Soft wind-swept snowdrifts and icy-blue hollows
  for (let i = 0; i < 480; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const rad = Math.sqrt((i % 401) / 401) * (S * 0.48);
    const px = S / 2 + Math.cos(a) * rad;
    const py = S / 2 + Math.sin(a) * rad;
    const rw = 42 + (i % 78);
    const rh = 18 + (i % 40);
    ctx.fillStyle =
      i % 3 === 0
        ? 'rgba(248, 252, 255, 0.24)'
        : i % 3 === 1
          ? 'rgba(148, 180, 216, 0.16)'
          : 'rgba(218, 236, 252, 0.18)';
    ctx.beginPath();
    ctx.ellipse(px, py, rw, rh, (i % 9) * 0.34, 0, Math.PI * 2);
    ctx.fill();
  }

  // Thin snow slightly along trodden dirt trails & castle courtyards so tactical routes read clearly
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.lineCap = 'round';
  const clearRoad = (x0: number, z0: number, x1: number, z1: number, w: number) => {
    ctx.strokeStyle = 'rgba(0,0,0,0.44)';
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(toU(x0), toV(z0));
    ctx.lineTo(toU(x1), toV(z1));
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = w * 1.45;
    ctx.beginPath();
    ctx.moveTo(toU(x0), toV(z0));
    ctx.lineTo(toU(x1), toV(z1));
    ctx.stroke();
  };
  for (const corner of map.corners) {
    clearRoad(corner.castlePos.x, corner.castlePos.z, 0, 0, 48);
    const cx = toU(corner.castlePos.x);
    const cy = toV(corner.castlePos.z);
    const padR = (10.5 / (R * 2)) * S;
    const cg = ctx.createRadialGradient(cx, cy, padR * 0.2, cx, cy, padR);
    cg.addColorStop(0.0, 'rgba(0,0,0,0.52)');
    cg.addColorStop(1.0, 'rgba(0,0,0,0.0)');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(cx, cy, padR, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const obj of map.mapObjects ?? []) {
    clearRoad(obj.x, obj.z, 0, 0, 30);
  }
  // Keep Obelisk center ring crisp
  const og = ctx.createRadialGradient(S / 2, S / 2, pxHexR * 1.1, S / 2, S / 2, pxHexR * 3.8);
  og.addColorStop(0.0, 'rgba(0,0,0,0.48)');
  og.addColorStop(1.0, 'rgba(0,0,0,0.0)');
  ctx.fillStyle = og;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, pxHexR * 3.8, 0, Math.PI * 2);
  ctx.fill();

  // Clear snow over river tiles completely before painting frosted ice
  ctx.fillStyle = 'rgba(0,0,0,1.0)';
  for (const tile of map.hexTiles) {
    if (tile.kind !== 'river') continue;
    ctx.beginPath();
    ctx.arc(toU(tile.x), toV(tile.z), pxHexR * 1.08, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Repaint rivers as gleaming winter ice with subtle snowy banks
  for (const tile of map.hexTiles) {
    if (tile.kind !== 'river') continue;
    const ux = toU(tile.x);
    const uz = toV(tile.z);
    ctx.fillStyle = 'rgba(130, 194, 232, 0.56)';
    ctx.beginPath();
    ctx.arc(ux, uz, pxHexR * 0.94, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(232, 246, 255, 0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ux - pxHexR * 0.45, uz - pxHexR * 0.12);
    ctx.lineTo(ux + pxHexR * 0.35, uz + pxHexR * 0.22);
    ctx.stroke();
  }

  // Sparkling frost glints across snowfield
  for (let i = 0; i < 650; i++) {
    const a = (i * 2.39996 + 0.7) % (Math.PI * 2);
    const rad = Math.sqrt((i % 577) / 577) * (S * 0.47);
    const px = S / 2 + Math.cos(a) * rad;
    const py = S / 2 + Math.sin(a) * rad;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.62)' : 'rgba(186,230,255,0.48)';
    ctx.fillRect(px, py, 2.5, 2.5);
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
 * Adds snow blanket, frozen rivers, snow-capped objects/obstacles, animated castle garlands,
 * decorated mini Christmas trees with gifts, a glowing Obelisk star, and 3D falling snowflakes.
 */
export class NewYearOverlay {
  public readonly group = new THREE.Group();

  private mapDecoGroup = new THREE.Group();
  private builtKey = '';

  private glowTex: THREE.CanvasTexture;
  private starGlowTex: THREE.CanvasTexture;
  private flakeTex: THREE.CanvasTexture;
  private snowCapTreeTex: THREE.CanvasTexture;
  private snowCapRoofTex: THREE.CanvasTexture;
  private snowCapRockTex: THREE.CanvasTexture;

  private bulbs: AnimatedBulb[] = [];
  private billboards: THREE.Group[] = [];
  private castleRigs: CastleHolidayRig[] = [];
  private obeliskStar: THREE.Mesh | null = null;
  private snowLayers: SnowLayer[] = [];

  constructor() {
    this.glowTex = createRadialGlowTex('rgba(255,255,255,1.0)', 'rgba(255,255,255,0.58)');
    this.starGlowTex = createRadialGlowTex('rgba(255,244,184,0.95)', 'rgba(251,191,36,0.42)');
    this.flakeTex = createSnowflakeTex();
    this.snowCapTreeTex = createSnowCapTex('tree');
    this.snowCapRoofTex = createSnowCapTex('roof');
    this.snowCapRockTex = createSnowCapTex('rock');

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
      (b.sprite.material as THREE.SpriteMaterial).opacity = 0.55 + wave * 0.45;
    }

    if (this.obeliskStar) {
      this.obeliskStar.rotation.y = timeSec * 1.1;
      this.obeliskStar.position.y = 11.55 + Math.sin(timeSec * 1.8) * 0.16;
    }
    for (const rig of this.castleRigs) {
      rig.starMesh.rotation.y = -timeSec * 1.25 + rig.playerIndex;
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

  private addSnowDrift(parent: THREE.Group, x: number, z: number, radius: number, height = 0.36): void {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({
        color: 0xe6f2ff,
        roughness: 0.92,
        metalness: 0.0,
      }),
    );
    mesh.position.set(x, 0.02, z);
    mesh.scale.set(radius, height, radius * 0.88);
    mesh.receiveShadow = true;
    parent.add(mesh);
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
      opacity: 0.95,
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
      new THREE.LineBasicMaterial({ color: 0x162230, transparent: true, opacity: 0.88 }),
    );
    parent.add(line);

    for (let i = 0; i < bulbCount; i++) {
      const t = (i + 0.5) / bulbCount;
      const x = x0 + (x1 - x0) * t;
      const y = yTop - Math.sin(t * Math.PI) * sag - 0.14;
      const color = BULB_PALETTE[(i + phaseOffset) % BULB_PALETTE.length];
      this.addBulbSprite(parent, x, y, z + 0.08, color, bulbScale, phaseOffset * 0.9 + i * 0.72, 2.3 + (i % 3) * 0.55);
    }
  }

  private addSnowCapBillboard(
    parent: THREE.Group,
    tex: THREE.CanvasTexture,
    width: number,
    height: number,
    y: number,
    z = 0.18,
  ): void {
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.12,
      roughness: 0.88,
      metalness: 0.02,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
    mesh.position.set(0, y, z);
    mesh.renderOrder = 3;
    parent.add(mesh);
  }

  private buildMiniChristmasTree(
    parent: THREE.Group,
    x: number,
    z: number,
    seedIdx: number,
  ): { root: THREE.Group; star: THREE.Mesh } {
    const root = new THREE.Group();
    root.position.set(x, 0, z);

    this.addSnowDrift(root, 0, 0, 3.1, 0.44);

    // Trunk
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.42, 1.3, 7),
      new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.95 }),
    );
    trunk.position.y = 0.65;
    trunk.castShadow = true;
    root.add(trunk);

    const pineMat = new THREE.MeshStandardMaterial({ color: 0x165336, roughness: 0.88, flatShading: true });
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf1f8ff, roughness: 0.85, flatShading: true });

    const tiers = [
      { y: 2.1, r: 2.15, h: 2.25 },
      { y: 3.45, r: 1.62, h: 2.0 },
      { y: 4.65, r: 1.08, h: 1.65 },
    ];
    tiers.forEach((tier, idx) => {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(tier.r, tier.h, 8), pineMat);
      cone.position.y = tier.y;
      cone.castShadow = true;
      root.add(cone);

      // Snow collar sitting neatly on each bough tier
      const collar = new THREE.Mesh(
        new THREE.TorusGeometry(tier.r * 0.72, 0.16, 5, 10),
        snowMat,
      );
      collar.rotation.x = Math.PI / 2;
      collar.position.y = tier.y - tier.h * 0.34;
      root.add(collar);

      // Twinkling ornament bulbs around each tier
      const bulbsOnTier = 4 - idx;
      for (let b = 0; b < bulbsOnTier; b++) {
        const a = (b / bulbsOnTier) * Math.PI * 2 + idx * 0.8 + seedIdx * 0.5;
        const br = tier.r * 0.76;
        this.addBulbSprite(
          root,
          Math.cos(a) * br,
          tier.y - tier.h * 0.18 + (b % 2) * 0.25,
          Math.sin(a) * br,
          BULB_PALETTE[(b + idx + seedIdx) % BULB_PALETTE.length],
          0.95,
          seedIdx * 1.1 + idx + b * 1.3,
          2.8,
        );
      }
    });

    // Golden 3D star topper
    const star = new THREE.Mesh(
      createStarGeometry(0.66, 0.28, 0.18),
      new THREE.MeshStandardMaterial({
        color: 0xfde047,
        emissive: 0xf59e0b,
        emissiveIntensity: 0.9,
        roughness: 0.35,
      }),
    );
    star.position.y = 5.75;
    root.add(star);

    const starHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.starGlowTex,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    starHalo.position.y = 5.75;
    starHalo.scale.set(2.8, 2.8, 1);
    root.add(starHalo);

    // 3 wrapped gift boxes at tree base
    const giftOffsets = [
      { ox: 1.55, oz: 0.95, s: 0.82, rot: 0.4 },
      { ox: -1.4, oz: 1.1, s: 0.72, rot: -0.5 },
      { ox: 0.25, oz: 1.72, s: 0.65, rot: 0.18 },
    ];
    giftOffsets.forEach((go, gi) => {
      const boxColor = GIFT_PALETTE[(gi + seedIdx) % GIFT_PALETTE.length];
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(go.s, go.s * 0.78, go.s),
        new THREE.MeshStandardMaterial({ color: boxColor, roughness: 0.55 }),
      );
      box.position.set(go.ox, go.s * 0.42, go.oz);
      box.rotation.y = go.rot;
      box.castShadow = true;
      root.add(box);

      const ribbonMat = new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.35, metalness: 0.4 });
      const rib1 = new THREE.Mesh(new THREE.BoxGeometry(go.s * 1.04, go.s * 0.82, go.s * 0.18), ribbonMat);
      rib1.position.copy(box.position);
      rib1.rotation.y = go.rot;
      root.add(rib1);

      const rib2 = new THREE.Mesh(new THREE.BoxGeometry(go.s * 0.18, go.s * 0.82, go.s * 1.04), ribbonMat);
      rib2.position.copy(box.position);
      rib2.rotation.y = go.rot;
      root.add(rib2);
    });

    parent.add(root);
    return { root, star };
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

    // 1. Full-map painterly snow blanket with frozen ice rivers & cleared roads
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

    // 2. Subtle snowdrifts flanking bridge ends
    for (const br of map.bridges ?? []) {
      const sideX = -Math.sin(br.angle) * 2.5;
      const sideZ = Math.cos(br.angle) * 2.5;
      this.addSnowDrift(this.mapDecoGroup, br.x + sideX, br.z + sideZ, 1.35, 0.34);
      this.addSnowDrift(this.mapDecoGroup, br.x - sideX, br.z - sideZ, 1.25, 0.32);
    }

    // 3. Snowdrifts, snow caps & occasional fairy lights on multi-sprite obstacles (trees, rocks, pillars)
    for (let i = 0; i < map.obstacles.length; i++) {
      const obs = map.obstacles[i];
      const hash = Math.abs((obs.q ?? i) * 73 + (obs.r ?? i * 3) * 137 + i * 19);
      const baseAng = ((hash % 360) * Math.PI) / 180;
      const jitter = 0.92 + ((i * 37) % 10) * 0.025;
      const jitterA = 0.92 + (((hash + 11) * 29) % 10) * 0.022;

      if (obs.kind === 'tree' || obs.kind === 'rock') {
        this.addSnowDrift(this.mapDecoGroup, obs.x, obs.z, map.hexRadius * 1.02, obs.kind === 'tree' ? 0.34 : 0.44);
      } else {
        this.addSnowDrift(this.mapDecoGroup, obs.x, obs.z, obs.radius * 1.18, 0.42);
      }

      if (obs.kind === 'tree') {
        const mainSize = obs.radius * 3.85 * jitter;
        const mainBill = new THREE.Group();
        mainBill.position.set(obs.x + Math.cos(baseAng) * 0.22, 0, obs.z + Math.sin(baseAng) * 0.22);
        this.addSnowCapBillboard(mainBill, this.snowCapTreeTex, mainSize * 0.88, mainSize * 0.48, mainSize * 0.72, 0.22);
        if (i % 4 === 0) {
          this.addBulbSprite(mainBill, -mainSize * 0.16, mainSize * 0.46, 0.28, BULB_PALETTE[0], 0.78, i * 0.7, 2.2);
          this.addBulbSprite(mainBill, mainSize * 0.14, mainSize * 0.56, 0.28, BULB_PALETTE[2], 0.72, i * 1.1, 2.5);
          this.addBulbSprite(mainBill, 0.02, mainSize * 0.34, 0.28, BULB_PALETTE[1], 0.72, i * 1.5, 2.1);
        }
        this.billboards.push(mainBill);
        this.mapDecoGroup.add(mainBill);

        const secSize = obs.radius * 3.15 * jitterA;
        const secBill = new THREE.Group();
        secBill.position.set(
          obs.x + Math.cos(baseAng + 0.35) * 0.92,
          0,
          obs.z + Math.sin(baseAng + 0.35) * 0.92,
        );
        this.addSnowCapBillboard(secBill, this.snowCapTreeTex, secSize * 0.88, secSize * 0.48, secSize * 0.72, 0.22);
        this.billboards.push(secBill);
        this.mapDecoGroup.add(secBill);
      } else if (obs.kind === 'rock') {
        const size = obs.radius * 3.15 * jitter;
        const bill = new THREE.Group();
        bill.position.set(obs.x + Math.cos(baseAng) * 0.20, 0, obs.z + Math.sin(baseAng) * 0.20);
        this.addSnowCapBillboard(bill, this.snowCapRockTex, size * 0.78, size * 0.38, size * 0.76, 0.22);
        this.billboards.push(bill);
        this.mapDecoGroup.add(bill);
      } else {
        const size = obs.radius * 3.1 * jitter;
        const bill = new THREE.Group();
        bill.position.set(obs.x, 0, obs.z);
        this.addSnowCapBillboard(bill, this.snowCapRockTex, size * 0.78, size * 0.38, size * 0.76, 0.22);
        this.billboards.push(bill);
        this.mapDecoGroup.add(bill);
      }
    }

    // 4. Snow caps, drifts & festive sparkles on upgraded neutral Map Objects
    for (let i = 0; i < (map.mapObjects?.length ?? 0); i++) {
      const obj = map.mapObjects[i];
      const spriteSize = obj.kind === 'mage_tower' ? 9.4 : obj.kind === 'obelisk_shard' ? 8.8 : 8.4;

      this.addSnowDrift(this.mapDecoGroup, obj.x, obj.z, 3.5, 0.45);

      const bill = new THREE.Group();
      bill.position.set(obj.x, 0, obj.z);
      this.addSnowCapBillboard(bill, this.snowCapRoofTex, spriteSize * 0.76, spriteSize * 0.36, spriteSize * 0.83, 0.26);
      this.addGarlandSpan(
        bill,
        -spriteSize * 0.28,
        spriteSize * 0.28,
        spriteSize * 0.54,
        0.62,
        0.28,
        5,
        0.78,
        i * 2,
      );
      this.billboards.push(bill);
      this.mapDecoGroup.add(bill);
    }

    // 5. Central Obelisk Holiday Dress-Up (9.2×11.0, snowdrifts, fairy ring & golden star)
    const ox = map.obeliskPos.x;
    const oz = map.obeliskPos.z;
    this.addSnowDrift(this.mapDecoGroup, ox + 1.8, oz + 0.6, 2.8, 0.5);
    this.addSnowDrift(this.mapDecoGroup, ox - 1.7, oz - 0.8, 2.6, 0.46);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r = 3.85;
      this.addBulbSprite(
        this.mapDecoGroup,
        ox + Math.cos(a) * r,
        0.85 + (i % 2) * 0.35,
        oz + Math.sin(a) * r,
        BULB_PALETTE[i % BULB_PALETTE.length],
        1.1,
        i * 0.65,
        2.5,
      );
    }

    const obBill = new THREE.Group();
    obBill.position.set(ox, 0, oz);
    this.addSnowCapBillboard(obBill, this.snowCapRockTex, 6.0, 2.6, 10.1, 0.26);
    this.billboards.push(obBill);
    this.mapDecoGroup.add(obBill);

    this.obeliskStar = new THREE.Mesh(
      createStarGeometry(1.22, 0.5, 0.3),
      new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.05,
        roughness: 0.3,
        metalness: 0.25,
      }),
    );
    this.obeliskStar.position.set(ox, 11.55, oz);
    this.mapDecoGroup.add(this.obeliskStar);

    const obHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.starGlowTex,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    obHalo.position.set(ox, 11.55, oz);
    obHalo.scale.set(5.6, 5.6, 1);
    this.mapDecoGroup.add(obHalo);

    // 6. Enlarged Castles (15.4×15.4), Watchtowers (6.8×6.8) & Decorated Mini Christmas Trees
    for (const corner of map.corners) {
      const cx = corner.castlePos.x;
      const cz = corner.castlePos.z;
      this.addSnowDrift(this.mapDecoGroup, cx, cz, 7.4, 0.56);

      const castleBill = new THREE.Group();
      castleBill.position.set(cx, 0, cz);
      // Two festive sagging garlands across the enlarged castle facade
      this.addGarlandSpan(castleBill, -5.0, 5.0, 9.8, 1.35, 0.34, 11, 1.12, corner.playerIndex);
      this.addGarlandSpan(castleBill, -5.6, 5.6, 5.9, 1.1, 0.34, 13, 1.04, corner.playerIndex + 2);
      // Crisp snow cap draped over the castle battlements
      this.addSnowCapBillboard(castleBill, this.snowCapRoofTex, 10.6, 4.5, 12.2, 0.28);
      this.billboards.push(castleBill);
      this.mapDecoGroup.add(castleBill);

      const towerBills: THREE.Group[] = [];
      for (let ti = 0; ti < corner.towerPositions.length; ti++) {
        const tp = corner.towerPositions[ti];
        this.addSnowDrift(this.mapDecoGroup, tp.x, tp.z, 2.9, 0.42);

        const tBill = new THREE.Group();
        tBill.position.set(tp.x, 0, tp.z);
        this.addGarlandSpan(tBill, -1.95, 1.95, 4.2, 0.6, 0.28, 5, 0.78, corner.playerIndex + ti);
        this.addSnowCapBillboard(tBill, this.snowCapRoofTex, 4.4, 2.1, 5.9, 0.24);
        this.billboards.push(tBill);
        this.mapDecoGroup.add(tBill);
        towerBills.push(tBill);
      }

      // Place mini Christmas tree cleanly to the side behind each castle (clear of 5x3 slots & towers)
      const len = Math.hypot(cx, cz) || 1;
      const outX = cx / len;
      const outZ = cz / len;
      const sideX = -outZ;
      const sideZ = outX;
      const treeX = cx + sideX * 9.0 + outX * 1.6;
      const treeZ = cz + sideZ * 9.0 + outZ * 1.6;
      const { root: treeRoot, star: starMesh } = this.buildMiniChristmasTree(
        this.mapDecoGroup,
        treeX,
        treeZ,
        corner.playerIndex,
      );

      this.castleRigs.push({
        playerIndex: corner.playerIndex,
        castleBill,
        towerBills,
        treeRoot,
        starMesh,
      });
    }
  }

  public dispose(): void {
    clearAndDisposeGroup(this.mapDecoGroup);
    disposeObject3D(this.group);
    this.glowTex.dispose();
    this.starGlowTex.dispose();
    this.flakeTex.dispose();
    this.snowCapTreeTex.dispose();
    this.snowCapRoofTex.dispose();
    this.snowCapRockTex.dispose();
  }
}

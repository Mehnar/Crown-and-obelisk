import * as THREE from 'three';
import { BALANCE, HERO_MAP, MAP_OBJECT_MAP, PLAYER_COLORS } from '@crown/data';
import type { WaypointTarget } from '@crown/data';
import type { ArenaMap, ClientSnapshot, MapObjectRuntimeState, Vec2 } from '../clientTypes.js';
import { clearAndDisposeGroup } from './dispose.js';
import { computeClientPreviewPath } from './hexPathPreview.js';
import { buildHexBridges } from './BridgeBuilder.js';

const envLoader = new THREE.TextureLoader();
const envCache = new Map<string, THREE.Texture>();
const envDepthMatCache = new Map<string, THREE.MeshDepthMaterial>();
let groundBumpTexCache: THREE.CanvasTexture | null = null;
let envContactShadowTexCache: THREE.CanvasTexture | null = null;
let mistWispTexCache: THREE.CanvasTexture | null = null;

function loadEnvTex(name: string): THREE.Texture {
  const existing = envCache.get(name);
  if (existing) return existing;
  const tex = envLoader.load(`/sprites/hd2d/${name}.png`);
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
  grad.addColorStop(0.0, 'rgba(5, 7, 11, 0.72)');
  grad.addColorStop(0.5, 'rgba(5, 7, 11, 0.34)');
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

  // Base muted grimdark highland turf gradient
  const grad = ctx.createRadialGradient(S / 2, S / 2, 80, S / 2, S / 2, S * 0.52);
  grad.addColorStop(0, '#414c3a');
  grad.addColorStop(0.55, '#333c2f');
  grad.addColorStop(0.88, '#262e25');
  grad.addColorStop(1, '#1b211c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  // Broad painterly damp peat mud & mossy slate patches
  for (let i = 0; i < 420; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const rad = Math.sqrt((i % 389) / 389) * (S * 0.48);
    const px = S / 2 + Math.cos(a) * rad;
    const py = S / 2 + Math.sin(a) * rad;
    const rw = 44 + (i % 72);
    const rh = 24 + (i % 46);
    ctx.fillStyle =
      i % 3 === 0
        ? 'rgba(44, 36, 28, 0.30)'
        : i % 3 === 1
          ? 'rgba(54, 64, 52, 0.24)'
          : 'rgba(28, 34, 28, 0.28)';
    ctx.beginPath();
    ctx.ellipse(px, py, rw, rh, (i % 11) * 0.32, 0, Math.PI * 2);
    ctx.fill();
  }

  // Worn dirt road trails connecting castles -> bridges -> objects -> Obelisk
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const drawTrail = (x0: number, z0: number, x1: number, z1: number, w: number) => {
    ctx.strokeStyle = 'rgba(46, 38, 29, 0.44)';
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(toU(x0), toV(z0));
    ctx.lineTo(toU(x1), toV(z1));
    ctx.stroke();
    ctx.strokeStyle = 'rgba(72, 62, 48, 0.24)';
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

  // Fine muted grass tufts, crushed rock & soil grain
  for (let i = 0; i < 4200; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const rad = Math.sqrt((i % 1999) / 1999) * (S * 0.49);
    const px = S / 2 + Math.cos(a) * rad;
    const py = S / 2 + Math.sin(a) * rad;
    const rw = 6 + (i % 16);
    const rh = 3 + (i % 9);
    ctx.fillStyle =
      i % 5 === 0
        ? 'rgba(84, 92, 66, 0.16)'
        : i % 5 === 1
          ? 'rgba(30, 34, 28, 0.24)'
          : i % 5 === 2
            ? 'rgba(62, 54, 42, 0.18)'
            : 'rgba(74, 84, 62, 0.14)';
    ctx.beginPath();
    ctx.ellipse(px, py, rw, rh, (i % 7) * 0.42, 0, Math.PI * 2);
    ctx.fill();
  }

  // Dark weathered flagstone courtyard pads under castles
  const drawFlagstonePad = (wx: number, wz: number, worldR: number, rimWidth: number) => {
    const cx = toU(wx);
    const cy = toV(wz);
    const pr = (worldR / (R * 2)) * S;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, pr, 0, Math.PI * 2);
    ctx.fillStyle = '#4a4f55';
    ctx.fill();
    ctx.clip();

    // Stone slab grid lines inside pad
    ctx.strokeStyle = 'rgba(20, 24, 28, 0.55)';
    ctx.lineWidth = 3;
    const step = 30;
    for (let y = cy - pr; y <= cy + pr; y += step) {
      ctx.beginPath();
      ctx.moveTo(cx - pr, y);
      ctx.lineTo(cx + pr, y);
      ctx.stroke();
      const offset = (Math.round((y - cy) / step) % 2) * (step * 0.5);
      for (let x = cx - pr + offset; x <= cx + pr; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + step);
        ctx.stroke();
      }
    }
    // Wet mossy grime vignette inside courtyard
    const vg = ctx.createRadialGradient(cx, cy, pr * 0.25, cx, cy, pr);
    vg.addColorStop(0, 'rgba(92, 98, 106, 0.14)');
    vg.addColorStop(1, 'rgba(22, 26, 30, 0.48)');
    ctx.fillStyle = vg;
    ctx.fillRect(cx - pr, cy - pr, pr * 2, pr * 2);
    ctx.restore();

    ctx.strokeStyle = '#272b30';
    ctx.lineWidth = rimWidth;
    ctx.beginPath();
    ctx.arc(cx, cy, pr, 0, Math.PI * 2);
    ctx.stroke();
  };

  for (const corner of map.corners) {
    drawFlagstonePad(corner.castlePos.x, corner.castlePos.z, 8.6, 10);
  }

  // Dark stormy river & central moat ring
  const riverAndBridgeTiles = map.hexTiles.filter((t) => t.kind === 'river' || t.kind === 'bridge');
  // 1) Wet mud bank rim
  ctx.fillStyle = '#2e2820';
  for (const t of riverAndBridgeTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 1.24);
    ctx.fill();
  }
  // 2) Dark slate shallows
  ctx.fillStyle = '#223944';
  for (const t of riverAndBridgeTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 1.12);
    ctx.fill();
  }
  // 3) Deep stormy channel
  ctx.fillStyle = '#132431';
  for (const t of riverAndBridgeTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 0.98);
    ctx.fill();
  }
  // 4) Restrained cold water ripples
  ctx.strokeStyle = 'rgba(148, 184, 210, 0.22)';
  ctx.lineWidth = 3;
  for (const t of riverAndBridgeTiles) {
    const cx = toU(t.x);
    const cy = toV(t.z);
    const phase = (t.q * 13 + t.r * 7) % 5;
    ctx.beginPath();
    ctx.arc(cx + (phase - 2) * 5, cy + ((phase % 3) - 1) * 6, pxHexR * 0.35, 0.2, 2.2);
    ctx.stroke();
  }

  // Neutral object island weathered stone plazas
  for (const obj of map.mapObjects ?? []) {
    drawFlagstonePad(obj.x, obj.z, 4.8, 8);
  }

  // Central dark basalt Obelisk plaza
  const pRad = (8.2 / (R * 2)) * S;
  drawFlagstonePad(0, 0, 8.2, 10);
  ctx.fillStyle = 'rgba(42, 49, 58, 0.62)';
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, pRad, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(92, 174, 218, 0.38)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, pRad - 22, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = '#63707f';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, pRad, 0, Math.PI * 2);
  ctx.stroke();

  // Subtle bronze-ivory etched hex grid drawn 1-to-1 from map.hexTiles
  ctx.strokeStyle = 'rgba(202, 184, 146, 0.14)';
  ctx.lineWidth = 1.6;
  for (const tile of map.hexTiles) {
    if (tile.kind === 'river') continue;
    drawHexPath(ctx, toU(tile.x), toV(tile.z), pxHexR);
    ctx.stroke();
  }

  // Small dark pebbles & muted dry grass tufts on arena tiles (NO bright wildflowers!)
  for (let i = 0; i < map.hexTiles.length; i++) {
    const t = map.hexTiles[i];
    if (t.kind !== 'arena') continue;
    const h = Math.abs(t.q * 31 + t.r * 17);
    if (h % 3 === 0) {
      const fx = toU(t.x) + ((i % 7) - 3) * 6;
      const fy = toV(t.z) + ((i % 5) - 2) * 6;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(66, 72, 68, 0.55)' : 'rgba(92, 96, 86, 0.42)';
      ctx.beginPath();
      ctx.ellipse(fx, fy, 4 + (i % 4), 2.5 + (i % 3), (i % 6) * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (h % 5 === 0) {
      const tx = toU(t.x) + ((i % 9) - 4) * 5;
      const ty = toV(t.z) + ((i % 7) - 3) * 5;
      ctx.strokeStyle = 'rgba(96, 98, 68, 0.36)';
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
  private cloudsGroup = new THREE.Group();
  private slotMeshes: Array<{ slotIndex: number; mesh: THREE.Mesh; ring: THREE.Mesh }> = [];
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

  private obeliskBillboard: THREE.Group;
  private obeliskRing: THREE.Mesh;
  private obeliskProgressMesh: THREE.Mesh;
  private obeliskCollider: THREE.Mesh;
  private suddenDeathRing: THREE.Mesh;
  private dustPoints: THREE.Points;

  constructor() {
    this.group.add(this.bridgesGroup);
    this.group.add(this.obstaclesGroup);
    this.group.add(this.mapObjectsGroup);
    this.group.add(this.slotsGroup);
    this.group.add(this.arrowsGroup);
    this.group.add(this.movePreviewGroup);
    this.group.add(this.cloudsGroup);

    // Overcast twilight sky dome
    const skyGeo = new THREE.SphereGeometry(280, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x0d141c) },
        midColor: { value: new THREE.Color(0x1a2530) },
        horizonColor: { value: new THREE.Color(0x293542) },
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
      color: 0x324252,
      transparent: true,
      opacity: 0.16,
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
      new THREE.PointsMaterial({ color: 0x9aa8b8, size: 0.28, transparent: true, opacity: 0.26, depthWrite: false }),
    );
    this.group.add(this.dustPoints);

    // Ancient Runic Obelisk billboard standee with silhouette cast shadow
    this.obeliskBillboard = new THREE.Group();
    const obShadow = new THREE.Mesh(
      new THREE.CircleGeometry(3.8, 20),
      new THREE.MeshBasicMaterial({ map: getEnvContactShadowTex(), transparent: true, opacity: 0.78, depthWrite: false }),
    );
    obShadow.rotation.x = -Math.PI / 2;
    obShadow.position.y = 0.06;
    this.group.add(obShadow);

    const obTex = loadEnvTex('obelisk_hd2d');
    const obPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(7.8, 9.4),
      new THREE.MeshStandardMaterial({
        map: obTex,
        color: 0xb8c2cc,
        alphaTest: 0.42,
        roughness: 0.88,
        side: THREE.DoubleSide,
      }),
    );
    obPlane.position.y = 4.55;
    obPlane.castShadow = true;
    obPlane.customDepthMaterial = loadEnvDepthMat('obelisk_hd2d', obTex);
    this.obeliskBillboard.add(obPlane);
    this.group.add(this.obeliskBillboard);

    this.obeliskCollider = new THREE.Mesh(
      new THREE.CylinderGeometry(5.5, 5.5, 9.5, 10),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this.obeliskCollider.position.y = 4.75;
    this.obeliskCollider.userData = { isObelisk: true };
    this.group.add(this.obeliskCollider);

    // Obelisk capture radius ring + progress fill
    const ringGeo = new THREE.RingGeometry(7.15, 7.62, 48);
    ringGeo.rotateX(-Math.PI / 2);
    this.obeliskRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.58, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.obeliskRing.position.y = 0.1;
    this.group.add(this.obeliskRing);

    const progGeo = new THREE.CircleGeometry(7.15, 48);
    progGeo.rotateX(-Math.PI / 2);
    this.obeliskProgressMesh = new THREE.Mesh(
      progGeo,
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.2, side: THREE.DoubleSide }),
    );
    this.obeliskProgressMesh.position.y = 0.07;
    this.obeliskProgressMesh.scale.set(0.01, 0.01, 0.01);
    this.group.add(this.obeliskProgressMesh);

    this.suddenDeathRing = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.0, 64),
      new THREE.MeshBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 0.95, side: THREE.DoubleSide }),
    );
    this.suddenDeathRing.visible = false;
    this.group.add(this.suddenDeathRing);
  }

  public syncMap(map: ArenaMap, selfPlayerIndex: number): void {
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
      new THREE.MeshStandardMaterial({ color: 0x26292e, roughness: 0.96, flatShading: true }),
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
      bumpScale: 0.24,
      roughness: 0.93,
      metalness: 0.03,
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
      new THREE.MeshStandardMaterial({ color: 0x31353b, roughness: 0.92, flatShading: true }),
    );
    trim.rotation.x = Math.PI / 2;
    trim.position.y = -0.32;
    trim.userData.isIsland = true;
    this.group.add(trim);

    // Extended misty borderland floor grounding the plateau in a highland gorge
    const borderland = new THREE.Mesh(
      new THREE.CircleGeometry(240, 48),
      new THREE.MeshStandardMaterial({ color: 0x141b22, roughness: 1.0, metalness: 0.0 }),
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
    for (let i = 0; i < map.obstacles.length; i++) {
      const obs = map.obstacles[i];
      const texName = obs.kind === 'rock' ? 'obs_rock' : obs.kind === 'pillar' ? 'obs_pillar' : 'obs_tree';
      const tex = loadEnvTex(texName);
      const jitter = 0.92 + ((i * 37) % 10) * 0.025;
      const size = (obs.kind === 'tree' ? obs.radius * 3.55 : obs.kind === 'pillar' ? obs.radius * 3.1 : obs.radius * 2.55) * jitter;

      const root = new THREE.Group();
      root.position.set(obs.x, 0, obs.z);

      const shadow = new THREE.Mesh(
        new THREE.CircleGeometry(obs.radius * 1.24, 16),
        new THREE.MeshBasicMaterial({ map: getEnvContactShadowTex(), transparent: true, opacity: 0.72, depthWrite: false }),
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.05;
      root.add(shadow);

      const bill = new THREE.Group();
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(size, size),
        new THREE.MeshStandardMaterial({
          map: tex,
          color: 0xb8c2cc,
          alphaTest: 0.42,
          roughness: 0.88,
          side: THREE.DoubleSide,
        }),
      );
      mesh.position.y = size * 0.46;
      mesh.castShadow = true;
      mesh.customDepthMaterial = loadEnvDepthMat(texName, tex);
      if (i % 2 === 1) mesh.scale.x = -1;
      bill.add(mesh);
      root.add(bill);

      this.obstacleBillboards.push(bill);
      this.obstaclesGroup.add(root);
    }
  }

  private rebuildMapObjects(map: ArenaMap): void {
    clearAndDisposeGroup(this.mapObjectsGroup);
    this.mapObjectVisuals = [];

    for (const obj of map.mapObjects ?? []) {
      const def = MAP_OBJECT_MAP[obj.kind];
      if (!def) continue;

      const root = new THREE.Group();
      root.position.set(obj.x, 0, obj.z);

      const shadow = new THREE.Mesh(
        new THREE.CircleGeometry(3.2, 18),
        new THREE.MeshBasicMaterial({ map: getEnvContactShadowTex(), transparent: true, opacity: 0.72, depthWrite: false }),
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.05;
      root.add(shadow);

      const ringGeo = new THREE.RingGeometry(obj.captureRadius - 0.38, obj.captureRadius, 40);
      ringGeo.rotateX(-Math.PI / 2);
      const ring = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(def.color).getHex(),
          transparent: true,
          opacity: 0.58,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      ring.position.y = 0.1;
      root.add(ring);

      const progGeo = new THREE.CircleGeometry(obj.captureRadius - 0.38, 40);
      progGeo.rotateX(-Math.PI / 2);
      const progressMesh = new THREE.Mesh(
        progGeo,
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(def.color).getHex(),
          transparent: true,
          opacity: 0.18,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      progressMesh.position.y = 0.07;
      progressMesh.scale.set(0.01, 1, 0.01);
      root.add(progressMesh);

      const billboard = new THREE.Group();
      const tex = loadEnvTex(def.spriteId);
      const spriteSize = obj.kind === 'mage_tower' ? 7.6 : obj.kind === 'obelisk_shard' ? 7.2 : 6.4;
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(spriteSize, spriteSize),
        new THREE.MeshStandardMaterial({
          map: tex,
          color: 0xb8c2cc,
          alphaTest: 0.42,
          roughness: 0.88,
          side: THREE.DoubleSide,
        }),
      );
      plane.position.y = spriteSize * 0.46;
      plane.castShadow = true;
      plane.customDepthMaterial = loadEnvDepthMat(def.spriteId, tex);
      billboard.add(plane);
      root.add(billboard);

      const collider = new THREE.Mesh(
        new THREE.CylinderGeometry(3.8, 3.8, spriteSize + 0.8, 10),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      collider.position.y = spriteSize * 0.45;
      collider.userData = { isMapObject: true, objectId: obj.id, objectKind: obj.kind };
      root.add(collider);

      const labelText = `${def.icon} ${def.shortName}`;
      const labelSprite = createObjectLabelSprite(labelText, def.color);
      labelSprite.position.set(0, spriteSize + 1.1, 0);
      root.add(labelSprite);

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
  }

  public getMapObjectPickables(): THREE.Object3D[] {
    return [...this.mapObjectVisuals.map((v) => v.collider), this.obeliskCollider];
  }

  private rebuildSlots(map: ArenaMap, selfPlayerIndex: number): void {
    clearAndDisposeGroup(this.slotsGroup);
    this.slotMeshes = [];
    const corner = map.corners[selfPlayerIndex];
    if (!corner) return;

    const fillR = map.hexRadius * 0.89;
    const innerRingR = map.hexRadius * 0.81;
    const outerRingR = map.hexRadius * 0.92;

    for (const slot of corner.slots) {
      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(fillR, 6),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.14, side: THREE.DoubleSide }),
      );
      disc.rotation.x = -Math.PI / 2;
      disc.rotation.z = Math.PI / 6;
      disc.position.set(slot.x, 0.09, slot.z);
      disc.userData = { isSlot: true, slotIndex: slot.slotIndex };
      this.slotsGroup.add(disc);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(innerRingR, outerRingR, 6),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.65, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.rotation.z = Math.PI / 6;
      ring.position.set(slot.x, 0.11, slot.z);
      this.slotsGroup.add(ring);

      this.slotMeshes.push({ slotIndex: slot.slotIndex, mesh: disc, ring });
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
        fMat.color.setHex(0x38bdf8);
        fMat.opacity = 0.42;
        rMat.color.setHex(0xfde047);
        rMat.opacity = 1.0;
      } else if (this.fieldIsFull) {
        if (this.benchPlacementActive && isOccupied) {
          fMat.color.setHex(0x38bdf8);
          fMat.opacity = 0.14;
          rMat.color.setHex(0x38bdf8);
          rMat.opacity = 0.72;
        } else if (!isOccupied) {
          fMat.color.setHex(0x94a3b8);
          fMat.opacity = 0.05;
          rMat.color.setHex(0x94a3b8);
          rMat.opacity = 0.32;
        } else {
          fMat.color.setHex(0x94a3b8);
          fMat.opacity = 0.08;
          rMat.color.setHex(0x94a3b8);
          rMat.opacity = 0.45;
        }
      } else if (this.placementReady) {
        fMat.color.setHex(0xfbbf24);
        fMat.opacity = 0.24;
        rMat.color.setHex(0xfde047);
        rMat.opacity = 0.85;
      } else if (isHovered) {
        fMat.color.setHex(0xfbbf24);
        fMat.opacity = 0.22;
        rMat.color.setHex(0xfde68a);
        rMat.opacity = 0.8;
      } else {
        fMat.color.setHex(0xfbbf24);
        fMat.opacity = 0.12;
        rMat.color.setHex(0xfbbf24);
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
    return { x: 0, z: 0, ringR: snapshot.map.obeliskCaptureRadius };
  }

  public updateRouteArrows(
    snapshot: ClientSnapshot,
    selectedHeroUids: Set<string>,
  ): void {
    if (snapshot.phase !== 'PLANNING') {
      if (this.routesKey !== '') {
        this.routesKey = '';
        clearAndDisposeGroup(this.arrowsGroup);
      }
      return;
    }

    const ownsCarpet = (snapshot.mapObjectStates ?? []).some(
      (o) => o.kind === 'magic_carpet' && o.ownerPlayerId === snapshot.self.id,
    );
    const selKey = [...selectedHeroUids].sort().join(',');
    const newKey =
      `${snapshot.map.seed}|${snapshot.round}|${snapshot.self.playerIndex}|${ownsCarpet ? 1 : 0}|${selKey}|` +
      snapshot.self.heroes
        .filter((s) => s.slotIndex !== null)
        .map((s) => `${s.uid}:${s.slotIndex}:${JSON.stringify(s.waypoints ?? [])}`)
        .join(',');
    if (newKey === this.routesKey) return;
    this.routesKey = newKey;

    clearAndDisposeGroup(this.arrowsGroup);

    const corner = snapshot.map.corners[snapshot.self.playerIndex];
    if (!corner) return;

    const drawnBadges = new Set<string>();

    for (const h of snapshot.self.heroes) {
      if (h.slotIndex === null) continue;
      const slot = corner.slots[h.slotIndex];
      const def = HERO_MAP[h.defId];
      if (!slot || !def) continue;

      const isSelected = selectedHeroUids.has(h.uid);
      const isFlying = def.movementType === 'flying' || ownsCarpet;
      const wps: WaypointTarget[] =
        h.waypoints && h.waypoints.length > 0 ? h.waypoints.slice(0, BALANCE.maxWaypoints) : [{ kind: 'obelisk' }];

      const WP_COLORS = [0xfbbf24, 0xe879f9, 0x38bdf8, 0x4ade80] as const;
      const WP_HEX = ['#fbbf24', '#e879f9', '#38bdf8', '#4ade80'] as const;

      let curX = slot.x;
      let curZ = slot.z;

      for (let wi = 0; wi < wps.length; wi++) {
        const wp = wps[wi];
        const target = this.resolveWpPos(snapshot, wp);
        const color = wi === 0 ? (isFlying ? 0x38bdf8 : WP_COLORS[0]) : WP_COLORS[wi % WP_COLORS.length];
        const opacity = isSelected ? 0.96 : 0.48;

        const pts: Vec2[] = isFlying
          ? [{ x: curX, z: curZ }, { x: target.x, z: target.z }]
          : computeClientPreviewPath(snapshot.map, curX, curZ, target.x, target.z);

        const segMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity });
        const segLenTotal = pts.reduce(
          (acc, p, idx) => (idx === 0 ? 0 : acc + Math.hypot(p.x - pts[idx - 1].x, p.z - pts[idx - 1].z)),
          0,
        );

        if (segLenTotal > 2.2) {
          const stepDist = isSelected ? 2.7 : 4.2;
          let accum = stepDist * 0.6;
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
              const py = isFlying
                ? 0.9 + Math.sin(Math.min(1, t) * Math.PI) * 1.45
                : wi === 0 ? 0.28 : 0.34;
              const cone = new THREE.Mesh(
                new THREE.ConeGeometry(isSelected ? 0.44 : 0.32, isSelected ? 1.0 : 0.72, 3),
                segMat,
              );
              cone.scale.set(1.0, 1.0, 0.32);
              cone.rotation.x = Math.PI / 2;
              cone.rotation.z = -ang;
              cone.position.set(px, py, pz);
              this.arrowsGroup.add(cone);
              along += stepDist;
            }
            accum = Math.max(0.4, along - slen);
          }
        }

        // Numbered ①..④ waypoint ring & sprite badge for selected heroes
        if (isSelected) {
          const bk = `${wi}:${Math.round(target.x)}:${Math.round(target.z)}`;
          if (!drawnBadges.has(bk)) {
            drawnBadges.add(bk);
            const ring = new THREE.Mesh(
              new THREE.RingGeometry(Math.max(1.2, target.ringR - 0.5), Math.max(1.6, target.ringR + 0.1), 32),
              new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.78, side: THREE.DoubleSide }),
            );
            ring.rotation.x = -Math.PI / 2;
            ring.position.set(target.x, 0.16 + wi * 0.04, target.z);
            this.arrowsGroup.add(ring);

            const badge = new THREE.Sprite(
              new THREE.SpriteMaterial({
                map: getBadgeTexture(String(wi + 1), WP_HEX[wi % WP_HEX.length]),
                transparent: true,
                depthTest: false,
              }),
            );
            badge.scale.set(2.2, 2.2, 1);
            badge.position.set(target.x + (wi % 2 === 1 ? 1.6 : wi >= 2 ? -1.6 : 0), 3.4 + (wi >= 2 ? 0.5 : 0), target.z);
            this.arrowsGroup.add(badge);
          }
        }

        curX = target.x;
        curZ = target.z;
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

    let colorHex = 0x38bdf8;
    if (contested) {
      colorHex = 0xf59e0b;
    } else if (ownerPlayerIndex !== null) {
      colorHex = new THREE.Color(PLAYER_COLORS[ownerPlayerIndex] ?? '#38bdf8').getHex();
    } else if (capturingPlayerIndex !== null) {
      colorHex = new THREE.Color(PLAYER_COLORS[capturingPlayerIndex] ?? '#38bdf8').getHex();
    }

    (this.obeliskRing.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
    (this.obeliskProgressMesh.material as THREE.MeshBasicMaterial).color.setHex(colorHex);

    const s = Math.max(0.01, ownerPlayerIndex !== null ? 1 : progress);
    this.obeliskProgressMesh.scale.set(s, 1, s);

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

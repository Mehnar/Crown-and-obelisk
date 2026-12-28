import * as THREE from 'three';
import { HERO_MAP, MAP_OBJECT_MAP, PLAYER_COLORS } from '@crown/data';
import type { WaypointTarget } from '@crown/data';
import type { ArenaMap, ClientSnapshot, MapObjectRuntimeState, Vec2 } from '../clientTypes.js';
import { clearAndDisposeGroup } from './dispose.js';
import { computeClientPreviewPath } from './hexPathPreview.js';

const envLoader = new THREE.TextureLoader();
const envCache = new Map<string, THREE.Texture>();
function loadEnvTex(name: string): THREE.Texture {
  const existing = envCache.get(name);
  if (existing) return existing;
  const tex = envLoader.load(`/sprites/hd2d/${name}.png`);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  envCache.set(name, tex);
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
 * Generates a rich 1024x1024 illustrated battlefield texture aligned 1-to-1 with world coordinates:
 * meadow grass, roads, winding river & moat ring, stone object pads, etched hex grid & wildflowers.
 */
function buildIllustratedBattlefieldTexture(map: ArenaMap): THREE.CanvasTexture {
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const R = map.arenaRadius + 1.4;
  const toU = (wx: number) => ((wx + R) / (R * 2)) * S;
  const toV = (wz: number) => ((wz + R) / (R * 2)) * S;
  const pxHexR = (map.hexRadius / (R * 2)) * S;

  // Base warm sunlit meadow radial gradient
  const grad = ctx.createRadialGradient(S / 2, S / 2, 40, S / 2, S / 2, S * 0.52);
  grad.addColorStop(0, '#6a964e');
  grad.addColorStop(0.55, '#4e793e');
  grad.addColorStop(0.92, '#3a5f32');
  grad.addColorStop(1, '#2a4526');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  // Painterly grass dabs (deterministic!)
  for (let i = 0; i < 1800; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const rad = Math.sqrt((i % 997) / 997) * (S * 0.48);
    const px = S / 2 + Math.cos(a) * rad;
    const py = S / 2 + Math.sin(a) * rad;
    const rw = 10 + (i % 15);
    const rh = 5 + (i % 8);
    ctx.fillStyle =
      i % 4 === 0
        ? 'rgba(148, 198, 92, 0.22)'
        : i % 4 === 1
          ? 'rgba(42, 74, 34, 0.22)'
          : 'rgba(116, 164, 72, 0.16)';
    ctx.beginPath();
    ctx.ellipse(px, py, rw, rh, (i % 7) * 0.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Soft castle courtyard stone pads
  for (const corner of map.corners) {
    const x2 = toU(corner.castlePos.x);
    const y2 = toV(corner.castlePos.z);
    ctx.fillStyle = '#8b816d';
    ctx.strokeStyle = '#574f40';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(x2, y2, (8.6 / (R * 2)) * S, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Winding river & central moat ring (multi-layered banks -> shallow aqua -> deep water -> foam ripples)
  const riverAndBridgeTiles = map.hexTiles.filter((t) => t.kind === 'river' || t.kind === 'bridge');
  // 1) Earthy dark river bank rim
  ctx.fillStyle = '#5c4d35';
  for (const t of riverAndBridgeTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 1.24);
    ctx.fill();
  }
  // 2) Shallow sandy-aqua shore
  ctx.fillStyle = '#388e9c';
  for (const t of riverAndBridgeTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 1.12);
    ctx.fill();
  }
  // 3) Deep vibrant cerulean river channel
  ctx.fillStyle = '#1b5d88';
  for (const t of riverAndBridgeTiles) {
    drawHexPath(ctx, toU(t.x), toV(t.z), pxHexR * 0.98);
    ctx.fill();
  }
  // 4) Crisp water highlight ripples
  ctx.strokeStyle = 'rgba(186, 230, 253, 0.38)';
  ctx.lineWidth = 2;
  for (const t of riverAndBridgeTiles) {
    const cx = toU(t.x);
    const cy = toV(t.z);
    const phase = (t.q * 13 + t.r * 7) % 5;
    ctx.beginPath();
    ctx.arc(cx + (phase - 2) * 2.5, cy + ((phase % 3) - 1) * 3, pxHexR * 0.35, 0.2, 2.2);
    ctx.stroke();
  }

  // Neutral object island stone plazas
  for (const obj of map.mapObjects ?? []) {
    const ox = toU(obj.x);
    const oy = toV(obj.z);
    const padR = (4.8 / (R * 2)) * S;
    ctx.fillStyle = '#8b8370';
    ctx.strokeStyle = '#4e4637';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(ox, oy, padR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(226, 212, 180, 0.28)';
    ctx.beginPath();
    ctx.arc(ox, oy, padR * 0.72, 0, Math.PI * 2);
    ctx.fill();
  }

  // Central ancient runic Obelisk stone plaza
  const pRad = (8.2 / (R * 2)) * S;
  ctx.fillStyle = '#6f7782';
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, pRad, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 3;
  ctx.globalAlpha = 0.48;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, pRad - 11, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, pRad, 0, Math.PI * 2);
  ctx.stroke();

  // Subtle etched warm-ivory hex grid drawn 1-to-1 from map.hexTiles
  ctx.strokeStyle = 'rgba(255, 244, 200, 0.14)';
  ctx.lineWidth = 1.25;
  for (const tile of map.hexTiles) {
    if (tile.kind === 'river') continue;
    drawHexPath(ctx, toU(tile.x), toV(tile.z), pxHexR);
    ctx.stroke();
  }

  // Wildflowers sprinkled safely on arena meadow tiles
  const flCols = ['#fef08a', '#fbcfe8', '#e0f2fe', '#ffffff'];
  for (let i = 0; i < map.hexTiles.length; i++) {
    const t = map.hexTiles[i];
    if (t.kind !== 'arena' || (Math.abs(t.q * 31 + t.r * 17) % 5) !== 0) continue;
    const fx = toU(t.x) + ((i % 7) - 3) * 2.5;
    const fy = toV(t.z) + ((i % 5) - 2) * 2.5;
    ctx.fillStyle = flCols[i % flCols.length];
    ctx.beginPath();
    ctx.arc(fx, fy, 2.2, 0, Math.PI * 2);
    ctx.fill();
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

    // Warm sunlit sky dome
    const skyGeo = new THREE.SphereGeometry(220, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x1f4b7a) },
        midColor: { value: new THREE.Color(0x4b7fa3) },
        horizonColor: { value: new THREE.Color(0xe6c897) },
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

    // Soft clouds below/around horizon
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.95,
      flatShading: true,
      transparent: true,
      opacity: 0.66,
    });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const dist = 68 + (i % 3) * 16;
      const cloud = new THREE.Group();
      for (let p = 0; p < 3; p++) {
        const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(3.5 + (p === 1 ? 1.5 : 0), 0), cloudMat);
        puff.scale.set(1.4, 0.55, 1.0);
        puff.position.set((p - 1) * 3.2, p === 1 ? 0.8 : 0, 0);
        cloud.add(puff);
      }
      cloud.position.set(Math.cos(a) * dist, -6 - (i % 3) * 2.5, Math.sin(a) * dist);
      cloud.rotation.y = a + Math.PI / 2;
      this.cloudsGroup.add(cloud);
    }

    // Floating sunlit pollen / golden motes
    const count = 90;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 48;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = 1.2 + Math.random() * 12;
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dustPoints = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({ color: 0xfef08a, size: 0.42, transparent: true, opacity: 0.58 }),
    );
    this.group.add(this.dustPoints);

    // HD-2D Ancient Runic Obelisk billboard standee!
    this.obeliskBillboard = new THREE.Group();
    const obShadow = new THREE.Mesh(
      new THREE.CircleGeometry(3.4, 20),
      new THREE.MeshBasicMaterial({ color: 0x05080f, transparent: true, opacity: 0.34, depthWrite: false }),
    );
    obShadow.rotation.x = -Math.PI / 2;
    obShadow.position.y = 0.06;
    this.group.add(obShadow);

    const obTex = loadEnvTex('obelisk_hd2d');
    const obPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(7.8, 9.4),
      new THREE.MeshStandardMaterial({
        map: obTex,
        alphaTest: 0.42,
        roughness: 0.72,
        side: THREE.DoubleSide,
      }),
    );
    obPlane.position.y = 4.55;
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
    const ringGeo = new THREE.RingGeometry(7.15, 7.68, 48);
    ringGeo.rotateX(-Math.PI / 2);
    this.obeliskRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72, side: THREE.DoubleSide }),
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
      new THREE.CylinderGeometry(map.arenaRadius + 1.4, map.arenaRadius - 0.6, 2.6, 56),
      new THREE.MeshStandardMaterial({ color: 0x5c5345, roughness: 0.94, flatShading: true }),
    );
    rimCylinder.position.y = -1.34;
    rimCylinder.receiveShadow = true;
    rimCylinder.userData.isIsland = true;
    this.group.add(rimCylinder);

    const battlefieldTex = buildIllustratedBattlefieldTexture(map);
    const discGeo = new THREE.CircleGeometry(map.arenaRadius + 1.4, 72);
    const discMat = new THREE.MeshStandardMaterial({
      map: battlefieldTex,
      roughness: 0.95,
      metalness: 0.02,
    });
    discMat.userData.ownedTexture = battlefieldTex;
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.01;
    disc.receiveShadow = true;
    disc.userData.isIsland = true;
    this.group.add(disc);

    const trim = new THREE.Mesh(
      new THREE.TorusGeometry(map.arenaRadius + 1.2, 0.9, 6, 56),
      new THREE.MeshStandardMaterial({ color: 0x6b604e, roughness: 0.9, flatShading: true }),
    );
    trim.rotation.x = Math.PI / 2;
    trim.position.y = -0.35;
    trim.userData.isIsland = true;
    this.group.add(trim);

    const cliff = new THREE.Mesh(
      new THREE.ConeGeometry(map.arenaRadius - 0.8, 22, 24),
      new THREE.MeshStandardMaterial({ color: 0x4b4034, roughness: 0.98, flatShading: true }),
    );
    cliff.rotation.x = Math.PI;
    cliff.position.y = -12.6;
    cliff.userData.isIsland = true;
    this.group.add(cliff);
  }

  private rebuildBridges(map: ArenaMap): void {
    clearAndDisposeGroup(this.bridgesGroup);
    const deckMat = new THREE.MeshStandardMaterial({ color: 0xa47142, roughness: 0.85, flatShading: true });
    const plankMat = new THREE.MeshStandardMaterial({ color: 0x734b28, roughness: 0.9, flatShading: true });
    const curbMat = new THREE.MeshStandardMaterial({ color: 0x5c3c20, roughness: 0.92, flatShading: true });

    for (const br of map.bridges ?? []) {
      const bg = new THREE.Group();
      bg.position.set(br.x, 0.06, br.z);
      // Orient bridge deck across the river along br.angle (World X-Z plane)
      bg.rotation.y = -br.angle;

      // Wide seamless timber deck that overlaps cleanly across both river hexes and adjoining banks
      const deckLen = map.hexRadius * 2.55;
      const deckWid = map.hexRadius * 1.92;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(deckLen, 0.22, deckWid), deckMat);
      deck.receiveShadow = true;
      bg.add(deck);

      // Transverse wooden planks for crisp HD-2D texture
      for (let p = -3; p <= 3; p++) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.25, deckWid - 0.14), plankMat);
        slat.position.x = p * (deckLen / 7.2);
        bg.add(slat);
      }

      // Low carved stone/timber curb edges (keeps 2-hex crossings looking unified!)
      const curbZ = deckWid * 0.48;
      for (const s of [-1, 1]) {
        const curb = new THREE.Mesh(new THREE.BoxGeometry(deckLen, 0.34, 0.22), curbMat);
        curb.position.set(0, 0.12, s * curbZ);
        bg.add(curb);
      }

      this.bridgesGroup.add(bg);
    }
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
        new THREE.CircleGeometry(obs.radius * 1.12, 16),
        new THREE.MeshBasicMaterial({ color: 0x05080f, transparent: true, opacity: 0.34, depthWrite: false }),
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.05;
      root.add(shadow);

      const bill = new THREE.Group();
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(size, size),
        new THREE.MeshStandardMaterial({
          map: tex,
          alphaTest: 0.42,
          roughness: 0.88,
          side: THREE.DoubleSide,
        }),
      );
      mesh.position.y = size * 0.46;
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
        new THREE.CircleGeometry(2.9, 18),
        new THREE.MeshBasicMaterial({ color: 0x05080f, transparent: true, opacity: 0.36, depthWrite: false }),
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.05;
      root.add(shadow);

      const ringGeo = new THREE.RingGeometry(obj.captureRadius - 0.42, obj.captureRadius, 40);
      ringGeo.rotateX(-Math.PI / 2);
      const ring = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(def.color).getHex(),
          transparent: true,
          opacity: 0.72,
          side: THREE.DoubleSide,
        }),
      );
      ring.position.y = 0.1;
      root.add(ring);

      const progGeo = new THREE.CircleGeometry(obj.captureRadius - 0.42, 40);
      progGeo.rotateX(-Math.PI / 2);
      const progressMesh = new THREE.Mesh(
        progGeo,
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(def.color).getHex(),
          transparent: true,
          opacity: 0.2,
          side: THREE.DoubleSide,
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
          alphaTest: 0.42,
          roughness: 0.76,
          side: THREE.DoubleSide,
        }),
      );
      plane.position.y = spriteSize * 0.46;
      billboard.add(plane);
      root.add(billboard);

      const collider = new THREE.Mesh(
        new THREE.CylinderGeometry(3.8, 3.8, spriteSize + 0.8, 10),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      collider.position.y = spriteSize * 0.45;
      collider.userData = { isMapObject: true, objectId: obj.id, objectKind: obj.kind };
      root.add(collider);

      this.mapObjectsGroup.add(root);
      this.mapObjectVisuals.push({ id: obj.id, root, billboard, ring, progressMesh, collider });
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
        h.waypoints && h.waypoints.length > 0 ? h.waypoints.slice(0, 2) : [{ kind: 'obelisk' }];

      let curX = slot.x;
      let curZ = slot.z;

      for (let wi = 0; wi < wps.length; wi++) {
        const wp = wps[wi];
        const target = this.resolveWpPos(snapshot, wp);
        const color = wi === 0 ? (isFlying ? 0x38bdf8 : 0xfbbf24) : 0xe879f9;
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

        // Numbered ① / ② waypoint ring & sprite badge for selected heroes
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
                map: getBadgeTexture(wi === 0 ? '1' : '2', wi === 0 ? '#fbbf24' : '#e879f9'),
                transparent: true,
                depthTest: false,
              }),
            );
            badge.scale.set(2.2, 2.2, 1);
            badge.position.set(target.x + (wi === 1 ? 1.6 : 0), 3.4, target.z);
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
    }
  }

  public updateSuddenDeath(_active: boolean, _radius: number): void {
    this.suddenDeathRing.visible = false;
  }
}

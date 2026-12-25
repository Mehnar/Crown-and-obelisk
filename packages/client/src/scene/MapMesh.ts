import * as THREE from 'three';
import { PLAYER_COLORS } from '@crown/data';
import type { RouteId } from '@crown/data';
import type { ArenaMap, ClientSnapshot } from '../clientTypes.js';
import { clearAndDisposeGroup } from './dispose.js';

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

/**
 * Generates a rich 1024x1024 illustrated Songs-of-Conquest battlefield texture
 * aligned with exact world coordinates (center -> roads to each corner castle).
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

  // Base warm sunlit meadow radial gradient
  const grad = ctx.createRadialGradient(S / 2, S / 2, 40, S / 2, S / 2, S * 0.52);
  grad.addColorStop(0, '#6a964e');
  grad.addColorStop(0.55, '#4e793e');
  grad.addColorStop(0.92, '#3a5f32');
  grad.addColorStop(1, '#2a4526');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  // Painterly grass dabs (deterministic!)
  for (let i = 0; i < 1600; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const rad = Math.sqrt((i % 997) / 997) * (S * 0.48);
    const px = S / 2 + Math.cos(a) * rad;
    const py = S / 2 + Math.sin(a) * rad;
    const rw = 12 + (i % 16);
    const rh = 6 + (i % 9);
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

  // Etched warm-ivory hex grid drawn 1-to-1 from map.hexTiles (exact pointy-top alignment!)
  ctx.strokeStyle = 'rgba(255, 244, 200, 0.16)';
  ctx.lineWidth = 1.6;
  const pxHexR = (map.hexRadius / (R * 2)) * S;
  for (const tile of map.hexTiles) {
    const cx = toU(tile.x);
    const cy = toV(tile.z);
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const ang = Math.PI / 6 + (Math.PI / 3) * k;
      const hx = cx + Math.cos(ang) * pxHexR;
      const hy = cy + Math.sin(ang) * pxHexR;
      if (k === 0) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.closePath();
    ctx.stroke();
  }

  // Cobblestone roads radiating cleanly to each castle corner
  for (const corner of map.corners) {
    const x1 = S / 2;
    const y1 = S / 2;
    const x2 = toU(corner.castlePos.x);
    const y2 = toV(corner.castlePos.z);

    // Outer worn dirt edge
    ctx.strokeStyle = 'rgba(92, 76, 52, 0.85)';
    ctx.lineWidth = 74;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Warm sandstone center road
    ctx.strokeStyle = '#b49e76';
    ctx.lineWidth = 54;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Individual cobblestones along the road
    const steps = 16;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const sx = x1 + (x2 - x1) * t;
      const sy = y1 + (y2 - y1) * t;
      for (let o = -18; o <= 18; o += 14) {
        const nx = -(y2 - y1) / (Math.hypot(x2 - x1, y2 - y1) || 1);
        const ny = (x2 - x1) / (Math.hypot(x2 - x1, y2 - y1) || 1);
        ctx.fillStyle = (s + o) % 2 === 0 ? 'rgba(220, 206, 178, 0.48)' : 'rgba(138, 118, 86, 0.42)';
        ctx.beginPath();
        ctx.ellipse(sx + nx * o, sy + ny * o, 9, 6, Math.atan2(y2 - y1, x2 - x1), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Castle courtyard stone pad
    ctx.fillStyle = '#8b816d';
    ctx.strokeStyle = '#574f40';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(x2, y2, 82, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Central ancient runic Obelisk stone plaza
  const pRad = 118;
  ctx.fillStyle = '#6f7782';
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, pRad, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 3;
  ctx.globalAlpha = 0.45;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, pRad - 14, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, pRad, 0, Math.PI * 2);
  ctx.stroke();

  // Wildflowers sprinkled safely across the meadow
  const flCols = ['#fef08a', '#fbcfe8', '#e0f2fe', '#ffffff'];
  for (let i = 0; i < 180; i++) {
    const a = (i * 1.618 * Math.PI * 2);
    const rad = 140 + ((i * 53) % 320);
    const fx = S / 2 + Math.cos(a) * rad;
    const fy = S / 2 + Math.sin(a) * rad;
    ctx.fillStyle = flCols[i % flCols.length];
    ctx.beginPath();
    ctx.arc(fx, fy, 2.5 + (i % 2), 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class MapMesh {
  public readonly group = new THREE.Group();
  private obstaclesGroup = new THREE.Group();
  private obstacleBillboards: THREE.Group[] = [];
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
  private slotsKey = '';
  private routesKey = '';

  private obeliskBillboard: THREE.Group;
  private obeliskRing: THREE.Mesh;
  private obeliskProgressMesh: THREE.Mesh;
  private suddenDeathRing: THREE.Mesh;
  private dustPoints: THREE.Points;

  constructor() {
    this.group.add(this.obstaclesGroup);
    this.group.add(this.slotsGroup);
    this.group.add(this.arrowsGroup);
    this.group.add(this.movePreviewGroup);
    this.group.add(this.cloudsGroup);

    // Warm sunlit sky dome
    const skyGeo = new THREE.SphereGeometry(185, 24, 16);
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
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const dist = 56 + (i % 3) * 14;
      const cloud = new THREE.Group();
      for (let p = 0; p < 3; p++) {
        const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(3.2 + (p === 1 ? 1.5 : 0), 0), cloudMat);
        puff.scale.set(1.4, 0.55, 1.0);
        puff.position.set((p - 1) * 3.1, p === 1 ? 0.8 : 0, 0);
        cloud.add(puff);
      }
      cloud.position.set(Math.cos(a) * dist, -5 - (i % 3) * 2.5, Math.sin(a) * dist);
      cloud.rotation.y = a + Math.PI / 2;
      this.cloudsGroup.add(cloud);
    }

    // Floating sunlit pollen / golden motes
    const count = 80;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 40;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = 1.2 + Math.random() * 11;
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dustPoints = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({ color: 0xfef08a, size: 0.4, transparent: true, opacity: 0.6 }),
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

    // Sudden Death shrinking crimson ring + full-arena outer danger skirt (covers up to r=60 even at min r=5)
    const sdGeo = new THREE.RingGeometry(0.95, 1.0, 64);
    sdGeo.rotateX(-Math.PI / 2);
    this.suddenDeathRing = new THREE.Mesh(
      sdGeo,
      new THREE.MeshBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 0.95, side: THREE.DoubleSide }),
    );
    const sdSkirtGeo = new THREE.RingGeometry(1.0, 12.0, 64);
    sdSkirtGeo.rotateX(-Math.PI / 2);
    const sdSkirt = new THREE.Mesh(
      sdSkirtGeo,
      new THREE.MeshBasicMaterial({ color: 0xdc2626, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false }),
    );
    sdSkirt.position.y = -0.02;
    this.suddenDeathRing.add(sdSkirt);
    this.suddenDeathRing.position.y = 0.35;
    this.suddenDeathRing.visible = false;
    this.group.add(this.suddenDeathRing);
  }

  public syncMap(map: ArenaMap, selfPlayerIndex: number): void {
    const newIslandKey = `${map.playerCount}`;
    if (newIslandKey !== this.islandKey) {
      this.islandKey = newIslandKey;
      this.rebuildIsland(map);
    }

    const newObsKey = `${map.playerCount}:${map.obstacleLayoutIndex}`;
    if (newObsKey !== this.obstacleKey) {
      this.obstacleKey = newObsKey;
      this.rebuildObstacles(map);
    }

    const newSlotKey = `${map.playerCount}:${selfPlayerIndex}`;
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

    // Thick stone plateau rim + underside cliff
    const rimCylinder = new THREE.Mesh(
      new THREE.CylinderGeometry(map.arenaRadius + 1.4, map.arenaRadius - 0.6, 2.4, 48),
      new THREE.MeshStandardMaterial({ color: 0x5c5345, roughness: 0.94, flatShading: true }),
    );
    rimCylinder.position.y = -1.24;
    rimCylinder.receiveShadow = true;
    rimCylinder.userData.isIsland = true;
    this.group.add(rimCylinder);

    // Rich 1024x1024 illustrated battlefield disc (UV-aligned to world XZ!)
    const battlefieldTex = buildIllustratedBattlefieldTexture(map);
    const discGeo = new THREE.CircleGeometry(map.arenaRadius + 1.4, 64);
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

    // Warm carved stone border ring
    const trim = new THREE.Mesh(
      new THREE.TorusGeometry(map.arenaRadius + 1.2, 0.85, 6, 48),
      new THREE.MeshStandardMaterial({ color: 0x6b604e, roughness: 0.9, flatShading: true }),
    );
    trim.rotation.x = Math.PI / 2;
    trim.position.y = -0.35;
    trim.userData.isIsland = true;
    this.group.add(trim);

    // Underside cliff cone
    const cliff = new THREE.Mesh(
      new THREE.ConeGeometry(map.arenaRadius - 0.8, 19, 20),
      new THREE.MeshStandardMaterial({ color: 0x4b4034, roughness: 0.98, flatShading: true }),
    );
    cliff.rotation.x = Math.PI;
    cliff.position.y = -11.5;
    cliff.userData.isIsland = true;
    this.group.add(cliff);
  }

  private rebuildObstacles(map: ArenaMap): void {
    clearAndDisposeGroup(this.obstaclesGroup);
    this.obstacleBillboards = [];
    for (const obs of map.obstacles) {
      const texName = obs.kind === 'rock' ? 'obs_rock' : obs.kind === 'pillar' ? 'obs_pillar' : 'obs_tree';
      const tex = loadEnvTex(texName);
      const size = obs.kind === 'tree' ? obs.radius * 3.8 : obs.kind === 'pillar' ? obs.radius * 3.2 : obs.radius * 2.7;

      const root = new THREE.Group();
      root.position.set(obs.x, 0, obs.z);

      const shadow = new THREE.Mesh(
        new THREE.CircleGeometry(obs.radius * 1.15, 16),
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
      bill.add(mesh);
      root.add(bill);

      this.obstacleBillboards.push(bill);
      this.obstaclesGroup.add(root);
    }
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
    selectedSlotIndex: number | null,
    fieldIsFull = false,
    occupiedSlots?: Set<number>,
    benchPlacementActive = false,
  ): void {
    this.slotsGroup.visible = visible;
    this.arrowsGroup.visible = visible;
    this.movePreviewGroup.visible = visible;
    if (!visible) clearAndDisposeGroup(this.movePreviewGroup);
    this.selectedSlotIndex = selectedSlotIndex;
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
          // Field full — cannot place into empty slot!
          fMat.color.setHex(0xef4444);
          fMat.opacity = 0.42;
          rMat.color.setHex(0xf87171);
          rMat.opacity = 0.96;
        } else if (isOccupied) {
          // Swap with occupied hero!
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
          // Calm slate so empty hexes don't scream before an attempt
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

  public updateRouteArrows(snapshot: ClientSnapshot, selectedHeroUid: string | null = null): void {
    if (snapshot.phase !== 'PLANNING') {
      if (this.routesKey !== '') {
        this.routesKey = '';
        clearAndDisposeGroup(this.arrowsGroup);
      }
      return;
    }

    const newKey =
      `${snapshot.round}|${snapshot.self.playerIndex}|${selectedHeroUid ?? ''}|` +
      snapshot.self.heroes
        .filter((s) => s.slotIndex !== null)
        .map((s) => `${s.uid}:${s.slotIndex}:${s.route}`)
        .join(',');
    if (newKey === this.routesKey) return;
    this.routesKey = newKey;

    clearAndDisposeGroup(this.arrowsGroup);

    const corner = snapshot.map.corners[snapshot.self.playerIndex];
    if (!corner) return;

    const n = snapshot.map.playerCount;
    const leftIdx = (snapshot.self.playerIndex + 1) % n;
    const rightIdx = n === 2 ? leftIdx : (snapshot.self.playerIndex - 1 + n) % n;

    const routeColors: Record<RouteId, number> = {
      center: 0x38bdf8,
      left: 0xf97316,
      right: 0xe879f9,
      guard: 0x4ade80,
    };

    const selectedCenterActive = snapshot.self.heroes.some(
      (s) => s.slotIndex !== null && s.uid === selectedHeroUid && s.route === 'center',
    );
    let unselectedCenterRingDrawn = false;

    for (const sq of snapshot.self.heroes) {
      if (sq.slotIndex === null) continue;
      const slot = corner.slots[sq.slotIndex];
      if (!slot) continue;

      const isSelected = sq.uid === selectedHeroUid;
      let tx = 0;
      let tz = 0;
      if (sq.route === 'center') {
        tx = 0;
        tz = 0;
      } else if (sq.route === 'guard') {
        tx = corner.castlePos.x * 0.72;
        tz = corner.castlePos.z * 0.72;
      } else if (sq.route === 'left') {
        tx = snapshot.map.corners[leftIdx].castlePos.x;
        tz = snapshot.map.corners[leftIdx].castlePos.z;
      } else {
        tx = snapshot.map.corners[rightIdx].castlePos.x;
        tz = snapshot.map.corners[rightIdx].castlePos.z;
      }

      const color = routeColors[sq.route];
      const start = new THREE.Vector3(slot.x, isSelected ? 0.3 : 0.24, slot.z);
      const end = new THREE.Vector3(tx, isSelected ? 0.3 : 0.24, tz);

      // Curved outer flank control point matching packages/core/src/combat.ts
      let mid = new THREE.Vector3().lerpVectors(start, end, 0.5);
      if (sq.route === 'left' || sq.route === 'right') {
        const own = corner.castlePos;
        const mX = (own.x + tx) * 0.5;
        const mZ = (own.z + tz) * 0.5;
        const mLen = Math.hypot(mX, mZ);
        if (mLen < 1.0) {
          const dx = tx - own.x;
          const dz = tz - own.z;
          const len = Math.hypot(dx, dz) || 1;
          const side = sq.route === 'left' ? 1 : -1;
          mid.set((dz / len) * side * 26.5, isSelected ? 0.3 : 0.24, (-dx / len) * side * 26.5);
        } else {
          mid.set((mX / mLen) * 26.5, isSelected ? 0.3 : 0.24, (mZ / mLen) * 26.5);
        }
      }
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const curveLen = curve.getLength();

      if (sq.route === 'guard' && curveLen < 3.2) {
        const shieldRing = new THREE.Mesh(
          new THREE.RingGeometry(1.45, 1.78, 24),
          new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity: isSelected ? 0.85 : 0.55,
            side: THREE.DoubleSide,
          }),
        );
        shieldRing.rotation.x = -Math.PI / 2;
        shieldRing.position.set(slot.x, 0.16, slot.z);
        this.arrowsGroup.add(shieldRing);
        continue;
      }

      if (isSelected) {
        const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.96 });
        const dashCount = Math.max(4, Math.min(16, Math.floor(curveLen / 2.6)));
        for (let i = 1; i < dashCount; i++) {
          const t = i / dashCount;
          const pt = curve.getPoint(t);
          const tan = curve.getTangent(t);
          const cone = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.02, 3), mat);
          cone.scale.set(1.0, 1.0, 0.3);
          cone.rotation.x = Math.PI / 2;
          cone.rotation.z = -Math.atan2(tan.x, tan.z);
          cone.position.copy(pt);
          this.arrowsGroup.add(cone);
        }

        // Destination beacon ring at target point
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(sq.route === 'center' ? 7.0 : 1.75, sq.route === 'center' ? 7.55 : 2.25, 24),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.78, side: THREE.DoubleSide }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(tx, 0.15, tz);
        this.arrowsGroup.add(ring);
      } else {
        // Always-visible crisp full curved route for all deployed heroes during Planning
        const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.66 });
        const dashCount = Math.max(3, Math.min(12, Math.floor(curveLen / 3.8)));
        for (let i = 1; i < dashCount; i++) {
          const t = i / dashCount;
          const pt = curve.getPoint(t);
          const tan = curve.getTangent(t);
          const cone = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.78, 3), mat);
          cone.scale.set(1.0, 1.0, 0.28);
          cone.rotation.x = Math.PI / 2;
          cone.rotation.z = -Math.atan2(tan.x, tan.z);
          cone.position.copy(pt);
          this.arrowsGroup.add(cone);
        }

        // Subtle destination ring (avoid duplicate Obelisk rings)
        if (sq.route === 'center') {
          if (!selectedCenterActive && !unselectedCenterRingDrawn) {
            unselectedCenterRingDrawn = true;
            const ring = new THREE.Mesh(
              new THREE.RingGeometry(7.0, 7.35, 24),
              new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.34, side: THREE.DoubleSide }),
            );
            ring.rotation.x = -Math.PI / 2;
            ring.position.set(tx, 0.13, tz);
            this.arrowsGroup.add(ring);
          }
        } else {
          const ring = new THREE.Mesh(
            new THREE.RingGeometry(1.35, 1.75, 20),
            new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.34, side: THREE.DoubleSide }),
          );
          ring.rotation.x = -Math.PI / 2;
          ring.position.set(tx, 0.13, tz);
          this.arrowsGroup.add(ring);
        }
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
  }

  public updateSuddenDeath(_active: boolean, _radius: number): void {
    // Sudden Death shrinking danger zone disabled
    this.suddenDeathRing.visible = false;
  }
}

import * as THREE from 'three';
import { PLAYER_COLORS } from '@crown/data';
import type { RouteId } from '@crown/data';
import type { ArenaMap, ClientSnapshot } from '../clientTypes.js';
import { clearAndDisposeGroup } from './dispose.js';

/**
 * Generates a dramatic 1024x1024 dark-fantasy obsidian flagstone & hex-grid
 * arena CanvasTexture aligned cleanly with exact world XZ corner roads.
 */
function buildDarkHexArenaTexture(map: ArenaMap): THREE.CanvasTexture {
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const R = map.arenaRadius + 1.4;
  const toU = (wx: number) => ((wx + R) / (R * 2)) * S;
  const toV = (wz: number) => ((wz + R) / (R * 2)) * S;

  // Deep moody twilight stone base
  const grad = ctx.createRadialGradient(S / 2, S / 2, 40, S / 2, S / 2, S * 0.52);
  grad.addColorStop(0, '#323c4e');
  grad.addColorStop(0.55, '#202836');
  grad.addColorStop(0.92, '#141a26');
  grad.addColorStop(1, '#0c1018');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  // Weathered dark flagstones & subtle moss veins
  for (let i = 0; i < 620; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const rad = Math.sqrt((i % 503) / 503) * (S * 0.48);
    const px = S / 2 + Math.cos(a) * rad;
    const py = S / 2 + Math.sin(a) * rad;
    ctx.fillStyle =
      i % 9 === 0
        ? 'rgba(42, 74, 52, 0.25)'
        : i % 3 === 0
          ? 'rgba(148, 163, 184, 0.08)'
          : 'rgba(10, 14, 22, 0.28)';
    ctx.fillRect(px - 14, py - 10, 28 + (i % 14), 20 + (i % 10));
  }

  // Sharp etched dark-steel honeycomb hex grid across the entire arena
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 1.6;
  const hr = 36;
  const dx = hr * 1.5;
  const dy = hr * Math.sqrt(3);
  for (let gx = 0; gx < S + hr; gx += dx) {
    const col = Math.round(gx / dx);
    for (let gy = 0; gy < S + hr; gy += dy) {
      const cy = gy + (col % 2 === 0 ? 0 : dy / 2);
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const ang = (Math.PI / 3) * k;
        const hx = gx + Math.cos(ang) * hr;
        const hy = cy + Math.sin(ang) * hr;
        if (k === 0) ctx.moveTo(hx, hy);
        else ctx.lineTo(hx, hy);
      }
      ctx.closePath();
      ctx.stroke();
    }
  }

  // Ash-stone & amber-trimmed causeways radiating to each corner castle
  for (const corner of map.corners) {
    const x1 = S / 2;
    const y1 = S / 2;
    const x2 = toU(corner.castlePos.x);
    const y2 = toV(corner.castlePos.z);

    // Outer carved border glow
    ctx.strokeStyle = 'rgba(212, 167, 68, 0.28)';
    ctx.lineWidth = 72;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Dark slate center causeway
    ctx.strokeStyle = '#333d4f';
    ctx.lineWidth = 58;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Inner stone slab joints
    const nx = -(y2 - y1) / (Math.hypot(x2 - x1, y2 - y1) || 1);
    const ny = (x2 - x1) / (Math.hypot(x2 - x1, y2 - y1) || 1);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
    ctx.lineWidth = 3;
    for (let s = 1; s < 14; s++) {
      const t = s / 14;
      const sx = x1 + (x2 - x1) * t;
      const sy = y1 + (y2 - y1) * t;
      ctx.beginPath();
      ctx.moveTo(sx - nx * 27, sy - ny * 27);
      ctx.lineTo(sx + nx * 27, sy + ny * 27);
      ctx.stroke();
    }

    // Castle stone courtyard pad with faction tint rim
    ctx.fillStyle = '#252d3c';
    ctx.strokeStyle = PLAYER_COLORS[corner.playerIndex] ?? '#eab949';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(x2, y2, 84, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Central arcane runic Obelisk stone plaza
  const pRad = 122;
  const pGrad = ctx.createRadialGradient(S / 2, S / 2, 20, S / 2, S / 2, pRad);
  pGrad.addColorStop(0, '#1e3a5f');
  pGrad.addColorStop(0.65, '#273245');
  pGrad.addColorStop(1, '#141c2b');
  ctx.fillStyle = pGrad;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, pRad, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 3.5;
  ctx.globalAlpha = 0.65;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, pRad - 18, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, pRad - 46, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#d4a744';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, pRad, 0, Math.PI * 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class MapMesh {
  public readonly group = new THREE.Group();
  private obstaclesGroup = new THREE.Group();
  private slotsGroup = new THREE.Group();
  private arrowsGroup = new THREE.Group();
  private shardGroup = new THREE.Group();
  private slotMeshes: Array<{ slotIndex: number; mesh: THREE.Mesh; ring: THREE.Mesh }> = [];
  private selectedSlotIndex: number | null = null;
  private hoveredSlotIndex: number | null = null;
  private placementReady = false;
  private islandKey = '';
  private obstacleKey = '';
  private slotsKey = '';
  private routesKey = '';

  private obeliskCrystal: THREE.Mesh;
  private obeliskShards: THREE.Mesh[] = [];
  private obeliskRing: THREE.Mesh;
  private obeliskProgressMesh: THREE.Mesh;
  private suddenDeathRing: THREE.Mesh;
  private dustPoints: THREE.Points;

  constructor() {
    this.group.add(this.obstaclesGroup);
    this.group.add(this.slotsGroup);
    this.group.add(this.arrowsGroup);
    this.group.add(this.shardGroup);

    // Moody obsidian twilight sky dome
    const skyGeo = new THREE.SphereGeometry(185, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x040712) },
        midColor: { value: new THREE.Color(0x0f1729) },
        horizonColor: { value: new THREE.Color(0x281f38) },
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

    // Floating jagged dark obsidian rock shards orbiting the abyss (replaces bright clouds!)
    const shardRockMat = new THREE.MeshStandardMaterial({
      color: 0x1b2232,
      roughness: 0.9,
      metalness: 0.2,
      flatShading: true,
    });
    const shardGlowMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.55 });
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const dist = 50 + (i % 4) * 8;
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.4 + (i % 3) * 0.9, 0), shardRockMat);
      rock.scale.set(1.2, 2.2, 0.9);
      rock.position.set(Math.cos(a) * dist, -4 - (i % 4) * 3.2, Math.sin(a) * dist);
      rock.rotation.set(i * 0.4, a, i * 0.2);
      if (i % 4 === 0) {
        const vein = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), shardGlowMat);
        vein.position.y = 1.6;
        rock.add(vein);
      }
      this.shardGroup.add(rock);
    }

    // Floating arcane embers
    const count = 90;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 40;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = 1.2 + Math.random() * 12;
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dustPoints = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({ color: 0x7dd3fc, size: 0.36, transparent: true, opacity: 0.55 }),
    );
    this.group.add(this.dustPoints);

    // Ornate Dark-Fantasy Obelisk Pedestal
    const ped1 = new THREE.Mesh(
      new THREE.CylinderGeometry(3.4, 4.0, 0.75, 6),
      new THREE.MeshStandardMaterial({ color: 0x1e2533, roughness: 0.85, metalness: 0.25, flatShading: true }),
    );
    ped1.position.y = 0.35;
    ped1.receiveShadow = true;
    ped1.castShadow = true;
    this.group.add(ped1);

    const ped2 = new THREE.Mesh(
      new THREE.CylinderGeometry(2.3, 2.8, 1.0, 6),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.78, metalness: 0.3, flatShading: true }),
    );
    ped2.position.y = 1.15;
    ped2.receiveShadow = true;
    ped2.castShadow = true;
    this.group.add(ped2);

    const crystalGeo = new THREE.OctahedronGeometry(1.75, 0);
    const crystalMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.25,
      roughness: 0.14,
      metalness: 0.4,
      flatShading: true,
    });
    this.obeliskCrystal = new THREE.Mesh(crystalGeo, crystalMat);
    this.obeliskCrystal.scale.set(0.84, 2.05, 0.84);
    this.obeliskCrystal.position.y = 4.6;
    this.obeliskCrystal.castShadow = true;
    this.group.add(this.obeliskCrystal);

    const shardGeo = new THREE.OctahedronGeometry(0.48, 0);
    for (let i = 0; i < 3; i++) {
      const shard = new THREE.Mesh(shardGeo, crystalMat);
      shard.scale.set(0.65, 1.8, 0.65);
      shard.castShadow = true;
      this.group.add(shard);
      this.obeliskShards.push(shard);
    }

    const ringGeo = new THREE.RingGeometry(7.15, 7.72, 48);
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
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.22, side: THREE.DoubleSide }),
    );
    this.obeliskProgressMesh.position.y = 0.07;
    this.obeliskProgressMesh.scale.set(0.01, 0.01, 0.01);
    this.group.add(this.obeliskProgressMesh);

    const sdGeo = new THREE.RingGeometry(0.96, 1.0, 64);
    sdGeo.rotateX(-Math.PI / 2);
    this.suddenDeathRing = new THREE.Mesh(
      sdGeo,
      new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.88, side: THREE.DoubleSide }),
    );
    this.suddenDeathRing.position.y = 0.24;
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

    const rimCylinder = new THREE.Mesh(
      new THREE.CylinderGeometry(map.arenaRadius + 1.4, map.arenaRadius - 0.6, 2.4, 48),
      new THREE.MeshStandardMaterial({ color: 0x1e2533, roughness: 0.9, metalness: 0.25, flatShading: true }),
    );
    rimCylinder.position.y = -1.24;
    rimCylinder.receiveShadow = true;
    rimCylinder.userData.isIsland = true;
    this.group.add(rimCylinder);

    // Rich 1024x1024 dark-fantasy hex-stone arena disc
    const darkTex = buildDarkHexArenaTexture(map);
    const discGeo = new THREE.CircleGeometry(map.arenaRadius + 1.4, 64);
    const discMat = new THREE.MeshStandardMaterial({
      map: darkTex,
      roughness: 0.88,
      metalness: 0.12,
    });
    discMat.userData.ownedTexture = darkTex;
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.01;
    disc.receiveShadow = true;
    disc.userData.isIsland = true;
    this.group.add(disc);

    // Bronze/obsidian outer parapet trim ring
    const trim = new THREE.Mesh(
      new THREE.TorusGeometry(map.arenaRadius + 1.25, 0.9, 6, 48),
      new THREE.MeshStandardMaterial({ color: 0x4b4032, roughness: 0.72, metalness: 0.35, flatShading: true }),
    );
    trim.rotation.x = Math.PI / 2;
    trim.position.y = -0.25;
    trim.userData.isIsland = true;
    this.group.add(trim);

    // Dark obsidian underside abyss cliff
    const cliff = new THREE.Mesh(
      new THREE.ConeGeometry(map.arenaRadius - 0.6, 21, 18),
      new THREE.MeshStandardMaterial({ color: 0x121826, roughness: 0.96, flatShading: true }),
    );
    cliff.rotation.x = Math.PI;
    cliff.position.y = -12.6;
    cliff.userData.isIsland = true;
    this.group.add(cliff);

    // Glowing rune boundary bollards around arena edge
    const bollardMat = new THREE.MeshStandardMaterial({ color: 0x262f40, roughness: 0.78, flatShading: true });
    const runeMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const bx = Math.cos(a) * (map.arenaRadius + 0.6);
      const bz = Math.sin(a) * (map.arenaRadius + 0.6);
      const bol = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.65, 2.2, 6), bollardMat);
      bol.position.set(bx, 1.0, bz);
      bol.castShadow = true;
      bol.userData.isIsland = true;
      this.group.add(bol);
      const cap = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), runeMat);
      cap.position.set(bx, 2.4, bz);
      cap.userData.isIsland = true;
      this.group.add(cap);
    }
  }

  private rebuildObstacles(map: ArenaMap): void {
    clearAndDisposeGroup(this.obstaclesGroup);
    const basaltMat = new THREE.MeshStandardMaterial({ color: 0x252d3c, roughness: 0.88, metalness: 0.2, flatShading: true });
    const slateMat = new THREE.MeshStandardMaterial({ color: 0x3b465c, roughness: 0.8, metalness: 0.22, flatShading: true });
    const runeGlowMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0ea5e9, emissiveIntensity: 1.1, flatShading: true });
    const barkMat = new THREE.MeshStandardMaterial({ color: 0x2a2320, roughness: 0.95, flatShading: true });
    const pineDarkMat = new THREE.MeshStandardMaterial({ color: 0x18312b, roughness: 0.9, flatShading: true });
    const pineRimMat = new THREE.MeshStandardMaterial({ color: 0x24463d, roughness: 0.88, flatShading: true });

    for (const obs of map.obstacles) {
      if (obs.kind === 'rock') {
        const crag = new THREE.Mesh(new THREE.DodecahedronGeometry(obs.radius, 0), basaltMat);
        crag.scale.set(1, obs.height / (obs.radius * 1.45), 1);
        crag.position.set(obs.x, obs.height * 0.4, obs.z);
        crag.castShadow = true;
        crag.receiveShadow = true;
        this.obstaclesGroup.add(crag);

        const spur = new THREE.Mesh(new THREE.ConeGeometry(obs.radius * 0.65, obs.height * 0.85, 5), slateMat);
        spur.position.set(obs.x + obs.radius * 0.45, obs.height * 0.38, obs.z - obs.radius * 0.25);
        spur.rotation.z = -0.25;
        spur.castShadow = true;
        this.obstaclesGroup.add(spur);
      } else if (obs.kind === 'pillar') {
        // Carved glowing rune monolith
        const base = new THREE.Mesh(new THREE.CylinderGeometry(obs.radius * 0.85, obs.radius * 1.05, 0.7, 6), slateMat);
        base.position.set(obs.x, 0.35, obs.z);
        this.obstaclesGroup.add(base);

        const mono = new THREE.Mesh(new THREE.CylinderGeometry(obs.radius * 0.48, obs.radius * 0.72, obs.height + 0.4, 6), basaltMat);
        mono.position.set(obs.x, obs.height * 0.5 + 0.3, obs.z);
        mono.castShadow = true;
        this.obstaclesGroup.add(mono);

        const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), runeGlowMat);
        core.position.set(obs.x, obs.height + 1.05, obs.z);
        this.obstaclesGroup.add(core);
      } else {
        // Gnarled dark-fantasy slate pine
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.52, 1.8, 6), barkMat);
        trunk.position.set(obs.x, 0.9, obs.z);
        trunk.castShadow = true;
        this.obstaclesGroup.add(trunk);

        const c1 = new THREE.Mesh(new THREE.ConeGeometry(obs.radius * 1.15, 2.9, 6), pineDarkMat);
        c1.position.set(obs.x, 2.5, obs.z);
        c1.castShadow = true;
        this.obstaclesGroup.add(c1);

        const c2 = new THREE.Mesh(new THREE.ConeGeometry(obs.radius * 0.82, 2.4, 6), pineRimMat);
        c2.position.set(obs.x, 4.0, obs.z);
        c2.castShadow = true;
        this.obstaclesGroup.add(c2);
      }
    }
  }

  private rebuildSlots(map: ArenaMap, selfPlayerIndex: number): void {
    clearAndDisposeGroup(this.slotsGroup);
    this.slotMeshes = [];
    const corner = map.corners[selfPlayerIndex];
    if (!corner) return;

    for (const slot of corner.slots) {
      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(1.88, 6),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.14, side: THREE.DoubleSide }),
      );
      disc.rotation.x = -Math.PI / 2;
      disc.rotation.z = corner.angle;
      disc.position.set(slot.x, 0.09, slot.z);
      disc.userData = { isSlot: true, slotIndex: slot.slotIndex };
      this.slotsGroup.add(disc);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(1.7, 1.94, 6),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.65, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.rotation.z = corner.angle;
      ring.position.set(slot.x, 0.11, slot.z);
      this.slotsGroup.add(ring);

      this.slotMeshes.push({ slotIndex: slot.slotIndex, mesh: disc, ring });
    }
    this.refreshSlotVisuals();
  }

  public setSlotsVisible(visible: boolean, selectedSlotIndex: number | null): void {
    this.slotsGroup.visible = visible;
    this.arrowsGroup.visible = visible;
    this.selectedSlotIndex = selectedSlotIndex;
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
      const fMat = s.mesh.material as THREE.MeshBasicMaterial;
      const rMat = s.ring.material as THREE.MeshBasicMaterial;
      if (isHovered && this.placementReady) {
        fMat.color.setHex(0x4ade80);
        fMat.opacity = 0.45;
        rMat.color.setHex(0xfef9c3);
        rMat.opacity = 1.0;
      } else if (isSelected) {
        fMat.color.setHex(0xffffff);
        fMat.opacity = 0.34;
        rMat.color.setHex(0xffffff);
        rMat.opacity = 0.96;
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
  }

  public getSlotPickables(): THREE.Object3D[] {
    return this.slotMeshes.map((s) => s.mesh);
  }

  public updateRouteArrows(snapshot: ClientSnapshot): void {
    if (snapshot.phase !== 'PLANNING') {
      if (this.routesKey !== '') {
        this.routesKey = '';
        clearAndDisposeGroup(this.arrowsGroup);
      }
      return;
    }

    const newKey =
      `${snapshot.round}|${snapshot.self.playerIndex}|` +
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

    for (const sq of snapshot.self.heroes) {
      if (sq.slotIndex === null) continue;
      const slot = corner.slots[sq.slotIndex];
      if (!slot) continue;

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

      const dx = tx - slot.x;
      const dz = tz - slot.z;
      const fullDist = Math.hypot(dx, dz) || 1;
      const nx = dx / fullDist;
      const nz = dz / fullDist;
      const color = routeColors[sq.route];
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 });

      const chevronCount = Math.min(4, Math.max(2, Math.floor(fullDist / 6)));
      for (let i = 1; i <= chevronCount; i++) {
        const d = 1.9 + i * 1.95;
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.48, 0.96, 4), mat);
        cone.rotation.x = Math.PI / 2;
        cone.rotation.z = -Math.atan2(nx, nz);
        cone.position.set(slot.x + nx * d, 0.28, slot.z + nz * d);
        this.arrowsGroup.add(cone);
      }
    }
  }

  public updateObeliskVisual(
    ownerPlayerIndex: number | null,
    capturingPlayerIndex: number | null,
    progress: number,
    contested: boolean,
    timeSec: number,
  ): void {
    this.obeliskCrystal.rotation.y = timeSec * 1.1;
    this.obeliskCrystal.position.y = 4.6 + Math.sin(timeSec * 2.5) * 0.35;

    for (let i = 0; i < this.obeliskShards.length; i++) {
      const a = timeSec * 1.4 + (i * Math.PI * 2) / 3;
      this.obeliskShards[i].position.set(
        Math.cos(a) * 3.0,
        3.8 + Math.sin(timeSec * 3.1 + i * 2) * 0.45,
        Math.sin(a) * 3.0,
      );
      this.obeliskShards[i].rotation.y = -a;
    }

    this.shardGroup.rotation.y = timeSec * 0.018;
    this.dustPoints.rotation.y = timeSec * 0.03;

    let colorHex = 0x38bdf8;
    if (contested) {
      colorHex = 0xf59e0b;
    } else if (ownerPlayerIndex !== null) {
      colorHex = new THREE.Color(PLAYER_COLORS[ownerPlayerIndex] ?? '#38bdf8').getHex();
    } else if (capturingPlayerIndex !== null) {
      colorHex = new THREE.Color(PLAYER_COLORS[capturingPlayerIndex] ?? '#38bdf8').getHex();
    }

    const cMat = this.obeliskCrystal.material as THREE.MeshStandardMaterial;
    cMat.color.setHex(colorHex);
    cMat.emissive.setHex(colorHex);
    (this.obeliskRing.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
    (this.obeliskProgressMesh.material as THREE.MeshBasicMaterial).color.setHex(colorHex);

    const s = Math.max(0.01, ownerPlayerIndex !== null ? 1 : progress);
    this.obeliskProgressMesh.scale.set(s, s, 1);
  }

  public updateSuddenDeath(active: boolean, radius: number): void {
    this.suddenDeathRing.visible = active;
    if (active) {
      this.suddenDeathRing.scale.set(radius, radius, 1);
    }
  }
}

import * as THREE from 'three';
import { PLAYER_COLORS } from '@crown/data';
import type { RouteId } from '@crown/data';
import type { ArenaMap, ClientSnapshot } from '../clientTypes.js';
import { clearAndDisposeGroup } from './dispose.js';

export class MapMesh {
  public readonly group = new THREE.Group();
  private obstaclesGroup = new THREE.Group();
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
    this.group.add(this.movePreviewGroup);
    this.group.add(this.cloudsGroup);

    // Gradient sky dome (twilight cobalt zenith -> warm golden-violet horizon)
    const skyGeo = new THREE.SphereGeometry(185, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x0f1b38) },
        midColor: { value: new THREE.Color(0x28365c) },
        horizonColor: { value: new THREE.Color(0x52425e) },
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

    // Drifting stylized low-poly clouds around the floating plateau
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.95,
      flatShading: true,
      transparent: true,
      opacity: 0.72,
    });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const dist = 54 + (i % 3) * 14;
      const cloud = new THREE.Group();
      for (let p = 0; p < 3; p++) {
        const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(3.2 + (p === 1 ? 1.4 : 0), 0), cloudMat);
        puff.scale.set(1.4, 0.55, 1.0);
        puff.position.set((p - 1) * 3.1, p === 1 ? 0.8 : 0, 0);
        cloud.add(puff);
      }
      cloud.position.set(Math.cos(a) * dist, -4 - (i % 4) * 2.5, Math.sin(a) * dist);
      cloud.rotation.y = a + Math.PI / 2;
      this.cloudsGroup.add(cloud);
    }

    // Floating golden ambient motes / fireflies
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
      new THREE.PointsMaterial({ color: 0xfde68a, size: 0.38, transparent: true, opacity: 0.55 }),
    );
    this.group.add(this.dustPoints);

    // Obelisk pedestal with stepped stone tiers
    const ped1 = new THREE.Mesh(
      new THREE.CylinderGeometry(3.1, 3.6, 0.65, 8),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.88, flatShading: true }),
    );
    ped1.position.y = 0.32;
    ped1.receiveShadow = true;
    ped1.castShadow = true;
    this.group.add(ped1);

    const ped2 = new THREE.Mesh(
      new THREE.CylinderGeometry(2.1, 2.6, 0.9, 8),
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.82, flatShading: true }),
    );
    ped2.position.y = 1.05;
    ped2.receiveShadow = true;
    ped2.castShadow = true;
    this.group.add(ped2);

    // Main Obelisk crystal
    const crystalGeo = new THREE.OctahedronGeometry(1.55, 0);
    const crystalMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.95,
      roughness: 0.18,
      metalness: 0.3,
      flatShading: true,
    });
    this.obeliskCrystal = new THREE.Mesh(crystalGeo, crystalMat);
    this.obeliskCrystal.scale.set(0.82, 1.85, 0.82);
    this.obeliskCrystal.position.y = 4.4;
    this.obeliskCrystal.castShadow = true;
    this.group.add(this.obeliskCrystal);

    // 3 orbiting runic shards around Obelisk
    const shardGeo = new THREE.OctahedronGeometry(0.45, 0);
    for (let i = 0; i < 3; i++) {
      const shard = new THREE.Mesh(shardGeo, crystalMat);
      shard.scale.set(0.65, 1.7, 0.65);
      shard.castShadow = true;
      this.group.add(shard);
      this.obeliskShards.push(shard);
    }

    // Obelisk capture radius ring + inner rune ring
    const ringGeo = new THREE.RingGeometry(7.15, 7.65, 48);
    ringGeo.rotateX(-Math.PI / 2);
    this.obeliskRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.6, side: THREE.DoubleSide }),
    );
    this.obeliskRing.position.y = 0.09;
    this.group.add(this.obeliskRing);

    const progGeo = new THREE.CircleGeometry(7.15, 48);
    progGeo.rotateX(-Math.PI / 2);
    this.obeliskProgressMesh = new THREE.Mesh(
      progGeo,
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.18, side: THREE.DoubleSide }),
    );
    this.obeliskProgressMesh.position.y = 0.06;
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
    if (this.islandKey !== newIslandKey) {
      this.islandKey = newIslandKey;
      this.rebuildIsland(map);
    }
    const newObsKey = `${map.playerCount}_${map.obstacleLayoutIndex}`;
    if (this.obstacleKey !== newObsKey) {
      this.obstacleKey = newObsKey;
      this.rebuildObstacles(map);
    }
    const newSlotsKey = `${map.playerCount}_${selfPlayerIndex}`;
    if (this.slotsKey !== newSlotsKey) {
      this.slotsKey = newSlotsKey;
      this.rebuildSlots(map, selfPlayerIndex);
    }
  }

  private rebuildIsland(map: ArenaMap): void {
    const old = this.group.children.filter((c) => c.userData.isIsland);
    for (const o of old) {
      o.traverse((child) => {
        const ac = child as { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
        ac.geometry?.dispose();
        if (Array.isArray(ac.material)) ac.material.forEach((m) => m.dispose());
        else ac.material?.dispose();
      });
      this.group.remove(o);
    }

    // Lush emerald plateau with rim bevel
    const topGeo = new THREE.CylinderGeometry(map.arenaRadius + 1.4, map.arenaRadius - 0.6, 2.4, 40);
    const topMat = new THREE.MeshStandardMaterial({ color: 0x3d6639, roughness: 0.92, flatShading: true });
    const top = new THREE.Mesh(topGeo, topMat);
    top.position.y = -1.2;
    top.receiveShadow = true;
    top.userData.isIsland = true;
    this.group.add(top);

    // Stone border trim ring
    const trim = new THREE.Mesh(
      new THREE.TorusGeometry(map.arenaRadius + 1.1, 0.75, 6, 42),
      new THREE.MeshStandardMaterial({ color: 0x5d574c, roughness: 0.94, flatShading: true }),
    );
    trim.rotation.x = Math.PI / 2;
    trim.position.y = -0.35;
    trim.userData.isIsland = true;
    this.group.add(trim);

    // Earth underside cliff
    const cliff = new THREE.Mesh(
      new THREE.ConeGeometry(map.arenaRadius - 0.8, 18, 20),
      new THREE.MeshStandardMaterial({ color: 0x4b4034, roughness: 0.98, flatShading: true }),
    );
    cliff.rotation.x = Math.PI;
    cliff.position.y = -11.2;
    cliff.userData.isIsland = true;
    this.group.add(cliff);

    // Center stone plaza around Obelisk
    const plaza = new THREE.Mesh(
      new THREE.CylinderGeometry(9.6, 10.2, 0.16, 24),
      new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.88, flatShading: true }),
    );
    plaza.position.y = 0.01;
    plaza.receiveShadow = true;
    plaza.userData.isIsland = true;
    this.group.add(plaza);

    // Stone roads with raised curbs from each corner to center
    const curbMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.85, flatShading: true });
    const roadMat = new THREE.MeshStandardMaterial({ color: 0x857862, roughness: 0.92, flatShading: true });

    for (const c of map.corners) {
      const len = Math.hypot(c.castlePos.x, c.castlePos.z);
      const yaw = Math.atan2(c.castlePos.x, c.castlePos.z);
      const pathGroup = new THREE.Group();
      pathGroup.position.set(c.castlePos.x * 0.5, 0.02, c.castlePos.z * 0.5);
      pathGroup.rotation.y = yaw;
      pathGroup.userData.isIsland = true;

      const road = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.1, len), roadMat);
      road.receiveShadow = true;
      pathGroup.add(road);

      for (const sx of [-2.65, 2.65]) {
        const curb = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.22, len - 8), curbMat);
        curb.position.set(sx, 0.05, 0);
        curb.receiveShadow = true;
        pathGroup.add(curb);
      }
      this.group.add(pathGroup);

      // Corner stone pad under castle
      const pad = new THREE.Mesh(
        new THREE.CylinderGeometry(7.2, 7.8, 0.28, 12),
        new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.88, flatShading: true }),
      );
      pad.position.set(c.castlePos.x, 0.06, c.castlePos.z);
      pad.receiveShadow = true;
      pad.userData.isIsland = true;
      this.group.add(pad);
    }

    // Scatter decorative grass tufts, low terrain hills & wildflowers (never blocking combat readability)
    const tuftMat = new THREE.MeshStandardMaterial({ color: 0x4d7c42, roughness: 0.95, flatShading: true });
    const patchMat = new THREE.MeshStandardMaterial({ color: 0x365b33, roughness: 0.96, flatShading: true });
    const patchMat2 = new THREE.MeshStandardMaterial({ color: 0x48743f, roughness: 0.95, flatShading: true });
    const flowerMats = [
      new THREE.MeshBasicMaterial({ color: 0xfef08a }),
      new THREE.MeshBasicMaterial({ color: 0xfbcfe8 }),
      new THREE.MeshBasicMaterial({ color: 0xbae6fd }),
    ];
    for (let i = 0; i < 18; i++) {
      const a = (i * 2.3999) % (Math.PI * 2);
      const r = 14 + (i % 4) * 6.5;
      const patch = new THREE.Mesh(
        new THREE.CylinderGeometry(3.8 + (i % 3) * 1.1, 4.4 + (i % 3) * 1.2, 0.08, 7),
        i % 2 === 0 ? patchMat : patchMat2,
      );
      patch.position.set(Math.cos(a) * r, 0.005, Math.sin(a) * r);
      patch.rotation.y = a;
      patch.receiveShadow = true;
      patch.userData.isIsland = true;
      this.group.add(patch);
    }
    for (let i = 0; i < 52; i++) {
      const a = (i * 2.3999) % (Math.PI * 2);
      const r = 12.5 + (i % 5) * 5.8;
      const gx = Math.cos(a) * r;
      const gz = Math.sin(a) * r;
      const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.78, 4), tuftMat);
      tuft.position.set(gx, 0.32, gz);
      tuft.rotation.y = a;
      tuft.userData.isIsland = true;
      this.group.add(tuft);
      if (i % 3 === 0) {
        const fl = new THREE.Mesh(new THREE.DodecahedronGeometry(0.19, 0), flowerMats[i % 3]);
        fl.position.set(gx + 0.38, 0.25, gz + 0.22);
        fl.userData.isIsland = true;
        this.group.add(fl);
      }
    }
  }

  private rebuildObstacles(map: ArenaMap): void {
    clearAndDisposeGroup(this.obstaclesGroup);
    for (const obs of map.obstacles) {
      if (obs.kind === 'rock') {
        const g = new THREE.DodecahedronGeometry(obs.radius, 0);
        const m = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.9, flatShading: true });
        const mesh = new THREE.Mesh(g, m);
        mesh.scale.set(1, obs.height / (obs.radius * 1.6), 1);
        mesh.position.set(obs.x, obs.height * 0.35, obs.z);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.obstaclesGroup.add(mesh);

        const moss = new THREE.Mesh(
          new THREE.DodecahedronGeometry(obs.radius * 0.55, 0),
          new THREE.MeshStandardMaterial({ color: 0x4d7c42, roughness: 0.95, flatShading: true }),
        );
        moss.position.set(obs.x + 0.4, obs.height * 0.62, obs.z);
        moss.scale.set(1.2, 0.4, 1.1);
        this.obstaclesGroup.add(moss);
      } else if (obs.kind === 'pillar') {
        const col = new THREE.Mesh(
          new THREE.CylinderGeometry(obs.radius * 0.68, obs.radius * 0.85, obs.height, 6),
          new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.78, flatShading: true }),
        );
        col.position.set(obs.x, obs.height * 0.5, obs.z);
        col.castShadow = true;
        col.receiveShadow = true;
        this.obstaclesGroup.add(col);

        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(obs.radius * 1.7, 0.55, obs.radius * 1.7),
          new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.7, flatShading: true }),
        );
        cap.position.set(obs.x, obs.height + 0.1, obs.z);
        cap.castShadow = true;
        this.obstaclesGroup.add(cap);
      } else {
        const trunk = new THREE.Mesh(
          new THREE.CylinderGeometry(0.32, 0.52, 1.6, 6),
          new THREE.MeshStandardMaterial({ color: 0x5c3d2e, roughness: 0.95, flatShading: true }),
        );
        trunk.position.set(obs.x, 0.8, obs.z);
        trunk.castShadow = true;
        this.obstaclesGroup.add(trunk);

        const c1 = new THREE.Mesh(
          new THREE.ConeGeometry(obs.radius * 1.1, 2.8, 7),
          new THREE.MeshStandardMaterial({ color: 0x1e5c35, roughness: 0.88, flatShading: true }),
        );
        c1.position.set(obs.x, 2.4, obs.z);
        c1.castShadow = true;
        this.obstaclesGroup.add(c1);

        const c2 = new THREE.Mesh(
          new THREE.ConeGeometry(obs.radius * 0.78, 2.3, 7),
          new THREE.MeshStandardMaterial({ color: 0x2d7a47, roughness: 0.85, flatShading: true }),
        );
        c2.position.set(obs.x, 3.85, obs.z);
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
      // 6-sided flat-top/pointy honeycomb HEX slot aligned with corner facing!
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
  ): void {
    this.obeliskCrystal.rotation.y = timeSec * 1.1;
    this.obeliskCrystal.position.y = 4.4 + Math.sin(timeSec * 2.5) * 0.35;

    for (let i = 0; i < this.obeliskShards.length; i++) {
      const a = timeSec * 1.4 + (i * Math.PI * 2) / 3;
      this.obeliskShards[i].position.set(
        Math.cos(a) * 2.8,
        3.6 + Math.sin(timeSec * 3.1 + i * 2) * 0.45,
        Math.sin(a) * 2.8,
      );
      this.obeliskShards[i].rotation.y = -a;
    }

    // Slow drifting clouds & dust motes
    this.cloudsGroup.rotation.y = timeSec * 0.015;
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
    this.obeliskProgressMesh.scale.set(s, 1, s);
  }

  public updateSuddenDeath(_active: boolean, _radius: number): void {
    // Sudden Death shrinking danger zone disabled
    this.suddenDeathRing.visible = false;
  }
}

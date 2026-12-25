import * as THREE from 'three';
import { PLAYER_COLORS } from '@crown/data';
import type { RouteId } from '@crown/data';
import type { ArenaMap, ClientSnapshot } from '../clientTypes.js';
import { clearAndDisposeGroup } from './dispose.js';
import { hasLoadedModel, instantiateModel } from './ModelLoader.js';
import {
  applyDarkFantasyStyle,
  getHexSlabTextures,
  getMistTexture,
  getObeliskPlazaTexture,
  getWeatheredStoneTextures,
} from './ProceduralTextures.js';

function hash2(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Builds a pointy-top hexagon THREE.Shape matching `map.ts` axial coordinates.
 * Vertices lie at angles PI/6 + k*PI/3 (top/bottom vertices along ±Z when rotated to XZ).
 */
function createPointyHexShape(radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 6 + (i * Math.PI) / 3;
    const x = Math.cos(a) * radius;
    const y = Math.sin(a) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

/**
 * Builds a rounded-triangular (for 3 players) or circular (2/4 players) 2D shape
 * lying in XY that becomes the recessed mossy mortar bed & rocky cliff base in XZ.
 */
function createPlateauShape(map: ArenaMap, expand: number): THREE.Shape {
  const shape = new THREE.Shape();
  const segs = 48;
  const maxR = (map.playerCount === 3 ? 38.2 : 39.2) + expand;
  const clipD = 29.8 + expand * 0.9;
  const normals =
    map.playerCount === 3
      ? [0, 1, 2].map((k) => {
          const a = Math.PI / 2 + Math.PI / 3 + (k * 2 * Math.PI) / 3;
          return { nx: Math.cos(a), nz: Math.sin(a) };
        })
      : [];

  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    let r = maxR;
    if (normals.length > 0) {
      for (const n of normals) {
        const dot = dx * n.nx + dz * n.nz;
        if (dot > 0.08) {
          r = Math.min(r, clipD / dot);
        }
      }
      // Slight rounded organic cliff crag jitter
      const crag = (Math.sin(a * 9) * 0.65 + Math.cos(a * 17) * 0.35) * 0.85;
      r += crag;
    }
    const px = dx * r;
    const py = -dz * r; // rotated -PI/2 around X maps shape +Y to world -Z, so -dz keeps +Z!
    if (i === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  }
  shape.closePath();
  return shape;
}

export class MapMesh {
  public readonly group = new THREE.Group();
  private islandGroup = new THREE.Group();
  private obstaclesGroup = new THREE.Group();
  private slotsGroup = new THREE.Group();
  private arrowsGroup = new THREE.Group();
  private movePreviewGroup = new THREE.Group();
  private mistGroup = new THREE.Group();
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

  private obeliskVisualGroup = new THREE.Group();
  private obeliskCustomModel: THREE.Group | null = null;
  private obeliskRuneMeshes: THREE.Mesh[] = [];
  private obeliskHaloGroup = new THREE.Group();
  private obeliskHaloStuds: THREE.Mesh[] = [];
  private obeliskCoreOrb: THREE.Mesh;
  private obeliskLightBeam: THREE.Mesh;
  private obeliskPlazaRing: THREE.Mesh;
  private obeliskRing: THREE.Mesh;
  private obeliskProgressMesh: THREE.Mesh;
  private suddenDeathRing: THREE.Mesh;
  private dustPoints: THREE.Points;
  private bannerFlags: THREE.Mesh[] = [];
  private rimFlames: THREE.Mesh[] = [];

  constructor() {
    this.group.add(this.islandGroup);
    this.group.add(this.obstaclesGroup);
    this.group.add(this.slotsGroup);
    this.group.add(this.arrowsGroup);
    this.group.add(this.movePreviewGroup);
    this.group.add(this.mistGroup);

    const stone = getWeatheredStoneTextures();

    // === Moody Dark-Fantasy Twilight Chasm Sky Dome ===
    const skyGeo = new THREE.SphereGeometry(220, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x0b161f) },
        midColor: { value: new THREE.Color(0x162b38) },
        horizonColor: { value: new THREE.Color(0x213d49) },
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
          vec3 col = mix(horizonColor, midColor, smoothstep(-0.22, 0.25, h));
          col = mix(col, topColor, smoothstep(0.2, 0.85, h));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.group.add(new THREE.Mesh(skyGeo, skyMat));

    // === Layered Translucent Teal-Grey Mist Sheets in the Abyss Chasm ===
    const mistTex = getMistTexture();
    const mistConfigs = [
      { y: -6.5, size: 195, opacity: 0.56, color: 0x5c8c9c },
      { y: -12.5, size: 225, opacity: 0.68, color: 0x3b6575 },
      { y: -20.0, size: 260, opacity: 0.82, color: 0x1d3846 },
    ];
    for (const mc of mistConfigs) {
      const mMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(mc.size, mc.size),
        new THREE.MeshBasicMaterial({
          map: mistTex,
          color: mc.color,
          transparent: true,
          opacity: mc.opacity,
          depthWrite: false,
        }),
      );
      mMesh.rotation.x = -Math.PI / 2;
      mMesh.position.y = mc.y;
      this.mistGroup.add(mMesh);
    }

    // Subtle drifting blue-white arcane dust motes & warm distant embers
    const count = 110;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 4 + Math.random() * 44;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = 0.8 + Math.random() * 14;
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dustPoints = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({ color: 0xbae6fd, size: 0.26, transparent: true, opacity: 0.42 }),
    );
    this.group.add(this.dustPoints);

    // === Central Carved Runic Obelisk on Stepped Stone Rune Plaza ===
    const stoneAltarMat = new THREE.MeshStandardMaterial({
      color: 0x627079,
      map: stone.map,
      bumpMap: stone.bumpMap,
      bumpScale: 0.24,
      roughness: 0.84,
      metalness: 0.1,
    });
    const monolithMat = new THREE.MeshStandardMaterial({
      color: 0x3b4856,
      map: stone.map,
      bumpMap: stone.bumpMap,
      bumpScale: 0.28,
      roughness: 0.72,
      metalness: 0.22,
    });
    const ironMat = new THREE.MeshStandardMaterial({
      color: 0x2c343d,
      roughness: 0.45,
      metalness: 0.72,
    });

    // Glowing etched runic circle flush over center stone hexes
    const plazaTex = getObeliskPlazaTexture();
    const plazaGeo = new THREE.PlaneGeometry(13.6, 13.6);
    plazaGeo.rotateX(-Math.PI / 2);
    this.obeliskPlazaRing = new THREE.Mesh(
      plazaGeo,
      new THREE.MeshBasicMaterial({
        map: plazaTex,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      }),
    );
    this.obeliskPlazaRing.position.y = 0.05;
    this.group.add(this.obeliskPlazaRing);

    const step1 = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.85, 0.56, 8), stoneAltarMat);
    step1.position.y = 0.28;
    step1.receiveShadow = true;
    step1.castShadow = true;
    this.group.add(step1);

    const step2 = new THREE.Mesh(new THREE.CylinderGeometry(2.55, 2.95, 0.65, 8), stoneAltarMat);
    step2.position.y = 0.88;
    step2.receiveShadow = true;
    step2.castShadow = true;
    this.group.add(step2);

    // 4 flanking beveled corner rune pedestals on the altar
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const stele = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.45, 0.55), stoneAltarMat);
      stele.position.set(Math.cos(a) * 3.05, 0.9, Math.sin(a) * 3.05);
      stele.rotation.y = -a + Math.PI / 4;
      stele.castShadow = true;
      stele.receiveShadow = true;
      this.group.add(stele);
    }

    // Main tapered monolith shaft
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 1.48, 6.4, 4), monolithMat);
    shaft.rotation.y = Math.PI / 4;
    shaft.position.y = 4.35;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    this.obeliskVisualGroup.add(shaft);

    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.78, 1.55, 4), monolithMat);
    cap.rotation.y = Math.PI / 4;
    cap.position.y = 8.25;
    cap.castShadow = true;
    this.obeliskVisualGroup.add(cap);

    // 3 forged iron binding collars
    for (const [by, br] of [
      [2.1, 1.38],
      [4.3, 1.1],
      [6.55, 0.84],
    ]) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(br, br + 0.06, 0.24, 4), ironMat);
      band.rotation.y = Math.PI / 4;
      band.position.y = by;
      band.castShadow = true;
      this.obeliskVisualGroup.add(band);
    }

    // 4 vivid electric-cyan vertical rune faces glowing bright like reference
    const runeMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x0ea5e9,
      emissiveIntensity: 2.8,
      roughness: 0.15,
    });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.38, 4.9, 0.12), runeMat);
      strip.position.set(Math.sin(a) * 0.78, 4.35, Math.cos(a) * 0.78);
      strip.rotation.y = a;
      strip.rotation.x = -0.075;
      this.obeliskVisualGroup.add(strip);
      this.obeliskRuneMeshes.push(strip);
    }

    // Soft additive vertical arcane light column around Obelisk
    const beamGeo = new THREE.CylinderGeometry(0.95, 2.0, 11.2, 16, 1, true);
    this.obeliskLightBeam = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.1,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.obeliskLightBeam.position.y = 5.75;
    this.obeliskVisualGroup.add(this.obeliskLightBeam);

    // Orbiting forged-iron arcane sigil halo ring
    this.obeliskHaloGroup.position.y = 6.5;
    const haloRing = new THREE.Mesh(new THREE.TorusGeometry(1.82, 0.08, 6, 32), ironMat);
    haloRing.rotation.x = Math.PI / 2;
    this.obeliskHaloGroup.add(haloRing);

    const studMat = new THREE.MeshBasicMaterial({ color: 0xbae6fd });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const stud = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), studMat);
      stud.position.set(Math.cos(a) * 1.82, 0, Math.sin(a) * 1.82);
      this.obeliskHaloGroup.add(stud);
      this.obeliskHaloStuds.push(stud);
    }
    this.obeliskVisualGroup.add(this.obeliskHaloGroup);

    this.obeliskCoreOrb = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.32, 1),
      new THREE.MeshBasicMaterial({ color: 0xe0f2fe }),
    );
    this.obeliskCoreOrb.position.y = 9.45;
    this.obeliskVisualGroup.add(this.obeliskCoreOrb);

    this.group.add(this.obeliskVisualGroup);

    const ringGeo = new THREE.RingGeometry(7.2, 7.62, 48);
    ringGeo.rotateX(-Math.PI / 2);
    this.obeliskRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72, side: THREE.DoubleSide }),
    );
    this.obeliskRing.position.y = 0.07;
    this.group.add(this.obeliskRing);

    const progGeo = new THREE.CircleGeometry(7.2, 48);
    progGeo.rotateX(-Math.PI / 2);
    this.obeliskProgressMesh = new THREE.Mesh(
      progGeo,
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.24, side: THREE.DoubleSide }),
    );
    this.obeliskProgressMesh.position.y = 0.04;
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

  public refreshObeliskModel(): void {
    if (!hasLoadedModel('obelisk')) return;
    if (this.obeliskCustomModel) return;
    const inst = instantiateModel('obelisk', { targetHeight: 8.5 });
    if (!inst) return;
    this.obeliskVisualGroup.children.forEach((ch) => {
      ch.visible = false;
    });
    inst.wrapper.position.y = 1.25;
    this.obeliskVisualGroup.add(inst.wrapper);
    this.obeliskCustomModel = inst.wrapper;
  }

  public refreshEnvironmentModels(map: ArenaMap | null): void {
    this.refreshObeliskModel();
    if (map) {
      this.obstacleKey = '';
      this.rebuildObstacles(map);
    }
  }

  public syncMap(map: ArenaMap, selfPlayerIndex: number): void {
    const newIslandKey = `${map.playerCount}:${map.hexTiles.length}:${map.hexRadius}`;
    if (newIslandKey !== this.islandKey) {
      this.islandKey = newIslandKey;
      this.rebuildIsland(map);
    }

    const newObsKey = `${map.playerCount}:${map.obstacleLayoutIndex}`;
    if (newObsKey !== this.obstacleKey) {
      this.obstacleKey = newObsKey;
      this.rebuildObstacles(map);
    }

    const newSlotKey = `${map.playerCount}:${selfPlayerIndex}:${map.hexRadius}`;
    if (newSlotKey !== this.slotsKey) {
      this.slotsKey = newSlotKey;
      this.rebuildSlots(map, selfPlayerIndex);
    }
  }

  private rebuildIsland(map: ArenaMap): void {
    this.rimFlames = [];
    this.bannerFlags = [];
    clearAndDisposeGroup(this.islandGroup);

    const slabTex = getHexSlabTextures();
    const stone = getWeatheredStoneTextures();

    // === 1. TRUE 3D BEVELED STONE HEX TILES (InstancedMesh, 1-to-1 with map.hexTiles!) ===
    const hexOuterR = map.hexRadius * 0.935; // deep real ~0.32 recessed mortar groove between neighbors!
    const bevelSize = 0.15;
    const bevelThickness = 0.18;
    const hexShape = createPointyHexShape(Math.max(0.5, hexOuterR - bevelSize));
    const hexGeo = new THREE.ExtrudeGeometry(hexShape, {
      depth: 1.55,
      bevelEnabled: true,
      bevelThickness,
      bevelSize,
      bevelSegments: 2,
    });
    // Rotate so extrusion axis runs along -Y and the top beveled cap sits flush at y = 0.0
    hexGeo.rotateX(Math.PI / 2);
    hexGeo.translate(0, -bevelThickness, 0);
    hexGeo.computeVertexNormals();

    const hexMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: slabTex.map,
      bumpMap: slabTex.bumpMap,
      bumpScale: 0.24,
      roughness: 0.78,
      metalness: 0.12,
    });

    const hexInst = new THREE.InstancedMesh(hexGeo, hexMat, map.hexTiles.length);
    hexInst.receiveShadow = true;
    hexInst.castShadow = false;

    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();

    // Helper: check if hex is on outer rim for extra moss accent
    const tileSet = new Set(map.hexTiles.map((t) => `${t.q},${t.r}`));
    const mossPositions: Array<{ x: number; y: number; z: number; scale: number; rot: number }> = [];

    for (let i = 0; i < map.hexTiles.length; i++) {
      const t = map.hexTiles[i];
      dummy.position.set(t.x, t.elevation, t.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      hexInst.setMatrixAt(i, dummy.matrix);

      const n = hash2(t.q, t.r);
      const isEdge =
        !tileSet.has(`${t.q + 1},${t.r}`) ||
        !tileSet.has(`${t.q - 1},${t.r}`) ||
        !tileSet.has(`${t.q},${t.r + 1}`) ||
        !tileSet.has(`${t.q},${t.r - 1}`) ||
        !tileSet.has(`${t.q + 1},${t.r - 1}`) ||
        !tileSet.has(`${t.q - 1},${t.r + 1}`);

      if (t.kind === 'obelisk') {
        // Cool arcane-lit slate around central rune plaza
        tmpColor.setHex(n > 0.5 ? 0x7b98aa : 0x6b8798);
      } else if (t.kind === 'castle') {
        if (t.playerIndex === 0) tmpColor.setHex(0x7c92a8); // cool sapphire granite
        else if (t.playerIndex === 1) tmpColor.setHex(0x7a5c54); // volcanic basalt
        else if (t.playerIndex === 2) tmpColor.setHex(0x638275); // mossy crypt stone
        else tmpColor.setHex(0x8c826c);
      } else if (t.kind === 'slot') {
        if (t.playerIndex === 0) tmpColor.setHex(n > 0.5 ? 0x8698a6 : 0x788a98);
        else if (t.playerIndex === 1) tmpColor.setHex(n > 0.5 ? 0x856e68 : 0x76605a);
        else tmpColor.setHex(n > 0.5 ? 0x6f8b7e : 0x627c70);
      } else if (isEdge || n > 0.78) {
        // Subtle weathered mossy olive-slate border hexes
        tmpColor.setHex(n > 0.55 ? 0x688468 : 0x708476);
      } else {
        // Crisp varied dark-fantasy stone grey-slate
        const luma = 0x74 + Math.floor(n * 0x26);
        tmpColor.setRGB((luma * 0.96) / 255, (luma * 1.02) / 255, (luma * 1.04) / 255);
      }
      hexInst.setColorAt(i, tmpColor);

      if (isEdge && t.kind !== 'obelisk') {
        const edgeDirX = t.x / (Math.hypot(t.x, t.z) || 1);
        const edgeDirZ = t.z / (Math.hypot(t.x, t.z) || 1);
        mossPositions.push({
          x: t.x + edgeDirX * (map.hexRadius * 0.88) + (hash2(t.q + 3, t.r) - 0.5) * 0.7,
          y: t.elevation - 0.14,
          z: t.z + edgeDirZ * (map.hexRadius * 0.88) + (hash2(t.q, t.r + 5) - 0.5) * 0.7,
          scale: 0.55 + n * 0.55,
          rot: n * Math.PI * 2,
        });
      }
    }
    hexInst.instanceMatrix.needsUpdate = true;
    if (hexInst.instanceColor) hexInst.instanceColor.needsUpdate = true;
    this.islandGroup.add(hexInst);

    // === 2. Exact Hex-Hugging Dark Mossy Mortar Bed & Rocky Lip Under Every Hex ===
    // Replaces any smooth oval disc lip so the floating island has a genuine jagged rocky silhouette!
    const mortarShape = createPointyHexShape(map.hexRadius * 1.04);
    const mortarGeo = new THREE.ExtrudeGeometry(mortarShape, {
      depth: 2.2,
      bevelEnabled: false,
    });
    mortarGeo.rotateX(Math.PI / 2);
    mortarGeo.translate(0, -0.26, 0);
    const bedMat = new THREE.MeshStandardMaterial({
      color: 0x203227,
      map: stone.map,
      bumpMap: stone.bumpMap,
      bumpScale: 0.3,
      roughness: 0.96,
      metalness: 0.04,
    });
    const mortarInst = new THREE.InstancedMesh(mortarGeo, bedMat, map.hexTiles.length);
    mortarInst.receiveShadow = true;
    for (let i = 0; i < map.hexTiles.length; i++) {
      const t = map.hexTiles[i];
      dummy.position.set(t.x, t.elevation, t.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mortarInst.setMatrixAt(i, dummy.matrix);
    }
    mortarInst.instanceMatrix.needsUpdate = true;
    this.islandGroup.add(mortarInst);

    // === 3. Multi-Tiered Jagged 3D Rocky Cliff Underside Dropping into Chasm ===
    const cliffMat = new THREE.MeshStandardMaterial({
      color: 0x27343a,
      roughness: 0.94,
      metalness: 0.06,
      flatShading: true,
    });
    const darkRockMat = new THREE.MeshStandardMaterial({
      color: 0x1c272e,
      roughness: 0.96,
      metalness: 0.05,
      flatShading: true,
    });

    const tierConfigs = [
      { expand: -5.0, depth: 4.0, y: -2.45 },
      { expand: -8.2, depth: 6.0, y: -6.1 },
      { expand: -12.5, depth: 9.0, y: -11.2 },
    ];
    for (const tc of tierConfigs) {
      const sh = createPlateauShape(map, tc.expand);
      const geo = new THREE.ExtrudeGeometry(sh, { depth: tc.depth, bevelEnabled: false });
      geo.rotateX(Math.PI / 2);
      geo.translate(0, tc.y, 0);
      const mesh = new THREE.Mesh(geo, cliffMat);
      mesh.receiveShadow = true;
      this.islandGroup.add(mesh);
    }

    // Faceted jagged underside stalactite crags
    const cragCount = 26;
    for (let i = 0; i < cragCount; i++) {
      const a = (i / cragCount) * Math.PI * 2 + hash2(i, 9) * 0.2;
      const dist = 14 + hash2(i, 4) * 20;
      const rad = 4.2 + hash2(i, 2) * 5.2;
      const h = 10 + hash2(i, 7) * 14;
      const crag = new THREE.Mesh(new THREE.ConeGeometry(rad, h, 6), i % 2 === 0 ? cliffMat : darkRockMat);
      crag.rotation.x = Math.PI;
      crag.rotation.y = a;
      crag.position.set(Math.cos(a) * dist, -6.5 - h * 0.35, Math.sin(a) * dist);
      this.islandGroup.add(crag);
    }

    // Elevated jagged rocky cliff shelf beneath each corner castle so castles perch dramatically
    for (const corner of map.corners) {
      const cShelf = new THREE.Mesh(new THREE.CylinderGeometry(8.8, 10.6, 4.8, 8), cliffMat);
      cShelf.position.set(corner.castlePos.x, -2.5, corner.castlePos.z);
      cShelf.rotation.y = corner.angle;
      cShelf.receiveShadow = true;
      this.islandGroup.add(cShelf);
    }

    // Instanced mossy patches nestled inside outer hex crevices
    if (mossPositions.length > 0) {
      const mossGeo = new THREE.DodecahedronGeometry(0.45, 0);
      mossGeo.scale(1.5, 0.32, 1.3);
      const mossMat = new THREE.MeshStandardMaterial({ color: 0x35583a, roughness: 0.96, flatShading: true });
      const mossInst = new THREE.InstancedMesh(mossGeo, mossMat, mossPositions.length);
      for (let i = 0; i < mossPositions.length; i++) {
        const mp = mossPositions[i];
        dummy.position.set(mp.x, mp.y, mp.z);
        dummy.rotation.set(0, mp.rot, 0);
        dummy.scale.setScalar(mp.scale);
        dummy.updateMatrix();
        mossInst.setMatrixAt(i, dummy.matrix);
      }
      mossInst.instanceMatrix.needsUpdate = true;
      this.islandGroup.add(mossInst);
    }

    // === 4. Dramatic Cliff Rim Props: Faction Banners + Dark Obsidian Horns + Braziers ===
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x2a3038, roughness: 0.45, metalness: 0.72 });
    const hornMat = new THREE.MeshStandardMaterial({ color: 0x3a3234, roughness: 0.78, metalness: 0.2, flatShading: true });

    for (const corner of map.corners) {
      const cColor = new THREE.Color(PLAYER_COLORS[corner.playerIndex] ?? '#3b82f6');
      const flagMat = new THREE.MeshStandardMaterial({
        color: cColor,
        emissive: cColor,
        emissiveIntensity: 0.32,
        roughness: 0.65,
        side: THREE.DoubleSide,
      });

      const inX = -Math.cos(corner.angle);
      const inZ = -Math.sin(corner.angle);
      const tanX = -inZ;
      const tanZ = inX;

      // 2 tall flanking faction banners pushed outward onto the outer castle cliff rim
      for (const side of [-1, 1]) {
        const bx = corner.castlePos.x + inX * -1.2 + tanX * (side * 9.8);
        const bz = corner.castlePos.z + inZ * -1.2 + tanZ * (side * 9.8);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 5.4, 6), ironMat);
        pole.position.set(bx, 2.7, bz);
        pole.castShadow = true;
        this.islandGroup.add(pole);

        const cross = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.12, 0.12), ironMat);
        cross.position.set(bx, 4.9, bz);
        cross.rotation.y = Math.atan2(inX, inZ);
        this.islandGroup.add(cross);

        const banner = new THREE.Mesh(new THREE.PlaneGeometry(1.35, 2.6, 1, 3), flagMat);
        banner.position.set(bx, 3.6, bz);
        banner.rotation.y = Math.atan2(inX, inZ);
        this.islandGroup.add(banner);
        this.bannerFlags.push(banner);

        // Curved dramatic bone/obsidian horns pushed outside the hex perimeter flanking Dark Castle (playerIndex 1)
        if (corner.playerIndex === 1) {
          for (const hStep of [0, 1]) {
            const hx = corner.castlePos.x + inX * (4.0 + hStep * 5.8) + tanX * (side * (14.4 + hStep * 3.0));
            const hz = corner.castlePos.z + inZ * (4.0 + hStep * 5.8) + tanZ * (side * (14.4 + hStep * 3.0));
            const horn = new THREE.Mesh(new THREE.ConeGeometry(0.82 - hStep * 0.18, 4.6 - hStep * 0.9, 6), hornMat);
            horn.position.set(hx, 1.9, hz);
            horn.rotation.z = side * 0.28;
            horn.rotation.y = corner.angle;
            horn.castShadow = true;
            this.islandGroup.add(horn);
          }
        }
      }
    }

    // 9 iron fire braziers tucked around the plateau perimeter
    const flameColors = [0x60a5fa, 0xfb923c, 0x34d399];
    const postMat = new THREE.MeshStandardMaterial({
      color: 0x4b555c,
      map: stone.map,
      bumpMap: stone.bumpMap,
      bumpScale: 0.2,
      roughness: 0.85,
    });
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + 0.35;
      let nearestIdx = 0;
      let bestD = Infinity;
      const px = Math.cos(a) * 32;
      const pz = Math.sin(a) * 32;
      for (const c of map.corners) {
        const d = Math.hypot(px - c.castlePos.x, pz - c.castlePos.z);
        if (d < bestD) {
          bestD = d;
          nearestIdx = c.playerIndex;
        }
      }
      // Project onto valid edge hex
      const edgeHex = map.hexTiles.reduce((best, t) => {
        const d = Math.hypot(t.x - px, t.z - pz);
        return d < best.d ? { t, d } : best;
      }, { t: map.hexTiles[0], d: Infinity }).t;

      if (Math.hypot(edgeHex.x, edgeHex.z) < 20) continue;
      if (map.corners.some((c) => Math.hypot(edgeHex.x - c.castlePos.x, edgeHex.z - c.castlePos.z) < 8.5)) continue;

      // Push rim fire braziers outward off walkable edge hexes onto the cliff rim edge
      const outLen = Math.hypot(edgeHex.x, edgeHex.z) || 1;
      const rx = edgeHex.x + (edgeHex.x / outLen) * 2.2;
      const rz = edgeHex.z + (edgeHex.z / outLen) * 2.2;

      const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.48, 1.55, 6), postMat);
      pedestal.position.set(rx, 0.78, rz);
      pedestal.castShadow = true;
      this.islandGroup.add(pedestal);

      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.22, 0.28, 6), ironMat);
      bowl.position.set(rx, 1.65, rz);
      this.islandGroup.add(bowl);

      const fc = flameColors[nearestIdx % flameColors.length];
      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.28, 0.72, 5),
        new THREE.MeshBasicMaterial({ color: fc }),
      );
      flame.position.set(rx, 2.1, rz);
      this.islandGroup.add(flame);
      this.rimFlames.push(flame);
    }

    // === 5. Surrounding Jagged Multi-Rock Misty Canyon Cliffs ===
    const cliffTopMat = new THREE.MeshStandardMaterial({
      color: 0x2f463a,
      roughness: 0.96,
      flatShading: true,
    });
    const cliffSpecs = [
      { a: -2.42, d: 74, w: 22, h: 36, topY: 7 },
      { a: -1.85, d: 84, w: 28, h: 44, topY: 12 },
      { a: -1.12, d: 78, w: 24, h: 40, topY: 9 },
      { a: -0.42, d: 76, w: 25, h: 36, topY: 8 },
      { a: 0.22, d: 90, w: 30, h: 44, topY: 10 },
      { a: 0.95, d: 94, w: 26, h: 40, topY: 6 },
      { a: 2.15, d: 92, w: 26, h: 40, topY: 6 },
      { a: 2.75, d: 78, w: 24, h: 36, topY: 9 },
      { a: -2.98, d: 82, w: 24, h: 38, topY: 8 },
    ];
    for (let i = 0; i < cliffSpecs.length; i++) {
      const cs = cliffSpecs[i];
      const cg = new THREE.Group();
      // Main sculpted jagged rock formation (3 overlapping angular peaks/ledges, not flat stumps)
      for (let p = 0; p < 3; p++) {
        const pw = cs.w * (p === 0 ? 0.62 : p === 1 ? 0.44 : 0.36);
        const ph = cs.h * (p === 0 ? 1.0 : p === 1 ? 0.78 : 0.65);
        const peakGeo = new THREE.DodecahedronGeometry(pw, 0);
        peakGeo.scale(1.15, ph / (pw * 1.45), 0.92);
        const peak = new THREE.Mesh(peakGeo, (i + p) % 2 === 0 ? cliffMat : darkRockMat);
        peak.position.set(
          p === 0 ? 0 : (p === 1 ? -cs.w * 0.42 : cs.w * 0.38),
          cs.topY - ph * 0.38 + (p === 0 ? 2 : -3),
          p === 0 ? 0 : (p === 1 ? 2.5 : -2.2),
        );
        peak.rotation.set(hash2(i, p) * 0.25, hash2(p, i) * Math.PI, hash2(i + 2, p) * 0.22);
        cg.add(peak);
      }

      // Mossy stepped cliff shelf jutting toward the chasm
      const ledge = new THREE.Mesh(new THREE.CylinderGeometry(cs.w * 0.42, cs.w * 0.56, 4.5, 7), cliffTopMat);
      ledge.position.set(0, cs.topY - 4.2, cs.w * 0.25);
      ledge.rotation.y = i * 0.7;
      cg.add(ledge);

      // Subtle glowing distant rune veins on 2 side canyon walls matching reference screenshot
      if (i === 0 || i === 3) {
        const vein = new THREE.Mesh(
          new THREE.BoxGeometry(0.45, 3.2, 0.45),
          new THREE.MeshBasicMaterial({ color: i === 0 ? 0x38bdf8 : 0x34d399 }),
        );
        vein.position.set(0, cs.topY - 5.5, cs.w * 0.55);
        cg.add(vein);
      }

      cg.position.set(Math.cos(cs.a) * cs.d, 0, Math.sin(cs.a) * cs.d);
      cg.rotation.y = cs.a + Math.PI * 0.5;
      this.islandGroup.add(cg);
    }

    // === 6. Sagging Forged-Iron Catenary Chains Spanning the Abyss ===
    const chainGeo = new THREE.TorusGeometry(0.46, 0.14, 5, 10);
    const chainLinks: THREE.Matrix4[] = [];
    const chainAnchors = [
      { from: new THREE.Vector3(-28, -2.5, -6), to: new THREE.Vector3(-60, 2.5, -18) },
      { from: new THREE.Vector3(-22, -3.2, 22), to: new THREE.Vector3(-58, 1.5, 42) },
      { from: new THREE.Vector3(28, -2.5, -6), to: new THREE.Vector3(60, 3.0, -20) },
      { from: new THREE.Vector3(22, -3.0, 22), to: new THREE.Vector3(58, 2.0, 42) },
    ];
    for (const ch of chainAnchors) {
      const steps = 26;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const p = new THREE.Vector3().lerpVectors(ch.from, ch.to, t);
        p.y -= Math.sin(t * Math.PI) * 5.2; // realistic heavy chain sag
        dummy.position.copy(p);
        const tangent = new THREE.Vector3().subVectors(ch.to, ch.from).normalize();
        dummy.lookAt(p.clone().add(tangent));
        dummy.rotateZ(s % 2 === 0 ? 0 : Math.PI / 2);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        chainLinks.push(dummy.matrix.clone());
      }
    }
    const chainInst = new THREE.InstancedMesh(chainGeo, ironMat, chainLinks.length);
    for (let i = 0; i < chainLinks.length; i++) {
      chainInst.setMatrixAt(i, chainLinks[i]);
    }
    chainInst.instanceMatrix.needsUpdate = true;
    this.islandGroup.add(chainInst);
  }

  private rebuildObstacles(map: ArenaMap): void {
    clearAndDisposeGroup(this.obstaclesGroup);
    const stone = getWeatheredStoneTextures();
    const basaltMat = new THREE.MeshStandardMaterial({
      color: 0x525d64,
      map: stone.map,
      bumpMap: stone.bumpMap,
      bumpScale: 0.26,
      roughness: 0.88,
      metalness: 0.08,
    });
    const runeGlowMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.8,
    });
    const barkMat = new THREE.MeshStandardMaterial({ color: 0x423225, roughness: 0.94 });
    const pineDarkMat = new THREE.MeshStandardMaterial({ color: 0x24422a, roughness: 0.92 });

    const clampObstacleFootprint = (obj: THREE.Object3D, maxDiameter: number): number => {
      obj.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(obj);
      const sz = new THREE.Vector3();
      box.getSize(sz);
      const maxXZ = Math.max(sz.x, sz.z);
      if (maxXZ > maxDiameter) {
        obj.scale.multiplyScalar(maxDiameter / maxXZ);
        obj.updateMatrixWorld(true);
        box.setFromObject(obj);
      }
      obj.position.y += -box.min.y;
      return box.max.y - box.min.y;
    };

    for (const obs of map.obstacles) {
      const rotY = (obs.x * 1.7 + obs.z * 0.9) % (Math.PI * 2);
      const maxDiameter = obs.radius * 1.8;
      if (obs.kind === 'rock') {
        const customRock = hasLoadedModel('obs_rock')
          ? instantiateModel('obs_rock', { targetHeight: obs.height * 1.1 })
          : null;
        if (customRock) {
          applyDarkFantasyStyle(customRock.wrapper, 'rock');
          customRock.wrapper.position.set(obs.x, 0, obs.z);
          customRock.wrapper.rotation.y = rotY;
          clampObstacleFootprint(customRock.wrapper, maxDiameter);
          this.obstaclesGroup.add(customRock.wrapper);
        } else {
          const crag = new THREE.Mesh(new THREE.DodecahedronGeometry(obs.radius, 0), basaltMat);
          crag.scale.set(1, obs.height / (obs.radius * 1.45), 1);
          crag.position.set(obs.x, obs.height * 0.4, obs.z);
          crag.castShadow = true;
          crag.receiveShadow = true;
          this.obstaclesGroup.add(crag);
        }
      } else if (obs.kind === 'pillar') {
        const customPillar = hasLoadedModel('obs_pillar')
          ? instantiateModel('obs_pillar', { targetHeight: obs.height * 1.2 })
          : null;
        if (customPillar) {
          applyDarkFantasyStyle(customPillar.wrapper, 'pillar');
          customPillar.wrapper.position.set(obs.x, 0, obs.z);
          customPillar.wrapper.rotation.y = rotY;
          const clampedH = clampObstacleFootprint(customPillar.wrapper, maxDiameter);
          this.obstaclesGroup.add(customPillar.wrapper);

          const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), runeGlowMat);
          core.position.set(obs.x, clampedH + 0.45, obs.z);
          this.obstaclesGroup.add(core);
        } else {
          const mono = new THREE.Mesh(new THREE.BoxGeometry(obs.radius * 0.9, obs.height + 0.4, obs.radius * 0.9), basaltMat);
          mono.position.set(obs.x, obs.height * 0.5 + 0.2, obs.z);
          mono.castShadow = true;
          this.obstaclesGroup.add(mono);
        }
      } else {
        const customTree = hasLoadedModel('obs_tree')
          ? instantiateModel('obs_tree', { targetHeight: obs.height * 1.38 })
          : null;
        if (customTree) {
          applyDarkFantasyStyle(customTree.wrapper, 'tree');
          customTree.wrapper.position.set(obs.x, 0, obs.z);
          customTree.wrapper.rotation.y = rotY;
          clampObstacleFootprint(customTree.wrapper, maxDiameter);
          this.obstaclesGroup.add(customTree.wrapper);
        } else {
          const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.52, 1.8, 6), barkMat);
          trunk.position.set(obs.x, 0.9, obs.z);
          trunk.castShadow = true;
          this.obstaclesGroup.add(trunk);

          const c1 = new THREE.Mesh(new THREE.ConeGeometry(obs.radius * 1.15, 2.9, 6), pineDarkMat);
          c1.position.set(obs.x, 2.5, obs.z);
          c1.castShadow = true;
          this.obstaclesGroup.add(c1);
        }
      }
    }
  }

  private rebuildSlots(map: ArenaMap, selfPlayerIndex: number): void {
    clearAndDisposeGroup(this.slotsGroup);
    this.slotMeshes = [];
    const corner = map.corners[selfPlayerIndex];
    if (!corner) return;

    // Exact 1-to-1 pointy-top hex highlight flush on top of each extruded 3D stone hex slab!
    const fillR = map.hexRadius * 0.89;
    const innerRingR = map.hexRadius * 0.81;
    const outerRingR = map.hexRadius * 0.92;

    for (const slot of corner.slots) {
      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(fillR, 6),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.14, side: THREE.DoubleSide }),
      );
      disc.rotation.x = -Math.PI / 2;
      disc.rotation.z = Math.PI / 6; // matches pointy-top ExtrudeGeometry orientation EXACTLY!
      disc.position.set(slot.x, 0.03, slot.z);
      disc.userData = { isSlot: true, slotIndex: slot.slotIndex };
      this.slotsGroup.add(disc);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(innerRingR, outerRingR, 6),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.72, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.rotation.z = Math.PI / 6; // matches pointy-top ExtrudeGeometry orientation EXACTLY!
      ring.position.set(slot.x, 0.045, slot.z);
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
          fMat.opacity = 0.44;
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
        rMat.opacity = 0.88;
      } else if (isHovered) {
        fMat.color.setHex(0x38bdf8);
        fMat.opacity = 0.26;
        rMat.color.setHex(0xbae6fd);
        rMat.opacity = 0.92;
      } else {
        fMat.color.setHex(0xfbbf24);
        fMat.opacity = 0.12;
        rMat.color.setHex(0xfbbf24);
        rMat.opacity = 0.62;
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
    this.obeliskHaloGroup.rotation.y = timeSec * 0.55;
    this.obeliskHaloGroup.position.y = 6.5 + Math.sin(timeSec * 1.8) * 0.14;
    this.obeliskCoreOrb.position.y = 9.45 + Math.sin(timeSec * 2.6) * 0.18;
    this.obeliskCoreOrb.rotation.y = -timeSec * 1.2;
    this.obeliskPlazaRing.rotation.z = timeSec * 0.04;

    for (let i = 0; i < this.rimFlames.length; i++) {
      const f = this.rimFlames[i];
      const flick = 0.84 + Math.sin(timeSec * 10 + i * 2.3) * 0.22;
      f.scale.set(1, flick, 1);
    }

    for (let i = 0; i < this.bannerFlags.length; i++) {
      const b = this.bannerFlags[i];
      b.rotation.x = Math.sin(timeSec * 3.1 + i * 1.4) * 0.08;
    }

    this.mistGroup.rotation.y = timeSec * 0.009;
    this.dustPoints.rotation.y = timeSec * 0.022;

    let colorHex = 0x38bdf8;
    if (contested) {
      colorHex = 0xf59e0b;
    } else if (ownerPlayerIndex !== null) {
      colorHex = new THREE.Color(PLAYER_COLORS[ownerPlayerIndex] ?? '#38bdf8').getHex();
    } else if (capturingPlayerIndex !== null) {
      colorHex = new THREE.Color(PLAYER_COLORS[capturingPlayerIndex] ?? '#38bdf8').getHex();
    }

    for (const rm of this.obeliskRuneMeshes) {
      const mat = rm.material as THREE.MeshStandardMaterial;
      mat.color.setHex(colorHex);
      mat.emissive.setHex(colorHex);
    }
    for (const st of this.obeliskHaloStuds) {
      (st.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
    }
    (this.obeliskCoreOrb.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
    (this.obeliskLightBeam.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
    (this.obeliskPlazaRing.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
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

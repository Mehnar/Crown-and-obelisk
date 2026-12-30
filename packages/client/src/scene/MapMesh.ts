import * as THREE from 'three';
import { BALANCE, HERO_MAP, PLAYER_COLORS } from '@crown/data';
import type { WaypointTarget } from '@crown/data';
import type { ArenaMap, ClientSnapshot, MapObjectRuntimeState, Vec2 } from '../clientTypes.js';
import { clearAndDisposeGroup } from './dispose.js';
import { buildHexBridges } from './BridgeBuilder.js';
import { hasEnvModel, instantiateEnvModel } from './EnvModelLoader.js';
import { computeClientPreviewPath } from './hexPathPreview.js';
import { MapObjects3DManager } from './MapObjects3D.js';
import {
  getHexSlabTextures,
  getLavaCrackTexture,
  getMistTexture,
  getObeliskPlazaTexture,
  getWeatheredStoneTextures,
} from './ProceduralTextures.js';

function hash2(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

const HEX_DIRS: ReadonlyArray<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, -1],
  [-1, 1],
];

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
  tex.userData = { sharedAsset: true };
  badgeTexCache.set(k, tex);
  return tex;
}

/**
 * Pointy-top hexagon THREE.Shape matching `map.ts` axial coordinates.
 * Vertices lie at PI/6 + k*PI/3.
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

function createWaterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        #ifdef USE_INSTANCING
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        #else
          vec4 wp = modelMatrix * vec4(position, 1.0);
        #endif
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vWorldPos;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float amp = 0.5;
        for (int i = 0; i < 3; i++) {
          v += amp * noise(p);
          p *= 2.03;
          amp *= 0.5;
        }
        return v;
      }

      void main() {
        vec2 uv = vWorldPos.xz;
        float r = length(uv);
        vec2 flow1 = uv * 0.28 + vec2(uTime * 0.22, uTime * 0.14);
        vec2 flow2 = uv * 0.44 - vec2(uTime * 0.16, -uTime * 0.21);
        float n1 = fbm(flow1);
        float n2 = fbm(flow2);
        float wave = n1 * 0.55 + n2 * 0.45;

        // Luminous twilight cerulean water contrasting sharply against dark stone banks
        vec3 deepCol = vec3(0.05, 0.26, 0.44);
        vec3 midCol = vec3(0.10, 0.50, 0.72);
        vec3 moatGlow = vec3(0.24, 0.80, 1.0);

        float moatMask = 1.0 - smoothstep(10.0, 17.5, r);
        vec3 col = mix(deepCol, midCol, smoothstep(0.24, 0.74, wave));
        col = mix(col, moatGlow, moatMask * (0.34 + 0.18 * sin(uTime * 1.8 + r * 0.85)));

        // Sparkling moonlit wave crests & streaks
        float crest = smoothstep(0.66, 0.82, wave);
        col += vec3(0.62, 0.90, 1.0) * crest * 0.65;

        // Crisp cyan rim shimmer approaching outer island waterfalls
        float edgeFoam = smoothstep(58.0, 66.0, r) * smoothstep(0.38, 0.68, n2);
        col += vec3(0.75, 0.94, 1.0) * edgeFoam * 0.55;

        gl_FragColor = vec4(col, 0.95);
      }
    `,
  });
}

function createWaterfallMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i+vec2(1.,0.)), f.x), mix(hash(i+vec2(0.,1.)), hash(i+vec2(1.,1.)), f.x), f.y);
      }
      void main() {
        float streak1 = noise(vec2(vUv.x * 9.0, vUv.y * 4.5 + uTime * 2.8));
        float streak2 = noise(vec2(vUv.x * 16.0 + 3.1, vUv.y * 8.0 + uTime * 4.2));
        float foam = smoothstep(0.32, 0.78, streak1 * 0.6 + streak2 * 0.4);
        vec3 base = mix(vec3(0.12, 0.42, 0.62), vec3(0.75, 0.95, 1.0), foam * 0.75 + smoothstep(0.84, 1.0, vUv.y) * 0.45);
        float sideFade = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);
        float bottomFade = smoothstep(0.0, 0.36, vUv.y);
        float alpha = sideFade * bottomFade * (0.58 + foam * 0.34);
        gl_FragColor = vec4(base, alpha);
      }
    `,
  });
}

function createLightBeamMaterial(colorHex: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        float facing = abs(dot(normalize(vNormalW), normalize(vViewDir)));
        float radial = pow(facing, 1.7);
        float vertical = smoothstep(0.0, 0.14, vUv.y) * pow(1.0 - vUv.y, 1.35);
        float pulse = 0.86 + 0.14 * sin(uTime * 2.2 - vUv.y * 5.0);
        float alpha = radial * vertical * 0.24 * pulse;
        gl_FragColor = vec4(uColor * 1.35, alpha);
      }
    `,
  });
}

function resolveTileSector(t: { x: number; z: number; sectorIndex?: number }, map: ArenaMap): number {
  if (t.sectorIndex !== undefined) return t.sectorIndex;
  let bestIdx = 0;
  let bestD = Infinity;
  for (const c of map.corners) {
    const d = Math.hypot(t.x - c.castlePos.x, t.z - c.castlePos.z);
    if (d < bestD) {
      bestD = d;
      bestIdx = c.playerIndex;
    }
  }
  return bestIdx;
}

export class MapMesh {
  public readonly group = new THREE.Group();
  private islandGroup = new THREE.Group();
  private waterGroup = new THREE.Group();
  private bridgesGroup = new THREE.Group();
  private obstaclesGroup = new THREE.Group();
  private mapObjects3D = new MapObjects3DManager();
  private slotsGroup = new THREE.Group();
  private arrowsGroup = new THREE.Group();
  private movePreviewGroup = new THREE.Group();
  private mistGroup = new THREE.Group();

  private slotMeshes: Array<{ slotIndex: number; mesh: THREE.Mesh; ring: THREE.Mesh }> = [];
  private selectedSlotIndices = new Set<number>();
  private hoveredSlotIndex: number | null = null;
  private placementReady = false;
  private fieldIsFull = false;
  private occupiedSlots = new Set<number>();
  private benchPlacementActive = false;

  private islandKey = '';
  private bridgesKey = '';
  private obstacleKey = '';
  private slotsKey = '';
  private routesKey = '';
  private newUnitArrowMats: THREE.MeshBasicMaterial[] = [];
  private envReadyStamp = '';

  private waterMat: THREE.ShaderMaterial | null = null;
  private waterfallMat: THREE.ShaderMaterial | null = null;
  private obeliskVisualGroup = new THREE.Group();
  private obeliskModelRoot: THREE.Group | null = null;
  private obeliskCrystalNode: THREE.Object3D | null = null;
  private obeliskCrystalBaseY = 0;
  private obeliskDynamicMats: THREE.MeshStandardMaterial[] = [];
  private obeliskHaloGroup = new THREE.Group();
  private obeliskBeamMat: THREE.ShaderMaterial;
  private obeliskPlazaRing: THREE.Mesh;
  private obeliskRing: THREE.Mesh;
  private obeliskProgressMesh: THREE.Mesh;
  private obeliskCollider: THREE.Mesh;
  private suddenDeathRing: THREE.Mesh;
  private dustPoints: THREE.Points;
  private skyMat: THREE.ShaderMaterial;
  private lastMapRef: ArenaMap | null = null;

  constructor() {
    this.group.add(this.islandGroup);
    this.group.add(this.waterGroup);
    this.group.add(this.bridgesGroup);
    this.group.add(this.obstaclesGroup);
    this.group.add(this.mapObjects3D.group);
    this.group.add(this.slotsGroup);
    this.group.add(this.arrowsGroup);
    this.group.add(this.movePreviewGroup);
    this.group.add(this.mistGroup);

    // === Moody Dark-Fantasy Twilight Sky Dome with Faint Stars & Horizon Haze ===
    const skyGeo = new THREE.SphereGeometry(280, 32, 20);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        topColor: { value: new THREE.Color(0x050b14) },
        midColor: { value: new THREE.Color(0x0e2230) },
        horizonColor: { value: new THREE.Color(0x1b3a4b) },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 horizonColor;
        varying vec3 vDir;
        float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        void main() {
          float h = vDir.y;
          vec3 col = mix(horizonColor, midColor, smoothstep(-0.24, 0.22, h));
          col = mix(col, topColor, smoothstep(0.18, 0.85, h));
          // Subtle warm distant twilight glow along one horizon arc
          float arc = pow(max(0.0, dot(normalize(vec2(vDir.x, vDir.z)), normalize(vec2(-0.7, -0.7)))), 3.0);
          float band = exp(-pow((h - 0.04) * 5.0, 2.0));
          col += vec3(0.18, 0.12, 0.10) * arc * band * 0.7;
          // Crisp faint stars overhead
          if (h > 0.12) {
            vec3 cell = floor(vDir * 140.0);
            float s = hash(cell);
            if (s > 0.9965) {
              float tw = 0.65 + 0.35 * sin(uTime * 2.0 + s * 200.0);
              col += vec3(0.72, 0.88, 1.0) * smoothstep(0.12, 0.4, h) * tw * 0.6;
            }
          }
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.group.add(new THREE.Mesh(skyGeo, this.skyMat));

    // === Soft Edge-Free Layered Chasm Mist Sheets ===
    const mistTex = getMistTexture();
    const mistConfigs = [
      { y: -8.5, size: 280, opacity: 0.46, color: 0x4c8094 },
      { y: -16.0, size: 320, opacity: 0.6, color: 0x2b5568 },
      { y: -25.0, size: 360, opacity: 0.76, color: 0x163140 },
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

    // Subtle drifting arcane motes & warm embers
    const count = 150;
    const pos = new Float32Array(count * 3);
    const colArr = new Float32Array(count * 3);
    const palette = [new THREE.Color(0x93c5fd), new THREE.Color(0xfbbf24), new THREE.Color(0x6ee7b7)];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 4 + Math.random() * 68;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = 1.0 + Math.random() * 16;
      pos[i * 3 + 2] = Math.sin(a) * r;
      const c = palette[i % 3];
      colArr[i * 3] = c.r;
      colArr[i * 3 + 1] = c.g;
      colArr[i * 3 + 2] = c.b;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    dustGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    this.dustPoints = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({
        size: 0.34,
        vertexColors: true,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.group.add(this.dustPoints);

    // === Central Carved Runic Obelisk Plaza & Volumetric Beam ===
    const plazaTex = getObeliskPlazaTexture();
    const plazaGeo = new THREE.PlaneGeometry(14.8, 14.8);
    plazaGeo.rotateX(-Math.PI / 2);
    this.obeliskPlazaRing = new THREE.Mesh(
      plazaGeo,
      new THREE.MeshBasicMaterial({
        map: plazaTex,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.obeliskPlazaRing.position.y = 0.06;
    this.group.add(this.obeliskPlazaRing);

    this.obeliskBeamMat = createLightBeamMaterial(0x38bdf8);
    const beamGeo = new THREE.CylinderGeometry(1.15, 2.35, 16.0, 24, 1, true);
    const beamMesh = new THREE.Mesh(beamGeo, this.obeliskBeamMat);
    beamMesh.position.y = 8.4;
    this.obeliskVisualGroup.add(beamMesh);

    this.group.add(this.obeliskVisualGroup);
    this.rebuildObeliskVisual();

    // Invisible picking cylinder matching 0.01-map-rts waypoint targeting
    this.obeliskCollider = new THREE.Mesh(
      new THREE.CylinderGeometry(5.5, 5.5, 10.2, 12),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this.obeliskCollider.position.y = 5.1;
    this.obeliskCollider.userData = { isObelisk: true };
    this.group.add(this.obeliskCollider);

    // Obelisk capture radius ring + progress fill
    const ringGeo = new THREE.RingGeometry(7.15, 7.62, 56);
    ringGeo.rotateX(-Math.PI / 2);
    this.obeliskRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.obeliskRing.position.y = 0.08;
    this.group.add(this.obeliskRing);

    const progGeo = new THREE.CircleGeometry(7.15, 56);
    progGeo.rotateX(-Math.PI / 2);
    this.obeliskProgressMesh = new THREE.Mesh(
      progGeo,
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.obeliskProgressMesh.position.y = 0.05;
    this.obeliskProgressMesh.scale.set(0.01, 1, 0.01);
    this.group.add(this.obeliskProgressMesh);

    const sdGeo = new THREE.RingGeometry(0.95, 1.0, 64);
    sdGeo.rotateX(-Math.PI / 2);
    this.suddenDeathRing = new THREE.Mesh(
      sdGeo,
      new THREE.MeshBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 0.95, side: THREE.DoubleSide }),
    );
    this.suddenDeathRing.visible = false;
    this.group.add(this.suddenDeathRing);
  }

  private rebuildObeliskVisual(): void {
    if (this.obeliskModelRoot) {
      this.obeliskVisualGroup.remove(this.obeliskModelRoot);
      this.obeliskModelRoot = null;
      this.obeliskCrystalNode = null;
      this.obeliskDynamicMats = [];
    }

    if (hasEnvModel('obelisk')) {
      const m = instantiateEnvModel('obelisk', { targetHeight: 10.2, maxFootprintXZ: 6.4 });
      if (m) {
        m.traverse((child) => {
          const nm = (child.name || '').toLowerCase();
          if (nm.includes('crystalcore')) {
            this.obeliskCrystalNode = child;
            this.obeliskCrystalBaseY = child.position.y;
          }
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh || !mesh.material) return;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            const std = mat as THREE.MeshStandardMaterial;
            if (!std.isMeshStandardMaterial) continue;
            const mn = (std.name || '').toLowerCase();
            if (mn.includes('runeglow') || mn.includes('crystalcore')) {
              this.obeliskDynamicMats.push(std);
            }
          }
        });
        this.obeliskVisualGroup.add(m);
        this.obeliskModelRoot = m;
        return;
      }
    }

    // Clean procedural fallback before obelisk.glb finishes loading
    const fallback = new THREE.Group();
    const stone = getWeatheredStoneTextures();
    const mat = new THREE.MeshStandardMaterial({
      color: 0x4b5868,
      map: stone.map,
      normalMap: stone.normalMap,
      roughness: 0.78,
    });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.2, 1.0, 8), mat);
    base.position.y = 0.5;
    base.castShadow = true;
    fallback.add(base);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.35, 5.2, 4), mat);
    shaft.rotation.y = Math.PI / 4;
    shaft.position.y = 3.6;
    shaft.castShadow = true;
    fallback.add(shaft);
    const crysMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x0ea5e9,
      emissiveIntensity: 2.6,
      roughness: 0.14,
    });
    const crys = new THREE.Mesh(new THREE.OctahedronGeometry(0.72, 0), crysMat);
    crys.position.y = 7.4;
    fallback.add(crys);
    this.obeliskDynamicMats.push(crysMat);
    this.obeliskCrystalNode = crys;
    this.obeliskCrystalBaseY = 7.4;
    this.obeliskVisualGroup.add(fallback);
    this.obeliskModelRoot = fallback;
  }

  public refreshEnvironmentModels(map: ArenaMap | null): void {
    this.rebuildObeliskVisual();
    const targetMap = map ?? this.lastMapRef;
    if (!targetMap) return;
    this.envReadyStamp = '';
    this.islandKey = '';
    this.bridgesKey = '';
    this.obstacleKey = '';
    this.rebuildIslandAndWater(targetMap);
    this.rebuildBridges(targetMap);
    this.rebuildObstacles(targetMap);
    this.mapObjects3D.rebuild(targetMap, true);
  }

  public syncMap(map: ArenaMap, selfPlayerIndex: number): void {
    this.lastMapRef = map;
    const readyStamp = ['rock_cluster_1', 'cliff_mountain_1', 'tree_light_1', 'ruin_col_1']
      .map((id) => (hasEnvModel(id) ? '1' : '0'))
      .join('');
    const envChanged = readyStamp !== this.envReadyStamp;
    this.envReadyStamp = readyStamp;

    const newIslandKey = `${map.playerCount}:${map.seed}:${map.hexTiles.length}:${map.hexRadius}`;
    if (envChanged || newIslandKey !== this.islandKey) {
      this.islandKey = newIslandKey;
      this.rebuildIslandAndWater(map);
    }

    const newBridgesKey = `${map.playerCount}:${map.seed}:${map.bridges?.length ?? 0}`;
    if (envChanged || newBridgesKey !== this.bridgesKey) {
      this.bridgesKey = newBridgesKey;
      this.rebuildBridges(map);
    }

    const newObsKey = `${map.playerCount}:${map.seed}:${map.obstacleLayoutIndex}:${map.obstacles.length}`;
    if (envChanged || newObsKey !== this.obstacleKey) {
      this.obstacleKey = newObsKey;
      this.rebuildObstacles(map);
    }

    this.mapObjects3D.rebuild(map, envChanged);

    const newSlotKey = `${map.playerCount}:${map.seed}:${selfPlayerIndex}:${map.hexRadius}`;
    if (newSlotKey !== this.slotsKey) {
      this.slotsKey = newSlotKey;
      this.rebuildSlots(map, selfPlayerIndex);
    }
  }

  private rebuildIslandAndWater(map: ArenaMap): void {
    clearAndDisposeGroup(this.islandGroup);
    clearAndDisposeGroup(this.waterGroup);

    const slabTex = getHexSlabTextures();
    const stone = getWeatheredStoneTextures();
    const dryTiles = map.hexTiles.filter((t) => t.kind !== 'river' && t.kind !== 'bridge');
    const waterTiles = map.hexTiles.filter((t) => t.kind === 'river' || t.kind === 'bridge');
    const tileByKey = new Map(map.hexTiles.map((t) => [`${t.q},${t.r}`, t]));

    // === 1. MONOLITHIC BEVELED STONE HEX PLATEAU (NO bathroom-tile black gaps!) ===
    const hexOuterR = map.hexRadius * 0.992;
    const bevelSize = 0.065;
    const bevelThickness = 0.09;
    const hexShape = createPointyHexShape(Math.max(0.5, hexOuterR - bevelSize));
    const hexGeo = new THREE.ExtrudeGeometry(hexShape, {
      depth: 1.85,
      bevelEnabled: true,
      bevelThickness,
      bevelSize,
      bevelSegments: 2,
    });
    hexGeo.rotateX(Math.PI / 2);
    hexGeo.translate(0, -bevelThickness, 0);
    hexGeo.computeVertexNormals();

    const hexMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: slabTex.map,
      normalMap: slabTex.normalMap,
      roughnessMap: slabTex.roughnessMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.82,
      metalness: 0.08,
    });

    const hexInst = new THREE.InstancedMesh(hexGeo, hexMat, dryTiles.length);
    hexInst.receiveShadow = true;
    hexInst.castShadow = false;

    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();
    const lavaTiles: Array<{ x: number; z: number; seed: number }> = [];

    // Subtle stone road highlights between castles & Obelisk/bridges
    const bridgePositions = (map.bridges ?? []).map((b) => ({ x: b.x, z: b.z }));

    for (let i = 0; i < dryTiles.length; i++) {
      const t = dryTiles[i];
      const padRaise = t.kind === 'object_pad' ? 0.08 : t.kind === 'castle' ? 0.06 : 0;
      dummy.position.set(t.x, t.elevation + padRaise, t.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      hexInst.setMatrixAt(i, dummy.matrix);

      const n = hash2(t.q, t.r);
      const sec = resolveTileSector(t, map);
      const distCenter = Math.hypot(t.x, t.z);
      const nearBridge = bridgePositions.some((b) => Math.hypot(b.x - t.x, b.z - t.z) < 4.4);
      const isOuter = HEX_DIRS.some(([dq, dr]) => !tileByKey.has(`${t.q + dq},${t.r + dr}`));

      // Clean, noble, low-noise dark-fantasy biome palette
      if (t.kind === 'obelisk' || distCenter < 9.2) {
        tmpColor.setHex(n > 0.5 ? 0x3b5368 : 0x344a5e);
      } else if (t.kind === 'object_pad') {
        tmpColor.setHex(n > 0.5 ? 0x5c616c : 0x505662);
      } else if (t.kind === 'castle') {
        if (sec === 0) tmpColor.setHex(0x888479); // warm Light limestone courtyard
        else if (sec === 1) tmpColor.setHex(0x4c3a3a); // volcanic basalt
        else if (sec === 2) tmpColor.setHex(0x455c54); // crypt moss granite
        else tmpColor.setHex(0x645d52);
      } else if (nearBridge) {
        tmpColor.setHex(sec === 0 ? 0x767874 : sec === 1 ? 0x524542 : 0x4c5e56);
      } else if (sec === 0) {
        // Citadel of Light: cool twilight sage-meadow stone & warm limestone
        tmpColor.setHex(isOuter ? (n > 0.45 ? 0x3c5244 : 0x445849) : n > 0.5 ? 0x55645b : 0x4d5d55);
      } else if (sec === 1) {
        // Fallen Legion: volcanic charcoal-basalt & burnt umber
        tmpColor.setHex(n > 0.55 ? 0x453839 : 0x3c3133);
        if (n > 0.84 && distCenter > 24 && t.kind === 'arena') {
          lavaTiles.push({ x: t.x, z: t.z, seed: n });
        }
      } else if (sec === 2) {
        // Crypt Horde: weathered slate-granite & pale jade-moss
        tmpColor.setHex(isOuter ? 0x2f4842 : n > 0.5 ? 0x3c524c : 0x354944);
      } else {
        tmpColor.setHex(n > 0.5 ? 0x4c5761 : 0x434d56);
      }
      hexInst.setColorAt(i, tmpColor);
    }
    hexInst.instanceMatrix.needsUpdate = true;
    if (hexInst.instanceColor) hexInst.instanceColor.needsUpdate = true;
    this.islandGroup.add(hexInst);

    // Subtle glowing volcanic lava cracks on outer Fallen Legion hexes
    if (lavaTiles.length > 0) {
      const lavaTex = getLavaCrackTexture();
      const lavaMat = new THREE.MeshBasicMaterial({
        map: lavaTex,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      for (const lt of lavaTiles.slice(0, 9)) {
        const lm = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 3.8), lavaMat);
        lm.rotation.x = -Math.PI / 2;
        lm.rotation.z = lt.seed * Math.PI * 2;
        lm.position.set(lt.x, 0.05, lt.z);
        this.islandGroup.add(lm);
      }
    }

    // === 2. REAL 3D RECESSED RIVERBED + ANIMATED GLSL WATER + EDGE WATERFALLS ===
    if (waterTiles.length > 0) {
      const bedShape = createPointyHexShape(map.hexRadius * 1.12);
      const bedGeo = new THREE.ExtrudeGeometry(bedShape, { depth: 1.4, bevelEnabled: false });
      bedGeo.rotateX(Math.PI / 2);
      bedGeo.translate(0, -0.95, 0);
      const bedMat = new THREE.MeshStandardMaterial({
        color: 0x162933,
        map: stone.map,
        normalMap: stone.normalMap,
        roughness: 0.94,
      });
      const bedInst = new THREE.InstancedMesh(bedGeo, bedMat, waterTiles.length);
      for (let i = 0; i < waterTiles.length; i++) {
        const t = waterTiles[i];
        dummy.position.set(t.x, 0, t.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        bedInst.setMatrixAt(i, dummy.matrix);
      }
      bedInst.instanceMatrix.needsUpdate = true;
      this.waterGroup.add(bedInst);

      // Seamless overlapping animated GLSL water surface
      const surfShape = createPointyHexShape(map.hexRadius * 1.12);
      const surfGeo = new THREE.ShapeGeometry(surfShape);
      surfGeo.rotateX(-Math.PI / 2);
      this.waterMat = createWaterMaterial();
      const surfInst = new THREE.InstancedMesh(surfGeo, this.waterMat, waterTiles.length);
      for (let i = 0; i < waterTiles.length; i++) {
        const t = waterTiles[i];
        dummy.position.set(t.x, -0.26, t.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        surfInst.setMatrixAt(i, dummy.matrix);
      }
      surfInst.instanceMatrix.needsUpdate = true;
      this.waterGroup.add(surfInst);

      // Cascading chasm waterfalls on outer-rim river exits!
      const wfEdges: Array<{ x: number; z: number; angle: number }> = [];
      for (const t of waterTiles) {
        if (t.kind !== 'river') continue;
        const missingDir = HEX_DIRS.some(([dq, dr]) => !tileByKey.has(`${t.q + dq},${t.r + dr}`));
        if (missingDir && Math.hypot(t.x, t.z) > 22) {
          wfEdges.push({ x: t.x, z: t.z, angle: Math.atan2(t.x, t.z) });
        }
      }
      if (wfEdges.length > 0) {
        this.waterfallMat = createWaterfallMaterial();
        const mistTex = getMistTexture();
        const sprayMat = new THREE.SpriteMaterial({
          map: mistTex,
          color: 0xbde8ff,
          transparent: true,
          opacity: 0.48,
          depthWrite: false,
        });
        for (const e of wfEdges) {
          const outX = Math.sin(e.angle);
          const outZ = Math.cos(e.angle);
          const wf = new THREE.Mesh(new THREE.PlaneGeometry(map.hexRadius * 1.9, 28), this.waterfallMat);
          wf.position.set(e.x + outX * (map.hexRadius * 0.92), -14.3, e.z + outZ * (map.hexRadius * 0.92));
          wf.rotation.y = e.angle;
          this.waterGroup.add(wf);

          const spray = new THREE.Sprite(sprayMat);
          spray.scale.set(6.5, 4.2, 1);
          spray.position.set(e.x + outX * (map.hexRadius * 1.05), -0.9, e.z + outZ * (map.hexRadius * 1.05));
          this.waterGroup.add(spray);
        }
      }
    }

    // === 3. ORGANIC JAGGED FLOATING ISLAND UNDERSIDE (NO smooth cylinders!) ===
    const maxTileR = map.hexTiles.reduce((m, t) => Math.max(m, Math.hypot(t.x, t.z)), map.arenaRadius - 4);
    const baseR = maxTileR + map.hexRadius * 0.65;

    const cliffGeo = new THREE.CylinderGeometry(baseR * 0.96, baseR * 0.28, 22, 48, 6, false);
    const posAttr = cliffGeo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(posAttr.count * 3);
    const topCol = new THREE.Color(0x283640);
    const botCol = new THREE.Color(0x0c1720);
    const tmpC = new THREE.Color();

    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const y = posAttr.getY(i);
      const z = posAttr.getZ(i);
      const t = (y + 11) / 22; // 0 = bottom tip, 1 = top rim
      const ang = Math.atan2(z, x);
      const rad = Math.hypot(x, z);
      if (rad > 1.0) {
        const crag =
          Math.sin(ang * 7.0 + y * 0.12) * 2.4 +
          Math.cos(ang * 13.0 - y * 0.2) * 1.45 +
          (hash2(Math.round(ang * 10), Math.round(y)) - 0.5) * 1.6;
        const scaleR = (rad + crag * (0.4 + 0.6 * (1 - t))) / rad;
        posAttr.setX(i, x * scaleR);
        posAttr.setZ(i, z * scaleR);
      }
      if (t < 0.08) {
        posAttr.setY(i, y + (hash2(Math.round(x), Math.round(z)) - 0.5) * 4.5);
      }
      tmpC.copy(botCol).lerp(topCol, Math.pow(Math.max(0, t), 0.72));
      colors[i * 3] = tmpC.r;
      colors[i * 3 + 1] = tmpC.g;
      colors[i * 3 + 2] = tmpC.b;
    }
    cliffGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    cliffGeo.computeVertexNormals();
    const cliffMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.04,
      flatShading: true,
    });
    const cliffMesh = new THREE.Mesh(cliffGeo, cliffMat);
    cliffMesh.position.y = -12.6;
    cliffMesh.receiveShadow = true;
    this.islandGroup.add(cliffMesh);

    // Rugged hanging underside rock spires/stalactites around outer island rim
    const spireMat = new THREE.MeshStandardMaterial({ color: 0x1b2730, roughness: 0.95, flatShading: true });
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + hash2(i, 5) * 0.25;
      const dist = baseR * (0.58 + hash2(i, 3) * 0.3);
      const rad = 3.2 + hash2(i, 8) * 3.8;
      const h = 11 + hash2(i, 2) * 14;
      const spire = new THREE.Mesh(new THREE.ConeGeometry(rad, h, 6), spireMat);
      spire.rotation.x = Math.PI;
      spire.rotation.y = a;
      spire.position.set(Math.cos(a) * dist, -9.5 - h * 0.28, Math.sin(a) * dist);
      this.islandGroup.add(spire);
    }

    // Upright ancient broken ruin columns grounded solidly on real dry outer arena hexes (ZERO floating!)
    if (hasEnvModel('ruin_col_2')) {
      const bridgeList = map.bridges ?? [];
      const candidates = dryTiles.filter((t) => {
        if (t.kind !== 'arena') return false;
        const r = Math.hypot(t.x, t.z);
        if (r < baseR * 0.78) return false;
        if (map.corners.some((c) => Math.hypot(t.x - c.castlePos.x, t.z - c.castlePos.z) < 12.5)) return false;
        if ((map.mapObjects ?? []).some((o) => Math.hypot(t.x - o.x, t.z - o.z) < 9.5)) return false;
        if (bridgeList.some((b) => Math.hypot(t.x - b.x, t.z - b.z) < 6.0)) return false;
        if (map.obstacles.some((o) => Math.hypot(t.x - o.x, t.z - o.z) < 5.5)) return false;
        return true;
      });
      const pickedRuins: Array<{ x: number; z: number; elevation: number }> = [];
      for (const cand of candidates) {
        if (pickedRuins.length >= 5) break;
        if (pickedRuins.some((p) => Math.hypot(p.x - cand.x, p.z - cand.z) < 20.0)) continue;
        pickedRuins.push(cand);
      }
      for (let i = 0; i < pickedRuins.length; i++) {
        const pt = pickedRuins[i];
        const col = instantiateEnvModel('ruin_col_2', { targetHeight: 3.4 + (i % 2) * 0.9, maxFootprintXZ: 2.6 });
        if (col) {
          col.position.set(pt.x, pt.elevation - 0.05, pt.z);
          col.rotation.y = i * 1.35 + 0.4;
          this.islandGroup.add(col);
        }
      }
    }

    // === 4. DISTANT ATMOSPHERIC MOUNTAIN SILHOUETTES IN THE MISTY CHASM ===
    const mtnSpecs = [
      { a: -2.4, d: 120, h: 48, idx: 1 },
      { a: -1.72, d: 132, h: 58, idx: 2 },
      { a: -0.95, d: 126, h: 52, idx: 1 },
      { a: -0.25, d: 136, h: 46, idx: 2 },
      { a: 0.6, d: 140, h: 44, idx: 1 },
      { a: 1.55, d: 146, h: 54, idx: 2 },
      { a: 2.38, d: 130, h: 50, idx: 1 },
      { a: 3.0, d: 122, h: 46, idx: 2 },
    ];
    for (const ms of mtnSpecs) {
      const mId = ms.idx === 1 ? 'cliff_mountain_1' : 'cliff_mountain_2';
      if (hasEnvModel(mId)) {
        const m = instantiateEnvModel(mId, { targetHeight: ms.h, castShadow: false, receiveShadow: false });
        if (m) {
          m.position.set(Math.cos(ms.a) * ms.d, -32, Math.sin(ms.a) * ms.d);
          m.rotation.y = ms.a + Math.PI * 0.5;
          this.islandGroup.add(m);
        }
      }
    }
  }

  private rebuildBridges(map: ArenaMap): void {
    clearAndDisposeGroup(this.bridgesGroup);
    buildHexBridges(map, this.bridgesGroup);
  }

  private rebuildObstacles(map: ArenaMap): void {
    clearAndDisposeGroup(this.obstaclesGroup);
    const rockFallbackMat = new THREE.MeshStandardMaterial({ color: 0x4b5661, roughness: 0.9, flatShading: true });

    for (let i = 0; i < map.obstacles.length; i++) {
      const obs = map.obstacles[i];
      const rotY = ((obs.x * 1.7 + obs.z * 0.9) % (Math.PI * 2));
      const maxD = obs.radius * 2.15;

      if (obs.kind === 'rock') {
        const id = i % 2 === 0 ? 'rock_cluster_1' : 'rock_cluster_2';
        const m = hasEnvModel(id)
          ? instantiateEnvModel(id, { targetHeight: obs.height * 1.15, maxFootprintXZ: maxD })
          : null;
        if (m) {
          m.position.set(obs.x, 0, obs.z);
          m.rotation.y = rotY;
          this.obstaclesGroup.add(m);
        } else {
          const crag = new THREE.Mesh(new THREE.DodecahedronGeometry(obs.radius * 0.85, 0), rockFallbackMat);
          crag.scale.set(1, obs.height / (obs.radius * 1.4), 1);
          crag.position.set(obs.x, obs.height * 0.36, obs.z);
          crag.castShadow = true;
          this.obstaclesGroup.add(crag);
        }
      } else if (obs.kind === 'pillar') {
        const id = i % 2 === 0 ? 'ruin_col_1' : 'ruin_col_2';
        const m = hasEnvModel(id)
          ? instantiateEnvModel(id, { targetHeight: obs.height * 1.25, maxFootprintXZ: maxD * 0.9 })
          : null;
        if (m) {
          m.position.set(obs.x, 0, obs.z);
          m.rotation.y = rotY;
          this.obstaclesGroup.add(m);
        } else {
          const p = new THREE.Mesh(new THREE.BoxGeometry(obs.radius * 0.85, obs.height, obs.radius * 0.85), rockFallbackMat);
          p.position.set(obs.x, obs.height * 0.5, obs.z);
          p.castShadow = true;
          this.obstaclesGroup.add(p);
        }
      } else {
        const sec = resolveTileSector(obs, map);
        const prefix = sec === 1 ? 'tree_dark' : sec === 2 ? 'tree_undead' : 'tree_light';
        const id = `${prefix}_${i % 2 === 0 ? 1 : 2}`;
        const m = hasEnvModel(id)
          ? instantiateEnvModel(id, { targetHeight: obs.height * 1.42, maxFootprintXZ: maxD * 1.08 })
          : null;
        if (m) {
          m.position.set(obs.x, 0, obs.z);
          m.rotation.y = rotY;
          this.obstaclesGroup.add(m);
        } else {
          const trunk = new THREE.Mesh(
            new THREE.CylinderGeometry(0.24, 0.42, 1.8, 6),
            new THREE.MeshStandardMaterial({ color: 0x4b3828, roughness: 0.92 }),
          );
          trunk.position.set(obs.x, 0.9, obs.z);
          this.obstaclesGroup.add(trunk);
          const crown = new THREE.Mesh(
            new THREE.ConeGeometry(obs.radius * 0.9, 3.0, 6),
            new THREE.MeshStandardMaterial({ color: 0x2f5a3e, roughness: 0.88 }),
          );
          crown.position.set(obs.x, 2.5, obs.z);
          this.obstaclesGroup.add(crown);
        }
      }
    }
  }

  public getMapObjectPickables(): THREE.Object3D[] {
    return [...this.mapObjects3D.getPickables(), this.obeliskCollider];
  }

  private rebuildSlots(map: ArenaMap, selfPlayerIndex: number): void {
    clearAndDisposeGroup(this.slotsGroup);
    this.slotMeshes = [];
    const corner = map.corners[selfPlayerIndex];
    if (!corner) return;

    const fillR = map.hexRadius * 0.88;
    const innerRingR = map.hexRadius * 0.8;
    const outerRingR = map.hexRadius * 0.92;

    for (const slot of corner.slots) {
      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(fillR, 6),
        new THREE.MeshBasicMaterial({
          color: 0xfbbf24,
          transparent: true,
          opacity: 0.1,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      disc.rotation.x = -Math.PI / 2;
      disc.rotation.z = Math.PI / 6;
      disc.position.set(slot.x, 0.09, slot.z);
      disc.userData = { isSlot: true, slotIndex: slot.slotIndex };
      this.slotsGroup.add(disc);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(innerRingR, outerRingR, 6),
        new THREE.MeshBasicMaterial({
          color: 0xfbbf24,
          transparent: true,
          opacity: 0.52,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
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
      this.selectedSlotIndices = new Set([selectedSlotIndices]);
    } else if (selectedSlotIndices) {
      this.selectedSlotIndices = new Set(selectedSlotIndices);
    } else {
      this.selectedSlotIndices.clear();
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
      const isSelected = this.selectedSlotIndices.has(s.slotIndex);
      const isHovered = s.slotIndex === this.hoveredSlotIndex;
      const isOccupied = this.occupiedSlots.has(s.slotIndex);
      const fMat = s.mesh.material as THREE.MeshBasicMaterial;
      const rMat = s.ring.material as THREE.MeshBasicMaterial;
      if (isHovered && this.placementReady) {
        if (this.benchPlacementActive && this.fieldIsFull && !isOccupied) {
          fMat.color.setHex(0xef4444);
          fMat.opacity = 0.36;
          rMat.color.setHex(0xf87171);
          rMat.opacity = 0.96;
        } else if (isOccupied) {
          fMat.color.setHex(0x38bdf8);
          fMat.opacity = 0.34;
          rMat.color.setHex(0x7dd3fc);
          rMat.opacity = 0.96;
        } else {
          fMat.color.setHex(0x4ade80);
          fMat.opacity = 0.36;
          rMat.color.setHex(0xfef9c3);
          rMat.opacity = 0.98;
        }
      } else if (isSelected) {
        fMat.color.setHex(0x38bdf8);
        fMat.opacity = 0.34;
        rMat.color.setHex(0xfde047);
        rMat.opacity = 0.98;
      } else if (this.fieldIsFull) {
        if (this.benchPlacementActive && isOccupied) {
          fMat.color.setHex(0x38bdf8);
          fMat.opacity = 0.14;
          rMat.color.setHex(0x38bdf8);
          rMat.opacity = 0.72;
        } else {
          fMat.color.setHex(0x94a3b8);
          fMat.opacity = isOccupied ? 0.06 : 0.03;
          rMat.color.setHex(0x94a3b8);
          rMat.opacity = isOccupied ? 0.42 : 0.24;
        }
      } else if (this.placementReady) {
        fMat.color.setHex(0xfbbf24);
        fMat.opacity = 0.18;
        rMat.color.setHex(0xfde047);
        rMat.opacity = 0.82;
      } else if (isHovered) {
        fMat.color.setHex(0x38bdf8);
        fMat.opacity = 0.22;
        rMat.color.setHex(0xbae6fd);
        rMat.opacity = 0.9;
      } else {
        fMat.color.setHex(0xfbbf24);
        fMat.opacity = 0.09;
        rMat.color.setHex(0xfbbf24);
        rMat.opacity = 0.48;
      }
    }
    this.refreshMovePreview();
  }

  private refreshMovePreview(): void {
    clearAndDisposeGroup(this.movePreviewGroup);
    if (
      !this.slotsGroup.visible ||
      !this.placementReady ||
      this.selectedSlotIndices.size !== 1 ||
      this.hoveredSlotIndex === null
    ) {
      return;
    }
    const selSlot = [...this.selectedSlotIndices][0];
    if (selSlot === this.hoveredSlotIndex) return;
    const fromSlot = this.slotMeshes.find((s) => s.slotIndex === selSlot);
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
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.85, 3), mat);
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
    if (wp.kind === 'obelisk') return { x: 0, z: 0, ringR: snapshot.map.obeliskCaptureRadius };
    if (wp.kind === 'guard') {
      const c = snapshot.map.corners[snapshot.self.playerIndex];
      if (c) return { x: c.castlePos.x * 0.78, z: c.castlePos.z * 0.78, ringR: 2.8 };
    }
    if (wp.kind === 'map_object') {
      const o = snapshot.map.mapObjects.find((it) => it.id === wp.objectId);
      if (o) return { x: o.x, z: o.z, ringR: o.captureRadius };
    }
    if (wp.kind === 'castle') {
      const c = snapshot.map.corners[wp.playerIndex];
      if (c) return { x: c.castlePos.x, z: c.castlePos.z, ringR: 4.5 };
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
          y: 0.95 + Math.sin(t * Math.PI) * 1.45,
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

  public updateRouteArrows(snapshot: ClientSnapshot, selectedHeroUids: Set<string>): void {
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
    const newKey =
      `${snapshot.map.seed}|${snapshot.round}|${snapshot.self.playerIndex}|${ownsCarpet ? 1 : 0}|${selKey}|` +
      snapshot.self.heroes
        .filter((s) => s.slotIndex !== null)
        .map((s) => `${s.uid}:${s.slotIndex}:${s.purchasedThisRound ? 1 : 0}:${JSON.stringify(s.waypoints ?? [])}`)
        .join(',');
    if (newKey === this.routesKey) return;
    this.routesKey = newKey;

    this.newUnitArrowMats = [];
    clearAndDisposeGroup(this.arrowsGroup);

    const corner = snapshot.map.corners[snapshot.self.playerIndex];
    if (!corner) return;

    const drawnBadges = new Set<string>();
    const drawnNewRings = new Set<string>();

    for (const h of snapshot.self.heroes) {
      if (h.slotIndex === null) continue;
      const slot = corner.slots[h.slotIndex];
      const def = HERO_MAP[h.defId];
      if (!slot || !def) continue;

      const isSelected = selectedHeroUids.has(h.uid);
      const isNewUnit = Boolean(h.purchasedThisRound);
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
        const color = isNewUnit
          ? wi === 0
            ? 0xff5e1a
            : 0xff9f1c
          : wi === 0
            ? isFlying
              ? 0x38bdf8
              : WP_COLORS[0]
            : WP_COLORS[wi % WP_COLORS.length];
        const opacity = isNewUnit ? 0.98 : isSelected ? 0.96 : 0.45;

        const pts: Vec2[] = isFlying
          ? [{ x: curX, z: curZ }, { x: target.x, z: target.z }]
          : computeClientPreviewPath(snapshot.map, curX, curZ, target.x, target.z);

        const segMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity });
        if (isNewUnit) {
          segMat.userData.baseOpacity = 0.98;
          this.newUnitArrowMats.push(segMat);
        }
        const segLenTotal = pts.reduce(
          (acc, p, idx) => (idx === 0 ? 0 : acc + Math.hypot(p.x - pts[idx - 1].x, p.z - pts[idx - 1].z)),
          0,
        );

        if (isNewUnit && pts.length >= 2 && segLenTotal > 1.2) {
          const ribbonMat = new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity: 0.62,
            depthWrite: false,
            side: THREE.DoubleSide,
          });
          ribbonMat.userData.baseOpacity = 0.62;
          this.newUnitArrowMats.push(ribbonMat);
          const ribbon = new THREE.Mesh(
            this.buildRouteRibbonGeo(pts, isFlying, wi === 0 ? 0.2 : 0.24, 0.24),
            ribbonMat,
          );
          this.arrowsGroup.add(ribbon);
        }

        if (segLenTotal > 2.2) {
          const stepDist = isNewUnit ? 2.2 : isSelected ? 2.7 : 4.2;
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
              const py = isFlying ? 1.15 + Math.sin(Math.min(1, t) * Math.PI) * 1.45 : wi === 0 ? 0.28 : 0.34;
              const cone = new THREE.Mesh(
                new THREE.ConeGeometry(
                  isNewUnit ? 0.54 : isSelected ? 0.42 : 0.3,
                  isNewUnit ? 1.24 : isSelected ? 0.98 : 0.7,
                  3,
                ),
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

        if (isNewUnit && !isSelected) {
          const nk = `${wi}:${Math.round(target.x)}:${Math.round(target.z)}`;
          if (!drawnNewRings.has(nk)) {
            drawnNewRings.add(nk);
            const newRingMat = new THREE.MeshBasicMaterial({
              color: 0xff6b1a,
              transparent: true,
              opacity: 0.88,
              side: THREE.DoubleSide,
              depthWrite: false,
            });
            newRingMat.userData.baseOpacity = 0.88;
            this.newUnitArrowMats.push(newRingMat);
            const newRing = new THREE.Mesh(
              new THREE.RingGeometry(Math.max(1.25, target.ringR - 0.45), Math.max(1.75, target.ringR + 0.22), 32),
              newRingMat,
            );
            newRing.rotation.x = -Math.PI / 2;
            newRing.position.set(target.x, 0.18 + wi * 0.04, target.z);
            this.arrowsGroup.add(newRing);
          }
        }

        if (isSelected) {
          const bk = `${wi}:${Math.round(target.x)}:${Math.round(target.z)}`;
          if (!drawnBadges.has(bk)) {
            drawnBadges.add(bk);
            const ringMat = new THREE.MeshBasicMaterial({
              color,
              transparent: true,
              opacity: isNewUnit ? 0.92 : 0.82,
              side: THREE.DoubleSide,
            });
            if (isNewUnit) {
              ringMat.userData.baseOpacity = 0.92;
              this.newUnitArrowMats.push(ringMat);
            }
            const ring = new THREE.Mesh(
              new THREE.RingGeometry(Math.max(1.2, target.ringR - 0.48), Math.max(1.6, target.ringR + 0.1), 32),
              ringMat,
            );
            ring.rotation.x = -Math.PI / 2;
            ring.position.set(target.x, 0.16 + wi * 0.04, target.z);
            this.arrowsGroup.add(ring);

            const badge = new THREE.Sprite(
              new THREE.SpriteMaterial({
                map: getBadgeTexture(String(wi + 1), isNewUnit ? '#ff6b1a' : WP_HEX[wi % WP_HEX.length]),
                transparent: true,
                depthTest: false,
              }),
            );
            badge.scale.set(2.3, 2.3, 1);
            badge.position.set(target.x + (wi % 2 === 1 ? 1.6 : wi >= 2 ? -1.6 : 0), 3.6 + (wi >= 2 ? 0.5 : 0), target.z);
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
    mapObjectStates: MapObjectRuntimeState[],
    playerIndexById: Map<string, number>,
  ): void {
    this.skyMat.uniforms.uTime.value = timeSec;
    this.obeliskBeamMat.uniforms.uTime.value = timeSec;
    if (this.waterMat) this.waterMat.uniforms.uTime.value = timeSec;
    if (this.waterfallMat) this.waterfallMat.uniforms.uTime.value = timeSec;

    this.obeliskHaloGroup.rotation.y = timeSec * 0.45;
    this.obeliskHaloGroup.position.y = 6.2 + Math.sin(timeSec * 1.6) * 0.14;
    this.obeliskPlazaRing.rotation.y = timeSec * 0.04;

    if (this.obeliskCrystalNode) {
      this.obeliskCrystalNode.rotation.y = -timeSec * 1.1;
      this.obeliskCrystalNode.position.y = this.obeliskCrystalBaseY + Math.sin(timeSec * 2.2) * 0.16;
    }

    this.mistGroup.rotation.y = timeSec * 0.008;
    this.dustPoints.rotation.y = timeSec * 0.018;

    let colorHex = 0x38bdf8;
    if (contested) {
      colorHex = 0xf59e0b;
    } else if (ownerPlayerIndex !== null) {
      colorHex = new THREE.Color(PLAYER_COLORS[ownerPlayerIndex] ?? '#38bdf8').getHex();
    } else if (capturingPlayerIndex !== null) {
      colorHex = new THREE.Color(PLAYER_COLORS[capturingPlayerIndex] ?? '#38bdf8').getHex();
    }

    for (const mat of this.obeliskDynamicMats) {
      mat.emissive.setHex(colorHex);
      mat.emissiveIntensity = contested ? 2.8 + Math.sin(timeSec * 8) * 0.8 : 2.3 + Math.sin(timeSec * 2.1) * 0.35;
    }
    this.obeliskBeamMat.uniforms.uColor.value.setHex(colorHex);
    (this.obeliskPlazaRing.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
    (this.obeliskRing.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
    (this.obeliskProgressMesh.material as THREE.MeshBasicMaterial).color.setHex(colorHex);

    const s = Math.max(0.01, ownerPlayerIndex !== null ? 1 : progress);
    this.obeliskProgressMesh.scale.set(s, 1, s);

    if (this.newUnitArrowMats.length > 0) {
      const pulse = 0.72 + 0.28 * (0.5 + 0.5 * Math.sin(timeSec * 6.0));
      for (const m of this.newUnitArrowMats) {
        const base = (m.userData.baseOpacity as number | undefined) ?? 0.96;
        m.opacity = base * pulse;
      }
    }

    this.mapObjects3D.update(timeSec, mapObjectStates, playerIndexById);
  }

  public updateSuddenDeath(_active: boolean, _radius: number): void {
    this.suddenDeathRing.visible = false;
  }
}

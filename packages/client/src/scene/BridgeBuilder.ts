import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ArenaHexTile, ArenaMap, MapBridge } from '../clientTypes.js';
import { getWeatheredStoneTextures } from './ProceduralTextures.js';

type BridgeStyle = 'stone' | 'wood';
type PortKind = 'bridge' | 'land';

interface HexDir {
  dq: number;
  dr: number;
  angle: number; // world XZ angle atan2(dz, dx)
  dx: number; // unit vector X
  dz: number; // unit vector Z
}

/**
 * Exact cyclic 6-direction axial neighbor table matching `hexToWorld(q, r)` in `map.ts`.
 * Opposite direction of `d` is always `(d + 3) % 6`.
 */
const CYCLIC_DIRS: ReadonlyArray<HexDir> = [
  { dq: 1, dr: 0, angle: 0, dx: 1, dz: 0 },
  { dq: 0, dr: 1, angle: Math.PI / 3, dx: 0.5, dz: Math.sqrt(3) * 0.5 },
  { dq: -1, dr: 1, angle: (2 * Math.PI) / 3, dx: -0.5, dz: Math.sqrt(3) * 0.5 },
  { dq: -1, dr: 0, angle: Math.PI, dx: -1, dz: 0 },
  { dq: 0, dr: -1, angle: (-2 * Math.PI) / 3, dx: -0.5, dz: -Math.sqrt(3) * 0.5 },
  { dq: 1, dr: -1, angle: -Math.PI / 3, dx: 0.5, dz: -Math.sqrt(3) * 0.5 },
];

const SQRT3 = Math.sqrt(3);

function hKey(q: number, r: number): string {
  return `${q},${r}`;
}

function isDryWalkable(t: ArenaHexTile | undefined): boolean {
  if (!t) return false;
  return t.kind === 'arena' || t.kind === 'obelisk' || t.kind === 'object_pad' || t.kind === 'castle' || t.kind === 'slot';
}

function landRegionId(t: ArenaHexTile): string {
  if (t.kind === 'obelisk') return 'obelisk';
  if (t.kind === 'object_pad') return t.objectId ?? 'obj';
  return `sector_${t.sectorIndex ?? t.playerIndex ?? 'x'}`;
}

function baseStyleOf(b: MapBridge): BridgeStyle {
  return b.kind === 'obelisk' ? 'stone' : 'wood';
}

interface BridgeNode {
  key: string;
  bridge: MapBridge;
  style: BridgeStyle;
  ports: Map<number, PortKind>; // dirIndex 0..5 -> 'bridge' | 'land'
  isStraight: boolean;
  straightAxis: number; // 0..2 when isStraight
  hubStyle: BridgeStyle;
}

interface MaterialPalette {
  stoneDeck: THREE.MeshStandardMaterial;
  stoneTrim: THREE.MeshStandardMaterial;
  stonePier: THREE.MeshStandardMaterial;
  woodDeck: THREE.MeshStandardMaterial;
  woodDeckAlt: THREE.MeshStandardMaterial;
  woodRail: THREE.MeshStandardMaterial;
  iron: THREE.MeshStandardMaterial;
  runeGlow: THREE.MeshStandardMaterial;
  lanternGlow: THREE.MeshStandardMaterial;
}

function createPalette(): MaterialPalette {
  const stone = getWeatheredStoneTextures();
  return {
    stoneDeck: new THREE.MeshStandardMaterial({
      color: 0x8292a4,
      map: stone.map,
      normalMap: stone.normalMap,
      roughnessMap: stone.roughnessMap,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughness: 0.74,
      metalness: 0.08,
    }),
    stoneTrim: new THREE.MeshStandardMaterial({
      color: 0x506072,
      map: stone.map,
      normalMap: stone.normalMap,
      roughness: 0.8,
      metalness: 0.12,
    }),
    stonePier: new THREE.MeshStandardMaterial({
      color: 0x2f3b48,
      map: stone.map,
      normalMap: stone.normalMap,
      roughness: 0.88,
      metalness: 0.06,
    }),
    woodDeck: new THREE.MeshStandardMaterial({
      color: 0x654126,
      roughness: 0.86,
      metalness: 0.04,
    }),
    woodDeckAlt: new THREE.MeshStandardMaterial({
      color: 0x4f321c,
      roughness: 0.9,
      metalness: 0.04,
    }),
    woodRail: new THREE.MeshStandardMaterial({
      color: 0x3a2414,
      roughness: 0.9,
      metalness: 0.06,
    }),
    iron: new THREE.MeshStandardMaterial({
      color: 0x252c34,
      roughness: 0.38,
      metalness: 0.8,
    }),
    runeGlow: new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.55,
      roughness: 0.2,
    }),
    lanternGlow: new THREE.MeshStandardMaterial({
      color: 0xffe09a,
      emissive: 0xffa62b,
      emissiveIntensity: 2.4,
      roughness: 0.18,
    }),
  };
}

/**
 * Adds a carved submerged stone masonry pier anchored from `topY` down into the riverbed (`y = -1.3`).
 */
function addRiverPier(parent: THREE.Group, x: number, z: number, topY: number, widthZ: number, pal: MaterialPalette): void {
  const bottomY = -1.35;
  const h = Math.max(0.4, topY - bottomY);
  const pier = new THREE.Mesh(new THREE.BoxGeometry(0.68, h, Math.max(1.2, widthZ * 1.06)), pal.stonePier);
  pier.position.set(x, bottomY + h * 0.5, z);
  pier.castShadow = true;
  pier.receiveShadow = true;
  parent.add(pier);

  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.16, Math.max(1.36, widthZ * 1.16)), pal.stoneTrim);
  cap.position.set(x, topY - 0.06, z);
  parent.add(cap);
}

/**
 * Adds flanking glowing cyan rune bollards (stone) or warm iron lantern posts (wood) at a bank entrance.
 */
function addBankPosts(
  group: THREE.Group,
  localX: number,
  y: number,
  wHalf: number,
  style: BridgeStyle,
  pal: MaterialPalette,
): void {
  for (const s of [-1, 1]) {
    const lz = s * (wHalf + 0.04);
    if (style === 'stone') {
      const bollard = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.78, 0.36), pal.stoneTrim);
      bollard.position.set(localX, y + 0.39, lz);
      bollard.castShadow = true;
      group.add(bollard);

      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), pal.runeGlow);
      crystal.position.set(localX, y + 0.9, lz);
      group.add(crystal);
    } else {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.88, 0.24), pal.woodRail);
      post.position.set(localX, y + 0.44, lz);
      post.castShadow = true;
      group.add(post);

      // Diagonal lantern placement keeps entrance inviting without visual clutter
      if (s === 1) {
        const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.045, 0.52, 6), pal.iron);
        arm.position.set(localX, y + 1.08, lz);
        group.add(arm);

        const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 0.22), pal.lanternGlow);
        lamp.position.set(localX, y + 1.4, lz);
        group.add(lamp);

        const cap = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.14, 4), pal.iron);
        cap.rotation.y = Math.PI / 4;
        cap.position.set(localX, y + 1.6, lz);
        group.add(cap);
      }
    }
  }
}

/**
 * Adds a continuous sloped deck + girders + side parapets/railings along local `+X` from `x0` to `x1`.
 */
function addBridgeSegment(
  group: THREE.Group,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  archLift: number,
  wHalf: number,
  style: BridgeStyle,
  pal: MaterialPalette,
  railStart: number,
  railEnd: number,
): void {
  const span = x1 - x0;
  if (span <= 0.05) return;
  const deckW = wHalf * 2;
  const steps = Math.max(2, Math.round(span / (style === 'stone' ? 0.62 : 0.46)));
  const dx = span / steps;

  const evalY = (t: number) => (1 - t) * y0 + t * y1 + archLift * Math.sin(Math.PI * t);

  // Longitudinal underside support girders (wood) or masonry spine (stone)
  for (let i = 0; i < steps; i++) {
    const t0 = i / steps;
    const t1 = (i + 1) / steps;
    const tm = (t0 + t1) * 0.5;
    const xa = x0 + i * dx;
    const xb = x0 + (i + 1) * dx;
    const xm = (xa + xb) * 0.5;
    const ya = evalY(t0);
    const yb = evalY(t1);
    const ym = (ya + yb) * 0.5;
    const pitch = Math.atan2(yb - ya, dx);
    const segLen = Math.hypot(dx, yb - ya);

    if (style === 'stone') {
      const slab = new THREE.Mesh(
        new THREE.BoxGeometry(segLen + 0.04, 0.24, deckW),
        i % 2 === 0 ? pal.stoneDeck : pal.stoneTrim,
      );
      slab.position.set(xm, ym - 0.08, 0);
      slab.rotation.z = pitch;
      slab.receiveShadow = true;
      slab.castShadow = true;
      group.add(slab);

      const spine = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.06, 0.2, deckW - 0.16), pal.stonePier);
      spine.position.set(xm, ym - 0.22, 0);
      spine.rotation.z = pitch;
      group.add(spine);
    } else {
      // Individual dark-oak cross-plank with tiny beveled gap for crisp texture
      const plank = new THREE.Mesh(
        new THREE.BoxGeometry(Math.max(0.14, segLen - 0.05), 0.14, deckW),
        i % 2 === 0 ? pal.woodDeck : pal.woodDeckAlt,
      );
      plank.position.set(xm, ym - 0.03, 0);
      plank.rotation.z = pitch;
      plank.receiveShadow = true;
      plank.castShadow = true;
      group.add(plank);

      for (const gz of [-wHalf * 0.72, 0, wHalf * 0.72]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.05, 0.18, 0.18), pal.woodRail);
        beam.position.set(xm, ym - 0.15, gz);
        beam.rotation.z = pitch;
        group.add(beam);
      }
    }

    // Side parapets / timber railings ONLY inside [railStart, railEnd]
    const rx0 = Math.max(xa, railStart);
    const rx1 = Math.min(xb, railEnd);
    if (rx1 - rx0 > 0.04) {
      const rLen = Math.hypot(rx1 - rx0, evalY((rx1 - x0) / span) - evalY((rx0 - x0) / span));
      const rMidX = (rx0 + rx1) * 0.5;
      const rMidY = evalY((rMidX - x0) / span);
      const rPitch = Math.atan2(
        evalY((rx1 - x0) / span) - evalY((rx0 - x0) / span),
        rx1 - rx0,
      );

      for (const s of [-1, 1]) {
        const rz = s * (wHalf - 0.08);
        if (style === 'stone') {
          const parapet = new THREE.Mesh(new THREE.BoxGeometry(rLen + 0.05, 0.42, 0.24), pal.stoneTrim);
          parapet.position.set(rMidX, rMidY + 0.2, rz);
          parapet.rotation.z = rPitch;
          group.add(parapet);
        } else {
          const topRail = new THREE.Mesh(new THREE.BoxGeometry(rLen + 0.05, 0.12, 0.14), pal.woodRail);
          topRail.position.set(rMidX, rMidY + 0.48, rz);
          topRail.rotation.z = rPitch;
          group.add(topRail);

          const midRail = new THREE.Mesh(new THREE.BoxGeometry(rLen + 0.05, 0.08, 0.1), pal.woodDeckAlt);
          midRail.position.set(rMidX, rMidY + 0.25, rz);
          midRail.rotation.z = rPitch;
          group.add(midRail);
        }
      }
      // Periodic intermediate timber rail posts
      if (style === 'wood' && i % 3 === 1 && xm > railStart + 0.25 && xm < railEnd - 0.25) {
        for (const s of [-1, 1]) {
          const p = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.56, 0.16), pal.woodRail);
          p.position.set(xm, ym + 0.26, s * (wHalf - 0.08));
          group.add(p);
        }
      }
    }
    void tm;
  }
}

/**
 * Adds a smooth beveled landing apron extending from a hex bank boundary onto the dry land slab
 * so bridges ALWAYS land 100% flush with zero floating gap or lip.
 */
function addBankApron(
  group: THREE.Group,
  edgeX: number,
  edgeY: number,
  dirSign: 1 | -1,
  wHalf: number,
  style: BridgeStyle,
  pal: MaterialPalette,
): void {
  const apronLen = 0.74;
  const endY = 0.01;
  const endX = edgeX + dirSign * apronLen;
  const x0 = Math.min(edgeX, endX);
  const x1 = Math.max(edgeX, endX);
  const y0 = dirSign === 1 ? edgeY : endY;
  const y1 = dirSign === 1 ? endY : edgeY;
  const rStart = dirSign === -1 ? x0 + 0.34 : x0;
  const rEnd = dirSign === 1 ? x1 - 0.34 : x1;
  addBridgeSegment(group, x0, x1, y0, y1, 0, wHalf, style, pal, rStart, rEnd);

  // Flared threshold sill anchored cleanly on the dry bank hex so the landing destination is unmistakable
  const sill = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.09, wHalf * 2.22),
    style === 'stone' ? pal.stoneTrim : pal.woodRail,
  );
  sill.position.set(edgeX + dirSign * 0.56, 0.045, 0);
  sill.receiveShadow = true;
  group.add(sill);

  // Override clean rail ends on the bank: bollards/lanterns sit right at edge boundary!
  addBankPosts(group, edgeX + dirSign * 0.14, Math.max(edgeY, endY) * 0.65, wHalf, style, pal);
}

/**
 * Builds the exact Euclidean regular hexagon matching edge half-width `wHalf`
 * whose 6 flat face normals align EXACTLY with `CYCLIC_DIRS`!
 */
function createHubHexGeometry(wHalf: number, depth: number): THREE.ExtrudeGeometry {
  const circumR = wHalf * 2;
  const shape = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 6 + (i * Math.PI) / 3;
    const x = Math.cos(a) * circumR;
    const y = Math.sin(a) * circumR;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.03,
    bevelSegments: 1,
  });
  geo.rotateX(Math.PI / 2);
  return geo;
}

/**
 * Universal Hex-Topology Bridge & Junction Engine.
 * Handles ALL 64 possible neighbor configurations on pointy-top axial hex maps:
 *  - 1-hex / 2-hex / N-hex straight arched spans (seamless continuous curve, submerged piers)
 *  - 60° and 120° angled bends (hexagonal Junction Hub with open active faces & closed water faces)
 *  - T-junctions, Y-junctions, X-junctions, 5/6-way hubs
 *  - Wood-meets-Stone interchanges (auto-promoted to a shared stone hub with recessed cyan rune medallion)
 */
export function buildHexBridges(map: ArenaMap, targetGroup: THREE.Group): void {
  const bridges = map.bridges ?? [];
  if (bridges.length === 0) return;

  const tempGroup = new THREE.Group();
  const pal = createPalette();
  const R = map.hexRadius;
  const A = R * SQRT3 * 0.5; // exact apothem from hex center to edge midpoint
  const W_HALF = R * 0.40; // full deck width = 1.76 < edge length 2.2
  const HUB_INRADIUS = W_HALF * SQRT3; // exact apothem of hub hex so faces match arm width 2*W_HALF!
  const HUB_Y = 0.22;
  const BANK_Y = 0.05;

  const tileByKey = new Map<string, ArenaHexTile>();
  for (const t of map.hexTiles) tileByKey.set(hKey(t.q, t.r), t);

  const bridgeByKey = new Map<string, MapBridge>();
  for (const b of bridges) bridgeByKey.set(hKey(b.q, b.r), b);

  // === 1. Build Unified Symmetric Bridge Graph ===
  const nodes = new Map<string, BridgeNode>();

  for (const b of bridges) {
    const key = hKey(b.q, b.r);
    const ports = new Map<number, PortKind>();
    const landDirs: Array<{ dir: number; region: string }> = [];

    for (let d = 0; d < 6; d++) {
      const nq = b.q + CYCLIC_DIRS[d].dq;
      const nr = b.r + CYCLIC_DIRS[d].dr;
      const nk = hKey(nq, nr);
      if (bridgeByKey.has(nk)) {
        ports.set(d, 'bridge');
      } else {
        const nt = tileByKey.get(nk);
        if (isDryWalkable(nt)) {
          landDirs.push({ dir: d, region: landRegionId(nt!) });
        }
      }
    }

    // Group adjacent dry bank directions by contiguous cyclic arcs of the SAME land region
    // so a straight bank with 2 touching hexes gets ONE crisp straight port instead of splayed forks!
    if (landDirs.length > 0) {
      const landByDir = new Map(landDirs.map((ld) => [ld.dir, ld.region]));
      const visited = new Set<number>();

      // Compute reference vector pointing AWAY from existing bridge neighbors (or using b.angle)
      let refX = Math.cos(b.angle);
      let refZ = Math.sin(b.angle);
      let brSumX = 0;
      let brSumZ = 0;
      let brCount = 0;
      for (const [d, pk] of ports) {
        if (pk === 'bridge') {
          brSumX += CYCLIC_DIRS[d].dx;
          brSumZ += CYCLIC_DIRS[d].dz;
          brCount++;
        }
      }
      if (brCount > 0) {
        const len = Math.hypot(brSumX, brSumZ);
        if (len > 0.1) {
          refX = -brSumX / len;
          refZ = -brSumZ / len;
        }
      }

      const arcs: Array<{ region: string; dirs: number[] }> = [];
      for (const ld of landDirs) {
        if (visited.has(ld.dir)) continue;
        // Walk both directions around the 6-cycle for same region
        const dirs = [ld.dir];
        visited.add(ld.dir);
        for (const step of [1, -1]) {
          let cur = (ld.dir + step + 6) % 6;
          while (!visited.has(cur) && landByDir.get(cur) === ld.region) {
            visited.add(cur);
            dirs.push(cur);
            cur = (cur + step + 6) % 6;
          }
        }
        arcs.push({ region: ld.region, dirs });
      }

      if (brCount === 0 && arcs.length === 2) {
        // Jointly pair the two opposing land arcs so 180° straight crossings are never broken into fake 120° hubs!
        const angleCos = Math.cos(b.angle);
        const angleSin = Math.sin(b.angle);
        let bestA = arcs[0].dirs[0];
        let bestB = arcs[1].dirs[0];
        let bestPairScore = -Infinity;
        for (const dA of arcs[0].dirs) {
          for (const dB of arcs[1].dirs) {
            const diff = Math.min((dB - dA + 6) % 6, (dA - dB + 6) % 6);
            const ax = CYCLIC_DIRS[dB].dx - CYCLIC_DIRS[dA].dx;
            const az = CYCLIC_DIRS[dB].dz - CYCLIC_DIRS[dA].dz;
            const alen = Math.hypot(ax, az) || 1;
            const align = Math.abs((ax * angleCos + az * angleSin) / alen);
            const pairScore = (diff === 3 ? 10.0 : diff === 2 ? 3.0 : 0.0) + align;
            if (pairScore > bestPairScore) {
              bestPairScore = pairScore;
              bestA = dA;
              bestB = dB;
            }
          }
        }
        ports.set(bestA, 'land');
        ports.set(bestB, 'land');
      } else {
        const angleCos = Math.cos(b.angle);
        const angleSin = Math.sin(b.angle);
        for (const arc of arcs) {
          let bestDir = arc.dirs[0];
          let bestScore = -Infinity;
          for (const d of arc.dirs) {
            const opp = (d + 3) % 6;
            let score = 0;
            if (ports.get(opp) === 'bridge') score += 10.0;
            else if (landByDir.has(opp) && landByDir.get(opp) !== arc.region) score += 5.0;
            if (brCount > 0) {
              score += CYCLIC_DIRS[d].dx * refX + CYCLIC_DIRS[d].dz * refZ;
            } else {
              score += Math.abs(CYCLIC_DIRS[d].dx * angleCos + CYCLIC_DIRS[d].dz * angleSin);
            }
            if (score > bestScore) {
              bestScore = score;
              bestDir = d;
            }
          }
          ports.set(bestDir, 'land');
        }
      }
    }

    // Fallback safety: if an isolated bridge hex has only 1 port, mirror opposite side for readability
    if (ports.size === 1) {
      const only = [...ports.keys()][0];
      ports.set((only + 3) % 6, 'land');
    }

    const style = baseStyleOf(b);
    nodes.set(key, {
      key,
      bridge: b,
      style,
      ports,
      isStraight: false,
      straightAxis: 0,
      hubStyle: style,
    });
  }

  // === 2. Classify STRAIGHT vs HUB Nodes ===
  for (const node of nodes.values()) {
    const dirList = [...node.ports.keys()];
    let touchesOtherStyle = false;
    for (const [d, pk] of node.ports) {
      if (pk === 'bridge') {
        const nk = hKey(node.bridge.q + CYCLIC_DIRS[d].dq, node.bridge.r + CYCLIC_DIRS[d].dr);
        const nb = nodes.get(nk);
        if (nb && nb.style !== node.style) touchesOtherStyle = true;
      }
    }
    if (touchesOtherStyle || node.style === 'stone') {
      node.hubStyle = 'stone';
    }
    if (
      dirList.length === 2 &&
      (dirList[0] + 3) % 6 === dirList[1] &&
      !touchesOtherStyle
    ) {
      node.isStraight = true;
      node.straightAxis = dirList[0] % 3;
    } else {
      node.isStraight = false;
    }
  }

  // === 3. Build Maximal Contiguous Straight Arched Chains ===
  const usedStraight = new Set<string>();
  for (const node of nodes.values()) {
    if (!node.isStraight || usedStraight.has(node.key)) continue;

    const dPos = node.straightAxis;
    const dNeg = (dPos + 3) % 6;

    // Walk backward to chain start
    let start = node;
    while (true) {
      const prevK = hKey(start.bridge.q + CYCLIC_DIRS[dNeg].dq, start.bridge.r + CYCLIC_DIRS[dNeg].dr);
      const prev = nodes.get(prevK);
      if (prev && prev.isStraight && prev.straightAxis === dPos && prev.style === node.style && !usedStraight.has(prev.key)) {
        start = prev;
      } else {
        break;
      }
    }

    // Walk forward collecting entire chain
    const chain: BridgeNode[] = [];
    let cur: BridgeNode | undefined = start;
    while (cur && cur.isStraight && cur.straightAxis === dPos && cur.style === node.style && !usedStraight.has(cur.key)) {
      usedStraight.add(cur.key);
      chain.push(cur);
      const nextK = hKey(cur.bridge.q + CYCLIC_DIRS[dPos].dq, cur.bridge.r + CYCLIC_DIRS[dPos].dr);
      cur = nodes.get(nextK);
    }

    const first = chain[0];
    const last = chain[chain.length - 1];
    const negKind = first.ports.get(dNeg) ?? 'land';
    const posKind = last.ports.get(dPos) ?? 'land';

    const dir = CYCLIC_DIRS[dPos];
    const cx = (first.bridge.x + last.bridge.x) * 0.5;
    const cz = (first.bridge.z + last.bridge.z) * 0.5;
    const halfSpan = chain.length * A;

    const y0 = negKind === 'bridge' ? HUB_Y : BANK_Y;
    const y1 = posKind === 'bridge' ? HUB_Y : BANK_Y;
    const bothLand = negKind === 'land' && posKind === 'land';
    const archLift = bothLand ? (chain.length >= 2 ? 0.34 : 0.24) : 0.08;

    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    g.rotation.y = -dir.angle;

    // Continuous smooth deck & railings across full chain [-halfSpan, +halfSpan]
    addBridgeSegment(g, -halfSpan, halfSpan, y0, y1, archLift, W_HALF, node.style, pal, -halfSpan, halfSpan);

    // Bank landing aprons + bollards/lanterns at dry endpoints
    if (negKind === 'land') addBankApron(g, -halfSpan, y0, -1, W_HALF, node.style, pal);
    if (posKind === 'land') addBankApron(g, halfSpan, y1, 1, W_HALF, node.style, pal);

    // Submerged masonry piers at internal boundaries between tiles of multi-hex spans
    if (chain.length >= 2) {
      for (let i = 1; i < chain.length; i++) {
        const lx = -halfSpan + i * 2 * A;
        const t = i / chain.length;
        const pierTopY = (1 - t) * y0 + t * y1 + archLift * Math.sin(Math.PI * t) - 0.14;
        addRiverPier(g, lx, 0, pierTopY, W_HALF * 2, pal);
      }
    }

    tempGroup.add(g);
  }

  // === 4. Build Exact Hexagonal Junction Hubs & Active/Closed Edge Arms ===
  const hubDeckGeo = createHubHexGeometry(W_HALF, 0.22);
  hubDeckGeo.userData = { sharedAsset: true };

  for (const node of nodes.values()) {
    if (node.isStraight) continue;

    const hg = new THREE.Group();
    hg.position.set(node.bridge.x, 0, node.bridge.z);

    // Submerged octagonal masonry foundation pier under every hub
    const pier = new THREE.Mesh(new THREE.CylinderGeometry(HUB_INRADIUS * 0.9, HUB_INRADIUS * 1.04, 1.55, 8), pal.stonePier);
    pier.position.y = HUB_Y - 0.94;
    pier.receiveShadow = true;
    hg.add(pier);

    // Exact hexagonal hub deck matching flat arm width 2 * W_HALF on all 6 faces
    const hubMat = node.hubStyle === 'stone' ? pal.stoneDeck : pal.woodDeck;
    const deck = new THREE.Mesh(hubDeckGeo, hubMat);
    deck.position.y = HUB_Y;
    deck.receiveShadow = true;
    deck.castShadow = true;
    hg.add(deck);

    // Stone hubs feature a subtle inlaid carved cyan arcane medallion in the center
    if (node.hubStyle === 'stone') {
      const outer = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.55, 6), pal.runeGlow);
      outer.rotation.x = -Math.PI / 2;
      outer.rotation.z = Math.PI / 6;
      outer.position.y = HUB_Y + 0.05;
      hg.add(outer);

      const inner = new THREE.Mesh(new THREE.CircleGeometry(0.32, 6), pal.stoneTrim);
      inner.rotation.x = -Math.PI / 2;
      inner.rotation.z = Math.PI / 6;
      inner.position.y = HUB_Y + 0.048;
      hg.add(inner);
    }

    // Build all 6 hex faces: ACTIVE port -> seamless arm; INACTIVE port -> closed edge railing!
    for (let d = 0; d < 6; d++) {
      const dir = CYCLIC_DIRS[d];
      const fg = new THREE.Group();
      fg.rotation.y = -dir.angle;

      const pk = node.ports.get(d);
      if (pk) {
        let armStyle: BridgeStyle = node.hubStyle;
        if (pk === 'bridge') {
          const nk = hKey(node.bridge.q + dir.dq, node.bridge.r + dir.dr);
          const nb = nodes.get(nk);
          // Wood arm approaching shared stone hub transitions cleanly!
          if (nb && nb.style === 'wood' && node.style === 'wood') armStyle = 'wood';
          else if (nb && nb.style === 'wood' && node.hubStyle === 'stone') armStyle = 'wood';
          else if (nb && nb.style === 'stone') armStyle = 'stone';
        } else {
          armStyle = node.style;
        }

        if (pk === 'bridge') {
          // Butt-weld flush at r = A, height HUB_Y — exact C0 seam with partner arm or straight chain!
          addBridgeSegment(fg, HUB_INRADIUS - 0.02, A + 0.01, HUB_Y, HUB_Y, 0, W_HALF, armStyle, pal, HUB_INRADIUS - 0.02, A + 0.01);
        } else {
          // Smooth ramp down onto dry bank + landing apron & bollards/lanterns
          addBridgeSegment(fg, HUB_INRADIUS - 0.02, A, HUB_Y, BANK_Y, 0, W_HALF, armStyle, pal, HUB_INRADIUS - 0.02, A);
          addBankApron(fg, A, BANK_Y, 1, W_HALF, armStyle, pal);
        }
      } else {
        // Inactive open-water side of hub: crisp parapet/railing closing the exact hex face!
        if (node.hubStyle === 'stone') {
          const wall = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.44, W_HALF * 2 + 0.06), pal.stoneTrim);
          wall.position.set(HUB_INRADIUS - 0.08, HUB_Y + 0.22, 0);
          fg.add(wall);
        } else {
          const top = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, W_HALF * 2 + 0.04), pal.woodRail);
          top.position.set(HUB_INRADIUS - 0.06, HUB_Y + 0.48, 0);
          fg.add(top);

          const mid = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, W_HALF * 2 + 0.04), pal.woodDeckAlt);
          mid.position.set(HUB_INRADIUS - 0.06, HUB_Y + 0.25, 0);
          fg.add(mid);
        }
      }

      // Corner pillar at vertex between face d and face (d+1)%6 (prevents awkward miter holes!)
      const nextActive = node.ports.has((d + 1) % 6);
      if (!pk || !nextActive) {
        const vx = HUB_INRADIUS - 0.06;
        const vz = W_HALF;
        const post = new THREE.Mesh(
          new THREE.BoxGeometry(0.28, node.hubStyle === 'stone' ? 0.56 : 0.6, 0.28),
          node.hubStyle === 'stone' ? pal.stoneTrim : pal.woodRail,
        );
        post.position.set(vx, HUB_Y + 0.26, vz);
        fg.add(post);
      }

      hg.add(fg);
    }

    tempGroup.add(hg);
  }

  // === 5. Merge Static Bridge Meshes by (material, castShadow, receiveShadow) ===
  // Collapses ~900 individual plank/rail/bollard draw calls into ~10 merged batches!
  tempGroup.updateMatrixWorld(true);
  const buckets = new Map<
    string,
    { mat: THREE.Material; castShadow: boolean; receiveShadow: boolean; geos: THREE.BufferGeometry[] }
  >();
  const sourceGeosToDispose = new Set<THREE.BufferGeometry>();

  tempGroup.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry || Array.isArray(mesh.material)) return;
    sourceGeosToDispose.add(mesh.geometry);
    const cloned = mesh.geometry.clone();
    cloned.applyMatrix4(mesh.matrixWorld);
    const nonIdx = cloned.index ? cloned.toNonIndexed() : cloned;
    if (nonIdx !== cloned) cloned.dispose();

    // Normalize attributes to strictly (position, normal, uv) for safe mergeGeometries
    if (!nonIdx.attributes.normal) nonIdx.computeVertexNormals();
    if (!nonIdx.attributes.uv) {
      const count = nonIdx.attributes.position.count;
      nonIdx.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const attrName of Object.keys(nonIdx.attributes)) {
      if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
        nonIdx.deleteAttribute(attrName);
      }
    }

    const mat = mesh.material;
    const key = `${mat.uuid}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}`;
    let b = buckets.get(key);
    if (!b) {
      b = { mat, castShadow: mesh.castShadow, receiveShadow: mesh.receiveShadow, geos: [] };
      buckets.set(key, b);
    }
    b.geos.push(nonIdx);
  });

  for (const b of buckets.values()) {
    if (b.geos.length === 0) continue;
    const merged = mergeGeometries(b.geos, false);
    for (const g of b.geos) g.dispose();
    if (!merged) continue;
    const mergedMesh = new THREE.Mesh(merged, b.mat);
    mergedMesh.castShadow = b.castShadow;
    mergedMesh.receiveShadow = b.receiveShadow;
    targetGroup.add(mergedMesh);
  }

  for (const g of sourceGeosToDispose) g.dispose();
}

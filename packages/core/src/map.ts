import { BALANCE, MAP_OBJECTS } from '@crown/data';
import type {
  ArenaHexTile,
  ArenaMap,
  DeploymentSlot,
  MapBridge,
  MapObjectPlacement,
  Obstacle,
  PlayerCorner,
  Vec2,
} from './types.js';
import { HEX_DIRS, hexKey, isGroundPassableTile } from './pathfinding.js';
import { SeededRng } from './rng.js';

export const ARENA_HEX_RADIUS = 2.2;
const SQRT3 = Math.sqrt(3);

// Player 0 (bottom, +Z, angle = PI/2) 5x3 deployment slots on the unified pointy-top hex lattice.
// Matches castleRingRadius = 42 with generous clearance from Obelisk (>=19.8) and Towers (>=5.8).
const BASE_SLOT_AXIAL: ReadonlyArray<{ row: number; col: number; q: number; r: number }> = [
  // row 0 = front (r = 6)
  { row: 0, col: 0, q: -5, r: 6 },
  { row: 0, col: 1, q: -4, r: 6 },
  { row: 0, col: 2, q: -3, r: 6 },
  { row: 0, col: 3, q: -2, r: 6 },
  { row: 0, col: 4, q: -1, r: 6 },
  // row 1 = mid (r = 7)
  { row: 1, col: 0, q: -6, r: 7 },
  { row: 1, col: 1, q: -5, r: 7 },
  { row: 1, col: 2, q: -4, r: 7 },
  { row: 1, col: 3, q: -3, r: 7 },
  { row: 1, col: 4, q: -2, r: 7 },
  // row 2 = back (r = 8)
  { row: 2, col: 0, q: -6, r: 8 },
  { row: 2, col: 1, q: -5, r: 8 },
  { row: 2, col: 2, q: -4, r: 8 },
  { row: 2, col: 3, q: -3, r: 8 },
  { row: 2, col: 4, q: -2, r: 8 },
];

/** Converts pointy-top axial hex coordinates (q, r) to world (x, z). */
export function hexToWorld(q: number, r: number, radius = ARENA_HEX_RADIUS): Vec2 {
  return {
    x: round2(radius * SQRT3 * (q + r / 2)),
    z: round2(radius * 1.5 * r),
  };
}

/** Converts world (x, z) to the nearest pointy-top axial hex coordinate (q, r). */
export function worldToNearestHex(x: number, z: number, radius = ARENA_HEX_RADIUS): { q: number; r: number } {
  const qf = ((SQRT3 / 3) * x - (1 / 3) * z) / radius;
  const rf = ((2 / 3) * z) / radius;
  const sf = -qf - rf;

  let q = Math.round(qf);
  let r = Math.round(rf);
  const s = Math.round(sf);

  const qDiff = Math.abs(q - qf);
  const rDiff = Math.abs(r - rf);
  const sDiff = Math.abs(s - sf);

  if (qDiff > rDiff && qDiff > sDiff) {
    q = -r - s;
  } else if (rDiff > sDiff) {
    r = -q - s;
  }
  return { q, r };
}

function rotateHexForPlayer(q: number, r: number, playerIndex: number, playerCount: number): { q: number; r: number } {
  if (playerIndex === 0) return { q, r };
  if (playerCount === 2) {
    return { q: -q, r: -r };
  }
  if (playerCount === 3) {
    // Exact 120° / 240° cube rotations on the pointy-top axial lattice
    const s = -q - r;
    if (playerIndex === 1) return { q: s, r: q };
    return { q: r, r: s };
  }
  const base = hexToWorld(q, r);
  const ang = (playerIndex * 2 * Math.PI) / playerCount;
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  return worldToNearestHex(base.x * cos - base.z * sin, base.x * sin + base.z * cos);
}

function hashHex(q: number, r: number): number {
  const s = Math.sin(q * 127.1 + r * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function normalizeAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

function distToPoint(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(bx - ax, bz - az);
}

/**
 * Generates a session-persistent symmetric arena for 2, 3, or 4 players on ONE unified
 * world-space pointy-top axial hex lattice with:
 *  - Circular Obelisk moat separating the center island from every castle sector
 *  - Winding C_n-symmetric river arms between adjacent castles (equal sector areas)
 *  - Neutral object islands sitting symmetrically on each river arm (2 in 1v1, 3 in 1v1v1, 4 in 1v1v1v1)
 *  - 2 symmetric bridges onto each object island + 1 random sector bridge per arm + 1 random bridge per sector to Obelisk
 *  - Multi-hex rocks (2-3 contiguous hexes) & trees (1 hex + 25% chain), >=1 of each per sector, BFS-verified connected!
 */
export function generateArenaMap(
  playerCount: number,
  seedOrRound: number = 1,
  externalRng?: SeededRng,
): ArenaMap {
  const n = Math.max(2, Math.min(4, playerCount));
  const seed = Math.abs(Math.floor(seedOrRound)) || 1;
  const rng = externalRng ?? new SeededRng((seed * 2654435761 + n * 97) >>> 0);
  const castleRing = BALANCE.castleRingRadius;

  const slotHexMap = new Map<string, number>();
  const corners: PlayerCorner[] = [];

  for (let i = 0; i < n; i++) {
    const angle = Math.PI / 2 + (i * 2 * Math.PI) / n;
    const cx = Math.cos(angle) * castleRing;
    const cz = Math.sin(angle) * castleRing;

    const inX = -Math.cos(angle);
    const inZ = -Math.sin(angle);
    const tanX = -inZ;
    const tanZ = inX;

    const towerPositions: [{ x: number; z: number }, { x: number; z: number }] = [
      { x: round2(cx + inX * 7.2 + tanX * -6.2), z: round2(cz + inZ * 7.2 + tanZ * -6.2) },
      { x: round2(cx + inX * 7.2 + tanX * 6.2), z: round2(cz + inZ * 7.2 + tanZ * 6.2) },
    ];

    const usedKeys = new Set<string>();
    const slots: DeploymentSlot[] = BASE_SLOT_AXIAL.map((b) => {
      let axial = rotateHexForPlayer(b.q, b.r, i, n);
      let key = hexKey(axial.q, axial.r);
      if (usedKeys.has(key)) {
        for (const [dq, dr] of HEX_DIRS) {
          const cand = { q: axial.q + dq, r: axial.r + dr };
          const ck = hexKey(cand.q, cand.r);
          if (!usedKeys.has(ck)) {
            axial = cand;
            key = ck;
            break;
          }
        }
      }
      usedKeys.add(key);
      slotHexMap.set(key, i);
      const pos = hexToWorld(axial.q, axial.r);
      return {
        slotIndex: b.row * 5 + b.col,
        playerIndex: i,
        row: b.row,
        col: b.col,
        x: pos.x,
        z: pos.z,
        q: axial.q,
        r: axial.r,
      };
    });

    corners.push({
      playerIndex: i,
      angle,
      castlePos: { x: round2(cx), z: round2(cz) },
      towerPositions,
      slots,
    });
  }

  // Build circular island plateau hex lattice
  const hexTiles: ArenaHexTile[] = [];
  const hexMap = new Map<string, ArenaHexTile>();
  const towerProtectedKeys = new Set<string>();

  for (let q = -16; q <= 16; q++) {
    for (let r = -16; r <= 16; r++) {
      const s = -q - r;
      if (Math.abs(s) > 16) continue;
      const pos = hexToWorld(q, r);
      const dist = Math.hypot(pos.x, pos.z);
      const key = hexKey(q, r);

      const slotOwner = slotHexMap.get(key);
      let castleOwner: number | undefined;
      let nearestCastleDist = Infinity;
      for (const c of corners) {
        const cd = distToPoint(pos.x, pos.z, c.castlePos.x, c.castlePos.z);
        if (cd < nearestCastleDist) {
          nearestCastleDist = cd;
          castleOwner = c.playerIndex;
        }
      }

      const isSlot = slotOwner !== undefined;
      const isCastlePad = nearestCastleDist <= 8.6;
      const isObelisk = dist <= 8.2;
      const insideShape = dist <= 48.0;

      if (!isSlot && !isCastlePad && !isObelisk && !insideShape) continue;

      let kind: ArenaHexTile['kind'] = 'arena';
      let elevation = 0;
      let playerIndex: number | undefined;

      if (isSlot) {
        kind = 'slot';
        playerIndex = slotOwner;
        elevation = 0;
      } else if (isCastlePad) {
        kind = 'castle';
        playerIndex = castleOwner;
        elevation = 0.05;
      } else if (isObelisk) {
        kind = 'obelisk';
        elevation = 0;
      } else {
        kind = 'arena';
        elevation = round2((hashHex(q, r) - 0.5) * 0.12);
      }

      for (const c of corners) {
        for (const tp of c.towerPositions) {
          if (distToPoint(pos.x, pos.z, tp.x, tp.z) <= 4.6) {
            towerProtectedKeys.add(key);
          }
        }
      }

      const tile: ArenaHexTile = { q, r, x: pos.x, z: pos.z, elevation, kind, playerIndex };
      hexTiles.push(tile);
      hexMap.set(key, tile);
    }
  }

  // Step 1: Select n unique neutral objects & place symmetrically on bisectors between castles
  const pickedDefs = rng.shuffle([...MAP_OBJECTS]).slice(0, n);
  const objRadius = n === 2 ? 28.0 : n === 3 ? 30.0 : 31.0;
  const mapObjects: MapObjectPlacement[] = [];

  for (let i = 0; i < n; i++) {
    const beta = Math.PI / 2 + ((i + 0.5) * 2 * Math.PI) / n;
    const rawX = Math.cos(beta) * objRadius;
    const rawZ = Math.sin(beta) * objRadius;
    const snapped = worldToNearestHex(rawX, rawZ);
    const pos = hexToWorld(snapped.q, snapped.r);
    const def = pickedDefs[i];
    const objId = `obj_${i}_${def.id}`;
    const placement: MapObjectPlacement = {
      id: objId,
      kind: def.id,
      x: pos.x,
      z: pos.z,
      q: snapped.q,
      r: snapped.r,
      captureRadius: BALANCE.mapObjectCaptureRadius,
      betweenPlayers: [i, (i + 1) % n],
    };
    mapObjects.push(placement);

    // Mark object island pad (protected from river & obstacles)
    for (const tile of hexTiles) {
      if (tile.kind !== 'arena') continue;
      if (distToPoint(tile.x, tile.z, pos.x, pos.z) <= 4.6) {
        tile.kind = 'object_pad';
        tile.objectId = objId;
      }
    }
  }

  // Step 2: Carve central moat ring + C_n-symmetric winding river arms around each object island
  const amp1 = rng.range(0.05, 0.11) * (rng.next() < 0.5 ? 1 : -1);
  const phase1 = rng.range(0, Math.PI * 2);
  const amp2 = rng.range(-0.04, 0.04);
  const phase2 = rng.range(0, Math.PI * 2);

  const riverAngleOffset = (r: number): number => {
    const taperObj = 1 - Math.exp(-(((r - objRadius) / 6.0) ** 2));
    const taperMoat = 1 - Math.exp(-(((r - 12.0) / 5.0) ** 2));
    const raw = amp1 * Math.sin(r * 0.14 + phase1) + amp2 * Math.sin(r * 0.27 + phase2);
    return raw * taperObj * taperMoat;
  };

  const riverTrunkWidth = n === 4 ? 2.15 : 2.3;
  const isProtectedFromRiver = (tile: ArenaHexTile): boolean => {
    if (tile.kind !== 'arena') return true;
    const k = hexKey(tile.q, tile.r);
    if (towerProtectedKeys.has(k)) return true;
    return false;
  };

  // Central moat ring separating Obelisk island (r < 9.5) from castle sectors (r > 13.4)
  for (const tile of hexTiles) {
    if (isProtectedFromRiver(tile)) continue;
    const r = Math.hypot(tile.x, tile.z);
    if (r >= 9.5 && r <= 13.4) {
      tile.kind = 'river';
    }
  }

  // Winding arms + moat split rings around each object island
  for (let i = 0; i < n; i++) {
    const beta = Math.PI / 2 + ((i + 0.5) * 2 * Math.PI) / n;
    const obj = mapObjects[i];

    for (const tile of hexTiles) {
      if (isProtectedFromRiver(tile)) continue;
      const dObj = distToPoint(tile.x, tile.z, obj.x, obj.z);
      if (dObj > 4.6 && dObj <= 8.0) {
        tile.kind = 'river';
        continue;
      }

      const r = Math.hypot(tile.x, tile.z);
      if (r < 11.2 || dObj <= 8.0) continue;

      const theta = Math.atan2(tile.z, tile.x);
      const targetTheta = beta + riverAngleOffset(r);
      const dTheta = Math.abs(normalizeAngle(theta - targetTheta));
      const perpDist = r * Math.sin(Math.min(Math.PI * 0.5, dTheta));
      if (dTheta < Math.PI * 0.35 && perpDist <= riverTrunkWidth) {
        tile.kind = 'river';
      }
    }
  }

  // Safety pass: close any accidental 1-hex dry leak between adjacent castle sectors or Obelisk
  ensureSectorsIsolatedByRiver(hexTiles, hexMap, corners, mapObjects, n, riverAngleOffset, objRadius, isProtectedFromRiver);

  // Label every reachable castle-sector land tile via flood fill from its castle pad
  const sectorVisited = labelSectorTiles(hexTiles, hexMap, corners);

  // Step 3: Place bridges (2 symmetric per object island, 1 random per river arm, 1 random per sector to Obelisk)
  const bridges: MapBridge[] = [];
  let bridgeCounter = 0;
  const makeBridge = (tile: ArenaHexTile, angle: number, kind: MapBridge['kind']): void => {
    if (tile.kind === 'bridge') return;
    tile.kind = 'bridge';
    bridges.push({
      id: `br_${kind}_${++bridgeCounter}`,
      q: tile.q,
      r: tile.r,
      x: tile.x,
      z: tile.z,
      angle,
      kind,
    });
  };

  // 3a) Symmetric object island entrances (2 per object, toward left & right neighboring sectors)
  for (let i = 0; i < n; i++) {
    const obj = mapObjects[i];
    const beta = Math.PI / 2 + ((i + 0.5) * 2 * Math.PI) / n;
    const sides: Array<{ sectorIdx: number; dirAngle: number }> = [
      { sectorIdx: i, dirAngle: beta - Math.PI / 2 },
      { sectorIdx: (i + 1) % n, dirAngle: beta + Math.PI / 2 },
    ];
    for (const side of sides) {
      const riverOnSide = findObjectSideBridgeChain(hexMap, obj, side.sectorIdx, side.dirAngle);
      for (const bt of riverOnSide) {
        makeBridge(bt, side.dirAngle, 'object');
      }
    }
  }

  // 3b) 1 random bridge on each winding river arm between adjacent sectors (outside object split)
  for (let i = 0; i < n; i++) {
    const secA = i;
    const secB = (i + 1) % n;
    const obj = mapObjects[i];
    const beta = Math.PI / 2 + ((i + 0.5) * 2 * Math.PI) / n;
    const candidates = findSectorBridgeCandidates(hexTiles, hexMap, secA, secB, obj, beta);
    if (candidates.length > 0) {
      const chosen = pickCleanBridgeCandidate(candidates, bridges, rng, 0.25);
      for (const t of chosen.tiles) {
        makeBridge(t, chosen.angle, 'sector');
      }
    } else {
      // Guaranteed fallback: carve shortest ray bridge across arm outside object
      const fallbackAngle = beta + riverAngleOffset(Math.min(40, objRadius + 10.5));
      const rx = Math.cos(fallbackAngle) * Math.min(40, objRadius + 10.5);
      const rz = Math.sin(fallbackAngle) * Math.min(40, objRadius + 10.5);
      const perp = fallbackAngle + Math.PI / 2;
      for (let d = -3.6; d <= 3.6; d += 1.2) {
        const h = worldToNearestHex(rx + Math.cos(perp) * d, rz + Math.sin(perp) * d);
        const t = hexMap.get(hexKey(h.q, h.r));
        if (t && t.kind === 'river') makeBridge(t, perp, 'sector');
      }
    }
  }

  // 3c) 1 random bridge from each castle sector across the central moat to the Obelisk island
  const obeliskLandKeys = new Set<string>();
  for (const t of hexTiles) {
    if (t.kind === 'obelisk' || (Math.hypot(t.x, t.z) < 9.6 && t.kind !== 'river')) {
      obeliskLandKeys.add(hexKey(t.q, t.r));
    }
  }

  for (let i = 0; i < n; i++) {
    const candidates = findObeliskBridgeCandidates(hexTiles, hexMap, i, obeliskLandKeys);
    if (candidates.length > 0) {
      const chosen = pickCleanBridgeCandidate(candidates, bridges, rng, 0.25);
      for (const t of chosen.tiles) {
        makeBridge(t, chosen.angle, 'obelisk');
      }
    } else {
      // Guaranteed fallback along sector angle toward Obelisk
      const ang = corners[i].angle;
      for (let r = 8.5; r <= 14.5; r += 1.2) {
        const h = worldToNearestHex(Math.cos(ang) * r, Math.sin(ang) * r);
        const t = hexMap.get(hexKey(h.q, h.r));
        if (t && t.kind === 'river') makeBridge(t, ang, 'obelisk');
      }
    }
  }

  // Clear unused sectorVisited warning and keep every non-river land labeled
  void sectorVisited;

  // Step 4: Place rocks (2-3 contiguous hexes) & trees (1 hex + 25% chain), >=1 of each per sector, BFS-verified!
  const forbiddenForObs = new Set<string>();
  for (const t of hexTiles) {
    const k = hexKey(t.q, t.r);
    if (t.kind !== 'arena') {
      forbiddenForObs.add(k);
      continue;
    }
    if (towerProtectedKeys.has(k)) {
      forbiddenForObs.add(k);
      continue;
    }
    for (const c of corners) {
      if (distToPoint(t.x, t.z, c.castlePos.x, c.castlePos.z) <= 9.8) {
        forbiddenForObs.add(k);
      }
      for (const sl of c.slots) {
        if (distToPoint(t.x, t.z, sl.x, sl.z) <= 3.6) {
          forbiddenForObs.add(k);
        }
      }
    }
    for (const obj of mapObjects) {
      if (distToPoint(t.x, t.z, obj.x, obj.z) <= 6.2) {
        forbiddenForObs.add(k);
      }
    }
  }
  for (const br of bridges) {
    forbiddenForObs.add(hexKey(br.q, br.r));
    for (const [dq, dr] of HEX_DIRS) {
      forbiddenForObs.add(hexKey(br.q + dq, br.r + dr));
    }
  }

  // Build required connectivity anchors (front slots, bridges, objects, obelisk, castle approaches)
  const requiredKeys: string[] = [];
  for (const c of corners) {
    if (c.slots[2] && c.slots[2].q !== undefined && c.slots[2].r !== undefined) {
      requiredKeys.push(hexKey(c.slots[2].q, c.slots[2].r));
    }
    if (c.slots[0] && c.slots[0].q !== undefined && c.slots[0].r !== undefined) {
      requiredKeys.push(hexKey(c.slots[0].q, c.slots[0].r));
    }
    if (c.slots[4] && c.slots[4].q !== undefined && c.slots[4].r !== undefined) {
      requiredKeys.push(hexKey(c.slots[4].q, c.slots[4].r));
    }
  }
  for (const br of bridges) requiredKeys.push(hexKey(br.q, br.r));
  for (const obj of mapObjects) requiredKeys.push(hexKey(obj.q, obj.r));
  const obKeyTile = hexTiles.find((t) => t.kind === 'obelisk');
  if (obKeyTile) requiredKeys.push(hexKey(obKeyTile.q, obKeyTile.r));

  const obstacles: Obstacle[] = [];
  let clusterSeq = 0;

  const isEligibleObsHex = (tile: ArenaHexTile | undefined, sectorIdx: number): boolean => {
    if (!tile || tile.kind !== 'arena' || tile.sectorIndex !== sectorIdx) return false;
    return !forbiddenForObs.has(hexKey(tile.q, tile.r));
  };

  for (let i = 0; i < n; i++) {
    const sectorCandidates = () =>
      hexTiles.filter((t) => isEligibleObsHex(t, i));

    // Place 1–2 rock clusters (guaranteed >= 1 per sector, size 2 or 3 contiguous hexes)
    const desiredRockClusters = rng.next() < 0.45 ? 2 : 1;
    let rocksPlaced = 0;
    for (let rc = 0; rc < desiredRockClusters; rc++) {
      const targetSize = rng.next() < 0.5 ? 2 : 3;
      const pool = sectorCandidates();
      if (pool.length === 0) break;

      let placedCluster = false;
      for (let attempt = 0; attempt < 45 && !placedCluster; attempt++) {
        const sizeToTry = attempt > 25 ? 2 : targetSize;
        const start = rng.pick(pool);
        const cluster: ArenaHexTile[] = [start];
        const clusterKeys = new Set<string>([hexKey(start.q, start.r)]);

        while (cluster.length < sizeToTry) {
          const frontier: ArenaHexTile[] = [];
          for (const ct of cluster) {
            for (const [dq, dr] of HEX_DIRS) {
              const nk = hexKey(ct.q + dq, ct.r + dr);
              if (clusterKeys.has(nk)) continue;
              const nt = hexMap.get(nk);
              if (isEligibleObsHex(nt, i)) frontier.push(nt!);
            }
          }
          if (frontier.length === 0) break;
          const next = rng.pick(frontier);
          cluster.push(next);
          clusterKeys.add(hexKey(next.q, next.r));
        }

        if (cluster.length < 2) continue;

        for (const t of cluster) t.kind = 'rock';
        if (isGroundConnected(hexMap, requiredKeys)) {
          const cid = `rock_${++clusterSeq}`;
          for (const t of cluster) {
            obstacles.push({
              id: `obs_${cid}_${t.q}_${t.r}`,
              x: t.x,
              z: t.z,
              radius: ARENA_HEX_RADIUS * 0.82,
              height: 3.1 + hashHex(t.q, t.r) * 0.8,
              kind: 'rock',
              q: t.q,
              r: t.r,
              clusterId: cid,
            });
          }
          placedCluster = true;
          rocksPlaced++;
        } else {
          for (const t of cluster) t.kind = 'arena';
        }
      }
      if (rc === 0 && rocksPlaced === 0) {
        // Fallback single hex if sector somehow cannot fit 2-hex cluster
        const pool2 = sectorCandidates();
        for (const cand of rng.shuffle(pool2)) {
          cand.kind = 'rock';
          if (isGroundConnected(hexMap, requiredKeys)) {
            const cid = `rock_${++clusterSeq}`;
            obstacles.push({
              id: `obs_${cid}_${cand.q}_${cand.r}`,
              x: cand.x,
              z: cand.z,
              radius: ARENA_HEX_RADIUS * 0.82,
              height: 3.2,
              kind: 'rock',
              q: cand.q,
              r: cand.r,
              clusterId: cid,
            });
            rocksPlaced++;
            break;
          }
          cand.kind = 'arena';
        }
      }
    }

    // Place 2–3 tree seeds (guaranteed >= 1 per sector), each with 25% chain chance (max 4 per grove)
    const desiredTreeSeeds = rng.next() < 0.5 ? 2 : 3;
    let treesPlaced = 0;
    for (let tc = 0; tc < desiredTreeSeeds; tc++) {
      const pool = sectorCandidates();
      if (pool.length === 0) break;

      let seedTile: ArenaHexTile | null = null;
      for (let attempt = 0; attempt < 35; attempt++) {
        const cand = rng.pick(pool);
        cand.kind = 'tree';
        if (isGroundConnected(hexMap, requiredKeys)) {
          seedTile = cand;
          break;
        }
        cand.kind = 'arena';
      }
      if (!seedTile) continue;

      const cid = `tree_${++clusterSeq}`;
      const recordTree = (t: ArenaHexTile) => {
        obstacles.push({
          id: `obs_${cid}_${t.q}_${t.r}`,
          x: t.x,
          z: t.z,
          radius: ARENA_HEX_RADIUS * 0.78,
          height: 3.6 + hashHex(t.q, t.r) * 0.7,
          kind: 'tree',
          q: t.q,
          r: t.r,
          clusterId: cid,
        });
        treesPlaced++;
      };
      recordTree(seedTile);

      // 25% single-branch propagation chance per tree (capped at 4 to prevent forest percolation)
      let tail = seedTile;
      let chainLen = 1;
      while (chainLen < 4 && rng.next() < 0.25) {
        const neighbors: ArenaHexTile[] = [];
        for (const [dq, dr] of HEX_DIRS) {
          const nt = hexMap.get(hexKey(tail.q + dq, tail.r + dr));
          if (isEligibleObsHex(nt, i)) neighbors.push(nt!);
        }
        if (neighbors.length === 0) break;
        const nextTree = rng.pick(neighbors);
        nextTree.kind = 'tree';
        if (isGroundConnected(hexMap, requiredKeys)) {
          recordTree(nextTree);
          tail = nextTree;
          chainLen++;
        } else {
          nextTree.kind = 'arena';
          break;
        }
      }
    }

    // Guarantee >= 1 tree even on tightest seeds
    if (treesPlaced === 0) {
      const pool = sectorCandidates();
      for (const cand of rng.shuffle(pool)) {
        cand.kind = 'tree';
        if (isGroundConnected(hexMap, requiredKeys)) {
          const cid = `tree_${++clusterSeq}`;
          obstacles.push({
            id: `obs_${cid}_${cand.q}_${cand.r}`,
            x: cand.x,
            z: cand.z,
            radius: ARENA_HEX_RADIUS * 0.78,
            height: 3.7,
            kind: 'tree',
            q: cand.q,
            r: cand.r,
            clusterId: cid,
          });
          break;
        }
        cand.kind = 'arena';
      }
    }
  }

  return {
    seed,
    playerCount: n,
    round: 1,
    obstacleLayoutIndex: 0,
    arenaRadius: BALANCE.arenaRadius,
    hexRadius: ARENA_HEX_RADIUS,
    hexTiles,
    obeliskPos: { x: 0, z: 0 },
    obeliskCaptureRadius: BALANCE.obeliskCaptureRadius,
    corners,
    obstacles,
    bridges,
    mapObjects,
  };
}

function ensureSectorsIsolatedByRiver(
  hexTiles: ArenaHexTile[],
  hexMap: Map<string, ArenaHexTile>,
  corners: PlayerCorner[],
  mapObjects: MapObjectPlacement[],
  n: number,
  riverAngleOffset: (r: number) => number,
  objRadius: number,
  isProtected: (tile: ArenaHexTile) => boolean,
): void {
  // Explicitly thicken seam between moat ring and every river arm + outer boundary edge
  for (let i = 0; i < n; i++) {
    const beta = Math.PI / 2 + ((i + 0.5) * 2 * Math.PI) / n;
    for (let r = 11.5; r <= 48.0; r += 1.0) {
      const obj = mapObjects[i];
      const ang = beta + riverAngleOffset(r);
      const px = Math.cos(ang) * r;
      const pz = Math.sin(ang) * r;
      if (distToPoint(px, pz, obj.x, obj.z) <= 5.5) continue;
      const h = worldToNearestHex(px, pz);
      const t = hexMap.get(hexKey(h.q, h.r));
      if (t && !isProtected(t)) t.kind = 'river';
    }
  }
  void objRadius;

  // Verify no castle can flood-fill to another castle or Obelisk without crossing river
  for (let pass = 0; pass < 3; pass++) {
    const labels = labelSectorTiles(hexTiles, hexMap, corners);
    let leaked = false;
    for (const t of hexTiles) {
      if (t.kind === 'river' || isProtected(t)) continue;
      const mySec = labels.get(hexKey(t.q, t.r));
      if (mySec === undefined) continue;
      for (const [dq, dr] of HEX_DIRS) {
        const nt = hexMap.get(hexKey(t.q + dq, t.r + dr));
        if (!nt || nt.kind === 'river' || nt.kind === 'object_pad') continue;
        const nSec = labels.get(hexKey(nt.q, nt.r));
        if (nt.kind === 'obelisk' || (nSec !== undefined && nSec !== mySec)) {
          t.kind = 'river';
          leaked = true;
          break;
        }
      }
    }
    if (!leaked) break;
  }
}

function labelSectorTiles(
  hexTiles: ArenaHexTile[],
  hexMap: Map<string, ArenaHexTile>,
  corners: PlayerCorner[],
): Map<string, number> {
  const labels = new Map<string, number>();
  for (const t of hexTiles) t.sectorIndex = undefined;

  for (const c of corners) {
    const startHex = worldToNearestHex(c.castlePos.x, c.castlePos.z);
    const sKey = hexKey(startHex.q, startHex.r);
    const queue: string[] = [sKey];
    const visited = new Set<string>([sKey]);

    while (queue.length > 0) {
      const k = queue.shift()!;
      const tile = hexMap.get(k);
      if (!tile || tile.kind === 'river' || tile.kind === 'object_pad' || tile.kind === 'obelisk') continue;
      if (!labels.has(k)) {
        labels.set(k, c.playerIndex);
        tile.sectorIndex = c.playerIndex;
      }
      for (const [dq, dr] of HEX_DIRS) {
        const nk = hexKey(tile.q + dq, tile.r + dr);
        if (visited.has(nk)) continue;
        const nt = hexMap.get(nk);
        if (!nt || nt.kind === 'river' || nt.kind === 'object_pad' || nt.kind === 'obelisk') continue;
        // Stop before crossing into another player's castle/slot pad
        if (nt.playerIndex !== undefined && nt.playerIndex !== c.playerIndex) continue;
        visited.add(nk);
        queue.push(nk);
      }
    }
  }

  return labels;
}

const CYCLIC_HEX_DIRS: ReadonlyArray<{ dq: number; dr: number; dx: number; dz: number; angle: number }> = [
  { dq: 1, dr: 0, dx: 1, dz: 0, angle: 0 },
  { dq: 0, dr: 1, dx: 0.5, dz: SQRT3 * 0.5, angle: Math.PI / 3 },
  { dq: -1, dr: 1, dx: -0.5, dz: SQRT3 * 0.5, angle: (2 * Math.PI) / 3 },
  { dq: -1, dr: 0, dx: -1, dz: 0, angle: Math.PI },
  { dq: 0, dr: -1, dx: -0.5, dz: -SQRT3 * 0.5, angle: (-2 * Math.PI) / 3 },
  { dq: 1, dr: -1, dx: 0.5, dz: -SQRT3 * 0.5, angle: -Math.PI / 3 },
];

function isDryLandTile(t: ArenaHexTile | undefined): t is ArenaHexTile {
  return Boolean(
    t && (t.kind === 'arena' || t.kind === 'obelisk' || t.kind === 'object_pad' || t.kind === 'castle' || t.kind === 'slot'),
  );
}

function tileTouchesOnlyAllowedRegions(
  t: ArenaHexTile,
  hexMap: Map<string, ArenaHexTile>,
  isAllowedDry: (nt: ArenaHexTile) => boolean,
): boolean {
  for (const d of CYCLIC_HEX_DIRS) {
    const nt = hexMap.get(hexKey(t.q + d.dq, t.r + d.dr));
    if (isDryLandTile(nt) && !isAllowedDry(nt)) return false;
  }
  return true;
}

function evaluate1HexCrossing(
  t: ArenaHexTile,
  hexMap: Map<string, ArenaHexTile>,
  isBankA: (nt: ArenaHexTile) => boolean,
  isBankB: (nt: ArenaHexTile) => boolean,
  preferredAxisX?: number,
  preferredAxisZ?: number,
): { angle: number; score: number; isStraight180: boolean } | null {
  const dirsA: number[] = [];
  const dirsB: number[] = [];
  for (let d = 0; d < 6; d++) {
    const nt = hexMap.get(hexKey(t.q + CYCLIC_HEX_DIRS[d].dq, t.r + CYCLIC_HEX_DIRS[d].dr));
    if (!isDryLandTile(nt)) continue;
    if (isBankA(nt)) dirsA.push(d);
    if (isBankB(nt)) dirsB.push(d);
  }
  if (dirsA.length === 0 || dirsB.length === 0) return null;

  let bestScore = -Infinity;
  let bestAngle = 0;
  let bestDiff = 0;

  for (const dA of dirsA) {
    for (const dB of dirsB) {
      if (dA === dB) continue;
      const diff = Math.min((dB - dA + 6) % 6, (dA - dB + 6) % 6);
      const base = diff === 3 ? 4.0 : diff === 2 ? 1.6 : 0.4;
      const rawX = CYCLIC_HEX_DIRS[dB].dx - CYCLIC_HEX_DIRS[dA].dx;
      const rawZ = CYCLIC_HEX_DIRS[dB].dz - CYCLIC_HEX_DIRS[dA].dz;
      const len = Math.hypot(rawX, rawZ) || 1;
      const ax = rawX / len;
      const az = rawZ / len;
      let score = base;
      if (preferredAxisX !== undefined && preferredAxisZ !== undefined) {
        score += 0.35 * Math.abs(ax * preferredAxisX + az * preferredAxisZ);
      }
      if (score > bestScore) {
        bestScore = score;
        bestAngle = Math.atan2(az, ax);
        bestDiff = diff;
      }
    }
  }
  if (bestScore === -Infinity) return null;
  return { angle: bestAngle, score: bestScore, isStraight180: bestDiff === 3 };
}

function evaluate2HexCrossing(
  tA: ArenaHexTile,
  tB: ArenaHexTile,
  hexMap: Map<string, ArenaHexTile>,
  isBankA: (nt: ArenaHexTile) => boolean,
  isBankB: (nt: ArenaHexTile) => boolean,
  preferredAxisX?: number,
  preferredAxisZ?: number,
): { angle: number; score: number } | null {
  let dSpan = -1;
  for (let d = 0; d < 6; d++) {
    if (tA.q + CYCLIC_HEX_DIRS[d].dq === tB.q && tA.r + CYCLIC_HEX_DIRS[d].dr === tB.r) {
      dSpan = d;
      break;
    }
  }
  if (dSpan === -1) return null;
  const oppSpan = (dSpan + 3) % 6;
  const spanDir = CYCLIC_HEX_DIRS[dSpan];
  const oppDir = CYCLIC_HEX_DIRS[oppSpan];

  const straightA = hexMap.get(hexKey(tA.q + oppDir.dq, tA.r + oppDir.dr));
  const straightB = hexMap.get(hexKey(tB.q + spanDir.dq, tB.r + spanDir.dr));
  if (isDryLandTile(straightA) && isBankA(straightA) && isDryLandTile(straightB) && isBankB(straightB)) {
    const axisBonus =
      preferredAxisX !== undefined && preferredAxisZ !== undefined
        ? 0.35 * Math.abs(spanDir.dx * preferredAxisX + spanDir.dz * preferredAxisZ)
        : 0;
    return { angle: spanDir.angle, score: 2.8 + axisBonus };
  }

  let bestDotA = -1;
  let bestDotB = -1;
  for (let d = 0; d < 6; d++) {
    const cd = CYCLIC_HEX_DIRS[d];
    const nA = hexMap.get(hexKey(tA.q + cd.dq, tA.r + cd.dr));
    if (isDryLandTile(nA) && isBankA(nA)) {
      const dot = cd.dx * oppDir.dx + cd.dz * oppDir.dz;
      if (dot > bestDotA) bestDotA = dot;
    }
    const nB = hexMap.get(hexKey(tB.q + cd.dq, tB.r + cd.dr));
    if (isDryLandTile(nB) && isBankB(nB)) {
      const dot = cd.dx * spanDir.dx + cd.dz * spanDir.dz;
      if (dot > bestDotB) bestDotB = dot;
    }
  }
  const score = 0.6 + 0.25 * ((bestDotA + 1) * 0.5 + (bestDotB + 1) * 0.5);
  return { angle: spanDir.angle, score };
}

function findObjectSideBridgeChain(
  hexMap: Map<string, ArenaHexTile>,
  obj: MapObjectPlacement,
  sectorIdx: number,
  dirAngle: number,
): ArenaHexTile[] {
  const dx = Math.cos(dirAngle);
  const dz = Math.sin(dirAngle);
  const isPad = (nt: ArenaHexTile) => nt.objectId === obj.id;
  const isSec = (nt: ArenaHexTile) => nt.sectorIndex === sectorIdx && nt.kind === 'arena';
  const isAllowed = (nt: ArenaHexTile) => nt.objectId === obj.id || nt.sectorIndex === sectorIdx;

  // Pass 1: Clean 1-hex straight search near obj on target side
  let bestClean: { tile: ArenaHexTile; score: number } | null = null;
  let bestAny: { tile: ArenaHexTile; score: number } | null = null;
  for (const t of hexMap.values()) {
    if (t.kind !== 'river') continue;
    const vx = t.x - obj.x;
    const vz = t.z - obj.z;
    const dist = Math.hypot(vx, vz);
    if (dist > 9.5 || dist < 0.01) continue;
    const proj = vx * dx + vz * dz;
    if (proj <= 0.5) continue;

    const eval1 = evaluate1HexCrossing(t, hexMap, isPad, isSec, dx, dz);
    if (!eval1) continue;

    const rayDot = proj / dist;
    const perpDist = Math.abs(-vx * dz + vz * dx);
    const totalScore = eval1.score + 1.2 * rayDot - 0.25 * perpDist;

    if (!bestAny || totalScore > bestAny.score) {
      bestAny = { tile: t, score: totalScore };
    }
    if (tileTouchesOnlyAllowedRegions(t, hexMap, isAllowed)) {
      if (!bestClean || totalScore > bestClean.score) {
        bestClean = { tile: t, score: totalScore };
      }
    }
  }
  if (bestClean) return [bestClean.tile];
  if (bestAny) return [bestAny.tile];

  // Pass 2: Ray fallback if river is >= 2 hexes wide on that side
  const chain: ArenaHexTile[] = [];
  const seen = new Set<string>();
  for (let d = 3.2; d <= 10.5; d += 0.85) {
    const h = worldToNearestHex(obj.x + dx * d, obj.z + dz * d);
    const k = hexKey(h.q, h.r);
    if (seen.has(k)) continue;
    seen.add(k);
    const t = hexMap.get(k);
    if (!t) continue;
    if (t.kind === 'river') {
      chain.push(t);
    } else if (t.sectorIndex === sectorIdx && chain.length > 0) {
      break;
    }
  }

  // Ensure the last tile touches sectorIdx land; if diagonal gap exists, add bridging neighbor
  if (chain.length > 0) {
    const hasPad = chain.some((ct) =>
      HEX_DIRS.some(([dq, dr]) => hexMap.get(hexKey(ct.q + dq, ct.r + dr))?.objectId === obj.id),
    );
    const hasSec = chain.some((ct) =>
      HEX_DIRS.some(([dq, dr]) => hexMap.get(hexKey(ct.q + dq, ct.r + dr))?.sectorIndex === sectorIdx),
    );
    if (!hasPad || !hasSec) {
      const last = chain[chain.length - 1];
      for (const [dq, dr] of HEX_DIRS) {
        const nt = hexMap.get(hexKey(last.q + dq, last.r + dr));
        if (nt && nt.kind === 'river' && !seen.has(hexKey(nt.q, nt.r))) {
          const touchesSec = HEX_DIRS.some(
            ([adq, adr]) => hexMap.get(hexKey(nt.q + adq, nt.r + adr))?.sectorIndex === sectorIdx,
          );
          if (touchesSec) {
            chain.push(nt);
            break;
          }
        }
      }
    }
  }

  // Prune redundant off-path river tiles if remaining chain still connects obj.id pad to sectorIdx land
  const isValidObjChain = (list: ArenaHexTile[]): boolean => {
    if (list.length === 0) return false;
    const keys = new Set(list.map((t) => hexKey(t.q, t.r)));
    const touchesPad = (t: ArenaHexTile) =>
      HEX_DIRS.some(([dq, dr]) => hexMap.get(hexKey(t.q + dq, t.r + dr))?.objectId === obj.id);
    const touchesSec = (t: ArenaHexTile) =>
      HEX_DIRS.some(([dq, dr]) => hexMap.get(hexKey(t.q + dq, t.r + dr))?.sectorIndex === sectorIdx);
    const start = list.find(touchesPad);
    if (!start) return false;
    const visited = new Set<string>([hexKey(start.q, start.r)]);
    const queue = [start];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (touchesSec(cur)) return true;
      for (const [dq, dr] of HEX_DIRS) {
        const nk = hexKey(cur.q + dq, cur.r + dr);
        if (!keys.has(nk) || visited.has(nk)) continue;
        visited.add(nk);
        const nt = hexMap.get(nk);
        if (nt) queue.push(nt);
      }
    }
    return false;
  };

  if (chain.length > 1) {
    const keepPreference = (t: ArenaHexTile): number => {
      const vx = t.x - obj.x;
      const vz = t.z - obj.z;
      const dist = Math.hypot(vx, vz) || 1;
      const align = (vx * dx + vz * dz) / dist;
      const cleanBonus = tileTouchesOnlyAllowedRegions(t, hexMap, isAllowed) ? 10 : 0;
      return cleanBonus + align;
    };

    let changed = true;
    while (changed && chain.length > 1) {
      changed = false;
      // Try dropping the lowest-preference removable tile first
      const order = chain
        .map((t, idx) => ({ idx, pref: keepPreference(t) }))
        .sort((a, b) => a.pref - b.pref);
      for (const item of order) {
        const reduced = chain.filter((_, idx) => idx !== item.idx);
        if (isValidObjChain(reduced)) {
          chain.splice(item.idx, 1);
          changed = true;
          break;
        }
      }
    }
  }

  return chain;
}

interface BridgeCandidate {
  tiles: ArenaHexTile[];
  angle: number;
  score: number;
}

function hexDist(aq: number, ar: number, bq: number, br: number): number {
  const dq = aq - bq;
  const dr = ar - br;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

function isFarFromExistingBridges(tiles: ArenaHexTile[], bridges: MapBridge[], minHexDist: number): boolean {
  for (const t of tiles) {
    for (const b of bridges) {
      if (hexDist(t.q, t.r, b.q, b.r) < minHexDist) return false;
    }
  }
  return true;
}

function pickCleanBridgeCandidate(
  candidates: BridgeCandidate[],
  bridges: MapBridge[],
  rng: SeededRng,
  scoreTolerance: number,
): BridgeCandidate {
  let pool = candidates.filter((c) => isFarFromExistingBridges(c.tiles, bridges, 3));
  if (pool.length === 0) {
    pool = candidates.filter((c) => isFarFromExistingBridges(c.tiles, bridges, 2));
  }
  if (pool.length === 0) pool = candidates;

  let maxScore = -Infinity;
  for (const c of pool) if (c.score > maxScore) maxScore = c.score;
  const best = pool.filter((c) => c.score >= maxScore - scoreTolerance);
  return rng.pick(best.length > 0 ? best : pool);
}

function findSectorBridgeCandidates(
  hexTiles: ArenaHexTile[],
  hexMap: Map<string, ArenaHexTile>,
  secA: number,
  secB: number,
  obj: MapObjectPlacement,
  armBeta: number,
): BridgeCandidate[] {
  const cleanCandidates: BridgeCandidate[] = [];
  const fallbackCandidates: BridgeCandidate[] = [];
  const usedPairs = new Set<string>();

  const isA = (nt: ArenaHexTile) => nt.sectorIndex === secA && nt.kind === 'arena';
  const isB = (nt: ArenaHexTile) => nt.sectorIndex === secB && nt.kind === 'arena';
  const isAllowed = (nt: ArenaHexTile) => nt.sectorIndex === secA || nt.sectorIndex === secB;

  for (const minR of [16.2, 15.0]) {
    for (const t of hexTiles) {
      if (t.kind !== 'river') continue;
      const r = Math.hypot(t.x, t.z);
      if (r < minR || r > 43.0) continue;
      if (distToPoint(t.x, t.z, obj.x, obj.z) < 9.5) continue;

      const dAng = Math.abs(normalizeAngle(Math.atan2(t.z, t.x) - armBeta));
      if (dAng > 0.45) continue;

      const eval1 = evaluate1HexCrossing(t, hexMap, isA, isB);
      if (eval1) {
        const cand: BridgeCandidate = {
          tiles: [t],
          angle: eval1.angle,
          score: eval1.score,
        };
        if (tileTouchesOnlyAllowedRegions(t, hexMap, isAllowed)) cleanCandidates.push(cand);
        else fallbackCandidates.push(cand);
        continue;
      }

      const neighbors = CYCLIC_HEX_DIRS.map((d) => hexMap.get(hexKey(t.q + d.dq, t.r + d.dr))).filter(
        Boolean,
      ) as ArenaHexTile[];
      const tTouchesA = neighbors.some((nt) => isDryLandTile(nt) && isA(nt));
      const tTouchesB = neighbors.some((nt) => isDryLandTile(nt) && isB(nt));

      if (tTouchesA && !tTouchesB) {
        for (const nt of neighbors) {
          if (nt.kind !== 'river') continue;
          const nNeighbors = CYCLIC_HEX_DIRS.map((d) => hexMap.get(hexKey(nt.q + d.dq, nt.r + d.dr))).filter(
            Boolean,
          ) as ArenaHexTile[];
          const ntTouchesA = nNeighbors.some((x) => isDryLandTile(x) && isA(x));
          const ntTouchesB = nNeighbors.some((x) => isDryLandTile(x) && isB(x));
          if (ntTouchesB && !ntTouchesA) {
            const pk = [hexKey(t.q, t.r), hexKey(nt.q, nt.r)].sort().join('|');
            if (!usedPairs.has(pk)) {
              usedPairs.add(pk);
              const eval2 = evaluate2HexCrossing(t, nt, hexMap, isA, isB);
              if (!eval2) continue;
              const cand: BridgeCandidate = {
                tiles: [t, nt],
                angle: eval2.angle,
                score: eval2.score,
              };
              const isClean =
                tileTouchesOnlyAllowedRegions(t, hexMap, isAllowed) &&
                tileTouchesOnlyAllowedRegions(nt, hexMap, isAllowed);
              if (isClean) cleanCandidates.push(cand);
              else fallbackCandidates.push(cand);
            }
          }
        }
      }
    }
    if (cleanCandidates.length > 0 || fallbackCandidates.length > 0) break;
  }

  return cleanCandidates.length > 0 ? cleanCandidates : fallbackCandidates;
}

function findObeliskBridgeCandidates(
  hexTiles: ArenaHexTile[],
  hexMap: Map<string, ArenaHexTile>,
  sectorIdx: number,
  obeliskLandKeys: Set<string>,
): BridgeCandidate[] {
  const cleanCandidates: BridgeCandidate[] = [];
  const fallbackCandidates: BridgeCandidate[] = [];
  const usedPairs = new Set<string>();

  const isOb = (nt: ArenaHexTile) => obeliskLandKeys.has(hexKey(nt.q, nt.r));
  const isSec = (nt: ArenaHexTile) => nt.sectorIndex === sectorIdx && nt.kind === 'arena';
  const isAllowed = (nt: ArenaHexTile) => isOb(nt) || nt.sectorIndex === sectorIdx;

  for (const t of hexTiles) {
    if (t.kind !== 'river') continue;
    const r = Math.hypot(t.x, t.z);
    if (r < 9.0 || r > 15.0) continue;

    const rx = r > 0.01 ? t.x / r : 1;
    const rz = r > 0.01 ? t.z / r : 0;

    const eval1 = evaluate1HexCrossing(t, hexMap, isOb, isSec, rx, rz);
    if (eval1) {
      const cand: BridgeCandidate = {
        tiles: [t],
        angle: eval1.angle,
        score: eval1.score,
      };
      if (tileTouchesOnlyAllowedRegions(t, hexMap, isAllowed)) cleanCandidates.push(cand);
      else fallbackCandidates.push(cand);
      continue;
    }

    const neighbors = CYCLIC_HEX_DIRS.map((d) => hexMap.get(hexKey(t.q + d.dq, t.r + d.dr))).filter(
      Boolean,
    ) as ArenaHexTile[];
    const tTouchesSec = neighbors.some((nt) => isDryLandTile(nt) && isSec(nt));
    const tTouchesOb = neighbors.some((nt) => isDryLandTile(nt) && isOb(nt));

    if (tTouchesSec && !tTouchesOb) {
      for (const nt of neighbors) {
        if (nt.kind !== 'river') continue;
        const nNeighbors = CYCLIC_HEX_DIRS.map((d) => hexMap.get(hexKey(nt.q + d.dq, nt.r + d.dr))).filter(
          Boolean,
        ) as ArenaHexTile[];
        const ntTouchesSec = nNeighbors.some((x) => isDryLandTile(x) && isSec(x));
        const ntTouchesOb = nNeighbors.some((x) => isDryLandTile(x) && isOb(x));
        if (ntTouchesOb && !ntTouchesSec) {
          const pk = [hexKey(t.q, t.r), hexKey(nt.q, nt.r)].sort().join('|');
          if (!usedPairs.has(pk)) {
            usedPairs.add(pk);
            const eval2 = evaluate2HexCrossing(nt, t, hexMap, isOb, isSec, rx, rz);
            if (!eval2) continue;
            const cand: BridgeCandidate = {
              tiles: [nt, t],
              angle: eval2.angle,
              score: eval2.score,
            };
            const isClean =
              tileTouchesOnlyAllowedRegions(t, hexMap, isAllowed) &&
              tileTouchesOnlyAllowedRegions(nt, hexMap, isAllowed);
            if (isClean) cleanCandidates.push(cand);
            else fallbackCandidates.push(cand);
          }
        }
      }
    }
  }

  return cleanCandidates.length > 0 ? cleanCandidates : fallbackCandidates;
}

export function isGroundConnected(hexMap: Map<string, ArenaHexTile>, requiredKeys: string[]): boolean {
  const validTargets = requiredKeys.filter((k) => isGroundPassableTile(hexMap.get(k)));
  if (validTargets.length <= 1) return true;

  const startKey = validTargets[0];
  const targetSet = new Set(validTargets);
  const visited = new Set<string>([startKey]);
  const queue: string[] = [startKey];

  while (queue.length > 0) {
    const k = queue.shift()!;
    targetSet.delete(k);
    if (targetSet.size === 0) return true;
    const t = hexMap.get(k);
    if (!t) continue;
    for (const [dq, dr] of HEX_DIRS) {
      const nk = hexKey(t.q + dq, t.r + dr);
      if (visited.has(nk)) continue;
      if (!isGroundPassableTile(hexMap.get(nk))) continue;
      visited.add(nk);
      queue.push(nk);
    }
  }

  return targetSet.size === 0;
}

export function getNeighborIndices(playerIndex: number, playerCount: number): { left: number; right: number } {
  const n = Math.max(2, playerCount);
  if (n === 2) {
    const opp = (playerIndex + 1) % 2;
    return { left: opp, right: opp };
  }
  const left = (playerIndex + 1) % n;
  const right = (playerIndex - 1 + n) % n;
  return { left, right };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

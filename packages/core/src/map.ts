import { BALANCE } from '@crown/data';
import type { ArenaHexTile, ArenaMap, DeploymentSlot, Obstacle, PlayerCorner, Vec2 } from './types.js';

export const ARENA_HEX_RADIUS = 2.45;
const SQRT3 = Math.sqrt(3);

// Player 0 (bottom, +Z, angle = PI/2) 4x3 staggered deployment slots on the unified pointy-top hex lattice.
// Centroid is exactly (0, 18.38) with generous clearance from Obelisk (>=14.7) and Towers (>=5.5).
const BASE_SLOT_AXIAL: ReadonlyArray<{ row: number; col: number; q: number; r: number }> = [
  // row 0 = front (r = 4)
  { row: 0, col: 0, q: -3, r: 4 },
  { row: 0, col: 1, q: -2, r: 4 },
  { row: 0, col: 2, q: -1, r: 4 },
  { row: 0, col: 3, q: 0, r: 4 },
  // row 1 = mid (r = 5, perfectly symmetric around x = 0)
  { row: 1, col: 0, q: -4, r: 5 },
  { row: 1, col: 1, q: -3, r: 5 },
  { row: 1, col: 2, q: -2, r: 5 },
  { row: 1, col: 3, q: -1, r: 5 },
  // row 2 = back (r = 6)
  { row: 2, col: 0, q: -5, r: 6 },
  { row: 2, col: 1, q: -4, r: 6 },
  { row: 2, col: 2, q: -3, r: 6 },
  { row: 2, col: 3, q: -2, r: 6 },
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
  // 4-player fallback: rotate world coordinate and snap cleanly to nearest hex
  const base = hexToWorld(q, r);
  const ang = (playerIndex * 2 * Math.PI) / playerCount;
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  return worldToNearestHex(base.x * cos - base.z * sin, base.x * sin + base.z * cos);
}

function hexKey(q: number, r: number): string {
  return `${q},${r}`;
}

function hashHex(q: number, r: number): number {
  const s = Math.sin(q * 127.1 + r * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Generates a symmetric parametric arena for 2, 3, or 4 players on ONE unified
 * world-space pointy-top axial hex lattice so 3D stone hex slabs and deployment
 * slots align 1-to-1 with zero mismatch.
 */
export function generateArenaMap(playerCount: number, round: number): ArenaMap {
  const n = Math.max(2, Math.min(4, playerCount));
  const layoutIndex = (Math.max(1, round) - 1) % 3;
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
      { x: round2(cx + inX * 6.5 + tanX * -5.4), z: round2(cz + inZ * 6.5 + tanZ * -5.4) },
      { x: round2(cx + inX * 6.5 + tanX * 5.4), z: round2(cz + inZ * 6.5 + tanZ * 5.4) },
    ];

    const usedKeys = new Set<string>();
    const slots: DeploymentSlot[] = BASE_SLOT_AXIAL.map((b) => {
      let axial = rotateHexForPlayer(b.q, b.r, i, n);
      let key = hexKey(axial.q, axial.r);
      if (usedKeys.has(key)) {
        // Guaranteed unique fallback for 4-player rounding edge cases
        const dirs = [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
          [1, -1],
          [-1, 1],
        ];
        for (const [dq, dr] of dirs) {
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
        slotIndex: b.row * 4 + b.col,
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

  // Build unified arena hex tiles (triangular-rounded cliff plateau for 3 players)
  const hexTiles: ArenaHexTile[] = [];
  const hexTileSet = new Set<string>();
  const edgeNormals =
    n === 3
      ? [0, 1, 2].map((k) => {
          const a = Math.PI / 2 + Math.PI / 3 + (k * 2 * Math.PI) / 3;
          return { nx: Math.cos(a), nz: Math.sin(a) };
        })
      : [];

  for (let q = -14; q <= 14; q++) {
    for (let r = -14; r <= 14; r++) {
      const s = -q - r;
      if (Math.abs(s) > 14) continue;
      const pos = hexToWorld(q, r);
      const dist = Math.hypot(pos.x, pos.z);
      const key = hexKey(q, r);

      const slotOwner = slotHexMap.get(key);
      let castleOwner: number | undefined;
      let nearestCastleDist = Infinity;
      for (const c of corners) {
        const cd = Math.hypot(pos.x - c.castlePos.x, pos.z - c.castlePos.z);
        if (cd < nearestCastleDist) {
          nearestCastleDist = cd;
          castleOwner = c.playerIndex;
        }
      }

      const isSlot = slotOwner !== undefined;
      const isCastlePad = nearestCastleDist <= 8.6;
      const isObelisk = dist <= 8.5;

      let insideShape = false;
      if (n === 3) {
        insideShape =
          dist <= 36.8 &&
          edgeNormals.every((en) => pos.x * en.nx + pos.z * en.nz <= 28.5);
      } else {
        insideShape = dist <= 37.5;
      }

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
        elevation = round2((hashHex(q, r) - 0.5) * 0.14);
      }

      hexTiles.push({ q, r, x: pos.x, z: pos.z, elevation, kind, playerIndex });
      hexTileSet.add(key);
    }
  }

  const obstacles = buildRotatingObstacles(n, layoutIndex, slotHexMap, hexTileSet);

  return {
    playerCount: n,
    round,
    obstacleLayoutIndex: layoutIndex,
    arenaRadius: BALANCE.arenaRadius,
    hexRadius: ARENA_HEX_RADIUS,
    hexTiles,
    obeliskPos: { x: 0, z: 0 },
    obeliskCaptureRadius: BALANCE.obeliskCaptureRadius,
    corners,
    obstacles,
  };
}

function snapObstacleToFreeHex(
  x: number,
  z: number,
  slotHexMap: Map<string, number>,
  hexTileSet: Set<string>,
  usedObs: Set<string>,
): Vec2 {
  const start = worldToNearestHex(x, z);
  const candidates: Array<{ q: number; r: number }> = [start];
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, -1],
    [-1, 1],
  ];
  for (const [dq, dr] of dirs) {
    candidates.push({ q: start.q + dq, r: start.r + dr });
  }
  for (const c of candidates) {
    const k = hexKey(c.q, c.r);
    if (!hexTileSet.has(k) || slotHexMap.has(k) || usedObs.has(k)) continue;
    const p = hexToWorld(c.q, c.r);
    if (Math.hypot(p.x, p.z) < 9.5) continue;
    usedObs.add(k);
    return p;
  }
  return { x: round2(x), z: round2(z) };
}

function buildRotatingObstacles(
  playerCount: number,
  layoutIndex: number,
  slotHexMap: Map<string, number>,
  hexTileSet: Set<string>,
): Obstacle[] {
  const obstacles: Obstacle[] = [];
  const usedObs = new Set<string>();
  const baseAngleOffset = Math.PI / 2 + Math.PI / playerCount;

  if (layoutIndex === 0) {
    for (let i = 0; i < playerCount; i++) {
      const a = baseAngleOffset + (i * 2 * Math.PI) / playerCount;
      const p1 = snapObstacleToFreeHex(Math.cos(a) * 18.5, Math.sin(a) * 18.5, slotHexMap, hexTileSet, usedObs);
      obstacles.push({
        id: `obs_0_${i}_a`,
        x: p1.x,
        z: p1.z,
        radius: 2.2,
        height: 3.4,
        kind: 'rock',
      });
      const p2 = snapObstacleToFreeHex(
        Math.cos(a + 0.16) * 24.5,
        Math.sin(a + 0.16) * 24.5,
        slotHexMap,
        hexTileSet,
        usedObs,
      );
      obstacles.push({
        id: `obs_0_${i}_b`,
        x: p2.x,
        z: p2.z,
        radius: 1.6,
        height: 3.8,
        kind: 'tree',
      });
    }
  } else if (layoutIndex === 1) {
    for (let i = 0; i < playerCount; i++) {
      const a = baseAngleOffset + (i * 2 * Math.PI) / playerCount;
      const p1 = snapObstacleToFreeHex(Math.cos(a) * 12.2, Math.sin(a) * 12.2, slotHexMap, hexTileSet, usedObs);
      obstacles.push({
        id: `obs_1_${i}_a`,
        x: p1.x,
        z: p1.z,
        radius: 2.0,
        height: 4.5,
        kind: 'pillar',
      });
      const p2 = snapObstacleToFreeHex(Math.cos(a) * 25.0, Math.sin(a) * 25.0, slotHexMap, hexTileSet, usedObs);
      obstacles.push({
        id: `obs_1_${i}_b`,
        x: p2.x,
        z: p2.z,
        radius: 2.3,
        height: 3.0,
        kind: 'rock',
      });
    }
  } else {
    for (let i = 0; i < playerCount; i++) {
      const a = baseAngleOffset + (i * 2 * Math.PI) / playerCount;
      const p1 = snapObstacleToFreeHex(
        Math.cos(a - 0.18) * 15.5,
        Math.sin(a - 0.18) * 15.5,
        slotHexMap,
        hexTileSet,
        usedObs,
      );
      obstacles.push({
        id: `obs_2_${i}_a`,
        x: p1.x,
        z: p1.z,
        radius: 1.85,
        height: 3.6,
        kind: 'tree',
      });
      const p2 = snapObstacleToFreeHex(
        Math.cos(a + 0.18) * 15.5,
        Math.sin(a + 0.18) * 15.5,
        slotHexMap,
        hexTileSet,
        usedObs,
      );
      obstacles.push({
        id: `obs_2_${i}_b`,
        x: p2.x,
        z: p2.z,
        radius: 1.85,
        height: 3.2,
        kind: 'rock',
      });
    }
  }

  return obstacles;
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

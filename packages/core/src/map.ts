import { BALANCE } from '@crown/data';
import type { ArenaMap, DeploymentSlot, Obstacle, PlayerCorner } from './types.js';

/**
 * Generates a symmetric parametric arena for 2, 3, or 4 players.
 * Castles sit evenly around a circle; obstacles rotate each round to force adaptation.
 */
export function generateArenaMap(playerCount: number, round: number): ArenaMap {
  const n = Math.max(2, Math.min(4, playerCount));
  const layoutIndex = (Math.max(1, round) - 1) % 3;
  const castleRing = BALANCE.castleRingRadius;

  const corners: PlayerCorner[] = [];
  for (let i = 0; i < n; i++) {
    // Place player 0 at bottom-ish (+Z) facing toward (0,0) for natural RTS view
    const angle = Math.PI / 2 + (i * 2 * Math.PI) / n;
    const cx = Math.cos(angle) * castleRing;
    const cz = Math.sin(angle) * castleRing;

    // Direction from castle toward center (0, 0)
    const inX = -Math.cos(angle);
    const inZ = -Math.sin(angle);
    // Tangent vector (to player's right when facing center)
    const tanX = -inZ;
    const tanZ = inX;

    const towerPositions: [{ x: number; z: number }, { x: number; z: number }] = [
      { x: round2(cx + inX * 6.8 + tanX * -4.2), z: round2(cz + inZ * 6.8 + tanZ * -4.2) },
      { x: round2(cx + inX * 6.8 + tanX * 4.2), z: round2(cz + inZ * 6.8 + tanZ * 4.2) },
    ];

    // 6 deployment slots in 2 staggered rows (front 3 closer to center, back 3 behind)
    const slots: DeploymentSlot[] = [
      // Front row (0, 1, 2)
      { slotIndex: 0, playerIndex: i, x: round2(cx + inX * 14.5 + tanX * -6.0), z: round2(cz + inZ * 14.5 + tanZ * -6.0) },
      { slotIndex: 1, playerIndex: i, x: round2(cx + inX * 15.2), z: round2(cz + inZ * 15.2) },
      { slotIndex: 2, playerIndex: i, x: round2(cx + inX * 14.5 + tanX * 6.0), z: round2(cz + inZ * 14.5 + tanZ * 6.0) },
      // Back row (3, 4, 5)
      { slotIndex: 3, playerIndex: i, x: round2(cx + inX * 10.6 + tanX * -5.4), z: round2(cz + inZ * 10.6 + tanZ * -5.4) },
      { slotIndex: 4, playerIndex: i, x: round2(cx + inX * 10.8), z: round2(cz + inZ * 10.8) },
      { slotIndex: 5, playerIndex: i, x: round2(cx + inX * 10.6 + tanX * 5.4), z: round2(cz + inZ * 10.6 + tanZ * 5.4) },
    ];

    corners.push({
      playerIndex: i,
      angle,
      castlePos: { x: round2(cx), z: round2(cz) },
      towerPositions,
      slots,
    });
  }

  const obstacles = buildRotatingObstacles(n, layoutIndex);

  return {
    playerCount: n,
    round,
    obstacleLayoutIndex: layoutIndex,
    arenaRadius: BALANCE.arenaRadius,
    obeliskPos: { x: 0, z: 0 },
    obeliskCaptureRadius: BALANCE.obeliskCaptureRadius,
    corners,
    obstacles,
  };
}

function buildRotatingObstacles(playerCount: number, layoutIndex: number): Obstacle[] {
  const obstacles: Obstacle[] = [];
  const baseAngleOffset = Math.PI / 2 + Math.PI / playerCount; // midpoints between castles

  if (layoutIndex === 0) {
    // Layout 0: Outer pillars between adjacent castles — open center
    for (let i = 0; i < playerCount; i++) {
      const a = baseAngleOffset + (i * 2 * Math.PI) / playerCount;
      obstacles.push({
        id: `obs_0_${i}_a`,
        x: round2(Math.cos(a) * 19.5),
        z: round2(Math.sin(a) * 19.5),
        radius: 2.2,
        height: 3.4,
        kind: 'rock',
      });
      obstacles.push({
        id: `obs_0_${i}_b`,
        x: round2(Math.cos(a + 0.16) * 26.5),
        z: round2(Math.sin(a + 0.16) * 26.5),
        radius: 1.6,
        height: 3.8,
        kind: 'tree',
      });
    }
  } else if (layoutIndex === 1) {
    // Layout 1: Inner ring guardians framing the Obelisk into corridors
    for (let i = 0; i < playerCount; i++) {
      const a = baseAngleOffset + (i * 2 * Math.PI) / playerCount;
      obstacles.push({
        id: `obs_1_${i}_a`,
        x: round2(Math.cos(a) * 11.8),
        z: round2(Math.sin(a) * 11.8),
        radius: 2.0,
        height: 4.5,
        kind: 'pillar',
      });
      obstacles.push({
        id: `obs_1_${i}_b`,
        x: round2(Math.cos(a) * 28.0),
        z: round2(Math.sin(a) * 28.0),
        radius: 2.3,
        height: 3.0,
        kind: 'rock',
      });
    }
  } else {
    // Layout 2: Wide flanking rocks forcing diagonal pushes
    for (let i = 0; i < playerCount; i++) {
      const a = baseAngleOffset + (i * 2 * Math.PI) / playerCount;
      obstacles.push({
        id: `obs_2_${i}_a`,
        x: round2(Math.cos(a - 0.18) * 15.5),
        z: round2(Math.sin(a - 0.18) * 15.5),
        radius: 1.85,
        height: 3.6,
        kind: 'tree',
      });
      obstacles.push({
        id: `obs_2_${i}_b`,
        x: round2(Math.cos(a + 0.18) * 15.5),
        z: round2(Math.sin(a + 0.18) * 15.5),
        radius: 1.85,
        height: 3.2,
        kind: 'rock',
      });
    }
  }

  return obstacles;
}

/**
 * Returns the left and right opponent indices for a player on the ring.
 * Matches camera facing from castle toward center.
 */
export function getNeighborIndices(playerIndex: number, playerCount: number): { left: number; right: number } {
  const n = Math.max(2, playerCount);
  if (n === 2) {
    const opp = (playerIndex + 1) % 2;
    return { left: opp, right: opp };
  }
  const right = (playerIndex + 1) % n;
  const left = (playerIndex - 1 + n) % n;
  return { left, right };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

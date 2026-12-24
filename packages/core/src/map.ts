import { BALANCE } from '@crown/data';
import type { ArenaMap, DeploymentSlot, Obstacle, PlayerCorner } from './types.js';

/**
 * Generates a symmetric parametric arena for 2, 3, or 4 players.
 * Each corner has a 4x3 = 12 deployment slot grid in front of the Castle & Towers.
 */
export function generateArenaMap(playerCount: number, round: number): ArenaMap {
  const n = Math.max(2, Math.min(4, playerCount));
  const layoutIndex = (Math.max(1, round) - 1) % 3;
  const castleRing = BALANCE.castleRingRadius;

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

    // 4x3 = 12 staggered honeycomb HEX slots (row 0 = front, row 2 = back; col 0..3 left-to-right)
    const slots: DeploymentSlot[] = [];
    const rowDepths = [17.4, 14.2, 11.0];

    for (let row = 0; row < 3; row++) {
      const colOffsets = row % 2 === 0 ? [-6.48, -2.78, 0.92, 4.62] : [-4.62, -0.92, 2.78, 6.48];
      for (let col = 0; col < 4; col++) {
        const slotIndex = row * 4 + col;
        slots.push({
          slotIndex,
          playerIndex: i,
          row,
          col,
          x: round2(cx + inX * rowDepths[row] + tanX * colOffsets[col]),
          z: round2(cz + inZ * rowDepths[row] + tanZ * colOffsets[col]),
        });
      }
    }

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
  const baseAngleOffset = Math.PI / 2 + Math.PI / playerCount;

  if (layoutIndex === 0) {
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

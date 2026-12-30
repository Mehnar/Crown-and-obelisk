import type { ArenaHexTile, ArenaMap, Vec2 } from './types.js';

export const HEX_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, -1],
  [-1, 1],
];

const SQRT3 = Math.sqrt(3);

export function hexKey(q: number, r: number): string {
  return `${q},${r}`;
}

export function isGroundPassableTile(tile: ArenaHexTile | undefined): boolean {
  if (!tile) return false;
  return tile.kind !== 'river' && tile.kind !== 'rock' && tile.kind !== 'tree';
}

export function isRiverTile(tile: ArenaHexTile | undefined): boolean {
  return tile?.kind === 'river';
}

function worldToHex(x: number, z: number, radius: number): { q: number; r: number } {
  const qf = ((SQRT3 / 3) * x - (1 / 3) * z) / radius;
  const rf = ((2 / 3) * z) / radius;
  const sf = -qf - rf;
  let q = Math.round(qf);
  let r = Math.round(rf);
  const s = Math.round(sf);
  const qd = Math.abs(q - qf);
  const rd = Math.abs(r - rf);
  const sd = Math.abs(s - sf);
  if (qd > rd && qd > sd) q = -r - s;
  else if (rd > sd) r = -q - s;
  return { q, r };
}

function hexDistance(aq: number, ar: number, bq: number, br: number): number {
  const dq = aq - bq;
  const dr = ar - br;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) * 0.5;
}

/**
 * Lightweight hex A* navigation grid for ground units on a session ArenaMap.
 * Caches raw hex routes by (startKey|goalKey) and applies string-pulling smoothing
 * so ground units cleanly cross bridges and skirt rocks/trees without zig-zagging.
 */
export class HexNavGrid {
  public readonly hexRadius: number;
  public readonly tileMap = new Map<string, ArenaHexTile>();
  private readonly blockedCoreKeys = new Set<string>();
  private readonly obeliskTransitKeys = new Set<string>();
  private pathCache = new Map<string, ArenaHexTile[]>();

  constructor(map: ArenaMap) {
    this.hexRadius = map.hexRadius;
    for (const tile of map.hexTiles) {
      const k = hexKey(tile.q, tile.r);
      this.tileMap.set(k, tile);
      const dOb = Math.hypot(tile.x - map.obeliskPos.x, tile.z - map.obeliskPos.z);
      // Ring 0 & Ring 1 sit inside the solid Obelisk altar collision cylinder (r ≈ 4.35 + unit.radius)
      if (dOb < 4.6) {
        this.blockedCoreKeys.add(k);
      }
      // Central Obelisk island & moat ring: avoided by A* when marching to a non-Obelisk target
      if (tile.kind === 'obelisk' || dOb < 14.5) {
        this.obeliskTransitKeys.add(k);
      }
    }
  }

  public isNavPassable(tile: ArenaHexTile | undefined): boolean {
    if (!isGroundPassableTile(tile)) return false;
    return !this.blockedCoreKeys.has(hexKey(tile!.q, tile!.r));
  }

  public getTileAtWorld(x: number, z: number): ArenaHexTile | undefined {
    const h = worldToHex(x, z, this.hexRadius);
    return this.tileMap.get(hexKey(h.q, h.r));
  }

  public findNearestPassableHex(x: number, z: number): ArenaHexTile | null {
    const start = worldToHex(x, z, this.hexRadius);
    const startKey = hexKey(start.q, start.r);
    const direct = this.tileMap.get(startKey);
    if (this.isNavPassable(direct)) return direct!;

    // BFS outward to find closest passable hex (break ties by world distance)
    const visited = new Set<string>([startKey]);
    let frontier: Array<{ q: number; r: number }> = [start];
    for (let depth = 0; depth < 10 && frontier.length > 0; depth++) {
      const nextFrontier: Array<{ q: number; r: number }> = [];
      let best: ArenaHexTile | null = null;
      let bestD2 = Infinity;
      for (const cur of frontier) {
        for (const [dq, dr] of HEX_DIRS) {
          const nq = cur.q + dq;
          const nr = cur.r + dr;
          const nk = hexKey(nq, nr);
          if (visited.has(nk)) continue;
          visited.add(nk);
          const tile = this.tileMap.get(nk);
          if (tile && this.isNavPassable(tile)) {
            const dx = tile.x - x;
            const dz = tile.z - z;
            const d2 = dx * dx + dz * dz;
            if (d2 < bestD2) {
              bestD2 = d2;
              best = tile;
            }
          }
          nextFrontier.push({ q: nq, r: nr });
        }
      }
      if (best) return best;
      frontier = nextFrontier;
    }

    // Fallback scan over all passable tiles
    let best: ArenaHexTile | null = null;
    let bestD2 = Infinity;
    for (const t of this.tileMap.values()) {
      if (!this.isNavPassable(t)) continue;
      const d2 = (t.x - x) ** 2 + (t.z - z) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = t;
      }
    }
    return best;
  }

  public doesSegmentCrossRiver(ax: number, az: number, bx: number, bz: number): boolean {
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(dist / 0.9));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const px = ax + (bx - ax) * t;
      const pz = az + (bz - az) * t;
      if (isRiverTile(this.getTileAtWorld(px, pz))) return true;
    }
    return false;
  }

  public isSegmentClearForGround(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    margin = 0.78,
    avoidObelisk = false,
  ): boolean {
    const startH = worldToHex(ax, az, this.hexRadius);
    const endH = worldToHex(bx, bz, this.hexRadius);
    const enforceAvoidObelisk =
      avoidObelisk &&
      !this.obeliskTransitKeys.has(hexKey(startH.q, startH.r)) &&
      !this.obeliskTransitKeys.has(hexKey(endH.q, endH.r));
    const dx = bx - ax;
    const dz = bz - az;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.1) return this.isNavPassable(this.getTileAtWorld(ax, az));
    const nx = -dz / dist;
    const nz = dx / dist;
    const steps = Math.max(2, Math.ceil(dist / 0.85));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = ax + dx * t;
      const pz = az + dz * t;
      const centerTile = this.getTileAtWorld(px, pz);
      if (!this.isNavPassable(centerTile)) return false;
      if (enforceAvoidObelisk && centerTile && this.obeliskTransitKeys.has(hexKey(centerTile.q, centerTile.r))) {
        return false;
      }
      if (margin > 0) {
        if (!this.isNavPassable(this.getTileAtWorld(px + nx * margin, pz + nz * margin))) return false;
        if (!this.isNavPassable(this.getTileAtWorld(px - nx * margin, pz - nz * margin))) return false;
      }
    }
    return true;
  }

  private runHexAStar(startTile: ArenaHexTile, goalTile: ArenaHexTile, avoidObelisk = false): ArenaHexTile[] {
    const sKey = hexKey(startTile.q, startTile.r);
    const gKey = hexKey(goalTile.q, goalTile.r);
    if (sKey === gKey) return [goalTile];

    const cacheKey = `${sKey}|${gKey}|${avoidObelisk ? 1 : 0}`;
    const cached = this.pathCache.get(cacheKey);
    if (cached) return cached;

    const gScore = new Map<string, number>([[sKey, 0]]);
    const fScore = new Map<string, number>([[sKey, hexDistance(startTile.q, startTile.r, goalTile.q, goalTile.r)]]);
    const cameFrom = new Map<string, string>();
    const open = new Set<string>([sKey]);
    const closed = new Set<string>();

    let found = false;
    while (open.size > 0) {
      let currentKey = '';
      let bestF = Infinity;
      for (const k of open) {
        const f = fScore.get(k) ?? Infinity;
        if (f < bestF) {
          bestF = f;
          currentKey = k;
        }
      }
      if (!currentKey) break;
      if (currentKey === gKey) {
        found = true;
        break;
      }

      open.delete(currentKey);
      closed.add(currentKey);
      const curTile = this.tileMap.get(currentKey)!;
      const curG = gScore.get(currentKey) ?? Infinity;

      for (const [dq, dr] of HEX_DIRS) {
        const nk = hexKey(curTile.q + dq, curTile.r + dr);
        if (closed.has(nk)) continue;
        const nTile = this.tileMap.get(nk);
        if (!this.isNavPassable(nTile)) continue;

        // Slight preference for crossing bridges cleanly rather than grazing bank edges
        let stepCost = nTile!.kind === 'bridge' ? 0.96 : 1.0;
        if (avoidObelisk && this.obeliskTransitKeys.has(nk)) {
          stepCost += 6.0;
        }
        const tentativeG = curG + stepCost;
        if (tentativeG < (gScore.get(nk) ?? Infinity)) {
          cameFrom.set(nk, currentKey);
          gScore.set(nk, tentativeG);
          fScore.set(nk, tentativeG + hexDistance(nTile!.q, nTile!.r, goalTile.q, goalTile.r));
          open.add(nk);
        }
      }
    }

    if (!found) {
      const fallback = [goalTile];
      this.pathCache.set(cacheKey, fallback);
      return fallback;
    }

    const path: ArenaHexTile[] = [];
    let cur: string | undefined = gKey;
    while (cur && cur !== sKey) {
      const t = this.tileMap.get(cur);
      if (t) path.push(t);
      cur = cameFrom.get(cur);
    }
    path.reverse();
    this.pathCache.set(cacheKey, path);
    return path;
  }

  public findGroundPath(
    startX: number,
    startZ: number,
    goalX: number,
    goalZ: number,
    avoidObelisk = false,
  ): Vec2[] {
    if (this.isSegmentClearForGround(startX, startZ, goalX, goalZ, 0.78, avoidObelisk)) {
      return [{ x: goalX, z: goalZ }];
    }

    const startTile = this.findNearestPassableHex(startX, startZ);
    const goalTile = this.findNearestPassableHex(goalX, goalZ);
    if (!startTile || !goalTile) return [{ x: goalX, z: goalZ }];

    const raw = this.runHexAStar(startTile, goalTile, avoidObelisk);
    if (raw.length === 0) return [{ x: goalX, z: goalZ }];

    // Build point sequence ending at exact world goal if goal itself is passable
    const pts: Vec2[] = raw.map((t) => ({ x: t.x, z: t.z }));
    if (this.isNavPassable(this.getTileAtWorld(goalX, goalZ))) {
      const last = pts[pts.length - 1];
      if (Math.hypot(last.x - goalX, last.z - goalZ) > 0.6) {
        pts.push({ x: goalX, z: goalZ });
      }
    }

    // String-pull smoothing: keep furthest visible node along the path
    const smoothed: Vec2[] = [];
    let curX = startX;
    let curZ = startZ;
    let idx = 0;
    while (idx < pts.length) {
      let best = idx;
      for (let j = pts.length - 1; j > idx; j--) {
        if (this.isSegmentClearForGround(curX, curZ, pts[j].x, pts[j].z, 0.78, avoidObelisk)) {
          best = j;
          break;
        }
      }
      smoothed.push(pts[best]);
      curX = pts[best].x;
      curZ = pts[best].z;
      idx = best + 1;
    }

    return smoothed;
  }
}

const navGridCache = new WeakMap<ArenaMap, HexNavGrid>();

export function getNavGrid(map: ArenaMap): HexNavGrid {
  let grid = navGridCache.get(map);
  if (!grid) {
    grid = new HexNavGrid(map);
    navGridCache.set(map, grid);
  }
  return grid;
}

import type { ArenaHexTile, ArenaMap, Vec2 } from '../clientTypes.js';

const HEX_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, -1],
  [-1, 1],
];
const SQRT3 = Math.sqrt(3);

function key(q: number, r: number): string {
  return `${q},${r}`;
}

function passable(tile: ArenaHexTile | undefined, map: ArenaMap): boolean {
  if (!tile) return false;
  if (tile.kind === 'river' || tile.kind === 'rock' || tile.kind === 'tree') return false;
  return Math.hypot(tile.x - map.obeliskPos.x, tile.z - map.obeliskPos.z) >= 4.6;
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

function hexDist(aq: number, ar: number, bq: number, br: number): number {
  const dq = aq - bq;
  const dr = ar - br;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) * 0.5;
}

const mapCache = new WeakMap<
  ArenaMap,
  { tileMap: Map<string, ArenaHexTile>; pathCache: Map<string, Vec2[]> }
>();

function getGrid(map: ArenaMap) {
  let g = mapCache.get(map);
  if (!g) {
    const tileMap = new Map<string, ArenaHexTile>();
    for (const t of map.hexTiles) tileMap.set(key(t.q, t.r), t);
    g = { tileMap, pathCache: new Map() };
    mapCache.set(map, g);
  }
  return g;
}

function findNearestPassable(
  tileMap: Map<string, ArenaHexTile>,
  x: number,
  z: number,
  radius: number,
  map: ArenaMap,
): ArenaHexTile | null {
  const s = worldToHex(x, z, radius);
  const direct = tileMap.get(key(s.q, s.r));
  if (passable(direct, map)) return direct!;
  const visited = new Set<string>([key(s.q, s.r)]);
  let frontier = [s];
  for (let d = 0; d < 8 && frontier.length > 0; d++) {
    const next: Array<{ q: number; r: number }> = [];
    let best: ArenaHexTile | null = null;
    let bestD2 = Infinity;
    for (const cur of frontier) {
      for (const [dq, dr] of HEX_DIRS) {
        const nq = cur.q + dq;
        const nr = cur.r + dr;
        const nk = key(nq, nr);
        if (visited.has(nk)) continue;
        visited.add(nk);
        const t = tileMap.get(nk);
        if (passable(t, map)) {
          const d2 = (t!.x - x) ** 2 + (t!.z - z) ** 2;
          if (d2 < bestD2) {
            bestD2 = d2;
            best = t!;
          }
        }
        next.push({ q: nq, r: nr });
      }
    }
    if (best) return best;
    frontier = next;
  }
  return null;
}

function isObeliskTransit(tile: ArenaHexTile | undefined, map: ArenaMap): boolean {
  if (!tile) return false;
  return tile.kind === 'obelisk' || Math.hypot(tile.x - map.obeliskPos.x, tile.z - map.obeliskPos.z) < 14.5;
}

function segmentClear(
  tileMap: Map<string, ArenaHexTile>,
  radius: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  map: ArenaMap,
  avoidObelisk = false,
): boolean {
  const sH = worldToHex(ax, az, radius);
  const eH = worldToHex(bx, bz, radius);
  const enforceAvoidOb =
    avoidObelisk &&
    !isObeliskTransit(tileMap.get(key(sH.q, sH.r)), map) &&
    !isObeliskTransit(tileMap.get(key(eH.q, eH.r)), map);
  const dist = Math.hypot(bx - ax, bz - az);
  const steps = Math.max(2, Math.ceil(dist / 0.9));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const h = worldToHex(ax + (bx - ax) * t, az + (bz - az) * t, radius);
    const tile = tileMap.get(key(h.q, h.r));
    if (!passable(tile, map)) return false;
    if (enforceAvoidOb && isObeliskTransit(tile, map)) return false;
  }
  return true;
}

/**
 * Lightweight client-side hex A* path preview matching packages/core/src/pathfinding.ts
 * so ground waypoint previews visibly route over bridges and around rivers, rocks, trees,
 * and the Obelisk island when targeting a non-Obelisk destination.
 */
export function computeClientPreviewPath(
  map: ArenaMap,
  startX: number,
  startZ: number,
  goalX: number,
  goalZ: number,
  avoidObelisk?: boolean,
): Vec2[] {
  const { tileMap, pathCache } = getGrid(map);
  const shouldAvoidObelisk =
    avoidObelisk ?? Math.hypot(goalX - map.obeliskPos.x, goalZ - map.obeliskPos.z) >= 14.5;
  if (segmentClear(tileMap, map.hexRadius, startX, startZ, goalX, goalZ, map, shouldAvoidObelisk)) {
    return [{ x: startX, z: startZ }, { x: goalX, z: goalZ }];
  }

  const sTile = findNearestPassable(tileMap, startX, startZ, map.hexRadius, map);
  const gTile = findNearestPassable(tileMap, goalX, goalZ, map.hexRadius, map);
  if (!sTile || !gTile) return [{ x: startX, z: startZ }, { x: goalX, z: goalZ }];

  const sKey = key(sTile.q, sTile.r);
  const gKey = key(gTile.q, gTile.r);
  const cacheKey = `${sKey}|${gKey}|${shouldAvoidObelisk ? 1 : 0}`;
  const cached = pathCache.get(cacheKey);
  if (cached) return [{ x: startX, z: startZ }, ...cached];

  const gScore = new Map<string, number>([[sKey, 0]]);
  const fScore = new Map<string, number>([[sKey, hexDist(sTile.q, sTile.r, gTile.q, gTile.r)]]);
  const cameFrom = new Map<string, string>();
  const open = new Set<string>([sKey]);
  const closed = new Set<string>();

  let found = false;
  while (open.size > 0) {
    let cur = '';
    let bestF = Infinity;
    for (const k of open) {
      const f = fScore.get(k) ?? Infinity;
      if (f < bestF) {
        bestF = f;
        cur = k;
      }
    }
    if (!cur) break;
    if (cur === gKey) {
      found = true;
      break;
    }
    open.delete(cur);
    closed.add(cur);
    const curTile = tileMap.get(cur)!;
    const curG = gScore.get(cur) ?? Infinity;
    for (const [dq, dr] of HEX_DIRS) {
      const nk = key(curTile.q + dq, curTile.r + dr);
      if (closed.has(nk)) continue;
      const nt = tileMap.get(nk);
      if (!passable(nt, map)) continue;
      let step = nt!.kind === 'bridge' ? 0.96 : 1.0;
      if (shouldAvoidObelisk && isObeliskTransit(nt, map)) {
        step += 6.0;
      }
      const tg = curG + step;
      if (tg < (gScore.get(nk) ?? Infinity)) {
        cameFrom.set(nk, cur);
        gScore.set(nk, tg);
        fScore.set(nk, tg + hexDist(nt!.q, nt!.r, gTile.q, gTile.r));
        open.add(nk);
      }
    }
  }

  if (!found) {
    return [{ x: startX, z: startZ }, { x: goalX, z: goalZ }];
  }

  const raw: Vec2[] = [];
  let c: string | undefined = gKey;
  while (c && c !== sKey) {
    const t = tileMap.get(c);
    if (t) raw.push({ x: t.x, z: t.z });
    c = cameFrom.get(c);
  }
  raw.reverse();
  if (Math.hypot((raw[raw.length - 1]?.x ?? 0) - goalX, (raw[raw.length - 1]?.z ?? 0) - goalZ) > 0.6) {
    raw.push({ x: goalX, z: goalZ });
  }

  const smoothed: Vec2[] = [];
  let cx = startX;
  let cz = startZ;
  let i = 0;
  while (i < raw.length) {
    let best = i;
    for (let j = raw.length - 1; j > i; j--) {
      if (segmentClear(tileMap, map.hexRadius, cx, cz, raw[j].x, raw[j].z, map, shouldAvoidObelisk)) {
        best = j;
        break;
      }
    }
    smoothed.push(raw[best]);
    cx = raw[best].x;
    cz = raw[best].z;
    i = best + 1;
  }

  pathCache.set(cacheKey, smoothed);
  return [{ x: startX, z: startZ }, ...smoothed];
}

import { BALANCE, HEROES, HERO_MAP } from '@crown/data';
import type { BranchKey, HeroTier, StarLevel } from '@crown/data';
import { slotIndexToSquadId } from './map.js';
import type { SeededRng } from './rng.js';
import type { CommandResult, HeroInstance, MatchState, PlayerState, SquadId } from './types.js';

export function createInitialPool(): Record<string, number> {
  const pool: Record<string, number> = {};
  for (const h of HEROES) {
    pool[h.id] = BALANCE.poolCountsByTier[h.tier];
  }
  return pool;
}

export function returnShopToPool(pool: Record<string, number>, shop: (string | null)[]): void {
  for (let i = 0; i < shop.length; i++) {
    const id = shop[i];
    if (id && pool[id] !== undefined) {
      pool[id] += 1;
    }
    shop[i] = null;
  }
}

export function rollShopSlots(
  pool: Record<string, number>,
  townHallLevel: number,
  rng: SeededRng,
): (string | null)[] {
  const odds = BALANCE.shopOddsByTownHall[townHallLevel] ?? BALANCE.shopOddsByTownHall[1];
  const slots: (string | null)[] = [];

  for (let i = 0; i < BALANCE.shopSlots; i++) {
    const targetTier = pickTier(odds, rng);
    let chosen = drawFromTier(pool, targetTier, rng);
    if (!chosen) {
      for (const fallbackTier of [1, 2, 3, 4, 5] as HeroTier[]) {
        chosen = drawFromTier(pool, fallbackTier, rng);
        if (chosen) break;
      }
    }
    if (chosen) {
      pool[chosen] -= 1;
    }
    slots.push(chosen);
  }

  return slots;
}

function pickTier(odds: Record<HeroTier, number>, rng: SeededRng): HeroTier {
  const r = rng.next();
  let acc = 0;
  for (const t of [1, 2, 3, 4, 5] as HeroTier[]) {
    acc += odds[t] ?? 0;
    if (r < acc) return t;
  }
  return 1;
}

function drawFromTier(pool: Record<string, number>, tier: HeroTier, rng: SeededRng): string | null {
  const candidates: string[] = [];
  for (const h of HEROES) {
    if (h.tier !== tier) continue;
    const count = pool[h.id] ?? 0;
    for (let k = 0; k < count; k++) {
      candidates.push(h.id);
    }
  }
  if (candidates.length === 0) return null;
  return rng.pick(candidates);
}

export function rerollPlayerShop(state: MatchState, player: PlayerState, rng: SeededRng): CommandResult {
  if (player.freeRerollsLeft > 0) {
    player.freeRerollsLeft -= 1;
  } else {
    if (player.gold < BALANCE.rerollCost) {
      return { ok: false, error: 'Недостаточно золота для обновления магазина.' };
    }
    player.gold -= BALANCE.rerollCost;
  }
  returnShopToPool(state.pool, player.shop);
  player.shop = rollShopSlots(state.pool, player.townHallLevel, rng);
  return { ok: true };
}

export function buyHeroFromShop(
  state: MatchState,
  player: PlayerState,
  shopIndex: number,
): CommandResult {
  if (shopIndex < 0 || shopIndex >= player.shop.length) {
    return { ok: false, error: 'Неверный слот магазина.' };
  }
  const defId = player.shop[shopIndex];
  if (!defId) {
    return { ok: false, error: 'Этот герой уже куплен.' };
  }
  const def = HERO_MAP[defId];
  if (!def) {
    return { ok: false, error: 'Герой не найден.' };
  }
  if (player.gold < def.cost) {
    return { ok: false, error: 'Недостаточно золота.' };
  }

  const maxField = BALANCE.townHall.maxUnits[player.townHallLevel] ?? 4;
  const fieldCount = player.heroes.filter((h) => h.slotIndex !== null).length;
  const existing1StarCount = player.heroes.filter((h) => h.defId === defId && h.star === 1).length;
  const willMergeImmediately = existing1StarCount >= BALANCE.mergeCount - 1;

  let targetSlot: number | null = null;
  let targetBench: number | null = null;

  if (fieldCount < maxField) {
    targetSlot = findFreeFieldSlot(player, undefined, def.stats.range <= 3.5);
  } else {
    targetBench = findFreeBenchSlot(player);
    if (targetBench === null && !willMergeImmediately) {
      return { ok: false, error: 'Нет свободного места на поле и в резерве (7).' };
    }
  }

  const assignedSquad = targetSlot !== null ? slotIndexToSquadId(targetSlot) : null;
  const startOrder =
    assignedSquad !== null
      ? player.squadOrders?.[assignedSquad] ?? { kind: 'obelisk' as const }
      : { kind: 'obelisk' as const };

  state.uidCounter += 1;
  const hero: HeroInstance = {
    uid: `h_${state.uidCounter}`,
    defId,
    star: 1,
    slotIndex: targetSlot,
    benchIndex: targetBench,
    route: 'center',
    waypoints: [{ ...startOrder }],
    squadId: assignedSquad,
    tier2Branch: null,
    tier3Branch: null,
    artifactId: null,
    investedGold: def.cost,
    purchasedThisRound: true,
  };

  player.gold -= def.cost;
  player.shop[shopIndex] = null;
  player.heroes.push(hero);

  // Underlords 3-in-1 cascading auto-merge (1★ -> 2★ -> 3★)!
  resolveAutoMerges(player);
  return { ok: true };
}

export function resolveAutoMerges(player: PlayerState): string[] {
  const mergedUids: string[] = [];
  let merged = true;

  while (merged) {
    merged = false;
    const groups = new Map<string, HeroInstance[]>();
    for (const h of player.heroes) {
      if (h.star >= 3) continue;
      const key = `${h.defId}|${h.star}`;
      const list = groups.get(key);
      if (list) list.push(h);
      else groups.set(key, [h]);
    }

    for (const list of groups.values()) {
      if (list.length < BALANCE.mergeCount) continue;

      // Pick best survivor: prefer on field, then with branch, then with item, then lowest slot/bench
      list.sort((a, b) => {
        const af = a.slotIndex !== null ? 0 : 1;
        const bf = b.slotIndex !== null ? 0 : 1;
        if (af !== bf) return af - bf;
        const ab = a.tier2Branch ? 0 : 1;
        const bb = b.tier2Branch ? 0 : 1;
        if (ab !== bb) return ab - bb;
        const ai = a.artifactId ? 0 : 1;
        const bi = b.artifactId ? 0 : 1;
        if (ai !== bi) return ai - bi;
        return (a.slotIndex ?? a.benchIndex ?? 99) - (b.slotIndex ?? b.benchIndex ?? 99);
      });

      const survivor = list[0];
      const consumed = list.slice(1, BALANCE.mergeCount);
      const was2Star = survivor.star === 2;
      const distinctTier2Branches = new Set<BranchKey>();
      for (const m of [survivor, ...consumed]) {
        if (m.tier2Branch) distinctTier2Branches.add(m.tier2Branch);
      }

      survivor.star = Math.min(3, survivor.star + 1) as StarLevel;
      const squadDonor =
        survivor.slotIndex !== null && !survivor.squadId
          ? consumed.find((c) => c.slotIndex !== null && c.squadId != null) ??
            consumed.find((c) => c.squadId != null)
          : undefined;
      if (squadDonor && squadDonor.squadId != null) {
        survivor.squadId = squadDonor.squadId;
        survivor.waypoints = (squadDonor.waypoints ?? []).map((w) => ({ ...w }));
        survivor.route = squadDonor.route;
      }
      for (const c of consumed) {
        survivor.investedGold += c.investedGold;
        if (!survivor.tier2Branch && c.tier2Branch) {
          survivor.tier2Branch = c.tier2Branch;
        }
        if (c.artifactId) {
          if (!survivor.artifactId) {
            survivor.artifactId = c.artifactId;
          } else {
            player.itemInventory.push(c.artifactId);
          }
        }
        const idx = player.heroes.indexOf(c);
        if (idx !== -1) player.heroes.splice(idx, 1);
      }

      // When 3× 2★ merge from copies with conflicting 2★ evolutions (both A and B),
      // clear tier2Branch so the player can re-choose 2★ alongside 3★!
      if (was2Star && distinctTier2Branches.size > 1) {
        survivor.tier2Branch = null;
      }

      // If survivor ended up temporarily unplaced (from full-bench merge buy), assign first free bench slot
      if (survivor.slotIndex === null && survivor.benchIndex === null) {
        survivor.benchIndex = findFreeBenchSlot(player) ?? 0;
      }
      if (survivor.slotIndex === null) {
        survivor.squadId = null;
        survivor.purchasedThisRound = true;
      } else {
        const sqId = slotIndexToSquadId(survivor.slotIndex);
        survivor.squadId = sqId;
        const order = player.squadOrders?.[sqId] ?? { kind: 'obelisk' };
        survivor.waypoints = [{ ...order }];
      }

      player.lastMergedUid = survivor.uid;
      player.mergeSeq += 1;
      mergedUids.push(survivor.uid);
      merged = true;
      break; // restart loop to handle 1★->2★->3★ cascades cleanly
    }
  }

  return mergedUids;
}

export function sellPlayerHero(
  state: MatchState,
  player: PlayerState,
  heroUid: string,
): CommandResult {
  const idx = player.heroes.findIndex((h) => h.uid === heroUid);
  if (idx === -1) return { ok: false, error: 'Герой не найден.' };
  const h = player.heroes[idx];

  if (h.artifactId) {
    player.itemInventory.push(h.artifactId);
    h.artifactId = null;
  }

  const refund = Math.max(1, Math.floor(h.investedGold * BALANCE.sellRefundRatio));
  player.gold += refund;

  // Return underlying 1★ copies back to shared pool (1, 3, or 9)
  const copies = Math.pow(BALANCE.mergeCount, h.star - 1);
  if (state.pool[h.defId] !== undefined) {
    state.pool[h.defId] += copies;
  }

  player.heroes.splice(idx, 1);
  return { ok: true };
}

export function findFreeFieldSlot(
  player: PlayerState,
  preferredSquadId?: SquadId,
  preferFront = true,
): number | null {
  const used = new Set(player.heroes.filter((h) => h.slotIndex !== null).map((h) => h.slotIndex!));
  const squadOrder: SquadId[] = preferredSquadId
    ? [preferredSquadId, ...([2, 1, 3] as SquadId[]).filter((s) => s !== preferredSquadId)]
    : [2, 1, 3];
  for (const sq of squadOrder) {
    const base = (sq - 1) * 5;
    const front = [base, base + 1];
    const back = [base + 2, base + 3, base + 4];
    const slots = preferFront ? [...front, ...back] : [...back, ...front];
    for (const s of slots) {
      if (!used.has(s)) return s;
    }
  }
  return null;
}

export function findFreeBenchSlot(player: PlayerState): number | null {
  const used = new Set(player.heroes.filter((h) => h.benchIndex !== null).map((h) => h.benchIndex!));
  for (let i = 0; i < BALANCE.benchSlots; i++) {
    if (!used.has(i)) return i;
  }
  return null;
}

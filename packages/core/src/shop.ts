import { BALANCE, SQUADS, SQUAD_MAP } from '@crown/data';
import type { SquadTier } from '@crown/data';
import type { SeededRng } from './rng.js';
import type { CommandResult, MatchState, PlayerState, SquadInstance } from './types.js';

export function createInitialPool(): Record<string, number> {
  const pool: Record<string, number> = {};
  for (const sq of SQUADS) {
    pool[sq.id] = BALANCE.poolCountsByTier[sq.tier];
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
      // Fallback to any available tier
      for (const fallbackTier of [1, 2, 3] as SquadTier[]) {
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

function pickTier(odds: Record<SquadTier, number>, rng: SeededRng): SquadTier {
  const r = rng.next();
  if (r < odds[1]) return 1;
  if (r < odds[1] + odds[2]) return 2;
  return 3;
}

function drawFromTier(pool: Record<string, number>, tier: SquadTier, rng: SeededRng): string | null {
  const candidates: string[] = [];
  for (const sq of SQUADS) {
    if (sq.tier !== tier) continue;
    const count = pool[sq.id] ?? 0;
    for (let k = 0; k < count; k++) {
      candidates.push(sq.id);
    }
  }
  if (candidates.length === 0) return null;
  return rng.pick(candidates);
}

export function rerollPlayerShop(state: MatchState, player: PlayerState, rng: SeededRng): CommandResult {
  if (player.gold < BALANCE.rerollCost) {
    return { ok: false, error: 'Недостаточно золота для обновления магазина.' };
  }
  player.gold -= BALANCE.rerollCost;
  returnShopToPool(state.pool, player.shop);
  player.shop = rollShopSlots(state.pool, player.townHallLevel, rng);
  return { ok: true };
}

export function buySquadFromShop(
  state: MatchState,
  player: PlayerState,
  shopIndex: number,
): CommandResult {
  if (shopIndex < 0 || shopIndex >= player.shop.length) {
    return { ok: false, error: 'Неверный слот магазина.' };
  }
  const defId = player.shop[shopIndex];
  if (!defId) {
    return { ok: false, error: 'Этот отряд уже куплен.' };
  }
  const def = SQUAD_MAP[defId];
  if (!def) {
    return { ok: false, error: 'Отряд не найден.' };
  }
  if (player.gold < def.cost) {
    return { ok: false, error: 'Недостаточно золота.' };
  }

  const maxField = BALANCE.townHall.maxSquads[player.townHallLevel] ?? 2;
  const fieldCount = player.squads.filter((s) => s.slotIndex !== null).length;
  let targetSlot: number | null = null;
  let targetBench: number | null = null;

  if (fieldCount < maxField) {
    targetSlot = findFreeFieldSlot(player);
  } else {
    targetBench = findFreeBenchSlot(player);
    if (targetBench === null) {
      return { ok: false, error: 'Нет свободного места на поле и в резерве.' };
    }
  }

  state.uidCounter += 1;
  const squad: SquadInstance = {
    uid: `sq_${state.uidCounter}`,
    defId,
    slotIndex: targetSlot,
    benchIndex: targetBench,
    route: 'center',
    branch: null,
    mastery: false,
    artifactId: null,
    investedGold: def.cost,
    purchasedThisRound: true,
  };

  player.gold -= def.cost;
  player.shop[shopIndex] = null;
  player.squads.push(squad);
  return { ok: true };
}

export function sellPlayerSquad(
  state: MatchState,
  player: PlayerState,
  squadUid: string,
): CommandResult {
  const idx = player.squads.findIndex((s) => s.uid === squadUid);
  if (idx === -1) {
    return { ok: false, error: 'Отряд не найден.' };
  }
  const sq = player.squads[idx];

  // Return artifact to inventory
  if (sq.artifactId) {
    player.artifactInventory.push(sq.artifactId);
    sq.artifactId = null;
  }

  // Refund 75% rounded down
  const refund = Math.floor(sq.investedGold * BALANCE.sellRefundRatio);
  player.gold += refund;

  // Return squad to shared pool
  if (state.pool[sq.defId] !== undefined) {
    state.pool[sq.defId] += 1;
  }

  player.squads.splice(idx, 1);
  return { ok: true };
}

export function findFreeFieldSlot(player: PlayerState): number | null {
  const used = new Set(player.squads.filter((s) => s.slotIndex !== null).map((s) => s.slotIndex!));
  for (let i = 0; i < 6; i++) {
    if (!used.has(i)) return i;
  }
  return null;
}

export function findFreeBenchSlot(player: PlayerState): number | null {
  const used = new Set(player.squads.filter((s) => s.benchIndex !== null).map((s) => s.benchIndex!));
  for (let i = 0; i < BALANCE.benchSlots; i++) {
    if (!used.has(i)) return i;
  }
  return null;
}

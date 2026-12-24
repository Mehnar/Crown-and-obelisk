import { BALANCE, HERO_MAP } from '@crown/data';
import type { RouteId } from '@crown/data';
import { castBattleHorn, castGuildSpell } from './combat.js';
import type { SeededRng } from './rng.js';
import type { BattleState, MatchState, PlanningCommand, PlayerState } from './types.js';

export function runBotPlanning(
  state: MatchState,
  bot: PlayerState,
  applyCmd: (playerId: string, cmd: PlanningCommand) => { ok: boolean },
  rng: SeededRng,
): void {
  if (!bot.alive || bot.ready) return;

  // 1. Pick pending Doctrine or Item draft
  if (bot.pendingDraft && bot.pendingDraft.options.length > 0) {
    const pick = rng.pick(bot.pendingDraft.options);
    applyCmd(bot.id, { type: 'pick_draft_artifact', artifactId: pick });
  }

  // 2. Pick any unlocked 2★ / 3★ evolutions immediately
  for (const h of bot.heroes) {
    if (h.star >= 2 && h.tier2Branch === null) {
      applyCmd(bot.id, { type: 'choose_evolution', heroUid: h.uid, star: 2, branch: rng.next() < 0.5 ? 'branchA' : 'branchB' });
    }
    if (h.star >= 3 && h.tier3Branch === null) {
      applyCmd(bot.id, { type: 'choose_evolution', heroUid: h.uid, star: 3, branch: rng.next() < 0.5 ? 'branchA' : 'branchB' });
    }
  }

  // 3. Upgrade Town Hall along round curve
  const desiredTH = Math.min(6, Math.floor((state.round + 1) / 2) + 1);
  if (bot.townHallLevel < desiredTH) {
    const cost = BALANCE.townHall.upgradeCosts[bot.townHallLevel + 1];
    if (cost !== undefined && bot.gold >= cost) {
      applyCmd(bot.id, { type: 'upgrade_town_hall' });
    }
  }

  // 4. Buy heroes: heavily prioritize duplicates for 3-in-1 merging, then matching faction
  const maxField = () => BALANCE.townHall.maxUnits[bot.townHallLevel] ?? 3;
  const fieldCount = () => bot.heroes.filter((h) => h.slotIndex !== null).length;

  let attempts = 0;
  while (attempts < 7) {
    attempts++;
    const ownedCounts = new Map<string, number>();
    for (const h of bot.heroes) {
      ownedCounts.set(h.defId, (ownedCounts.get(h.defId) ?? 0) + 1);
    }
    const preferredFaction = getMostCommonFaction(bot);
    let bestShopIdx = -1;
    let bestScore = -1;

    for (let i = 0; i < bot.shop.length; i++) {
      const defId = bot.shop[i];
      if (!defId) continue;
      const def = HERO_MAP[defId];
      if (!def || def.cost > bot.gold) continue;

      const owned = ownedCounts.get(defId) ?? 0;
      const needField = fieldCount() < maxField();
      let score = def.tier;
      if (owned >= 1) score += 6; // chase 2★ / 3★!
      if (owned >= 2) score += 10; // immediate merge!
      if (preferredFaction && def.faction === preferredFaction) score += 3;
      if (!needField && owned === 0 && def.tier < 3) continue;

      if (score > bestScore) {
        bestScore = score;
        bestShopIdx = i;
      }
    }

    if (bestShopIdx >= 0) {
      const res = applyCmd(bot.id, { type: 'buy_hero', shopIndex: bestShopIdx });
      if (!res.ok) break;
    } else if (bot.freeRerollsLeft > 0 || (fieldCount() < maxField() && bot.gold >= BALANCE.rerollCost + 2)) {
      const rr = applyCmd(bot.id, { type: 'reroll_shop' });
      if (!rr.ok) break;
    } else {
      break;
    }
  }

  // 5. Fill field from bench (prefer higher star / higher tier)
  const benchSorted = bot.heroes
    .filter((h) => h.slotIndex === null)
    .sort((a, b) => b.star - a.star || (HERO_MAP[b.defId]?.tier ?? 1) - (HERO_MAP[a.defId]?.tier ?? 1));
  for (const h of benchSorted) {
    if (fieldCount() >= maxField()) break;
    const slot = findEmptySlot(bot);
    if (slot !== null) {
      applyCmd(bot.id, { type: 'place_hero', heroUid: h.uid, slotIndex: slot });
    }
  }

  // 6. Pick evolutions unlocked by just-completed merges
  for (const h of bot.heroes) {
    if (h.star >= 2 && h.tier2Branch === null) {
      applyCmd(bot.id, { type: 'choose_evolution', heroUid: h.uid, star: 2, branch: rng.next() < 0.5 ? 'branchA' : 'branchB' });
    }
    if (h.star >= 3 && h.tier3Branch === null) {
      applyCmd(bot.id, { type: 'choose_evolution', heroUid: h.uid, star: 3, branch: rng.next() < 0.5 ? 'branchA' : 'branchB' });
    }
  }

  // 7. Occasional castle defense / guild upgrades
  if (state.round >= 3 && bot.fortificationsLevel < 2 && bot.gold >= BALANCE.fortifications.upgradeCosts[2]) {
    applyCmd(bot.id, { type: 'upgrade_fortifications' });
  }
  if (state.round >= 4 && bot.guildLevel < 2 && bot.gold >= BALANCE.guild.upgradeCosts[2]) {
    applyCmd(bot.id, { type: 'upgrade_guild' });
  }

  // 8. Equip items on strongest deployed hero
  while (bot.itemInventory.length > 0) {
    const itemId = bot.itemInventory[0];
    const target =
      bot.heroes
        .filter((h) => h.slotIndex !== null && !h.artifactId)
        .sort((a, b) => b.star - a.star)[0] ??
      bot.heroes.find((h) => h.slotIndex !== null);
    if (!target) break;
    const res = applyCmd(bot.id, { type: 'equip_item', heroUid: target.uid, artifactId: itemId });
    if (!res.ok) break;
  }

  // 9. Assign routes on Round 1 or with free budget
  const routes: RouteId[] = ['center', 'center', 'left', 'right', 'guard'];
  for (const h of bot.heroes) {
    if (h.slotIndex === null) continue;
    if (bot.freeRepositionsLeft <= 0 && !h.purchasedThisRound) break;
    applyCmd(bot.id, { type: 'set_route', heroUid: h.uid, route: rng.pick(routes) });
  }

  applyCmd(bot.id, { type: 'set_ready', ready: true });
}

export function runBotBattleTick(battle: BattleState, bot: PlayerState): void {
  if (!bot.alive) return;
  const ctrl = battle.controls[bot.id];
  if (!ctrl) return;

  if (!ctrl.hornUsed && battle.elapsedSec >= 9 && battle.elapsedSec <= 25) {
    const ownCastle = battle.castles.find((c) => c.playerId === bot.id);
    if (ownCastle) {
      const threat = battle.units.find(
        (u) => u.alive && u.playerId !== bot.id && Math.hypot(u.x - ownCastle.x, u.z - ownCastle.z) < 16,
      );
      castBattleHorn(battle, bot.id, threat ? threat.x : 0, threat ? threat.z : 0);
    }
  }

  if (ctrl.spellChargesLeft > 0 && battle.elapsedSec >= 12) {
    const isLight = ctrl.spellFaction === 'light';
    const candidates = battle.units.filter((u) =>
      isLight ? u.alive && u.playerId === bot.id : u.alive && u.playerId !== bot.id,
    );
    if (candidates.length >= 2) {
      let bestU = candidates[0];
      let bestScore = 0;
      for (const a of candidates) {
        let count = 0;
        for (const b of candidates) {
          if (Math.hypot(a.x - b.x, a.z - b.z) <= 7.0) count++;
        }
        if (count > bestScore) {
          bestScore = count;
          bestU = a;
        }
      }
      if (bestScore >= 2) castGuildSpell(battle, bot, bestU.x, bestU.z);
    }
  }
}

function getMostCommonFaction(player: PlayerState): string | null {
  const counts: Record<string, number> = {};
  for (const h of player.heroes) {
    const def = HERO_MAP[h.defId];
    if (!def) continue;
    counts[def.faction] = (counts[def.faction] ?? 0) + 1;
  }
  let best: string | null = null;
  let bestN = 0;
  for (const [k, v] of Object.entries(counts)) {
    if (v > bestN) {
      bestN = v;
      best = k;
    }
  }
  return best;
}

function findEmptySlot(player: PlayerState): number | null {
  const used = new Set(player.heroes.filter((h) => h.slotIndex !== null).map((h) => h.slotIndex!));
  for (let i = 0; i < BALANCE.fieldSlotsCount; i++) {
    if (!used.has(i)) return i;
  }
  return null;
}

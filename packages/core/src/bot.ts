import { ARTIFACT_MAP, BALANCE, SQUAD_MAP } from '@crown/data';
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

  // 1. Draft artifact if pending
  if (bot.pendingDraft && bot.pendingDraft.length > 0) {
    const pick = bot.pendingDraft.find((id) => ARTIFACT_MAP[id]?.kind === 'global') ?? bot.pendingDraft[0];
    applyCmd(bot.id, { type: 'pick_draft_artifact', artifactId: pick });
  }

  // 2. Upgrade Town Hall when affordable and below curve
  const desiredTH = Math.min(4, Math.floor((state.round + 1) / 2) + 1);
  if (bot.townHallLevel < desiredTH) {
    const cost = BALANCE.townHall.upgradeCosts[bot.townHallLevel + 1];
    if (cost !== undefined && bot.gold >= cost) {
      applyCmd(bot.id, { type: 'upgrade_town_hall' });
    }
  }

  // 3. Buy squads to fill board (preferring same faction synergy)
  const maxField = () => BALANCE.townHall.maxSquads[bot.townHallLevel] ?? 2;
  const fieldCount = () => bot.squads.filter((s) => s.slotIndex !== null).length;

  let attempts = 0;
  while (fieldCount() < maxField() && attempts < 4) {
    attempts++;
    const preferredFaction = getMostCommonFaction(bot);
    let bestShopIdx = -1;
    let bestScore = -1;

    for (let i = 0; i < bot.shop.length; i++) {
      const defId = bot.shop[i];
      if (!defId) continue;
      const def = SQUAD_MAP[defId];
      if (!def || def.cost > bot.gold) continue;
      let score = def.tier * 2;
      if (preferredFaction && def.faction === preferredFaction) score += 4;
      if (score > bestScore) {
        bestScore = score;
        bestShopIdx = i;
      }
    }

    if (bestShopIdx >= 0) {
      applyCmd(bot.id, { type: 'buy_squad', shopIndex: bestShopIdx });
    } else if (bot.gold >= BALANCE.rerollCost + 3) {
      applyCmd(bot.id, { type: 'reroll_shop' });
    } else {
      break;
    }
  }

  // 4. Move bench squads onto field if space exists
  for (const sq of bot.squads) {
    if (sq.slotIndex === null && fieldCount() < maxField()) {
      const freeSlot = findEmptySlot(bot);
      if (freeSlot !== null) {
        applyCmd(bot.id, { type: 'place_squad', squadUid: sq.uid, slotIndex: freeSlot });
      }
    }
  }

  // 5. Choose branch for unbranched deployed squads
  for (const sq of bot.squads) {
    if (sq.slotIndex !== null && sq.branch === null && bot.gold >= BALANCE.branchCost) {
      applyCmd(bot.id, {
        type: 'choose_branch',
        squadUid: sq.uid,
        branch: rng.next() < 0.5 ? 'branchA' : 'branchB',
      });
    }
  }

  // 6. Occasional castle upgrades
  if (state.round >= 3 && bot.fortificationsLevel < 2) {
    const cost = BALANCE.fortifications.upgradeCosts[2];
    if (bot.gold >= cost) applyCmd(bot.id, { type: 'upgrade_fortifications' });
  }
  if (state.round >= 4 && bot.guildLevel < 2) {
    const cost = BALANCE.guild.upgradeCosts[2];
    if (bot.gold >= cost) applyCmd(bot.id, { type: 'upgrade_guild' });
  }

  // 7. Upgrade mastery on strong squads
  for (const sq of bot.squads) {
    if (sq.slotIndex !== null && !sq.mastery && bot.gold >= BALANCE.masteryCost) {
      applyCmd(bot.id, { type: 'upgrade_mastery', squadUid: sq.uid });
    }
  }

  // 8. Equip inventory commander artifacts
  while (bot.artifactInventory.length > 0) {
    const artId = bot.artifactInventory[0];
    const targetSq =
      bot.squads.find((s) => s.slotIndex !== null && !s.artifactId) ??
      bot.squads.find((s) => s.slotIndex !== null);
    if (!targetSq) break;
    const res = applyCmd(bot.id, { type: 'equip_artifact', squadUid: targetSq.uid, artifactId: artId });
    if (!res.ok) break;
  }

  // 9. Vary squad routes on Round 1 or with free repositions
  if (state.round === 1 || bot.freeRepositionsLeft > 0) {
    const routes: RouteId[] = ['center', 'center', 'left', 'right', 'guard'];
    for (const sq of bot.squads) {
      if (sq.slotIndex === null) continue;
      if (bot.freeRepositionsLeft <= 0 && !sq.purchasedThisRound) break;
      const desiredRoute = rng.pick(routes);
      applyCmd(bot.id, { type: 'set_route', squadUid: sq.uid, route: desiredRoute });
    }
  }

  applyCmd(bot.id, { type: 'set_ready', ready: true });
}

export function runBotBattleTick(battle: BattleState, bot: PlayerState): void {
  if (!bot.alive) return;
  const ctrl = battle.controls[bot.id];
  if (!ctrl) return;

  // Cast Battle Horn around 10s toward Obelisk or threatened own castle
  if (!ctrl.hornUsed && battle.elapsedSec >= 9 && battle.elapsedSec <= 25) {
    const ownCastle = battle.castles.find((c) => c.playerId === bot.id);
    if (ownCastle) {
      const threat = battle.units.find(
        (u) => u.alive && u.playerId !== bot.id && Math.hypot(u.x - ownCastle.x, u.z - ownCastle.z) < 16,
      );
      if (threat) {
        castBattleHorn(battle, bot.id, threat.x, threat.z);
      } else {
        castBattleHorn(battle, bot.id, 0, 0);
      }
    }
  }

  // Cast Guild Global Spell on largest cluster between 12s and 30s
  if (ctrl.spellChargesLeft > 0 && battle.elapsedSec >= 12) {
    const isLight = ctrl.spellFaction === 'light';
    const candidates = battle.units.filter((u) =>
      isLight ? u.alive && u.playerId === bot.id : u.alive && u.playerId !== bot.id,
    );
    if (candidates.length >= 3) {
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
      if (bestScore >= 3) {
        castGuildSpell(battle, bot, bestU.x, bestU.z);
      }
    }
  }
}

function getMostCommonFaction(player: PlayerState): string | null {
  const counts: Record<string, number> = {};
  for (const sq of player.squads) {
    const def = SQUAD_MAP[sq.defId];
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
  const used = new Set(player.squads.filter((s) => s.slotIndex !== null).map((s) => s.slotIndex!));
  for (let i = 0; i < 6; i++) {
    if (!used.has(i)) return i;
  }
  return null;
}

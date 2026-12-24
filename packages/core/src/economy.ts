import { ARTIFACT_MAP, BALANCE, SQUAD_MAP } from '@crown/data';
import type { BranchKey, RouteId } from '@crown/data';
import type { CommandResult, PlayerState } from './types.js';

export function getFreeRepositionsMax(player: PlayerState): number {
  let bonus = 0;
  for (const relicId of player.globalRelics) {
    bonus += ARTIFACT_MAP[relicId]?.effects.freeRepositionBonus ?? 0;
  }
  return BALANCE.freeRepositionsPerRound + bonus;
}

export function getRoundGoldBonusFromRelics(player: PlayerState): number {
  let bonus = 0;
  for (const relicId of player.globalRelics) {
    bonus += ARTIFACT_MAP[relicId]?.effects.roundGoldBonus ?? 0;
  }
  return bonus;
}

export function calculateRoundIncome(player: PlayerState, obeliskGold: number): number {
  const thBonus = BALANCE.townHall.goldBonus[player.townHallLevel] ?? 0;
  const loseBonus = Math.min(BALANCE.loseStreakGoldMax, player.loseStreak * BALANCE.loseStreakGoldPerLoss);
  const relicBonus = getRoundGoldBonusFromRelics(player);
  return BALANCE.roundBaseGold + thBonus + loseBonus + obeliskGold + relicBonus;
}

function consumeRepositionCost(player: PlayerState): CommandResult {
  if (player.freeRepositionsLeft > 0) {
    player.freeRepositionsLeft -= 1;
    return { ok: true };
  }
  if (player.gold < BALANCE.extraRepositionCost) {
    return { ok: false, error: `Нужно ${BALANCE.extraRepositionCost} золота для лишней перестановки.` };
  }
  player.gold -= BALANCE.extraRepositionCost;
  return { ok: true };
}

export function placeSquadOnSlot(player: PlayerState, squadUid: string, slotIndex: number): CommandResult {
  if (slotIndex < 0 || slotIndex > 5) {
    return { ok: false, error: 'Неверный слот поля.' };
  }
  const squad = player.squads.find((s) => s.uid === squadUid);
  if (!squad) {
    return { ok: false, error: 'Отряд не найден.' };
  }

  const maxField = BALANCE.townHall.maxSquads[player.townHallLevel] ?? 2;
  const occupant = player.squads.find((s) => s.slotIndex === slotIndex && s.uid !== squadUid);

  // If moving from bench to an empty slot, check field limit
  if (squad.slotIndex === null && !occupant) {
    const fieldCount = player.squads.filter((s) => s.slotIndex !== null).length;
    if (fieldCount >= maxField) {
      return { ok: false, error: `Лимит отрядов: ${maxField}. Улучшите Ратушу!` };
    }
  }

  // Same slot noop
  if (squad.slotIndex === slotIndex) return { ok: true };

  // Reposition budget only charges when moving an already-deployed old squad
  const needsCharge = !squad.purchasedThisRound && squad.slotIndex !== null;
  if (needsCharge) {
    const charge = consumeRepositionCost(player);
    if (!charge.ok) return charge;
  }

  const prevSlot = squad.slotIndex;
  const prevBench = squad.benchIndex;

  if (occupant) {
    occupant.slotIndex = prevSlot;
    occupant.benchIndex = prevBench;
  }
  squad.slotIndex = slotIndex;
  squad.benchIndex = null;
  return { ok: true };
}

export function moveSquadToBench(player: PlayerState, squadUid: string): CommandResult {
  const squad = player.squads.find((s) => s.uid === squadUid);
  if (!squad) return { ok: false, error: 'Отряд не найден.' };
  if (squad.benchIndex !== null) return { ok: true };

  const used = new Set(player.squads.filter((s) => s.benchIndex !== null).map((s) => s.benchIndex!));
  let freeBench: number | null = null;
  for (let i = 0; i < BALANCE.benchSlots; i++) {
    if (!used.has(i)) {
      freeBench = i;
      break;
    }
  }
  if (freeBench === null) {
    return { ok: false, error: 'В резерве нет свободных мест.' };
  }

  squad.slotIndex = null;
  squad.benchIndex = freeBench;
  return { ok: true };
}

export function setSquadRoute(player: PlayerState, squadUid: string, route: RouteId): CommandResult {
  const squad = player.squads.find((s) => s.uid === squadUid);
  if (!squad) return { ok: false, error: 'Отряд не найден.' };
  if (squad.route === route) return { ok: true };

  if (!squad.purchasedThisRound && squad.slotIndex !== null) {
    const charge = consumeRepositionCost(player);
    if (!charge.ok) return charge;
  }
  squad.route = route;
  return { ok: true };
}

export function chooseSquadBranch(player: PlayerState, squadUid: string, branch: BranchKey): CommandResult {
  const squad = player.squads.find((s) => s.uid === squadUid);
  if (!squad) return { ok: false, error: 'Отряд не найден.' };
  if (squad.branch !== null) return { ok: false, error: 'Специализация уже выбрана.' };
  if (!SQUAD_MAP[squad.defId]) return { ok: false, error: 'Описание отряда не найдено.' };
  if (player.gold < BALANCE.branchCost) {
    return { ok: false, error: `Нужно ${BALANCE.branchCost} золота.` };
  }
  player.gold -= BALANCE.branchCost;
  squad.branch = branch;
  squad.investedGold += BALANCE.branchCost;
  return { ok: true };
}

export function upgradeSquadMastery(player: PlayerState, squadUid: string): CommandResult {
  const squad = player.squads.find((s) => s.uid === squadUid);
  if (!squad) return { ok: false, error: 'Отряд не найден.' };
  if (squad.mastery) return { ok: false, error: 'Мастерство уже изучено.' };
  if (player.gold < BALANCE.masteryCost) {
    return { ok: false, error: `Нужно ${BALANCE.masteryCost} золота.` };
  }
  player.gold -= BALANCE.masteryCost;
  squad.mastery = true;
  squad.investedGold += BALANCE.masteryCost;
  return { ok: true };
}

export function upgradeTownHall(player: PlayerState): CommandResult {
  if (player.townHallLevel >= BALANCE.townHall.maxLevel) {
    return { ok: false, error: 'Ратуша уже максимального уровня.' };
  }
  const next = player.townHallLevel + 1;
  const cost = BALANCE.townHall.upgradeCosts[next];
  if (player.gold < cost) return { ok: false, error: `Нужно ${cost} золота.` };
  player.gold -= cost;
  player.townHallLevel = next;
  return { ok: true };
}

export function upgradeFortifications(player: PlayerState): CommandResult {
  if (player.fortificationsLevel >= BALANCE.fortifications.maxLevel) {
    return { ok: false, error: 'Укрепления уже максимального уровня.' };
  }
  const next = player.fortificationsLevel + 1;
  const cost = BALANCE.fortifications.upgradeCosts[next];
  if (player.gold < cost) return { ok: false, error: `Нужно ${cost} золота.` };
  player.gold -= cost;
  player.fortificationsLevel = next;
  return { ok: true };
}

export function upgradeGuild(player: PlayerState): CommandResult {
  if (player.guildLevel >= BALANCE.guild.maxLevel) {
    return { ok: false, error: 'Гильдия уже максимального уровня.' };
  }
  const next = player.guildLevel + 1;
  const cost = BALANCE.guild.upgradeCosts[next];
  if (player.gold < cost) return { ok: false, error: `Нужно ${cost} золота.` };
  player.gold -= cost;
  player.guildLevel = next;
  return { ok: true };
}

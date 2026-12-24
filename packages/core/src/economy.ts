import { ARTIFACT_MAP, BALANCE, HERO_MAP } from '@crown/data';
import type { BranchKey, RouteId } from '@crown/data';
import type { CommandResult, PlayerState } from './types.js';

export function getFreeRepositionsMax(player: PlayerState): number {
  let bonus = 0;
  for (const docId of player.doctrines) {
    bonus += ARTIFACT_MAP[docId]?.effects.freeRepositionBonus ?? 0;
  }
  return BALANCE.freeRepositionsPerRound + bonus;
}

export function getFreeRerollsMax(player: PlayerState): number {
  let bonus = 0;
  for (const docId of player.doctrines) {
    bonus += ARTIFACT_MAP[docId]?.effects.freeRerollsPerRound ?? 0;
  }
  return bonus;
}

export function getRoundGoldBonusFromDoctrines(player: PlayerState): number {
  let bonus = 0;
  for (const docId of player.doctrines) {
    bonus += ARTIFACT_MAP[docId]?.effects.roundGoldBonus ?? 0;
  }
  return bonus;
}

export function calculateRoundIncome(player: PlayerState, obeliskGold: number): number {
  const thBonus = BALANCE.townHall.goldBonus[player.townHallLevel] ?? 0;
  const loseBonus = Math.min(BALANCE.loseStreakGoldMax, player.loseStreak * BALANCE.loseStreakGoldPerLoss);
  const docBonus = getRoundGoldBonusFromDoctrines(player);
  return BALANCE.roundBaseGold + thBonus + loseBonus + obeliskGold + docBonus;
}

function consumeRepositionCost(player: PlayerState): CommandResult {
  if (player.freeRepositionsLeft > 0) {
    player.freeRepositionsLeft -= 1;
    return { ok: true };
  }
  if (player.gold < BALANCE.extraRepositionCost) {
    return { ok: false, error: `Нужно ${BALANCE.extraRepositionCost}g для лишней перестановки.` };
  }
  player.gold -= BALANCE.extraRepositionCost;
  return { ok: true };
}

export function placeHeroOnSlot(player: PlayerState, heroUid: string, slotIndex: number): CommandResult {
  if (slotIndex < 0 || slotIndex >= BALANCE.fieldSlotsCount) {
    return { ok: false, error: 'Неверный слот поля.' };
  }
  const hero = player.heroes.find((h) => h.uid === heroUid);
  if (!hero) return { ok: false, error: 'Герой не найден.' };

  const maxField = BALANCE.townHall.maxUnits[player.townHallLevel] ?? 3;
  const occupant = player.heroes.find((h) => h.slotIndex === slotIndex && h.uid !== heroUid);

  if (hero.slotIndex === null && !occupant) {
    const fieldCount = player.heroes.filter((h) => h.slotIndex !== null).length;
    if (fieldCount >= maxField) {
      return { ok: false, error: `Лимит героев: ${maxField}. Улучшите Ратушу!` };
    }
  }

  if (hero.slotIndex === slotIndex) return { ok: true };

  const needsCharge = !hero.purchasedThisRound && hero.slotIndex !== null;
  if (needsCharge) {
    const charge = consumeRepositionCost(player);
    if (!charge.ok) return charge;
  }

  const prevSlot = hero.slotIndex;
  const prevBench = hero.benchIndex;

  if (occupant) {
    occupant.slotIndex = prevSlot;
    occupant.benchIndex = prevBench;
  }
  hero.slotIndex = slotIndex;
  hero.benchIndex = null;
  return { ok: true };
}

export function moveHeroToBench(player: PlayerState, heroUid: string): CommandResult {
  const hero = player.heroes.find((h) => h.uid === heroUid);
  if (!hero) return { ok: false, error: 'Герой не найден.' };
  if (hero.benchIndex !== null) return { ok: true };

  const used = new Set(player.heroes.filter((h) => h.benchIndex !== null).map((h) => h.benchIndex!));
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

  hero.slotIndex = null;
  hero.benchIndex = freeBench;
  return { ok: true };
}

export function setHeroRoute(player: PlayerState, heroUid: string, route: RouteId): CommandResult {
  const hero = player.heroes.find((h) => h.uid === heroUid);
  if (!hero) return { ok: false, error: 'Герой не найден.' };
  if (hero.route === route) return { ok: true };

  if (!hero.purchasedThisRound && hero.slotIndex !== null) {
    const charge = consumeRepositionCost(player);
    if (!charge.ok) return charge;
  }
  hero.route = route;
  return { ok: true };
}

/**
 * Free dual-stage evolution unlocked by merging:
 * - star=2: tier2Branch (A or B)
 * - star=3: tier3Branch (A or B)
 */
export function chooseHeroEvolution(
  player: PlayerState,
  heroUid: string,
  star: 2 | 3,
  branch: BranchKey,
): CommandResult {
  const hero = player.heroes.find((h) => h.uid === heroUid);
  if (!hero) return { ok: false, error: 'Герой не найден.' };
  if (!HERO_MAP[hero.defId]) return { ok: false, error: 'Описание героя не найдено.' };
  if (hero.star < star) {
    return { ok: false, error: `Сначала объедините героя до ${star}★.` };
  }
  if (star === 2) {
    if (hero.tier2Branch !== null) return { ok: false, error: 'Специализация 2★ уже выбрана.' };
    hero.tier2Branch = branch;
  } else {
    if (hero.tier3Branch !== null) return { ok: false, error: 'Эволюция 3★ уже выбрана.' };
    hero.tier3Branch = branch;
  }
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

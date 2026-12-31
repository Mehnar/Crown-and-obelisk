import { ARTIFACT_MAP, BALANCE, CITADEL_MAP, HERO_MAP } from '@crown/data';
import type { BranchKey, CitadelFactionId, RouteId, WaypointTarget } from '@crown/data';
import { getNeighborIndices, slotIndexToSquadId } from './map.js';
import type { CommandResult, MatchState, PlayerState, SquadId } from './types.js';

export function getFreeRepositionsMax(_player: PlayerState): number {
  return BALANCE.freeRepositionsPerRound;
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

export function calculateRoundIncome(
  player: PlayerState,
  obeliskGold: number,
  goldMineGold = 0,
): number {
  const thBonus = BALANCE.townHall.goldBonus[player.townHallLevel] ?? 0;
  const loseBonus = Math.min(BALANCE.loseStreakGoldMax, player.loseStreak * BALANCE.loseStreakGoldPerLoss);
  const docBonus = getRoundGoldBonusFromDoctrines(player);
  return BALANCE.roundBaseGold + thBonus + loseBonus + obeliskGold + goldMineGold + docBonus;
}

export function routeToWaypoints(
  route: RouteId,
  playerIndex: number,
  playerCount: number,
): WaypointTarget[] {
  if (route === 'guard') return [{ kind: 'guard' }];
  if (route === 'left' || route === 'right') {
    const { left, right } = getNeighborIndices(playerIndex, playerCount);
    return [{ kind: 'castle', playerIndex: route === 'left' ? left : right }];
  }
  return [{ kind: 'obelisk' }];
}

export function waypointsToRoute(
  waypoints: WaypointTarget[],
  playerIndex: number,
  playerCount: number,
): RouteId {
  const first = waypoints[0];
  if (!first || first.kind === 'obelisk' || first.kind === 'map_object' || first.kind === 'position') return 'center';
  if (first.kind === 'guard') return 'guard';
  const { left, right } = getNeighborIndices(playerIndex, playerCount);
  if (first.playerIndex === left) return 'left';
  if (first.playerIndex === right) return 'right';
  return 'center';
}

export function createDefaultSquadOrders(): Record<SquadId, WaypointTarget> {
  return {
    1: { kind: 'obelisk' },
    2: { kind: 'obelisk' },
    3: { kind: 'obelisk' },
  };
}

export function placeHeroOnSlot(player: PlayerState, heroUid: string, slotIndex: number): CommandResult {
  if (slotIndex < 0 || slotIndex >= BALANCE.fieldSlotsCount) {
    return { ok: false, error: 'Неверный слот поля.' };
  }
  const hero = player.heroes.find((h) => h.uid === heroUid);
  if (!hero) return { ok: false, error: 'Герой не найден.' };

  const maxField = BALANCE.townHall.maxUnits[player.townHallLevel] ?? 4;
  const occupant = player.heroes.find((h) => h.slotIndex === slotIndex && h.uid !== heroUid);

  if (hero.slotIndex === null && !occupant) {
    const fieldCount = player.heroes.filter((h) => h.slotIndex !== null).length;
    if (fieldCount >= maxField) {
      return { ok: false, error: `Лимит героев: ${maxField}. Улучшите Ратушу!` };
    }
  }

  if (hero.slotIndex === slotIndex) return { ok: true };

  // Repositioning across slots and squad zones is always free!
  const prevSlot = hero.slotIndex;
  const prevBench = hero.benchIndex;
  const orders = player.squadOrders ?? createDefaultSquadOrders();

  if (occupant) {
    occupant.slotIndex = prevSlot;
    occupant.benchIndex = prevBench;
    if (occupant.slotIndex === null) {
      occupant.squadId = null;
    } else {
      const occSq = slotIndexToSquadId(occupant.slotIndex);
      occupant.squadId = occSq;
      const occOrder = orders[occSq] ?? { kind: 'obelisk' };
      occupant.waypoints = [{ ...occOrder }];
    }
  }

  hero.slotIndex = slotIndex;
  hero.benchIndex = null;
  const newSq = slotIndexToSquadId(slotIndex);
  hero.squadId = newSq;
  const newOrder = orders[newSq] ?? { kind: 'obelisk' };
  hero.waypoints = [{ ...newOrder }];

  if (prevSlot === null) {
    hero.purchasedThisRound = true;
  }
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
  hero.squadId = null;
  return { ok: true };
}

export function setHeroRoute(
  player: PlayerState,
  heroUid: string,
  route: RouteId,
  playerCount = 3,
): CommandResult {
  const hero = player.heroes.find((h) => h.uid === heroUid);
  if (!hero) return { ok: false, error: 'Герой не найден.' };

  const target = routeToWaypoints(route, player.playerIndex, playerCount)[0] ?? { kind: 'obelisk' };
  if (hero.slotIndex !== null) {
    const sqId = slotIndexToSquadId(hero.slotIndex);
    if (!player.squadOrders) player.squadOrders = createDefaultSquadOrders();
    player.squadOrders[sqId] = { ...target };
    for (const h of player.heroes) {
      if (h.slotIndex !== null && slotIndexToSquadId(h.slotIndex) === sqId) {
        h.squadId = sqId;
        h.route = route;
        h.waypoints = [{ ...target }];
      }
    }
  } else {
    hero.route = route;
    hero.waypoints = [{ ...target }];
  }
  return { ok: true };
}

function isValidSquadId(value: unknown): value is SquadId {
  return value === 1 || value === 2 || value === 3;
}

function clampArenaPoint(x: number, z: number, maxR: number): { x: number; z: number } {
  const r = Math.hypot(x, z);
  if (r <= maxR) return { x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100 };
  return {
    x: Math.round(((x / r) * maxR) * 100) / 100,
    z: Math.round(((z / r) * maxR) * 100) / 100,
  };
}

function sanitizeOrderTarget(
  state: MatchState,
  player: PlayerState,
  raw: WaypointTarget | undefined,
): WaypointTarget | null {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.kind === 'obelisk') return { kind: 'obelisk' };
  if (raw.kind === 'guard') return { kind: 'guard' };
  if (raw.kind === 'map_object' && typeof raw.objectId === 'string') {
    if (state.map.mapObjects.some((o) => o.id === raw.objectId)) {
      return { kind: 'map_object', objectId: raw.objectId };
    }
    return null;
  }
  if (raw.kind === 'castle' && typeof raw.playerIndex === 'number') {
    const target = state.players.find((p) => p.playerIndex === raw.playerIndex && p.alive);
    if (target && target.playerIndex !== player.playerIndex) {
      return { kind: 'castle', playerIndex: target.playerIndex };
    }
    return null;
  }
  if (raw.kind === 'position' && Number.isFinite(raw.x) && Number.isFinite(raw.z)) {
    const p = clampArenaPoint(raw.x, raw.z, BALANCE.arenaRadius - 3);
    return { kind: 'position', x: p.x, z: p.z };
  }
  return null;
}

export function setSquadOrder(
  state: MatchState,
  player: PlayerState,
  squadId: SquadId,
  rawTarget: WaypointTarget,
): CommandResult {
  if (!isValidSquadId(squadId)) {
    return { ok: false, error: 'Неверный номер отряда.' };
  }
  const target = sanitizeOrderTarget(state, player, rawTarget) ?? { kind: 'obelisk' };
  if (!player.squadOrders) player.squadOrders = createDefaultSquadOrders();
  player.squadOrders[squadId] = { ...target };

  const route = waypointsToRoute([target], player.playerIndex, state.map.playerCount);
  for (const h of player.heroes) {
    if (h.slotIndex !== null && slotIndexToSquadId(h.slotIndex) === squadId) {
      h.squadId = squadId;
      h.waypoints = [{ ...target }];
      h.route = route;
    }
  }
  return { ok: true };
}

export function setHeroesWaypoints(
  state: MatchState,
  player: PlayerState,
  heroUids: string[],
  rawWaypoints: WaypointTarget[],
  _detachFromSquad = false,
  _autoFormSquad = false,
): CommandResult {
  if (!Array.isArray(heroUids) || heroUids.length === 0) {
    return { ok: false, error: 'Не выбраны герои.' };
  }
  const firstValid = sanitizeOrderTarget(state, player, rawWaypoints[0]) ?? { kind: 'obelisk' };
  const route = waypointsToRoute([firstValid], player.playerIndex, state.map.playerCount);
  const touchedSquads = new Set<SquadId>();
  let updated = 0;
  for (const h of player.heroes) {
    if (!heroUids.includes(h.uid)) continue;
    if (h.slotIndex !== null) {
      touchedSquads.add(slotIndexToSquadId(h.slotIndex));
    } else {
      h.waypoints = [{ ...firstValid }];
      h.route = route;
    }
    updated++;
  }
  if (updated === 0) return { ok: false, error: 'Герои не найдены.' };
  for (const sqId of touchedSquads) {
    setSquadOrder(state, player, sqId, firstValid);
  }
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

export function getCitadelStartingHp(citadelFaction: CitadelFactionId): number {
  return BALANCE.startingHp + (CITADEL_MAP[citadelFaction]?.startingHpBonus ?? 0);
}

export function getFortificationsUpgradeCost(
  player: Pick<PlayerState, 'fortificationsLevel' | 'citadelFaction'>,
): number | undefined {
  const base = BALANCE.fortifications.upgradeCosts[player.fortificationsLevel + 1];
  if (base === undefined) return undefined;
  return Math.max(1, base - (CITADEL_MAP[player.citadelFaction]?.fortificationsDiscount ?? 0));
}

export function getGuildUpgradeCost(
  player: Pick<PlayerState, 'guildLevel' | 'citadelFaction'>,
): number | undefined {
  const base = BALANCE.guild.upgradeCosts[player.guildLevel + 1];
  if (base === undefined) return undefined;
  return Math.max(1, base - (CITADEL_MAP[player.citadelFaction]?.guildDiscount ?? 0));
}

export function upgradeFortifications(player: PlayerState): CommandResult {
  if (player.fortificationsLevel >= BALANCE.fortifications.maxLevel) {
    return { ok: false, error: 'Укрепления уже максимального уровня.' };
  }
  const cost = getFortificationsUpgradeCost(player);
  if (cost === undefined) return { ok: false, error: 'Укрепления уже максимального уровня.' };
  if (player.gold < cost) return { ok: false, error: `Нужно ${cost} золота.` };
  player.gold -= cost;
  player.fortificationsLevel += 1;
  return { ok: true };
}

export function upgradeGuild(player: PlayerState): CommandResult {
  if (player.guildLevel >= BALANCE.guild.maxLevel) {
    return { ok: false, error: 'Гильдия уже максимального уровня.' };
  }
  const cost = getGuildUpgradeCost(player);
  if (cost === undefined) return { ok: false, error: 'Гильдия уже максимального уровня.' };
  if (player.gold < cost) return { ok: false, error: `Нужно ${cost} золота.` };
  player.gold -= cost;
  player.guildLevel += 1;
  return { ok: true };
}

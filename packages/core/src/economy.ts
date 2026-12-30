import { ARTIFACT_MAP, BALANCE, CITADEL_MAP, HERO_MAP } from '@crown/data';
import type { BranchKey, CitadelFactionId, RouteId, WaypointTarget } from '@crown/data';
import { getNeighborIndices } from './map.js';
import type { CommandResult, HeroInstance, MatchState, PlayerState, SquadId } from './types.js';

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
  if (!first || first.kind === 'obelisk' || first.kind === 'map_object') return 'center';
  if (first.kind === 'guard') return 'guard';
  const { left, right } = getNeighborIndices(playerIndex, playerCount);
  if (first.playerIndex === left) return 'left';
  if (first.playerIndex === right) return 'right';
  return 'center';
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

  // Update 0.01: repositioning is always free!
  const prevSlot = hero.slotIndex;
  const prevBench = hero.benchIndex;

  if (occupant) {
    occupant.slotIndex = prevSlot;
    occupant.benchIndex = prevBench;
    if (occupant.slotIndex === null) {
      occupant.squadId = null;
    }
  }
  hero.slotIndex = slotIndex;
  hero.benchIndex = null;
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

  // Update 0.01: setting route / waypoints is always free!
  hero.route = route;
  hero.waypoints = routeToWaypoints(route, player.playerIndex, playerCount);
  hero.squadId = null;
  return { ok: true };
}

function sameWaypoint(a: WaypointTarget, b: WaypointTarget): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'map_object' && b.kind === 'map_object') return a.objectId === b.objectId;
  if (a.kind === 'castle' && b.kind === 'castle') return a.playerIndex === b.playerIndex;
  return true;
}

function isValidSquadId(value: unknown): value is SquadId {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

export function pickAutoSquadId(
  player: Pick<PlayerState, 'heroes'>,
  heroUids: string[],
): { squadId: SquadId | null; reusedExact: boolean } {
  const uidSet = new Set(heroUids);
  const fieldHeroes = player.heroes.filter((h) => h.slotIndex !== null && uidSet.has(h.uid));
  if (fieldHeroes.length < 2) {
    return { squadId: null, reusedExact: false };
  }

  const fieldUidSet = new Set(fieldHeroes.map((h) => h.uid));
  const firstSq = fieldHeroes[0].squadId ?? null;
  if (firstSq !== null && fieldHeroes.every((h) => h.squadId === firstSq)) {
    const hasOutsider = player.heroes.some(
      (h) => h.slotIndex !== null && h.squadId === firstSq && !fieldUidSet.has(h.uid),
    );
    if (!hasOutsider) {
      return { squadId: firstSq, reusedExact: true };
    }
  }

  const ids: SquadId[] = [1, 2, 3, 4];
  for (const id of ids) {
    const members = player.heroes.filter((h) => h.slotIndex !== null && h.squadId === id);
    if (members.length === 0) {
      return { squadId: id, reusedExact: false };
    }
  }
  for (const id of ids) {
    const members = player.heroes.filter((h) => h.slotIndex !== null && h.squadId === id);
    if (members.length > 0 && members.every((m) => fieldUidSet.has(m.uid))) {
      return { squadId: id, reusedExact: false };
    }
  }

  return { squadId: null, reusedExact: false };
}

export function setHeroesWaypoints(
  state: MatchState,
  player: PlayerState,
  heroUids: string[],
  rawWaypoints: WaypointTarget[],
  detachFromSquad = false,
  autoFormSquad = false,
): CommandResult {
  if (!Array.isArray(heroUids) || heroUids.length === 0) {
    return { ok: false, error: 'Не выбраны герои.' };
  }

  const sanitized: WaypointTarget[] = [];
  for (const wp of rawWaypoints.slice(0, BALANCE.maxWaypoints)) {
    if (!wp || typeof wp !== 'object') continue;
    let valid: WaypointTarget | null = null;
    if (wp.kind === 'obelisk') {
      valid = { kind: 'obelisk' };
    } else if (wp.kind === 'guard') {
      valid = { kind: 'guard' };
    } else if (wp.kind === 'map_object' && typeof wp.objectId === 'string') {
      if (state.map.mapObjects.some((o) => o.id === wp.objectId)) {
        valid = { kind: 'map_object', objectId: wp.objectId };
      }
    } else if (wp.kind === 'castle' && typeof wp.playerIndex === 'number') {
      const target = state.players.find((p) => p.playerIndex === wp.playerIndex && p.alive);
      if (target && target.playerIndex !== player.playerIndex) {
        valid = { kind: 'castle', playerIndex: target.playerIndex };
      }
    }
    if (!valid) continue;
    if (sanitized.length > 0 && sameWaypoint(sanitized[sanitized.length - 1], valid)) continue;
    sanitized.push(valid);
  }

  const finalWaypoints: WaypointTarget[] =
    sanitized.length > 0 ? sanitized.slice(0, BALANCE.maxWaypoints) : [{ kind: 'obelisk' }];
  const route = waypointsToRoute(finalWaypoints, player.playerIndex, state.map.playerCount);

  let updated = 0;
  const uidSet = new Set(heroUids);
  const autoFieldUids = autoFormSquad
    ? player.heroes.filter((h) => h.slotIndex !== null && uidSet.has(h.uid)).map((h) => h.uid)
    : [];
  const autoSquadId =
    autoFormSquad && autoFieldUids.length >= 2
      ? pickAutoSquadId(player, autoFieldUids).squadId
      : null;
  const autoFieldSet = new Set(autoFieldUids);

  for (const h of player.heroes) {
    if (!uidSet.has(h.uid)) continue;
    h.waypoints = finalWaypoints.map((w) => ({ ...w }));
    h.route = route;
    if (autoSquadId !== null && autoFieldSet.has(h.uid)) {
      h.squadId = autoSquadId;
    } else if (detachFromSquad) {
      h.squadId = null;
    }
    updated++;
  }

  if (updated === 0) return { ok: false, error: 'Герои не найдены.' };
  return { ok: true };
}

export function assignHeroesToSquad(
  state: MatchState,
  player: PlayerState,
  squadId: SquadId,
  heroUids: string[],
  mode: 'set' | 'add' | 'remove',
): CommandResult {
  if (!isValidSquadId(squadId)) {
    return { ok: false, error: 'Неверный номер отряда.' };
  }
  if (!Array.isArray(heroUids) || heroUids.length === 0) {
    return { ok: false, error: 'Не выбраны герои.' };
  }

  const matched: HeroInstance[] = [];
  const seen = new Set<string>();
  for (const uid of heroUids) {
    if (seen.has(uid)) continue;
    const hero = player.heroes.find((h) => h.uid === uid);
    if (hero) {
      seen.add(uid);
      matched.push(hero);
    }
  }
  if (matched.length === 0) {
    return { ok: false, error: 'Герои не найдены.' };
  }

  if (mode === 'remove') {
    for (const h of matched) {
      if (h.squadId === squadId) {
        h.squadId = null;
      }
    }
    return { ok: true };
  }

  const selectedField = matched.filter((h) => h.slotIndex !== null);
  if (selectedField.length === 0) {
    return { ok: false, error: 'Выберите героев на поле.' };
  }

  const existingMembers = player.heroes.filter((h) => h.slotIndex !== null && h.squadId === squadId);

  if (mode === 'set') {
    const selectedSet = new Set(selectedField.map((h) => h.uid));
    for (const h of player.heroes) {
      if (h.squadId === squadId && !selectedSet.has(h.uid)) {
        h.squadId = null;
      }
    }
  }

  const sourceHero = mode === 'add' && existingMembers.length > 0 ? existingMembers[0] : selectedField[0];
  const canonicalWaypoints: WaypointTarget[] =
    sourceHero.waypoints && sourceHero.waypoints.length > 0
      ? sourceHero.waypoints.slice(0, BALANCE.maxWaypoints).map((w) => ({ ...w }))
      : [{ kind: 'obelisk' }];
  const canonicalRoute = waypointsToRoute(canonicalWaypoints, player.playerIndex, state.map.playerCount);

  for (const h of selectedField) {
    h.squadId = squadId;
    h.waypoints = canonicalWaypoints.map((w) => ({ ...w }));
    h.route = canonicalRoute;
  }

  return { ok: true };
}

export function clearPlayerSquad(player: PlayerState, squadId: SquadId): CommandResult {
  if (!isValidSquadId(squadId)) {
    return { ok: false, error: 'Неверный номер отряда.' };
  }
  for (const h of player.heroes) {
    if (h.squadId === squadId) {
      h.squadId = null;
    }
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

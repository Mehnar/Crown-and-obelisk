import { BALANCE, CITADEL_MAP, HERO_MAP, SPELL_BY_FACTION, SYNERGIES } from '@crown/data';
import type { BranchKey, BranchModifiers, CitadelFactionId, ClassId, FactionId, HeroDef, WaypointTarget } from '@crown/data';
import { castGuildSpell, endBattleEarly, issueSquadOrder } from './combat.js';
import { getFortificationsUpgradeCost, getGuildUpgradeCost } from './economy.js';
import type { SeededRng } from './rng.js';
import { computePlayerSynergies, getHeroEffectiveFactions } from './synergies.js';
import type { BattleState, HeroInstance, MatchState, PlanningCommand, PlayerState, SquadId, UnitEntity } from './types.js';

type ApplyCmd = (playerId: string, cmd: PlanningCommand) => { ok: boolean };

interface EnemyIntel {
  hasHealing: boolean;
  hasSummoners: boolean;
  hasBacklineCarries: boolean;
  threatensMyCastle: boolean;
}

const HEALER_HERO_IDS = new Set(['light_cleric', 'light_archangel', 'light_angel']);
const LIFESTEAL_HERO_IDS = new Set(['undead_vampire', 'undead_crossbow']);
const HIGH_VALUE_OBJECTS = new Set(['magic_carpet', 'gold_mine', 'barracks', 'obelisk_shard']);

export function runBotPlanning(
  state: MatchState,
  bot: PlayerState,
  applyCmd: ApplyCmd,
  rng: SeededRng,
): void {
  if (!bot.alive || bot.ready) return;

  const intel = analyzeEnemies(state, bot);

  // 1. Contextual Doctrine or Item draft
  if (bot.pendingDraft && bot.pendingDraft.options.length > 0) {
    const pick = pickBestDraft(state, bot, intel, bot.pendingDraft.kind, bot.pendingDraft.options, rng);
    applyCmd(bot.id, { type: 'pick_draft_artifact', artifactId: pick });
  }

  // 2. Pick any unlocked 2★ / 3★ evolutions
  pickPendingEvolutions(bot, intel, applyCmd, rng);

  // 3. Buy instant merges BEFORE spending gold on Town Hall
  buyInstantMerges(state, bot, applyCmd);

  // 4. Smart Town Hall upgrade curve
  maybeUpgradeTownHall(state, bot, applyCmd);

  // 5. Synergy-driven shopping, bench cleanup, and reroll loop
  runSmartShoppingLoop(state, bot, applyCmd);

  // 6. Optimize which heroes are on field vs bench (respects elite_guard cap!)
  optimizeBoardLineup(bot, applyCmd);

  // 7. Pick evolutions unlocked by merges during shopping
  pickPendingEvolutions(bot, intel, applyCmd, rng);

  // 8. Smart Fortifications & Mage Guild upgrades
  maybeUpgradeCastleBuildings(state, bot, applyCmd);

  // 9. Optimal item assignment across strongest deployed heroes
  equipItemsSmartly(bot, applyCmd);

  // 10. Tactical 5x3 formation (tanks front, assassins/hybrids mid, ranged/mages back)
  arrangeSmartFormation(bot, applyCmd);

  // 11. Strategic waypoints with object valuation & enemy flank scouting
  assignSmartWaypoints(state, bot, intel, applyCmd);

  applyCmd(bot.id, { type: 'set_ready', ready: true });
}

function effectiveMaxField(bot: PlayerState): number {
  const thCap = BALANCE.townHall.maxUnits[bot.townHallLevel] ?? 4;
  if (bot.doctrines.includes('elite_guard')) return Math.min(6, thCap);
  return thCap;
}

function getDeployedHeroes(bot: PlayerState): HeroInstance[] {
  return bot.heroes.filter((h) => h.slotIndex !== null);
}

function getBenchHeroes(bot: PlayerState): HeroInstance[] {
  return bot.heroes.filter((h) => h.slotIndex === null);
}

function analyzeEnemies(state: MatchState, bot: PlayerState): EnemyIntel {
  let hasHealing = false;
  let hasSummoners = false;
  let hasBacklineCarries = false;
  let threatensMyCastle = false;

  for (const p of state.players) {
    if (!p.alive || p.id === bot.id) continue;
    const syn = computePlayerSynergies(p);
    if (syn.factionCounts.light >= 3 || syn.factionCounts.undead >= 3) {
      hasHealing = true;
    }
    if (syn.classCounts.summoner >= 1) hasSummoners = true;
    if (syn.classCounts.ranged >= 2 || syn.classCounts.mage >= 2) hasBacklineCarries = true;

    for (const gh of p.lastRoundDeployment) {
      const def = HERO_MAP[gh.defId];
      if (def) {
        if (HEALER_HERO_IDS.has(def.id) || LIFESTEAL_HERO_IDS.has(def.id)) hasHealing = true;
        if (def.classes.includes('summoner')) hasSummoners = true;
        if (def.classes.includes('ranged') || def.classes.includes('mage')) hasBacklineCarries = true;
      }
      if (gh.waypoints.some((w) => w.kind === 'castle' && w.playerIndex === bot.playerIndex)) {
        threatensMyCastle = true;
      }
    }
  }

  return { hasHealing, hasSummoners, hasBacklineCarries, threatensMyCastle };
}

function pickBestDraft(
  state: MatchState,
  bot: PlayerState,
  intel: EnemyIntel,
  kind: 'doctrine' | 'item',
  options: string[],
  rng: SeededRng,
): string {
  const deployed = getDeployedHeroes(bot);
  const syn = computePlayerSynergies(bot);

  const uniqueFactions: Record<FactionId, number> = { light: 0, dark: 0, undead: 0 };
  const seenDef = new Set<string>();
  let summonerCount = 0;
  let tankCount = 0;
  let siegeCount = 0;
  let carryCount = 0;
  let hasHighStarTank = false;

  for (const h of bot.heroes) {
    const def = HERO_MAP[h.defId];
    if (!def) continue;
    if (!seenDef.has(h.defId)) {
      seenDef.add(h.defId);
      for (const f of getHeroEffectiveFactions(def.faction, bot.doctrines)) {
        uniqueFactions[f] += 1;
      }
    }
    if (def.classes.includes('summoner')) summonerCount++;
    if (def.classes.includes('tank')) {
      tankCount++;
      if (h.star >= 2) hasHighStarTank = true;
    }
    if (def.classes.includes('siege')) siegeCount++;
    if (def.classes.includes('ranged') || def.classes.includes('assassin')) carryCount++;
  }

  let bestId = options[0];
  let bestScore = -Infinity;

  for (const id of options) {
    let score = (rng.next() - 0.5) * 0.4;
    if (kind === 'doctrine') {
      switch (id) {
        case 'royal_treasury':
          score += state.round <= 2 ? 18 : state.round <= 5 ? 11 : 5;
          break;
        case 'free_reroll_doctrine':
          score += state.round <= 2 ? 13 : state.round <= 5 ? 10 : 6;
          break;
        case 'obelisk_seal':
          score += 12;
          break;
        case 'blood_contract':
          if (bot.hp >= 35) {
            score += state.round <= 4 ? 15 : 10;
          } else if (bot.hp < 25) {
            score -= 10;
          } else {
            score += 4;
          }
          break;
        case 'elite_guard':
          if (deployed.length <= 6 && bot.townHallLevel <= 3) {
            score += 13;
          } else if (deployed.length > 6 || bot.townHallLevel >= 5) {
            score -= 12;
          } else {
            score += 5;
          }
          break;
        case 'summoning_stone':
          if (state.round >= 4 && summonerCount === 0) {
            score += 1;
          } else {
            score += 6 + summonerCount * 7;
            if (state.round <= 2 && (uniqueFactions.dark > 0 || uniqueFactions.undead > 0)) {
              score += 3;
            }
          }
          break;
        case 'fall_from_grace':
          score += 3 + uniqueFactions.light * 4 + uniqueFactions.undead * 3;
          if ((uniqueFactions.light > 0 && uniqueFactions.undead > 0) || uniqueFactions.light >= 2) {
            score += 5;
          }
          break;
        case 'chaos_pact':
          score += 3 + uniqueFactions.undead * 4 + uniqueFactions.dark * 3;
          if ((uniqueFactions.undead > 0 && uniqueFactions.dark > 0) || uniqueFactions.undead >= 2) {
            score += 5;
          }
          break;
        case 'blood_tribute':
          score += 7 + tankCount * 2.5;
          break;
        default:
          score += 5;
      }
    } else {
      switch (id) {
        case 'banner_of_fortitude':
          score += 12 + Math.min(4, deployed.length * 0.5);
          break;
        case 'war_drums':
          score += 11 + (carryCount >= 2 ? 3 : 0);
          break;
        case 'vampire_chalice':
          score += 10 + (carryCount >= 2 && syn.allLifesteal < 0.2 ? 3 : 0);
          break;
        case 'plague_censer':
          score += 8 + (intel.hasHealing ? 6 : 0);
          break;
        case 'mirror_shield':
          score += 9 + (hasHighStarTank ? 5 : tankCount > 0 ? 2 : 0);
          break;
        case 'siege_ram':
          score += 7 + (siegeCount > 0 || carryCount > 0 ? 6 : 0);
          break;
        default:
          score += 5;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestId = id;
    }
  }

  return bestId;
}

function pickPendingEvolutions(bot: PlayerState, intel: EnemyIntel, applyCmd: ApplyCmd, rng: SeededRng): void {
  for (const h of bot.heroes) {
    if (h.star >= 2 && h.tier2Branch === null) {
      const branch = chooseSmartEvolution(bot, intel, h, 2, rng);
      applyCmd(bot.id, { type: 'choose_evolution', heroUid: h.uid, star: 2, branch });
    }
    if (h.star >= 3 && h.tier3Branch === null) {
      const branch = chooseSmartEvolution(bot, intel, h, 3, rng);
      applyCmd(bot.id, { type: 'choose_evolution', heroUid: h.uid, star: 3, branch });
    }
  }
}

function chooseSmartEvolution(
  bot: PlayerState,
  intel: EnemyIntel,
  hero: HeroInstance,
  star: 2 | 3,
  rng: SeededRng,
): BranchKey {
  const def = HERO_MAP[hero.defId];
  if (!def) return rng.next() < 0.5 ? 'branchA' : 'branchB';

  const modA = star === 2 ? def.tier2A.modifiers : def.tier3A.modifiers;
  const modB = star === 2 ? def.tier2B.modifiers : def.tier3B.modifiers;

  const syn = computePlayerSynergies(bot);
  const deployed = getDeployedHeroes(bot);
  const tankCount = deployed.filter((h) => HERO_MAP[h.defId]?.classes.includes('tank')).length;
  const hasWraith = bot.heroes.some((h) => h.defId === 'undead_wraith');
  const hasSummonStone = bot.doctrines.includes('summoning_stone');
  const isTank = def.classes.includes('tank');
  const isCarry = def.classes.includes('ranged') || def.classes.includes('assassin') || def.classes.includes('mage');

  const scoreMod = (mod: BranchModifiers): number => {
    let s = (rng.next() - 0.5) * 0.4;
    const tankBias = isTank ? 1.5 : tankCount < 2 ? 1.2 : 0.7;
    const dpsBias = isCarry ? 1.4 : 0.85;
    const summonBias = hasSummonStone || syn.classCounts.summoner >= 2 || hasWraith ? 1.7 : 1.0;

    if (mod.hpMult) s += (mod.hpMult - 1) * 14 * tankBias;
    if (mod.armorBonus) s += mod.armorBonus * 0.25 * tankBias;
    if (mod.auraArmorAdd) s += mod.auraArmorAdd * 0.32 * tankBias;
    if (mod.auraArmorSet) s += mod.auraArmorSet * 0.32 * tankBias;
    if (mod.reflectBonus) s += mod.reflectBonus * 18 * tankBias;
    if (mod.lifestealBonus) s += mod.lifestealBonus * 18;

    if (mod.damageMult) s += (mod.damageMult - 1) * 16 * dpsBias;
    if (mod.atkSpeedMult) s += (mod.atkSpeedMult - 1) * 15 * dpsBias;
    if (mod.critChanceAdd) s += mod.critChanceAdd * 20 * dpsBias;
    if (mod.critMultAdd) s += mod.critMultAdd * 4 * dpsBias;
    if (mod.doubleStrikeChance) s += mod.doubleStrikeChance * 20 * dpsBias;

    if (mod.cleaveRatio) s += mod.cleaveRatio * (intel.hasSummoners ? 16 : 11);
    if (mod.aoeRadiusMult) s += (mod.aoeRadiusMult - 1) * (intel.hasSummoners ? 18 : 11);
    if (mod.aoeRadiusMin) s += mod.aoeRadiusMin * (intel.hasSummoners ? 3.0 : 2.0);
    if (mod.fireZoneDps) s += mod.fireZoneDps * 0.32;
    if (mod.poisonDpsAdd) s += mod.poisonDpsAdd * 0.28;
    if (mod.stunDuration) s += mod.stunDuration * 7;
    if (mod.prioritizeBackline) s += intel.hasBacklineCarries ? 8 : 3;
    if (mod.rangeBonus) s += mod.rangeBonus * 1.4;
    if (mod.speedMult) s += (mod.speedMult - 1) * 10;

    if (mod.summonCountAdd) s += mod.summonCountAdd * 5 * summonBias;
    if (mod.summonStatMult) s += (mod.summonStatMult - 1) * 10 * summonBias;
    if (mod.summonInterval) s += 5 * summonBias;
    if (mod.summonIntervalMult) s += (1 - mod.summonIntervalMult) * 14 * summonBias;
    if (mod.skeletonSummonBonusSet) s += mod.skeletonSummonBonusSet * 4.5 * summonBias;
    if (mod.skeletonStatHpMultAdd) s += mod.skeletonStatHpMultAdd * 12 * summonBias;
    if (mod.skeletonStatDmgMultAdd) s += mod.skeletonStatDmgMultAdd * 12 * summonBias;

    if (mod.antiHealAdd) s += mod.antiHealAdd * (intel.hasHealing ? 18 : 7);
    if (mod.slowFactorAdd) s += mod.slowFactorAdd * 12;
    if (mod.healMult) s += (mod.healMult - 1) * (deployed.length >= 3 ? 13 : 6);
    if (mod.auraHealPerSecAdd) s += mod.auraHealPerSecAdd * (deployed.length >= 3 ? 0.45 : 0.22);
    if (mod.auraHealPerSecSet) s += mod.auraHealPerSecSet * (deployed.length >= 3 ? 0.42 : 0.22);
    if (mod.auraRadiusAdd) s += mod.auraRadiusAdd * 1.5;
    if (mod.auraRadiusSet) s += (mod.auraRadiusSet - 6.0) * 1.5;
    if (mod.auraDamageMultAdd) s += mod.auraDamageMultAdd * 22;
    if (mod.auraEnemyBurnAdd) s += mod.auraEnemyBurnAdd * 0.35;
    if (mod.auraEnemySlowAdd) s += mod.auraEnemySlowAdd * 14;

    if (mod.siegeBonusAdd) s += mod.siegeBonusAdd * (syn.classCounts.siege >= 2 ? 7 : 4);
    if (mod.siegeBonusSet !== undefined) s += mod.siegeBonusSet * (syn.classCounts.siege >= 2 ? 7 : 4);
    if (mod.deathExplodeRatio) s += mod.deathExplodeRatio * 14;
    if (mod.armorShredSet) s += mod.armorShredSet * 0.55;
    if (mod.factionDamageAuraMultSet && def.faction === 'dark' && syn.factionCounts.dark >= 4) {
      s += mod.factionDamageAuraMultSet * 45;
    }

    return s;
  };

  return scoreMod(modA) >= scoreMod(modB) ? 'branchA' : 'branchB';
}

function getCopyCounts(bot: PlayerState): Map<string, { c1: number; c2: number; onField: boolean }> {
  const map = new Map<string, { c1: number; c2: number; onField: boolean }>();
  for (const h of bot.heroes) {
    let entry = map.get(h.defId);
    if (!entry) {
      entry = { c1: 0, c2: 0, onField: false };
      map.set(h.defId, entry);
    }
    if (h.star === 1) entry.c1 += 1;
    else if (h.star === 2) entry.c2 += 1;
    if (h.slotIndex !== null) entry.onField = true;
  }
  return map;
}

function buyInstantMerges(state: MatchState, bot: PlayerState, applyCmd: ApplyCmd): void {
  let bought = true;
  let guard = 0;
  while (bought && guard < 6) {
    bought = false;
    guard++;
    const copies = getCopyCounts(bot);
    for (let i = 0; i < bot.shop.length; i++) {
      const defId = bot.shop[i];
      if (!defId) continue;
      const def = HERO_MAP[defId];
      if (!def || def.cost > bot.gold) continue;
      const c = copies.get(defId);
      if (c && c.c1 >= 2) {
        const res = applyCmd(bot.id, { type: 'buy_hero', shopIndex: i });
        if (res.ok) {
          bought = true;
          break;
        }
      }
    }
  }
  void state;
}

function maybeUpgradeTownHall(state: MatchState, bot: PlayerState, applyCmd: ApplyCmd): void {
  const hasElite = bot.doctrines.includes('elite_guard');
  let desiredTH: number;
  if (hasElite) {
    desiredTH = state.round <= 5 ? 3 : state.round <= 7 ? 4 : 5;
  } else if (state.round <= 1) {
    desiredTH = 1;
  } else if (state.round === 2) {
    desiredTH = 2;
  } else if (state.round <= 4) {
    desiredTH = 3;
  } else if (state.round <= 6) {
    desiredTH = 4;
  } else if (state.round <= 8) {
    desiredTH = 5;
  } else {
    desiredTH = 6;
  }

  if (bot.townHallLevel >= desiredTH) return;
  const cost = BALANCE.townHall.upgradeCosts[bot.townHallLevel + 1];
  if (cost === undefined || bot.gold < cost) return;

  const deployedCount = getDeployedHeroes(bot).length;
  const cap = effectiveMaxField(bot);
  const canAfford =
    deployedCount >= cap ||
    (state.round >= 2 && bot.gold >= cost + 1) ||
    deployedCount >= Math.min(3, cap);

  if (canAfford) {
    applyCmd(bot.id, { type: 'upgrade_town_hall' });
  }
}

function getSynergyDeltaScore(bot: PlayerState, def: HeroDef): number {
  const deployed = getDeployedHeroes(bot);
  const seen = new Set<string>();
  const fCounts: Record<FactionId, number> = { light: 0, dark: 0, undead: 0 };
  const cCounts: Record<ClassId, number> = {
    tank: 0,
    ranged: 0,
    mage: 0,
    assassin: 0,
    summoner: 0,
    siege: 0,
  };

  for (const h of deployed) {
    if (seen.has(h.defId)) continue;
    seen.add(h.defId);
    const d = HERO_MAP[h.defId];
    if (!d) continue;
    for (const f of getHeroEffectiveFactions(d.faction, bot.doctrines)) fCounts[f] += 1;
    for (const c of d.classes) cCounts[c] += 1;
  }

  if (seen.has(def.id)) return 0;

  const citadel = CITADEL_MAP[bot.citadelFaction ?? bot.cosmeticFaction ?? 'light'];
  const withEmblem = (kind: 'faction' | 'class', id: FactionId | ClassId, raw: number): number => {
    if (raw >= 1 && citadel?.emblemKind === kind && citadel.emblemTarget === id) {
      return raw + 1;
    }
    return raw;
  };

  let score = 0;
  const effFactions = getHeroEffectiveFactions(def.faction, bot.doctrines);
  for (const f of effFactions) {
    const prev = withEmblem('faction', f, fCounts[f]);
    const next = withEmblem('faction', f, fCounts[f] + 1);
    const synDef = SYNERGIES.find((s) => s.kind === 'faction' && s.id === f);
    if (!synDef) continue;
    if (synDef.tiers.some((t) => prev < t.count && next >= t.count)) {
      score += next >= 5 ? 22 : 15;
    } else if (prev >= 1 || next >= 2) {
      score += 4;
    }
  }

  for (const c of def.classes) {
    const prev = withEmblem('class', c, cCounts[c]);
    const next = withEmblem('class', c, cCounts[c] + 1);
    const synDef = SYNERGIES.find((s) => s.kind === 'class' && s.id === c);
    if (!synDef) continue;
    if (synDef.tiers.some((t) => prev < t.count && next >= t.count)) {
      score += tIsTopTier(synDef.tiers.map((t) => t.count), next) ? 16 : 12;
    } else if (prev >= 1 || next >= 2) {
      score += 3;
    }
  }

  return score;
}

function tIsTopTier(counts: number[], val: number): boolean {
  return counts.length > 0 && val >= counts[counts.length - 1];
}

function scoreShopCandidate(state: MatchState, bot: PlayerState, def: HeroDef): number {
  const copies = getCopyCounts(bot).get(def.id) ?? { c1: 0, c2: 0, onField: false };
  const deployed = getDeployedHeroes(bot);
  const cap = effectiveMaxField(bot);
  const needField = deployed.length < cap;
  const benchCount = getBenchHeroes(bot).length;
  const hasCarpet = state.mapObjectStates.some((o) => o.kind === 'magic_carpet' && o.ownerPlayerId === bot.id);

  let score = def.tier * (state.round >= 4 ? 2.2 : 1.5);

  // Merge scoring (strictly tracking 1★ vs 2★ copies)
  if (copies.c1 >= 2 && copies.c2 >= 2) {
    score += 40;
  } else if (copies.c1 >= 2) {
    score += 22 + def.tier * 2;
  } else if (copies.c1 === 1) {
    score += 9 + def.tier * 1.2 + (copies.onField ? 3 : 0);
  } else if (copies.c2 >= 1 && state.round >= 4 && benchCount < BALANCE.benchSlots - 1) {
    score += 4;
  }

  // Synergy delta on unique deployed hero set
  score += getSynergyDeltaScore(bot, def);

  // Role balance
  const tankCount = deployed.filter((h) => HERO_MAP[h.defId]?.classes.includes('tank')).length;
  const dpsCount = deployed.filter((h) => {
    const c = HERO_MAP[h.defId]?.classes ?? [];
    return c.includes('ranged') || c.includes('mage');
  }).length;
  if (def.classes.includes('tank') && (tankCount < 1 || (cap >= 5 && tankCount < 2))) {
    score += 7;
  }
  if (dpsCount === 0 && (def.classes.includes('ranged') || def.classes.includes('mage'))) {
    score += 5;
  }
  if (def.movementType === 'flying' && !hasCarpet) {
    score += 2.5;
  }

  // Special hero synergies
  if (def.id === 'undead_wraith') {
    const hasSkelSummoner = bot.heroes.some((h) =>
      h.defId === 'undead_necro' || h.defId === 'undead_dragon' || h.defId === 'undead_lich',
    );
    if (hasSkelSummoner) score += 7;
  }
  if (def.id === 'dark_devil') {
    const syn = computePlayerSynergies(bot);
    if (syn.factionCounts.dark >= 3) score += 6;
  }
  if (def.id === 'light_cleric' || def.id === 'light_archangel') {
    score += 4;
  }

  if (!needField && copies.c1 === 0 && def.tier === 1 && state.round >= 5) {
    score -= 6;
  }

  return score;
}

function findWeakestBenchToSell(bot: PlayerState, protectDefId?: string): HeroInstance | null {
  const copies = getCopyCounts(bot);
  const candidates = getBenchHeroes(bot)
    .filter((h) => h.star === 1 && h.defId !== protectDefId)
    .map((h) => {
      const def = HERO_MAP[h.defId];
      const c = copies.get(h.defId);
      const isPair = (c?.c1 ?? 0) >= 2;
      const value = (def?.tier ?? 1) * 3 + (isPair ? 10 : 0) + (c?.onField ? 3 : 0);
      return { h, value };
    })
    .sort((a, b) => a.value - b.value);
  return candidates[0]?.h ?? null;
}

function sellObsoleteBench(state: MatchState, bot: PlayerState, applyCmd: ApplyCmd): void {
  if (state.round < 5) return;
  const copies = getCopyCounts(bot);
  let bench = getBenchHeroes(bot);
  let sold = 0;
  while (bench.length >= 4 && sold < 2) {
    const obsolete = bench.find((h) => {
      if (h.star !== 1) return false;
      const def = HERO_MAP[h.defId];
      if (!def || def.tier > 1) return false;
      const c = copies.get(h.defId);
      return (c?.c1 ?? 0) === 1 && !c?.onField && (c?.c2 ?? 0) === 0;
    });
    if (!obsolete) break;
    const res = applyCmd(bot.id, { type: 'sell_hero', heroUid: obsolete.uid });
    if (!res.ok) break;
    sold++;
    bench = getBenchHeroes(bot);
  }
}

function runSmartShoppingLoop(state: MatchState, bot: PlayerState, applyCmd: ApplyCmd): void {
  sellObsoleteBench(state, bot, applyCmd);

  let paidRerolls = 0;
  let attempts = 0;
  while (attempts < 18) {
    attempts++;
    const cap = effectiveMaxField(bot);
    const fieldFull = getDeployedHeroes(bot).length >= cap;
    const threshold = fieldFull ? 12 : 6;
    const benchFull = getBenchHeroes(bot).length >= BALANCE.benchSlots;

    let bestIdx = -1;
    let bestScore = -Infinity;
    let bestDef: HeroDef | null = null;

    for (let i = 0; i < bot.shop.length; i++) {
      const defId = bot.shop[i];
      if (!defId) continue;
      const def = HERO_MAP[defId];
      if (!def || def.cost > bot.gold) continue;
      const s = scoreShopCandidate(state, bot, def);
      if (s > bestScore) {
        bestScore = s;
        bestIdx = i;
        bestDef = def;
      }
    }

    if (bestIdx >= 0 && bestDef && bestScore >= threshold) {
      const c = getCopyCounts(bot).get(bestDef.id);
      const willInstantMerge = (c?.c1 ?? 0) >= 2;
      if (fieldFull && benchFull && !willInstantMerge) {
        if (bestScore >= 16) {
          const weak = findWeakestBenchToSell(bot, bestDef.id);
          if (weak) applyCmd(bot.id, { type: 'sell_hero', heroUid: weak.uid });
        } else {
          break;
        }
      }
      const res = applyCmd(bot.id, { type: 'buy_hero', shopIndex: bestIdx });
      if (!res.ok) break;
      continue;
    }

    const hasActivePair = [...getCopyCounts(bot).values()].some((c) => c.c1 >= 2 || (c.c1 === 1 && c.onField));
    const canFreeReroll = bot.freeRerollsLeft > 0;
    const canPaidReroll =
      paidRerolls < 5 &&
      bot.gold >= BALANCE.rerollCost + 2 &&
      (!fieldFull || hasActivePair || bot.gold >= 9);

    if (canFreeReroll || canPaidReroll) {
      const wasFree = canFreeReroll;
      const rr = applyCmd(bot.id, { type: 'reroll_shop' });
      if (!rr.ok) break;
      if (!wasFree) paidRerolls++;
    } else {
      break;
    }
  }
}

function heroCombatValue(h: HeroInstance, bot: PlayerState): number {
  const def = HERO_MAP[h.defId];
  if (!def) return 0;
  const starScore = h.star === 3 ? 42 : h.star === 2 ? 20 : 8;
  const tierScore = def.tier * 3.5;
  const itemScore = h.artifactId ? 3 : 0;

  // Compute marginal synergy contribution if this hero is unique
  const otherDeployed = bot.heroes.filter((x) => x.uid !== h.uid && x.slotIndex !== null);
  const alreadyOnField = otherDeployed.some((x) => x.defId === h.defId);
  let synScore = 0;
  if (!alreadyOnField) {
    const fCounts: Record<FactionId, number> = { light: 0, dark: 0, undead: 0 };
    const cCounts: Record<ClassId, number> = {
      tank: 0,
      ranged: 0,
      mage: 0,
      assassin: 0,
      summoner: 0,
      siege: 0,
    };
    const seen = new Set<string>();
    for (const o of otherDeployed) {
      if (seen.has(o.defId)) continue;
      seen.add(o.defId);
      const d = HERO_MAP[o.defId];
      if (!d) continue;
      for (const f of getHeroEffectiveFactions(d.faction, bot.doctrines)) fCounts[f] += 1;
      for (const c of d.classes) cCounts[c] += 1;
    }
    const citadel = CITADEL_MAP[bot.citadelFaction ?? bot.cosmeticFaction ?? 'light'];
    const withEmblem = (kind: 'faction' | 'class', id: FactionId | ClassId, raw: number): number =>
      raw >= 1 && citadel?.emblemKind === kind && citadel.emblemTarget === id ? raw + 1 : raw;

    for (const f of getHeroEffectiveFactions(def.faction, bot.doctrines)) {
      const prev = withEmblem('faction', f, fCounts[f]);
      const next = withEmblem('faction', f, fCounts[f] + 1);
      const synDef = SYNERGIES.find((s) => s.kind === 'faction' && s.id === f);
      if (synDef?.tiers.some((t) => prev < t.count && next >= t.count)) {
        synScore += 10;
      }
    }
    for (const c of def.classes) {
      const prev = withEmblem('class', c, cCounts[c]);
      const next = withEmblem('class', c, cCounts[c] + 1);
      const synDef = SYNERGIES.find((s) => s.kind === 'class' && s.id === c);
      if (synDef?.tiers.some((t) => prev < t.count && next >= t.count)) {
        synScore += 8;
      }
    }
  }

  return starScore + tierScore + itemScore + synScore;
}

function optimizeBoardLineup(bot: PlayerState, applyCmd: ApplyCmd): void {
  const cap = effectiveMaxField(bot);
  const ranked = [...bot.heroes].sort((a, b) => heroCombatValue(b, bot) - heroCombatValue(a, bot));

  // Ensure at least 1 tank stays in desired lineup if bot owns one
  const desired = ranked.slice(0, cap);
  const hasTankInDesired = desired.some((h) => HERO_MAP[h.defId]?.classes.includes('tank'));
  if (!hasTankInDesired && desired.length > 0) {
    const benchTank = ranked.slice(cap).find((h) => HERO_MAP[h.defId]?.classes.includes('tank'));
    if (benchTank) {
      desired[desired.length - 1] = benchTank;
    }
  }

  const desiredSet = new Set(desired.map((h) => h.uid));

  // 1. Atomic swaps: put desired bench heroes into slots of dropped field heroes
  const droppedField = getDeployedHeroes(bot).filter((h) => !desiredSet.has(h.uid));
  const wantedBench = desired.filter((h) => h.slotIndex === null);
  const swapCount = Math.min(droppedField.length, wantedBench.length);
  for (let i = 0; i < swapCount; i++) {
    const targetSlot = droppedField[i].slotIndex!;
    applyCmd(bot.id, { type: 'place_hero', heroUid: wantedBench[i].uid, slotIndex: targetSlot });
  }

  // 2. Fill any remaining free field slots up to cap
  for (const h of desired) {
    if (h.slotIndex !== null) continue;
    if (getDeployedHeroes(bot).length >= cap) break;
    const slot = findEmptySlot(bot);
    if (slot === null) break;
    applyCmd(bot.id, { type: 'place_hero', heroUid: h.uid, slotIndex: slot });
  }

  // 3. Enforce cap (e.g. elite_guard cap of 6 when TH >= 4)
  while (getDeployedHeroes(bot).length > cap) {
    const excess = getDeployedHeroes(bot)
      .sort((a, b) => heroCombatValue(a, bot) - heroCombatValue(b, bot))[0];
    if (!excess) break;
    if (getBenchHeroes(bot).length >= BALANCE.benchSlots) {
      const weakBench = findWeakestBenchToSell(bot);
      if (weakBench) applyCmd(bot.id, { type: 'sell_hero', heroUid: weakBench.uid });
      else break;
    }
    const res = applyCmd(bot.id, { type: 'move_to_bench', heroUid: excess.uid });
    if (!res.ok) break;
  }
}

function maybeUpgradeCastleBuildings(state: MatchState, bot: PlayerState, applyCmd: ApplyCmd): void {
  const cap = effectiveMaxField(bot);
  const boardFilled = getDeployedHeroes(bot).length >= Math.min(cap, 4);
  const syn = computePlayerSynergies(bot);
  const ownsMageTower = state.mapObjectStates.some((o) => o.kind === 'mage_tower' && o.ownerPlayerId === bot.id);

  // Fortifications
  const fortCost = getFortificationsUpgradeCost(bot);
  if (bot.fortificationsLevel < 2 && fortCost !== undefined) {
    const urgent = state.round >= 2 && (bot.lastRoundDamageTaken >= 6 || bot.hp <= 82);
    const lightDiscount = bot.citadelFaction === 'light' && state.round >= 2;
    if (boardFilled && (state.round >= 3 || urgent || lightDiscount) && bot.gold >= fortCost) {
      applyCmd(bot.id, { type: 'upgrade_fortifications' });
    }
  } else if (bot.fortificationsLevel < 3 && fortCost !== undefined) {
    if (
      state.round >= 7 &&
      bot.gold >= fortCost &&
      (bot.hp <= 65 || bot.lastRoundDamageTaken >= 10 || bot.gold >= fortCost + 6)
    ) {
      applyCmd(bot.id, { type: 'upgrade_fortifications' });
    }
  }

  // Mage Guild
  const guildCost = getGuildUpgradeCost(bot);
  const mageFocus = syn.classCounts.mage >= 3 || ownsMageTower || bot.citadelFaction === 'arcane';
  if (bot.guildLevel < 2 && guildCost !== undefined) {
    if ((state.round >= 4 || (state.round >= 3 && mageFocus)) && bot.gold >= guildCost) {
      applyCmd(bot.id, { type: 'upgrade_guild' });
    }
  } else if (bot.guildLevel < 3 && guildCost !== undefined) {
    if (state.round >= 6 && bot.gold >= guildCost && (mageFocus || bot.gold >= guildCost + 6)) {
      applyCmd(bot.id, { type: 'upgrade_guild' });
    }
  }
}

function scoreHeroForItem(itemId: string, h: HeroInstance): number {
  const def = HERO_MAP[h.defId];
  if (!def) return -1;
  const starW = h.star * 12;
  const hpW = def.stats.hp * 0.025;
  const isTank = def.classes.includes('tank');
  const isSiege = def.classes.includes('siege');
  const isAssassin = def.classes.includes('assassin');
  const isMelee = def.stats.range <= 3.5;

  switch (itemId) {
    case 'mirror_shield':
      return starW + hpW + (isTank ? 25 : isMelee ? 8 : 0);
    case 'siege_ram':
      return starW + (isSiege ? 30 : isAssassin ? 18 : isMelee ? 10 : 4);
    case 'plague_censer':
      return starW + hpW + (isMelee ? 20 : 0) + (isTank ? 8 : 0);
    case 'banner_of_fortitude':
      return starW + hpW + (isTank ? 15 : isMelee ? 10 : 2);
    case 'vampire_chalice':
      return starW + (isAssassin ? 18 : isMelee ? 14 : 6) + def.stats.damage * 0.15;
    case 'war_drums':
      return starW + hpW * 0.7 + (def.stats.range > 3.5 ? 6 : 12);
    default:
      return starW + hpW;
  }
}

function equipItemsSmartly(bot: PlayerState, applyCmd: ApplyCmd): void {
  const deployed = getDeployedHeroes(bot);
  if (deployed.length === 0) return;

  const hasAnyEquipped = bot.heroes.some((h) => h.artifactId !== null);
  if (!hasAnyEquipped && bot.itemInventory.length === 0) return;

  // Unequip all so items are always optimally redistributed after merges/lineup changes
  for (const h of bot.heroes) {
    if (h.artifactId) {
      applyCmd(bot.id, { type: 'unequip_item', heroUid: h.uid });
    }
  }

  const usedHeroes = new Set<string>();
  const itemsToEquip = [...bot.itemInventory];
  for (const itemId of itemsToEquip) {
    const candidates = deployed
      .filter((h) => !usedHeroes.has(h.uid))
      .sort((a, b) => scoreHeroForItem(itemId, b) - scoreHeroForItem(itemId, a));
    const target = candidates[0];
    if (!target) break;
    const res = applyCmd(bot.id, { type: 'equip_item', heroUid: target.uid, artifactId: itemId });
    if (res.ok) usedHeroes.add(target.uid);
  }
}

function arrangeSmartFormation(bot: PlayerState, applyCmd: ApplyCmd): void {
  const deployed = getDeployedHeroes(bot);
  if (deployed.length === 0) return;

  // Separate frontline (tanks/melee) and backline (ranged/mages/summoners)
  const front: HeroInstance[] = [];
  const back: HeroInstance[] = [];
  for (const h of deployed) {
    const def = HERO_MAP[h.defId];
    if (!def || def.stats.range <= 3.5 || def.classes.includes('tank')) front.push(h);
    else back.push(h);
  }
  const byHp = (a: HeroInstance, b: HeroInstance) =>
    (HERO_MAP[b.defId]?.stats.hp ?? 0) * BALANCE.starHpMult[b.star] -
    (HERO_MAP[a.defId]?.stats.hp ?? 0) * BALANCE.starHpMult[a.star];
  front.sort(byHp);
  back.sort((a, b) => (HERO_MAP[b.defId]?.stats.range ?? 0) - (HERO_MAP[a.defId]?.stats.range ?? 0));

  // Distribute into 3 separated squad zones (max 5 per zone):
  // - 1..4 heroes: keep a strong core in Squad 2 (center), or split 2nd fast hero to Squad 1 if >=4
  // - 5+ heroes: balanced core (Squad 2) + flanker squad (Squad 1), and Squad 3 at 7+
  const squadBuckets: Record<SquadId, HeroInstance[]> = { 1: [], 2: [], 3: [] };
  const allOrdered = [...front, ...back];

  if (allOrdered.length <= 3) {
    for (const h of allOrdered) squadBuckets[2].push(h);
  } else if (allOrdered.length <= 6) {
    // 2 squads: Squad 2 (main push) + Squad 1 (flank/object)
    const flankSize = Math.min(2, Math.floor(allOrdered.length / 2));
    const corePool = [...allOrdered];
    for (let i = 0; i < flankSize; i++) {
      // prefer durable/fast hero not leaving Squad 2 empty of tanks
      const idx = corePool.findIndex((h) => {
        const d = HERO_MAP[h.defId];
        return d && d.id !== 'light_catapult' && d.id !== 'light_cleric';
      });
      const pick = corePool.splice(idx >= 0 ? idx : 0, 1)[0];
      if (pick) squadBuckets[1].push(pick);
    }
    for (const h of corePool) {
      if (squadBuckets[2].length < BALANCE.maxSquadSize) squadBuckets[2].push(h);
      else squadBuckets[1].push(h);
    }
  } else {
    // 3 squads: Sq2 core (max 5), Sq1 left flank, Sq3 right flank
    const total = allOrdered.length;
    const sq1Count = Math.min(5, Math.max(2, Math.floor(total / 3)));
    const sq3Count = Math.min(5, Math.max(1, Math.floor((total - sq1Count) / 2)));
    const sq2Count = Math.min(5, total - sq1Count - sq3Count);
    const assignRoundRobin = (list: HeroInstance[]) => {
      for (const h of list) {
        if (squadBuckets[2].length < sq2Count) squadBuckets[2].push(h);
        else if (squadBuckets[1].length < sq1Count) squadBuckets[1].push(h);
        else if (squadBuckets[3].length < sq3Count) squadBuckets[3].push(h);
        else if (squadBuckets[2].length < 5) squadBuckets[2].push(h);
        else if (squadBuckets[1].length < 5) squadBuckets[1].push(h);
        else squadBuckets[3].push(h);
      }
    };
    assignRoundRobin(front);
    assignRoundRobin(back);
  }

  for (const sqId of [2, 1, 3] as SquadId[]) {
    const members = squadBuckets[sqId];
    if (members.length === 0) continue;
    const base = (sqId - 1) * 5;
    const sqFront = [base, base + 1];
    const sqBack = [base + 2, base + 3, base + 4];
    const sqMelee = members.filter((h) => (HERO_MAP[h.defId]?.stats.range ?? 0) <= 3.5 || HERO_MAP[h.defId]?.classes.includes('tank'));
    const sqRanged = members.filter((h) => !sqMelee.includes(h));
    const used = new Set<number>();
    const pick = (prefs: number[][]) => {
      for (const arr of prefs) for (const s of arr) if (!used.has(s)) { used.add(s); return s; }
      return base;
    };
    for (const h of sqMelee) {
      const slotIndex = pick([sqFront, sqBack]);
      if (h.slotIndex !== slotIndex) applyCmd(bot.id, { type: 'place_hero', heroUid: h.uid, slotIndex });
    }
    for (const h of sqRanged) {
      const slotIndex = pick([sqBack, sqFront]);
      if (h.slotIndex !== slotIndex) applyCmd(bot.id, { type: 'place_hero', heroUid: h.uid, slotIndex });
    }
  }
}

function assignSmartWaypoints(state: MatchState, bot: PlayerState, intel: EnemyIntel, applyCmd: ApplyCmd): void {
  const deployed = getDeployedHeroes(bot);
  if (deployed.length === 0) return;

  const ownCorner = state.map.corners[bot.playerIndex];
  const aliveEnemies = state.players.filter((p) => p.alive && p.id !== bot.id);
  const syn = computePlayerSynergies(bot);

  const groundCount = deployed.filter((h) => HERO_MAP[h.defId]?.movementType === 'ground').length;
  const groundRatio = groundCount / deployed.length;
  const hasHealer = deployed.some((h) => HEALER_HERO_IDS.has(h.defId));
  const anyEnemyLowHp = aliveEnemies.some((p) => p.hp <= 30);

  const scoredObjects = state.mapObjectStates
    .filter((o) => o.ownerPlayerId !== bot.id)
    .map((o) => {
      let val = 6;
      switch (o.kind) {
        case 'magic_carpet':
          val = groundRatio >= 0.6 ? 15 : groundRatio >= 0.35 ? 7 : 2;
          break;
        case 'gold_mine':
          val = state.round <= 5 ? 14 : state.round <= 8 ? 9 : 4;
          break;
        case 'barracks':
          val = 13;
          break;
        case 'obelisk_shard':
          val = anyEnemyLowHp || state.round >= 7 ? 15 : state.round >= 3 ? 12 : 6;
          break;
        case 'mage_tower':
          val = syn.classCounts.mage >= 2 || hasHealer || bot.guildLevel >= 2 ? 12 : 6;
          break;
        case 'stables':
          val = groundRatio >= 0.6 ? 11 : 4;
          break;
      }
      if (o.ownerPlayerId !== null) val += 5;
      const d = Math.hypot(o.x - ownCorner.castlePos.x, o.z - ownCorner.castlePos.z);
      val -= d * 0.1;
      return { obj: o, score: val };
    })
    .sort((a, b) => b.score - a.score);

  const occupiedSquads: SquadId[] = ([2, 1, 3] as SquadId[]).filter((sqId) =>
    deployed.some((h) => h.slotIndex !== null && Math.floor(h.slotIndex / 5) + 1 === sqId),
  );
  if (occupiedSquads.length === 0) return;

  // Squad 2 (main core) always contests the central Obelisk
  const coreSq = occupiedSquads[0];
  applyCmd(bot.id, { type: 'set_squad_order', squadId: coreSq, target: { kind: 'obelisk' } });

  let objIdx = 0;
  for (let i = 1; i < occupiedSquads.length; i++) {
    const sqId = occupiedSquads[i];
    if (intel.threatensMyCastle && i === occupiedSquads.length - 1 && occupiedSquads.length >= 2) {
      applyCmd(bot.id, { type: 'set_squad_order', squadId: sqId, target: { kind: 'guard' } });
      continue;
    }
    const objCand = scoredObjects[objIdx];
    if (objCand && objCand.score >= 6) {
      objIdx += 1;
      applyCmd(bot.id, {
        type: 'set_squad_order',
        squadId: sqId,
        target: { kind: 'map_object', objectId: objCand.obj.id },
      });
      continue;
    }
    applyCmd(bot.id, { type: 'set_squad_order', squadId: sqId, target: { kind: 'obelisk' } });
  }
}

export function runBotBattleTick(battle: BattleState, bot: PlayerState): void {
  if (!bot.alive) return;
  const ctrl = battle.controls[bot.id];
  if (!ctrl) return;

  // Deterministic throttle: evaluate tactics 4 times per second (every 5 ticks at 20 Hz)
  const tick = Math.round(battle.elapsedSec / 0.05);
  if (tick % 5 !== 0) return;

  if (ctrl.commandCharges >= 1) {
    trySmartSquadOrders(battle, bot);
  }
  if (ctrl.spellChargesLeft > 0) {
    trySmartGlobalSpell(battle, bot, ctrl.spellFaction);
  }
}

function trySmartSquadOrders(battle: BattleState, bot: PlayerState): void {
  const ctrl = battle.controls[bot.id];
  if (!ctrl || ctrl.commandCharges < 1) return;
  const mySquads = battle.squads.filter((s) => s.playerId === bot.id && s.aliveUnitCount > 0);
  if (mySquads.length === 0) return;

  // Don't burn all charges instantly in the first 3 seconds of combat
  if (battle.elapsedSec < 3.0) return;

  const isSquadReassignable = (s: typeof mySquads[number]) =>
    s.status === 'idle' ||
    s.status === 'holding' ||
    (s.objectiveCompleted && s.status !== 'fighting');

  const idleSquads = mySquads.filter(isSquadReassignable);
  const pickClosest = (list: typeof mySquads, tx: number, tz: number) =>
    [...list].sort((a, b) => Math.hypot(a.centroidX - tx, a.centroidZ - tz) - Math.hypot(b.centroidX - tx, b.centroidZ - tz))[0];

  // 1. Base Defense: intercept enemy threatening own unshielded castle
  const ownCastle = battle.castles.find((c) => c.playerId === bot.id && c.alive);
  if (ownCastle && !ownCastle.shieldActive) {
    const threats = battle.units
      .filter((e) => e.alive && e.playerId !== bot.id && Math.hypot(e.x - ownCastle.x, e.z - ownCastle.z) < 20)
      .sort((a, b) => b.star - a.star);
    if (threats.length > 0) {
      const defender = pickClosest(
        idleSquads.length > 0 ? idleSquads : mySquads.filter((s) => s.order.kind !== 'retreat' && s.order.kind !== 'attack_unit'),
        threats[0].x,
        threats[0].z,
      );
      if (defender && battle.elapsedSec - defender.order.issuedAtSec >= 4.0) {
        issueSquadOrder(battle, bot.id, defender.squadId, threats[0].x, threats[0].z, threats[0].id, 'unit');
        return;
      }
    }
  }

  // 2. Capture/contest unowned Obelisk with an idle squad
  if (battle.obelisk.ownerPlayerId !== bot.id) {
    const alreadyHeadingOb = mySquads.some((s) => s.order.kind === 'obelisk');
    if (!alreadyHeadingOb && idleSquads.length > 0) {
      const sq = pickClosest(idleSquads, battle.obelisk.x, battle.obelisk.z);
      if (sq) {
        issueSquadOrder(battle, bot.id, sq.squadId, battle.obelisk.x, battle.obelisk.z, undefined, 'obelisk');
        return;
      }
    }
  }

  // 3. Reinforce a fighting friendly squad that has an idle ally available
  const fightingSq = mySquads.find((s) => s.status === 'fighting');
  if (fightingSq && idleSquads.length > 0) {
    const helper = pickClosest(
      idleSquads.filter((s) => s.squadId !== fightingSq.squadId && s.order.kind !== 'obelisk'),
      fightingSq.centroidX,
      fightingSq.centroidZ,
    );
    if (helper && battle.elapsedSec - helper.order.issuedAtSec >= 4.0) {
      issueSquadOrder(
        battle,
        bot.id,
        helper.squadId,
        fightingSq.centroidX,
        fightingSq.centroidZ,
        undefined,
        'ally_squad',
        fightingSq.squadId,
      );
      return;
    }
  }

  // 4. Send an idle squad to capture an unowned/enemy neutral object
  // (when sole survivor, capture ALL unowned objects and allow leaving the already-owned Obelisk)
  if (idleSquads.length > 0 && battle.elapsedSec >= 6.0) {
    const canLeaveObelisk = ctrl.canEndRoundEarly && battle.obelisk.ownerPlayerId === bot.id;
    const targets = battle.mapObjects
      .filter((o) => o.ownerPlayerId !== bot.id && (ctrl.canEndRoundEarly || HIGH_VALUE_OBJECTS.has(o.kind)))
      .filter((o) => !mySquads.some((s) => s.order.kind === 'map_object' && s.order.objectId === o.id));
    if (targets.length > 0) {
      const sq = pickClosest(
        canLeaveObelisk ? idleSquads : idleSquads.filter((s) => s.order.kind !== 'obelisk'),
        targets[0].x,
        targets[0].z,
      );
      if (sq) {
        issueSquadOrder(battle, bot.id, sq.squadId, targets[0].x, targets[0].z, targets[0].id, 'map_object');
        return;
      }
    }
  }

  // 5. Press siege on a vulnerable enemy castle when owning Obelisk (or sole survivor!)
  if (idleSquads.length > 0 && (battle.obelisk.ownerPlayerId === bot.id || ctrl.canEndRoundEarly)) {
    const openCastles = battle.castles.filter((c) => c.alive && c.playerId !== bot.id && !c.shieldActive);
    if (openCastles.length > 0) {
      const target = openCastles.sort((a, b) => a.hp - b.hp)[0];
      if (battle.obelisk.ownerPlayerId === bot.id && ctrl.canEndRoundEarly) {
        const enemyTowerHp = battle.towers
          .filter((t) => t.alive && t.playerId === target.playerId)
          .reduce((acc, t) => acc + t.hp, 0);
        const myAliveHeroes = battle.units.filter((u) => u.alive && u.playerId === bot.id && u.role === 'hero');
        const myHeroHp = myAliveHeroes.reduce((acc, u) => acc + u.hp, 0);
        const hasSiege = myAliveHeroes.some((u) => u.classes.includes('siege') || u.siegeBonus > 0);
        if (enemyTowerHp > 0 && myHeroHp + (hasSiege ? 1500 : 0) < enemyTowerHp * 0.65) {
          return;
        }
      }
      const sq = pickClosest(idleSquads, target.x, target.z);
      if (sq && battle.elapsedSec - sq.order.issuedAtSec >= 4.0) {
        const guardTower = battle.towers
          .filter((t) => t.alive && t.playerId === target.playerId)
          .sort((a, b) => Math.hypot(a.x - sq.centroidX, a.z - sq.centroidZ) - Math.hypot(b.x - sq.centroidX, b.z - sq.centroidZ))[0];
        if (guardTower) {
          issueSquadOrder(battle, bot.id, sq.squadId, guardTower.x, guardTower.z, guardTower.id, 'tower');
        } else {
          issueSquadOrder(battle, bot.id, sq.squadId, target.x, target.z, target.id, 'castle');
        }
        return;
      }
    } else if (
      ctrl.canEndRoundEarly &&
      battle.obelisk.ownerPlayerId === bot.id &&
      battle.mapObjects.every((o) => o.ownerPlayerId === bot.id)
    ) {
      endBattleEarly(battle, bot.id);
    }
  }
}

function unitSpellWeight(u: UnitEntity): number {
  if (u.role === 'summon') return 0.25;
  return 1 + (u.star - 1) * 0.65 + (HERO_MAP[u.heroDefId]?.tier ?? 1) * 0.15;
}

function trySmartGlobalSpell(battle: BattleState, bot: PlayerState, spellFaction: CitadelFactionId): void {
  const spell = SPELL_BY_FACTION[spellFaction];
  if (!spell) return;
  const r = spell.radius;

  // Avoid double-casting two charges on the same tick (Mage 4 synergy)
  if (spellFaction === 'light') {
    if (battle.units.some((u) => u.alive && u.playerId === bot.id && u.armorBuffTimer > 2.5)) return;
  } else {
    if (battle.zones.some((z) => z.playerId === bot.id && z.remainingSec > 2.5)) return;
  }

  const allies = battle.units.filter((u) => u.alive && u.playerId === bot.id);
  const enemies = battle.units.filter((u) => u.alive && u.playerId !== bot.id);
  if (enemies.length === 0 && spellFaction !== 'light') return;

  const anchorUnits =
    spellFaction === 'light'
      ? allies.filter((u) => u.role === 'hero')
      : enemies.filter((u) => u.role === 'hero');
  if (anchorUnits.length === 0) return;

  // Candidate centers: each hero + midpoints of close pairs
  const candidates: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < anchorUnits.length; i++) {
    const a = anchorUnits[i];
    candidates.push({ x: a.x, z: a.z });
    for (let j = i + 1; j < anchorUnits.length; j++) {
      const b = anchorUnits[j];
      if (Math.hypot(a.x - b.x, a.z - b.z) <= r * 1.8) {
        candidates.push({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
      }
    }
  }

  let bestPos: { x: number; z: number } | null = null;
  let bestScore = -Infinity;

  for (const pt of candidates) {
    let score = 0;
    if (spellFaction === 'light') {
      for (const a of allies) {
        if (Math.hypot(a.x - pt.x, a.z - pt.z) > r) continue;
        const w = unitSpellWeight(a);
        const missingPct = Math.max(0, 1 - a.hp / Math.max(1, a.maxHp));
        score += w * (missingPct >= 0.15 ? 0.9 + missingPct * 1.8 : 0.25);
      }
    } else if (spellFaction === 'dark') {
      for (const e of enemies) {
        if (Math.hypot(e.x - pt.x, e.z - pt.z) > r) continue;
        const w = unitSpellWeight(e);
        const hpPct = e.hp / Math.max(1, e.maxHp);
        const def = HERO_MAP[e.heroDefId];
        const isBacklineOrHealer =
          e.healAmount > 0 || e.auraHealPerSec > 0 || Boolean(def && def.stats.range > 3.5);
        score += w * (hpPct > 0.15 ? 1.2 : 0.45) + (isBacklineOrHealer ? 0.45 : 0);
      }
    } else if (spellFaction === 'arcane') {
      // arcane_frost_rift: freeze clusters, especially high-armor frontline and high-star threats
      for (const e of enemies) {
        if (Math.hypot(e.x - pt.x, e.z - pt.z) > r) continue;
        const w = unitSpellWeight(e);
        const effArmor = e.armor + e.frameArmorBonus;
        const hpPct = e.hp / Math.max(1, e.maxHp);
        score += w * (0.95 + hpPct * 0.35) + (effArmor >= 20 ? 0.55 : 0);
      }
    } else {
      // undead_death_breath
      for (const e of enemies) {
        if (Math.hypot(e.x - pt.x, e.z - pt.z) > r) continue;
        const w = unitSpellWeight(e);
        const hpPct = e.hp / Math.max(1, e.maxHp);
        const isHealerOrSustain =
          e.healAmount > 0 ||
          e.auraHealPerSec > 0 ||
          e.lifesteal > 0.1 ||
          e.effectiveFactions.includes('light');
        score += w * (0.85 + hpPct * 0.45) + (isHealerOrSustain ? 0.7 : 0);
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestPos = pt;
    }
  }

  if (!bestPos) return;

  if (spellFaction === 'light') {
    const emergency = allies.find((u) => u.role === 'hero' && u.star >= 2 && u.hp < u.maxHp * 0.45);
    if (emergency && battle.elapsedSec >= 5) {
      castGuildSpell(battle, bot, emergency.x, emergency.z);
      return;
    }
    if ((battle.elapsedSec >= 7 && bestScore >= 2.4) || (battle.elapsedSec >= 18 && bestScore >= 1.5)) {
      castGuildSpell(battle, bot, bestPos.x, bestPos.z);
    }
  } else {
    if ((battle.elapsedSec >= 6 && bestScore >= 3.0) || (battle.elapsedSec >= 18 && bestScore >= 1.6)) {
      castGuildSpell(battle, bot, bestPos.x, bestPos.z);
    }
  }
}

function findEmptySlot(player: PlayerState): number | null {
  const used = new Set(player.heroes.filter((h) => h.slotIndex !== null).map((h) => h.slotIndex!));
  for (let i = 0; i < BALANCE.fieldSlotsCount; i++) {
    if (!used.has(i)) return i;
  }
  return null;
}

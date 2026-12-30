import { BALANCE, CITADEL_MAP, HERO_MAP, SPELL_BY_FACTION, SYNERGIES } from '@crown/data';
import type { BranchKey, BranchModifiers, CitadelFactionId, ClassId, FactionId, HeroDef, WaypointTarget } from '@crown/data';
import { castBattleHorn, castGuildSpell } from './combat.js';
import { getFortificationsUpgradeCost, getGuildUpgradeCost } from './economy.js';
import type { SeededRng } from './rng.js';
import { computePlayerSynergies, getHeroEffectiveFactions } from './synergies.js';
import type { BattleState, HeroInstance, MatchState, PlanningCommand, PlayerState, UnitEntity } from './types.js';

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
  if (deployed.length <= 1) return;

  const frontSlots = [2, 1, 3, 0, 4]; // row 0 (center out)
  const midSlots = [7, 6, 8, 5, 9]; // row 1 (center out)
  const backSlots = [12, 11, 13, 10, 14]; // row 2 (center out)

  const frontHeroes: HeroInstance[] = [];
  const midHeroes: HeroInstance[] = [];
  const backHeroes: HeroInstance[] = [];

  for (const h of deployed) {
    const def = HERO_MAP[h.defId];
    if (!def) {
      midHeroes.push(h);
      continue;
    }
    const isTank = def.classes.includes('tank');
    const isRanged = def.stats.range > 3.5;
    if (isTank || (!isRanged && !def.classes.includes('assassin'))) {
      frontHeroes.push(h);
    } else if (!isRanged || def.classes.includes('summoner') || def.id === 'dark_dragon') {
      midHeroes.push(h);
    } else {
      backHeroes.push(h);
    }
  }

  const byDurability = (a: HeroInstance, b: HeroInstance) =>
    (HERO_MAP[b.defId]?.stats.hp ?? 0) * BALANCE.starHpMult[b.star] -
    (HERO_MAP[a.defId]?.stats.hp ?? 0) * BALANCE.starHpMult[a.star];
  frontHeroes.sort(byDurability);
  midHeroes.sort(byDurability);
  backHeroes.sort((a, b) => (HERO_MAP[b.defId]?.stats.range ?? 0) - (HERO_MAP[a.defId]?.stats.range ?? 0));

  // Assign heroes to preferred rows with overflow into adjacent rows
  const desiredSlot = new Map<string, number>();
  const usedSlots = new Set<number>();

  const takeSlot = (prefs: number[][]): number | null => {
    for (const list of prefs) {
      for (const s of list) {
        if (!usedSlots.has(s)) {
          usedSlots.add(s);
          return s;
        }
      }
    }
    return null;
  };

  for (const h of frontHeroes) {
    const s = takeSlot([frontSlots, midSlots, backSlots]);
    if (s !== null) desiredSlot.set(h.uid, s);
  }
  for (const h of backHeroes) {
    const s = takeSlot([backSlots, midSlots, frontSlots]);
    if (s !== null) desiredSlot.set(h.uid, s);
  }
  for (const h of midHeroes) {
    const s = takeSlot([midSlots, frontSlots, backSlots]);
    if (s !== null) desiredSlot.set(h.uid, s);
  }

  for (const [heroUid, slotIndex] of desiredSlot.entries()) {
    const hero = bot.heroes.find((h) => h.uid === heroUid);
    if (!hero || hero.slotIndex === slotIndex) continue;
    applyCmd(bot.id, { type: 'place_hero', heroUid, slotIndex });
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
      if (o.ownerPlayerId !== null) val += 5; // deny enemy + gain it
      const d = Math.hypot(o.x - ownCorner.castlePos.x, o.z - ownCorner.castlePos.z);
      val -= d * 0.1;
      return { obj: o, score: val };
    })
    .sort((a, b) => b.score - a.score);

  const assigned = new Set<string>();
  const setOrder = (h: HeroInstance, wps: WaypointTarget[]) => {
    assigned.add(h.uid);
    applyCmd(bot.id, { type: 'set_waypoints', heroUids: [h.uid], waypoints: wps });
  };

  // 1. Guard own castle if enemy scout intel shows a direct castle rush
  if (intel.threatensMyCastle && deployed.length >= 4) {
    const tanks = deployed.filter((h) => HERO_MAP[h.defId]?.classes.includes('tank'));
    const guardCandidate =
      (tanks.length >= 2 ? tanks[tanks.length - 1] : null) ??
      deployed
        .filter((h) => {
          const d = HERO_MAP[h.defId];
          return d && d.stats.range <= 3.5;
        })
        .sort((a, b) => b.star - a.star)[0];
    if (guardCandidate) {
      setOrder(guardCandidate, [{ kind: 'guard' }, { kind: 'obelisk' }]);
    }
  }

  // 2. Neutral object capture squad (1-2 fast/flying/durable heroes, never catapult or lone healer)
  const topObj = scoredObjects[0];
  if (topObj && topObj.score >= 6 && deployed.length >= 2) {
    const capCandidates = deployed
      .filter((h) => {
        if (assigned.has(h.uid)) return false;
        const d = HERO_MAP[h.defId];
        if (!d) return false;
        if (d.id === 'light_catapult' || d.id === 'light_cleric') return false;
        return true;
      })
      .sort((a, b) => {
        const da = HERO_MAP[a.defId]!;
        const db = HERO_MAP[b.defId]!;
        const af = da.movementType === 'flying' ? 1 : 0;
        const bf = db.movementType === 'flying' ? 1 : 0;
        return bf - af || db.stats.speed - da.stats.speed;
      });

    if (capCandidates[0]) {
      setOrder(capCandidates[0], [{ kind: 'map_object', objectId: topObj.obj.id }, { kind: 'obelisk' }]);
      const needSecond = topObj.obj.ownerPlayerId !== null || deployed.length >= 5;
      if (needSecond && capCandidates[1]) {
        const secondObj = scoredObjects[1];
        if (secondObj && secondObj.score >= 9 && deployed.length >= 6 && topObj.obj.ownerPlayerId === null) {
          setOrder(capCandidates[1], [{ kind: 'map_object', objectId: secondObj.obj.id }, { kind: 'obelisk' }]);
        } else {
          setOrder(capCandidates[1], [{ kind: 'map_object', objectId: topObj.obj.id }, { kind: 'obelisk' }]);
        }
      }
    }
  }

  // 3. Optional paired castle strike (striker + melee escort) — never send a lone fragile ranged unit
  const weakEnemy = aliveEnemies.find(
    (p) => p.hp <= 22 || (p.fortificationsLevel === 1 && state.round >= 5),
  );
  if (weakEnemy && deployed.length >= 5) {
    const remaining = deployed.filter((h) => !assigned.has(h.uid));
    const striker = remaining.find((h) => {
      const d = HERO_MAP[h.defId];
      return d && (d.classes.includes('siege') || d.classes.includes('assassin'));
    });
    const escort = striker
      ? remaining.find((h) => {
          if (h.uid === striker.uid) return false;
          const d = HERO_MAP[h.defId];
          return d && d.stats.range <= 3.5;
        })
      : undefined;
    if (striker && escort) {
      setOrder(striker, [{ kind: 'castle', playerIndex: weakEnemy.playerIndex }]);
      setOrder(escort, [{ kind: 'castle', playerIndex: weakEnemy.playerIndex }]);
    }
  }

  // 4. Core army pushes the central Obelisk together
  for (const h of deployed) {
    if (!assigned.has(h.uid)) {
      setOrder(h, [{ kind: 'obelisk' }]);
    }
  }
}

export function runBotBattleTick(battle: BattleState, bot: PlayerState): void {
  if (!bot.alive) return;
  const ctrl = battle.controls[bot.id];
  if (!ctrl) return;

  // Deterministic throttle: evaluate tactics 4 times per second (every 5 ticks at 20 Hz)
  const tick = Math.round(battle.elapsedSec / 0.05);
  if (tick % 5 !== 0) return;

  if (!ctrl.hornUsed) {
    trySmartBattleHorn(battle, bot);
  }
  if (ctrl.spellChargesLeft > 0) {
    trySmartGlobalSpell(battle, bot, ctrl.spellFaction);
  }
}

function trySmartBattleHorn(battle: BattleState, bot: PlayerState): void {
  const myHeroes = battle.units.filter((u) => u.alive && u.playerId === bot.id && u.role === 'hero');
  if (myHeroes.length === 0) return;
  const enemyHeroes = battle.units.filter((u) => u.alive && u.playerId !== bot.id && u.role === 'hero');

  // 1. Base Defense: focus highest-threat enemy near own unshielded castle
  const ownCastle = battle.castles.find((c) => c.playerId === bot.id && c.alive);
  if (ownCastle && !ownCastle.shieldActive && battle.elapsedSec >= 5) {
    const threats = enemyHeroes
      .filter((e) => Math.hypot(e.x - ownCastle.x, e.z - ownCastle.z) < 19)
      .sort(
        (a, b) =>
          b.star * 10 + (HERO_MAP[b.heroDefId]?.tier ?? 1) * 2 -
          (a.star * 10 + (HERO_MAP[a.heroDefId]?.tier ?? 1) * 2),
      );
    if (threats.length > 0) {
      castBattleHorn(battle, bot.id, threats[0].x, threats[0].z, threats[0].id, 'unit');
      return;
    }
    const towerThreat = battle.units.find(
      (e) => e.alive && e.playerId !== bot.id && Math.hypot(e.x - ownCastle.x, e.z - ownCastle.z) < 16,
    );
    if (towerThreat) {
      castBattleHorn(battle, bot.id, towerThreat.x, towerThreat.z, towerThreat.id, 'unit');
      return;
    }
  }

  // 2. Contest / steal Obelisk or high-value neutral object
  if (battle.elapsedSec >= 7) {
    const ob = battle.obelisk;
    if (ob.capturingPlayerId && ob.capturingPlayerId !== bot.id && ob.progress >= 0.35) {
      const nearbyMine = myHeroes.filter((u) => Math.hypot(u.x - ob.x, u.z - ob.z) <= 34).length;
      if (nearbyMine >= 2) {
        castBattleHorn(battle, bot.id, ob.x, ob.z);
        return;
      }
    }
    for (const obj of battle.mapObjects) {
      if (obj.ownerPlayerId === bot.id || !HIGH_VALUE_OBJECTS.has(obj.kind)) continue;
      const enemyCapturing = obj.capturingPlayerId !== null && obj.capturingPlayerId !== bot.id;
      const myHeroNear = myHeroes.some((u) => Math.hypot(u.x - obj.x, u.z - obj.z) <= 24);
      if (enemyCapturing || (myHeroNear && obj.capturingPlayerId !== bot.id)) {
        castBattleHorn(battle, bot.id, obj.x, obj.z, obj.id, 'map_object');
        return;
      }
    }
  }

  // 3. Focus priority enemy hero during active teamfight
  if (battle.elapsedSec >= 9 && myHeroes.length >= 2) {
    let bestTarget: UnitEntity | null = null;
    let bestScore = -Infinity;
    for (const e of enemyHeroes) {
      const closeAllies = myHeroes.some((a) => Math.hypot(a.x - e.x, a.z - e.z) <= 16);
      if (!closeAllies) continue;
      const def = HERO_MAP[e.heroDefId];
      let s = e.star * 2;
      if (e.healAmount > 0 || e.auraHealPerSec > 0) s += 8;
      if (def && (def.classes.includes('ranged') || def.classes.includes('mage') || def.classes.includes('summoner')) && e.star >= 2) {
        s += 5;
      }
      if (e.hp / Math.max(1, e.maxHp) < 0.55) s += 4;
      if (s > bestScore) {
        bestScore = s;
        bestTarget = e;
      }
    }
    if (bestTarget && bestScore >= 6) {
      castBattleHorn(battle, bot.id, bestTarget.x, bestTarget.z, bestTarget.id, 'unit');
      return;
    }
  }

  // 4. Siege breakthrough on nearby enemy tower or unshielded castle
  if (battle.elapsedSec >= 12) {
    for (const t of battle.towers) {
      if (!t.alive || t.playerId === bot.id) continue;
      const near = myHeroes.filter((u) => Math.hypot(u.x - t.x, u.z - t.z) <= 22).length;
      if (near >= 2) {
        castBattleHorn(battle, bot.id, t.x, t.z, t.id, 'tower');
        return;
      }
    }
    for (const c of battle.castles) {
      if (!c.alive || c.playerId === bot.id || c.shieldActive) continue;
      if (battle.towers.some((t) => t.alive && t.playerId === c.playerId)) continue;
      const near = myHeroes.filter((u) => Math.hypot(u.x - c.x, u.z - c.z) <= 22).length;
      if (near >= 2) {
        castBattleHorn(battle, bot.id, c.x, c.z, c.id, 'castle');
        return;
      }
    }
  }

  // 5. Fallback so horn is never wasted
  if (battle.elapsedSec >= 24) {
    if (battle.obelisk.ownerPlayerId !== bot.id) {
      castBattleHorn(battle, bot.id, battle.obelisk.x, battle.obelisk.z);
      return;
    }
    const targetCastle = battle.castles.find((c) => c.alive && c.playerId !== bot.id && !c.shieldActive);
    if (targetCastle) {
      castBattleHorn(battle, bot.id, targetCastle.x, targetCastle.z, targetCastle.id, 'castle');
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

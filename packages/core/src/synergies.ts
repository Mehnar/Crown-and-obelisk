import { ARTIFACT_MAP, CITADEL_MAP, HERO_MAP, SYNERGIES } from '@crown/data';
import type { CitadelFactionId, ClassId, FactionId } from '@crown/data';
import type {
  ActiveSynergyInfo,
  ComputedPlayerSynergies,
  FactionSynergyBonus,
  PlayerState,
} from './types.js';

function emptyFactionBonus(): FactionSynergyBonus {
  return {
    armor: 0,
    healMult: 0,
    regenPct: 0,
    damageMult: 0,
    atkSpeedMult: 0,
    lifesteal: 0,
    hpMult: 0,
    skeletonOnDeathChance: 0,
  };
}

/**
 * Returns all factions a hero counts as, accounting for cross-faction Doctrines
 * like Fall from Grace (Light -> Undead) and Chaos Pact (Undead -> Dark).
 */
export function getHeroEffectiveFactions(baseFaction: FactionId, doctrines: string[]): FactionId[] {
  const factions = new Set<FactionId>([baseFaction]);
  const extraRules: Array<{ from: FactionId; to: FactionId }> = [];
  for (const docId of doctrines) {
    const def = ARTIFACT_MAP[docId];
    if (def?.effects.extraFactionFrom && def.effects.extraFactionTo) {
      extraRules.push({ from: def.effects.extraFactionFrom, to: def.effects.extraFactionTo });
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const rule of extraRules) {
      if (factions.has(rule.from) && !factions.has(rule.to)) {
        factions.add(rule.to);
        changed = true;
      }
    }
  }
  return [...factions];
}

/**
 * Computes active synergies strictly by UNIQUE deployed hero defId (Underlords rule!).
 * Two identical Paladins on the board only count as 1 Light / 1 Tank.
 */
export function computePlayerSynergies(player: PlayerState): ComputedPlayerSynergies {
  const factionCounts: Record<FactionId, number> = { light: 0, dark: 0, undead: 0 };
  const classCounts: Record<ClassId, number> = {
    tank: 0,
    ranged: 0,
    mage: 0,
    assassin: 0,
    summoner: 0,
    siege: 0,
  };

  // Strictly deduplicate by hero defId among deployed heroes
  const seenHeroIds = new Set<string>();
  for (const h of player.heroes) {
    if (h.slotIndex === null) continue;
    if (seenHeroIds.has(h.defId)) continue;
    seenHeroIds.add(h.defId);

    const def = HERO_MAP[h.defId];
    if (!def) continue;

    for (const f of getHeroEffectiveFactions(def.faction, player.doctrines)) {
      factionCounts[f] += 1;
    }
    for (const c of def.classes) classCounts[c] += 1;
  }

  const citadelFaction: CitadelFactionId = player.citadelFaction ?? player.cosmeticFaction ?? 'light';
  const citadel = CITADEL_MAP[citadelFaction];
  let citadelEmblemActive = false;
  if (citadel) {
    if (citadel.emblemKind === 'faction') {
      const tf = citadel.emblemTarget as FactionId;
      if (factionCounts[tf] >= 1) {
        factionCounts[tf] += 1;
        citadelEmblemActive = true;
      }
    } else {
      const tc = citadel.emblemTarget as ClassId;
      if (classCounts[tc] >= 1) {
        classCounts[tc] += 1;
        citadelEmblemActive = true;
      }
    }
  }

  const result: ComputedPlayerSynergies = {
    uniqueHeroCount: seenHeroIds.size,
    factionCounts,
    classCounts,
    activeList: [],
    dominantFaction: pickDominantFaction(factionCounts),
    spellFaction: citadelFaction,
    citadelEmblemActive,
    factionBonuses: {
      light: emptyFactionBonus(),
      dark: emptyFactionBonus(),
      undead: emptyFactionBonus(),
    },
    allArmor: 0,
    allHealMult: 1,
    allRegenPct: 0,
    allDamageMult: 1,
    allAtkSpeedMult: 1,
    allLifesteal: 0,
    allHpMult: 1,
    skeletonOnDeathChance: 0,
    tankHpMult: 1,
    tankArmor: 0,
    tankReflect: 0,
    rangedAtkSpeedMult: 1,
    rangedRangeBonus: 0,
    rangedCritChance: 0,
    rangedCritMult: 1,
    spellPowerMult: 1,
    mageDamageMult: 1,
    mageArmorPen: 0,
    cooldownReduction: 0,
    extraSpellCharges: 0,
    assassinMoveSpeedMult: 1,
    assassinHeroBonus: 0,
    assassinSiegeBonus: 0,
    summonerHpMult: 1,
    summonerDmgMult: 1,
    siegeBonus: 0,
    siegeAoeBonus: 0,
  };

  for (const syn of SYNERGIES) {
    const count =
      syn.kind === 'faction'
        ? factionCounts[syn.id as FactionId]
        : classCounts[syn.id as ClassId];
    if (count === 0) continue;

    let bestTier = null;
    let nextTierCount = syn.tiers[syn.tiers.length - 1].count;
    for (const tier of syn.tiers) {
      if (count >= tier.count) {
        bestTier = tier;
      } else {
        nextTierCount = tier.count;
        break;
      }
    }
    if (bestTier && bestTier === syn.tiers[syn.tiers.length - 1]) {
      nextTierCount = bestTier.count;
    }

    const info: ActiveSynergyInfo = {
      id: syn.id,
      kind: syn.kind,
      count,
      activeTierCount: bestTier ? bestTier.count : null,
      nextTierCount,
      description: bestTier ? bestTier.description : syn.tiers[0].description,
    };
    result.activeList.push(info);

    if (!bestTier) continue;
    const e = bestTier.effects;
    if (syn.kind === 'faction' && e.factionOnly) {
      const fb = result.factionBonuses[syn.id as FactionId];
      if (e.allArmor) fb.armor += e.allArmor;
      if (e.allHealMult) fb.healMult += e.allHealMult;
      if (e.allRegenPct) fb.regenPct += e.allRegenPct;
      if (e.allDamageMult) fb.damageMult += e.allDamageMult;
      if (e.allAtkSpeedMult) fb.atkSpeedMult += e.allAtkSpeedMult;
      if (e.allLifesteal) fb.lifesteal += e.allLifesteal;
      if (e.allHpMult) fb.hpMult += e.allHpMult;
      if (e.skeletonOnDeathChance) {
        fb.skeletonOnDeathChance = Math.max(fb.skeletonOnDeathChance, e.skeletonOnDeathChance);
      }
    } else {
      if (e.allArmor) result.allArmor += e.allArmor;
      if (e.allHealMult) result.allHealMult += e.allHealMult;
      if (e.allRegenPct) result.allRegenPct += e.allRegenPct;
      if (e.allDamageMult) result.allDamageMult += e.allDamageMult;
      if (e.allAtkSpeedMult) result.allAtkSpeedMult += e.allAtkSpeedMult;
      if (e.allLifesteal) result.allLifesteal += e.allLifesteal;
      if (e.allHpMult) result.allHpMult += e.allHpMult;
      if (e.skeletonOnDeathChance) {
        result.skeletonOnDeathChance = Math.max(result.skeletonOnDeathChance, e.skeletonOnDeathChance);
      }
    }

    if (syn.id === 'tank') {
      if (e.classHpMult) result.tankHpMult += e.classHpMult;
      if (e.classArmor) result.tankArmor += e.classArmor;
      if (e.classReflect) result.tankReflect += e.classReflect;
    } else if (syn.id === 'ranged') {
      if (e.classAtkSpeedMult) result.rangedAtkSpeedMult += e.classAtkSpeedMult;
      if (e.classRangeBonus) result.rangedRangeBonus += e.classRangeBonus;
      if (e.classCritChance) result.rangedCritChance = Math.max(result.rangedCritChance, e.classCritChance);
      if (e.classCritMult) result.rangedCritMult = Math.max(result.rangedCritMult, e.classCritMult);
    } else if (syn.id === 'mage') {
      if (e.spellPowerMult) result.spellPowerMult += e.spellPowerMult;
      if (e.mageDamageMult) result.mageDamageMult += e.mageDamageMult;
      if (e.mageArmorPen) result.mageArmorPen = Math.max(result.mageArmorPen, e.mageArmorPen);
      if (e.cooldownReduction) result.cooldownReduction = Math.max(result.cooldownReduction, e.cooldownReduction);
      if (e.extraSpellCharges) result.extraSpellCharges += e.extraSpellCharges;
    } else if (syn.id === 'assassin') {
      if (e.classMoveSpeedMult) result.assassinMoveSpeedMult += e.classMoveSpeedMult;
      if (e.classHeroBonus) result.assassinHeroBonus += e.classHeroBonus;
      if (e.classSiegeBonus) result.assassinSiegeBonus += e.classSiegeBonus;
    } else if (syn.id === 'summoner') {
      if (e.summonHpMult) result.summonerHpMult += e.summonHpMult;
      if (e.summonDamageMult) result.summonerDmgMult += e.summonDamageMult;
    } else if (syn.id === 'siege') {
      if (e.classSiegeBonus) result.siegeBonus += e.classSiegeBonus;
      if (e.siegeAoeBonus) result.siegeAoeBonus += e.siegeAoeBonus;
    }
  }

  return result;
}

function pickDominantFaction(counts: Record<FactionId, number>): FactionId {
  if (counts.dark > counts.light && counts.dark >= counts.undead) return 'dark';
  if (counts.undead > counts.light && counts.undead > counts.dark) return 'undead';
  return 'light';
}

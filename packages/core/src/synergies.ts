import { ARTIFACT_MAP, SQUAD_MAP, SYNERGIES } from '@crown/data';
import type { ClassId, FactionId } from '@crown/data';
import type { ActiveSynergyInfo, ComputedPlayerSynergies, PlayerState } from './types.js';

export function computePlayerSynergies(player: PlayerState): ComputedPlayerSynergies {
  const factionCounts: Record<FactionId, number> = { light: 0, dark: 0, undead: 0 };
  const classCounts: Record<ClassId, number> = { tank: 0, ranged: 0, mage: 0, assassin: 0 };

  const extraRules: Array<{ from: FactionId; to: FactionId }> = [];
  for (const relicId of player.globalRelics) {
    const def = ARTIFACT_MAP[relicId];
    if (def?.effects.extraFactionFrom && def.effects.extraFactionTo) {
      extraRules.push({ from: def.effects.extraFactionFrom, to: def.effects.extraFactionTo });
    }
  }

  const deployed = player.squads.filter((s) => s.slotIndex !== null);
  for (const sq of deployed) {
    const def = SQUAD_MAP[sq.defId];
    if (!def) continue;

    const factions = new Set<FactionId>([def.faction]);
    // Chain cross-faction rules (e.g. Light -> Undead -> Dark)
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

    for (const f of factions) {
      factionCounts[f] += 1;
    }
    classCounts[def.classId] += 1;
  }

  const result: ComputedPlayerSynergies = {
    factionCounts,
    classCounts,
    activeList: [],
    dominantFaction: pickDominantFaction(factionCounts),
    allArmor: 0,
    allHealMult: 1,
    allRegenPct: 0,
    allDamageMult: 1,
    allAtkSpeedMult: 1,
    allLifesteal: 0,
    allHpMult: 1,
    skeletonOnCommanderDeath: 0,
    skeletonOnSoldierDeathChance: 0,
    tankHpMult: 1,
    tankArmor: 0,
    tankReflect: 0,
    rangedAtkSpeedMult: 1,
    rangedRangeBonus: 0,
    rangedCritChance: 0,
    rangedCritMult: 1,
    spellPowerMult: 1,
    cooldownReduction: 0,
    extraSpellCharges: 0,
    assassinMoveSpeedMult: 1,
    assassinCommanderBonus: 0,
    assassinSiegeBonus: 0,
  };

  for (const syn of SYNERGIES) {
    const count =
      syn.kind === 'faction'
        ? factionCounts[syn.id as FactionId]
        : classCounts[syn.id as ClassId];

    if (count === 0) continue;

    let bestTier = null;
    for (const tier of syn.tiers) {
      if (count >= tier.count) {
        bestTier = tier;
      }
    }

    const info: ActiveSynergyInfo = {
      id: syn.id,
      kind: syn.kind,
      count,
      activeTierCount: bestTier ? bestTier.count : null,
      description: bestTier ? bestTier.description : syn.tiers[0].description,
    };
    result.activeList.push(info);

    if (!bestTier) continue;
    const e = bestTier.effects;
    if (e.allArmor) result.allArmor += e.allArmor;
    if (e.allHealMult) result.allHealMult += e.allHealMult;
    if (e.allRegenPct) result.allRegenPct += e.allRegenPct;
    if (e.allDamageMult) result.allDamageMult += e.allDamageMult;
    if (e.allAtkSpeedMult) result.allAtkSpeedMult += e.allAtkSpeedMult;
    if (e.allLifesteal) result.allLifesteal += e.allLifesteal;
    if (e.allHpMult) result.allHpMult += e.allHpMult;
    if (e.skeletonOnCommanderDeath) result.skeletonOnCommanderDeath += e.skeletonOnCommanderDeath;
    if (e.skeletonOnSoldierDeathChance) result.skeletonOnSoldierDeathChance = Math.max(result.skeletonOnSoldierDeathChance, e.skeletonOnSoldierDeathChance);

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
      if (e.cooldownReduction) result.cooldownReduction = Math.max(result.cooldownReduction, e.cooldownReduction);
      if (e.extraSpellCharges) result.extraSpellCharges += e.extraSpellCharges;
    } else if (syn.id === 'assassin') {
      if (e.classMoveSpeedMult) result.assassinMoveSpeedMult += e.classMoveSpeedMult;
      if (e.classCommanderBonus) result.assassinCommanderBonus += e.classCommanderBonus;
      if (e.classSiegeBonus) result.assassinSiegeBonus += e.classSiegeBonus;
    }
  }

  return result;
}

function pickDominantFaction(counts: Record<FactionId, number>): FactionId {
  if (counts.dark > counts.light && counts.dark >= counts.undead) return 'dark';
  if (counts.undead > counts.light && counts.undead > counts.dark) return 'undead';
  return 'light';
}

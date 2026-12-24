import type { SynergyDef } from './types.js';

export const SYNERGIES: SynergyDef[] = [
  // Factions (counted by UNIQUE hero defId! Tier 1 (3) = faction-only, Tier 2 (5) = whole army)
  {
    id: 'light',
    kind: 'faction',
    name: 'Союз Света',
    color: '#f5d061',
    tiers: [
      { count: 3, description: '+20 брони и +20% лечения героям Света', effects: { allArmor: 20, allHealMult: 0.2, factionOnly: true } },
      { count: 5, description: '+35 брони, +35% лечения, реген 3% HP/с ВСЕМ', effects: { allArmor: 35, allHealMult: 0.35, allRegenPct: 0.03 } },
    ],
  },
  {
    id: 'dark',
    kind: 'faction',
    name: 'Легион Тьмы',
    color: '#ef5350',
    tiers: [
      { count: 3, description: '+24% урона героям Тьмы', effects: { allDamageMult: 0.24, factionOnly: true } },
      { count: 5, description: '+45% урона и +22% скорости атаки ВСЕМ', effects: { allDamageMult: 0.45, allAtkSpeedMult: 0.22 } },
    ],
  },
  {
    id: 'undead',
    kind: 'faction',
    name: 'Орда Нежити',
    color: '#66bb6a',
    tiers: [
      { count: 3, description: '+22% вампиризма и +14% HP героям Нежити', effects: { allLifesteal: 0.22, allHpMult: 0.14, factionOnly: true } },
      { count: 5, description: '+32% вампиризма, +22% HP и 60% скелет ВСЕМ', effects: { allLifesteal: 0.32, allHpMult: 0.22, skeletonOnDeathChance: 0.6 } },
    ],
  },

  // Classes (6 roles)
  {
    id: 'tank',
    kind: 'class',
    name: 'Танк',
    color: '#94a3b8',
    tiers: [
      { count: 3, description: '+24% HP и +18 брони Танкам', effects: { classHpMult: 0.24, classArmor: 18 } },
      { count: 4, description: '+45% HP, +34 брони и 25% отражения', effects: { classHpMult: 0.45, classArmor: 34, classReflect: 0.25 } },
    ],
  },
  {
    id: 'ranged',
    kind: 'class',
    name: 'Стрелок',
    color: '#4fc3f7',
    tiers: [
      { count: 3, description: '+22% скорости атаки и +1.5 дальности', effects: { classAtkSpeedMult: 0.22, classRangeBonus: 1.5 } },
      { count: 4, description: '+42% скор., +3 дальн., 25% крит (×1.9)', effects: { classAtkSpeedMult: 0.42, classRangeBonus: 3.0, classCritChance: 0.25, classCritMult: 1.9 } },
    ],
  },
  {
    id: 'mage',
    kind: 'class',
    name: 'Маг',
    color: '#ba68c8',
    tiers: [
      { count: 3, description: '+30% силы магии/лечения, -15% КД', effects: { spellPowerMult: 0.3, cooldownReduction: 0.15 } },
      { count: 4, description: '+60% магии и +1 заряд Глобальной магии!', effects: { spellPowerMult: 0.6, cooldownReduction: 0.25, extraSpellCharges: 1 } },
    ],
  },
  {
    id: 'assassin',
    kind: 'class',
    name: 'Убийца',
    color: '#ffb74d',
    tiers: [
      { count: 2, description: '+22% скорости бега и +25% урона по тылу', effects: { classMoveSpeedMult: 0.22, classHeroBonus: 0.25 } },
      { count: 3, description: '+36% скор., +45% по тылу и +30% осады', effects: { classMoveSpeedMult: 0.36, classHeroBonus: 0.45, classSiegeBonus: 0.3 } },
    ],
  },
  {
    id: 'summoner',
    kind: 'class',
    name: 'Призыватель',
    color: '#2dd4bf',
    tiers: [
      { count: 2, description: 'Призывы получают +25% HP и +20% урона', effects: { summonHpMult: 0.25, summonDamageMult: 0.2 } },
      { count: 3, description: 'Призывы получают +70% HP и +60% урона', effects: { summonHpMult: 0.7, summonDamageMult: 0.6 } },
    ],
  },
  {
    id: 'siege',
    kind: 'class',
    name: 'Осадник',
    color: '#f97316',
    tiers: [
      { count: 2, description: '+35% урона по Башням/Замкам и +0.5 сплеш', effects: { classSiegeBonus: 0.35, siegeAoeBonus: 0.5 } },
      { count: 4, description: '+95% урона по Башням/Замкам и +1.4 сплеш', effects: { classSiegeBonus: 0.95, siegeAoeBonus: 1.4 } },
    ],
  },
];

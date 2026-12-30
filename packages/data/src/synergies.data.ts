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
      { count: 5, description: '+25 брони, +25% лечения и регенерация 2% макс. HP/с всей армии', effects: { allArmor: 25, allHealMult: 0.25, allRegenPct: 0.02 } },
    ],
  },
  {
    id: 'dark',
    kind: 'faction',
    name: 'Легион Падших',
    color: '#ef5350',
    tiers: [
      { count: 3, description: '+24% урона героям Легиона Падших', effects: { allDamageMult: 0.24, factionOnly: true } },
      { count: 5, description: '+45% урона и +22% скорости атаки всей армии', effects: { allDamageMult: 0.45, allAtkSpeedMult: 0.22 } },
    ],
  },
  {
    id: 'undead',
    kind: 'faction',
    name: 'Орда Нежити',
    color: '#66bb6a',
    tiers: [
      { count: 3, description: '+22% вампиризма и +14% HP героям Нежити', effects: { allLifesteal: 0.22, allHpMult: 0.14, factionOnly: true } },
      { count: 5, description: '+32% вампиризма и +22% HP всей армии; павший герой с шансом 60% поднимает скелета', effects: { allLifesteal: 0.32, allHpMult: 0.22, skeletonOnDeathChance: 0.6 } },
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
      { count: 4, description: '+45% HP, +34 брони и возврат 25% получаемого урона (Танкам)', effects: { classHpMult: 0.45, classArmor: 34, classReflect: 0.25 } },
    ],
  },
  {
    id: 'ranged',
    kind: 'class',
    name: 'Стрелок',
    color: '#4fc3f7',
    tiers: [
      { count: 3, description: '+22% скорости атаки и +1.5 дальности Стрелкам', effects: { classAtkSpeedMult: 0.22, classRangeBonus: 1.5 } },
      { count: 4, description: '+42% скорости атаки, +3 дальности и 25% шанс крита ×1.9 Стрелкам', effects: { classAtkSpeedMult: 0.42, classRangeBonus: 3.0, classCritChance: 0.25, classCritMult: 1.9 } },
    ],
  },
  {
    id: 'mage',
    kind: 'class',
    name: 'Маг',
    color: '#ba68c8',
    tiers: [
      { count: 3, description: '+30% силы магии/лечения/поджогов, +15% урона и 25% пробития брони Магам, -15% кд лечения и призыва Магов', effects: { spellPowerMult: 0.3, mageDamageMult: 0.15, mageArmorPen: 0.25, cooldownReduction: 0.15 } },
      { count: 5, description: '+60% силы магии/лечения/поджогов, +30% урона и 45% пробития брони Магам, -25% кд умений и +1 заряд Глобальной магии [2]', effects: { spellPowerMult: 0.6, mageDamageMult: 0.3, mageArmorPen: 0.45, cooldownReduction: 0.25, extraSpellCharges: 1 } },
    ],
  },
  {
    id: 'assassin',
    kind: 'class',
    name: 'Убийца',
    color: '#ffb74d',
    tiers: [
      { count: 2, description: '+22% скорости бега и +25% урона по героям (Убийцам)', effects: { classMoveSpeedMult: 0.22, classHeroBonus: 0.25 } },
      { count: 3, description: '+36% скорости бега, +45% урона по героям и +30% по Башням/Замкам', effects: { classMoveSpeedMult: 0.36, classHeroBonus: 0.45, classSiegeBonus: 0.3 } },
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
      { count: 2, description: '+35% урона по Башням/Замкам и +0.5 к радиусу взрыва (Осадникам)', effects: { classSiegeBonus: 0.35, siegeAoeBonus: 0.5 } },
      { count: 4, description: '+95% урона по Башням/Замкам и +1.4 к радиусу взрыва (Осадникам)', effects: { classSiegeBonus: 0.95, siegeAoeBonus: 1.4 } },
    ],
  },
];

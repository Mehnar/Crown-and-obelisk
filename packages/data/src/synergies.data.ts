import type { SynergyDef } from './types.js';

export const SYNERGIES: SynergyDef[] = [
  // Factions
  {
    id: 'light',
    kind: 'faction',
    name: 'Союз Света',
    color: '#f5d061',
    tiers: [
      {
        count: 2,
        description: '+15 брони всем союзникам и +12% лечения',
        effects: { allArmor: 15, allHealMult: 0.12 },
      },
      {
        count: 4,
        description: '+30 брони, +25% лечения и регенерация 2.5% HP/сек',
        effects: { allArmor: 30, allHealMult: 0.25, allRegenPct: 0.025 },
      },
    ],
  },
  {
    id: 'dark',
    kind: 'faction',
    name: 'Легион Тьмы',
    color: '#ef5350',
    tiers: [
      {
        count: 2,
        description: '+18% урона всем союзникам',
        effects: { allDamageMult: 0.18 },
      },
      {
        count: 4,
        description: '+38% урона и +18% скорости атаки всем союзникам',
        effects: { allDamageMult: 0.38, allAtkSpeedMult: 0.18 },
      },
    ],
  },
  {
    id: 'undead',
    kind: 'faction',
    name: 'Орда Нежити',
    color: '#66bb6a',
    tiers: [
      {
        count: 2,
        description: '+15% вампиризма и +10% HP всем союзникам',
        effects: { allLifesteal: 0.15, allHpMult: 0.1 },
      },
      {
        count: 4,
        description: '+25% вампиризма; павшие поднимают скелетов',
        effects: {
          allLifesteal: 0.25,
          allHpMult: 0.18,
          skeletonOnCommanderDeath: 1,
          skeletonOnSoldierDeathChance: 0.35,
        },
      },
    ],
  },

  // Classes
  {
    id: 'tank',
    kind: 'class',
    name: 'Танк',
    color: '#78909c',
    tiers: [
      {
        count: 2,
        description: '+18% HP и +15 брони Танкам',
        effects: { classHpMult: 0.18, classArmor: 15 },
      },
      {
        count: 4,
        description: '+38% HP, +30 брони и 20% отражение урона Танкам',
        effects: { classHpMult: 0.38, classArmor: 30, classReflect: 0.2 },
      },
    ],
  },
  {
    id: 'ranged',
    kind: 'class',
    name: 'Стрелок',
    color: '#4fc3f7',
    tiers: [
      {
        count: 2,
        description: '+18% скорости атаки и +1.5 дальности Стрелкам',
        effects: { classAtkSpeedMult: 0.18, classRangeBonus: 1.5 },
      },
      {
        count: 4,
        description: '+36% скорости атаки, +3 дальности и 20% крит (×1.8)',
        effects: {
          classAtkSpeedMult: 0.36,
          classRangeBonus: 3.0,
          classCritChance: 0.2,
          classCritMult: 1.8,
        },
      },
    ],
  },
  {
    id: 'mage',
    kind: 'class',
    name: 'Маг',
    color: '#ba68c8',
    tiers: [
      {
        count: 2,
        description: '+25% силы магии/лечения и -15% перезарядки',
        effects: { spellPowerMult: 0.25, cooldownReduction: 0.15 },
      },
      {
        count: 4,
        description: '+50% силы магии/лечения и +1 заряд Глобальной магии!',
        effects: { spellPowerMult: 0.5, cooldownReduction: 0.25, extraSpellCharges: 1 },
      },
    ],
  },
  {
    id: 'assassin',
    kind: 'class',
    name: 'Убийца',
    color: '#ffb74d',
    tiers: [
      {
        count: 2,
        description: '+22% скорости бега и +20% урона по Командирам',
        effects: { classMoveSpeedMult: 0.22, classCommanderBonus: 0.2 },
      },
      {
        count: 4,
        description: '+35% скорости, +45% по Командирам и +25% по Замкам',
        effects: {
          classMoveSpeedMult: 0.35,
          classCommanderBonus: 0.45,
          classSiegeBonus: 0.25,
        },
      },
    ],
  },
];

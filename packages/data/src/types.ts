export type FactionId = 'light' | 'dark' | 'undead';
export type ClassId = 'tank' | 'ranged' | 'mage' | 'assassin';
export type RouteId = 'center' | 'left' | 'right' | 'guard';
export type SquadTier = 1 | 2 | 3;
export type BranchKey = 'branchA' | 'branchB';
export type ArtifactKind = 'global' | 'commander';

export interface SquadBaseStats {
  hp: number;
  damage: number;
  armor: number;
  range: number;
  speed: number;
  atkCooldown: number;
  aoeRadius?: number;
  lifesteal?: number;
  reflect?: number;
  siegeBonus?: number;
  commanderBonus?: number;
  prioritizeCommander?: boolean;
  healAmount?: number;
  healRadius?: number;
  healCooldown?: number;
  poisonDps?: number;
  poisonDuration?: number;
  slowFactor?: number;
  antiHeal?: number;
  stunDuration?: number;
  knockback?: number;
  summonInterval?: number;
  summonCount?: number;
  summonKind?: 'imp' | 'skeleton';
  summonHp?: number;
  summonDamage?: number;
  fireZoneDps?: number;
  fireZoneRadius?: number;
  fireZoneDuration?: number;
  deathExplodeRatio?: number;
  deathExplodeRadius?: number;
}

export interface BranchModifiers {
  extraSoldiers?: number;
  hpMult?: number;
  damageMult?: number;
  armorBonus?: number;
  rangeBonus?: number;
  speedMult?: number;
  atkSpeedMult?: number;
  aoeRadiusMult?: number;
  aoeRadiusMin?: number;
  lifestealBonus?: number;
  reflectBonus?: number;
  siegeBonusAdd?: number;
  commanderBonusAdd?: number;
  prioritizeCommander?: boolean;
  healMult?: number;
  auraRadiusAdd?: number;
  poisonDpsMult?: number;
  poisonDurationAdd?: number;
  slowFactorAdd?: number;
  antiHealAdd?: number;
  stunDuration?: number;
  knockback?: number;
  summonInterval?: number;
  summonCount?: number;
  summonKind?: 'imp' | 'skeleton';
  summonHp?: number;
  summonDamage?: number;
  fireZoneDps?: number;
  fireZoneRadius?: number;
  fireZoneDuration?: number;
  deathExplodeRatio?: number;
  deathExplodeRadius?: number;
  auraArmorAdd?: number;
  auraDamageMultAdd?: number;
  auraAtkSpeedAdd?: number;
  auraLifestealAdd?: number;
}

export interface BranchDef {
  id: BranchKey;
  name: string;
  description: string;
  modifiers: BranchModifiers;
}

export interface CommanderAuraDef {
  name: string;
  radius: number;
  description: string;
  armor?: number;
  damageMult?: number;
  atkSpeedMult?: number;
  moveSpeedMult?: number;
  lifesteal?: number;
  aoeRadiusMult?: number;
  commanderBonus?: number;
  healPerSec?: number;
  enemyBurnDps?: number;
  enemySlow?: number;
  enemyAntiHeal?: number;
}

export interface SquadDef {
  id: string;
  name: string;
  faction: FactionId;
  classId: ClassId;
  tier: SquadTier;
  cost: number;
  soldierCount: number;
  soldier: SquadBaseStats;
  commanderHpMult: number;
  commanderDmgMult: number;
  commanderArmorBonus: number;
  aura: CommanderAuraDef;
  branchA: BranchDef;
  branchB: BranchDef;
  description: string;
}

export interface SynergyTierDef {
  count: number;
  description: string;
  effects: {
    allArmor?: number;
    allHealMult?: number;
    allRegenPct?: number;
    allDamageMult?: number;
    allAtkSpeedMult?: number;
    allLifesteal?: number;
    allHpMult?: number;
    skeletonOnCommanderDeath?: number;
    skeletonOnSoldierDeathChance?: number;
    classHpMult?: number;
    classArmor?: number;
    classReflect?: number;
    classAtkSpeedMult?: number;
    classRangeBonus?: number;
    classCritChance?: number;
    classCritMult?: number;
    spellPowerMult?: number;
    cooldownReduction?: number;
    extraSpellCharges?: number;
    classMoveSpeedMult?: number;
    classCommanderBonus?: number;
    classSiegeBonus?: number;
  };
}

export interface SynergyDef {
  id: FactionId | ClassId;
  kind: 'faction' | 'class';
  name: string;
  color: string;
  tiers: SynergyTierDef[];
}

export interface ArtifactDef {
  id: string;
  name: string;
  kind: ArtifactKind;
  color: string;
  description: string;
  effects: {
    extraFactionFrom?: FactionId;
    extraFactionTo?: FactionId;
    summonHpMult?: number;
    summonDamageMult?: number;
    deathExplodeRatio?: number;
    deathExplodeRadius?: number;
    roundGoldBonus?: number;
    freeRepositionBonus?: number;
    obeliskDmgMult?: number;
    obeliskArmorBonus?: number;
    obeliskCaptureMult?: number;
    auraRadius?: number;
    auraArmor?: number;
    auraHpMult?: number;
    auraLifesteal?: number;
    auraBurnDps?: number;
    auraAntiHeal?: number;
    auraAtkSpeedMult?: number;
    auraMoveSpeedMult?: number;
    commanderHpMult?: number;
    reflect?: number;
    siegeBonus?: number;
    towerDmgTakenMult?: number;
  };
}

export interface SpellDef {
  id: string;
  faction: FactionId;
  name: string;
  color: string;
  radius: number;
  description: string;
  healBase: number;
  damageBase: number;
  dotDps: number;
  dotDuration: number;
  stunDuration: number;
  slowFactor: number;
  antiHeal: number;
  armorBuff: number;
  buffDuration: number;
}

export interface BalanceConfig {
  startingHp: number;
  startingGold: number;
  maxRoundCastleDamage: number;
  roundBaseGold: number;
  loseStreakGoldPerLoss: number;
  loseStreakGoldMax: number;
  rerollCost: number;
  shopSlots: number;
  benchSlots: number;
  sellRefundRatio: number;
  freeRepositionsPerRound: number;
  extraRepositionCost: number;
  branchCost: number;
  masteryCost: number;
  masteryHpMult: number;
  masteryDamageMult: number;
  artifactDraftRounds: number[];
  planningDurationSec: number;
  battleDurationSec: number;
  roundSummarySec: number;
  suddenDeathStartSec: number;
  suddenDeathMinRadius: number;
  suddenDeathDps: number;
  arenaRadius: number;
  castleRingRadius: number;
  obeliskCaptureRadius: number;
  obeliskCaptureSec: number;
  obeliskStrikeIntervalSec: number;
  obeliskStrikeDamage: number;
  obeliskStrikeGold: number;
  obeliskMaxGoldPerRound: number;
  hornDurationSec: number;
  hornMaxSquads: number;
  poolCountsByTier: Record<SquadTier, number>;
  shopOddsByTownHall: Record<number, Record<SquadTier, number>>;
  townHall: {
    maxLevel: number;
    upgradeCosts: Record<number, number>; // cost to reach key level (2, 3, 4)
    maxSquads: Record<number, number>;
    goldBonus: Record<number, number>;
  };
  fortifications: {
    maxLevel: number;
    upgradeCosts: Record<number, number>; // cost to reach level 2, 3
    towerCount: Record<number, number>;
    towerHp: Record<number, number>;
    towerDamage: Record<number, number>;
    towerRange: number;
    towerAtkCooldown: number;
  };
  guild: {
    maxLevel: number;
    upgradeCosts: Record<number, number>; // cost to reach level 2, 3
    spellPowerMult: Record<number, number>;
  };
}

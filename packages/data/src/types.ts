export type FactionId = 'light' | 'dark' | 'undead';
export type CitadelFactionId = FactionId | 'arcane';

export interface CitadelPassiveDef {
  id: CitadelFactionId;
  name: string;
  shortName: string;
  color: string;
  subtitle: string;
  emblemKind: 'faction' | 'class';
  emblemTarget: FactionId | ClassId;
  emblemSummary: string;
  passiveSummary: string;
  spellId: string;
  startingHpBonus: number;
  fortificationsDiscount: number;
  guildDiscount: number;
  draftOptionsCount: number;
  globalSpellPowerBonus: number;
  openingRushSec: number;
  openingRushMoveSpeedMult: number;
  openingRushAtkSpeedMult: number;
  openingRushArmorBonus: number;
  maxSummonsBonus: number;
  fallenHeroSkeletonCount: number;
}
export type ClassId = 'tank' | 'ranged' | 'mage' | 'assassin' | 'summoner' | 'siege';
export type RouteId = 'center' | 'left' | 'right' | 'guard';
export type MovementType = 'ground' | 'flying';
export type MapObjectKind =
  | 'gold_mine'
  | 'barracks'
  | 'stables'
  | 'mage_tower'
  | 'obelisk_shard'
  | 'magic_carpet';

export interface MapObjectDef {
  id: MapObjectKind;
  name: string;
  shortName: string;
  icon: string;
  color: string;
  spriteId: string;
  description: string;
}

export type WaypointTarget =
  | { kind: 'obelisk' }
  | { kind: 'map_object'; objectId: string }
  | { kind: 'castle'; playerIndex: number }
  | { kind: 'guard' }
  | { kind: 'position'; x: number; z: number };

export type HeroTier = 1 | 2 | 3 | 4 | 5;
export type BranchKey = 'branchA' | 'branchB';
export type ArtifactKind = 'doctrine' | 'item';
export type StarLevel = 1 | 2 | 3;

export interface HeroBaseStats {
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
  heroBonus?: number;
  prioritizeBackline?: boolean;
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
  reviveAllyOnce?: boolean;
  cleaveRatio?: number;
  cleaveRadius?: number;
  cleaveBurnDps?: number;
  cleaveBurnDuration?: number;
  armorShred?: number;
  armorShredDuration?: number;
  factionDamageAuraMinUnique?: number;
  factionDamageAuraFaction?: FactionId;
  factionDamageAuraMult?: number;
  skeletonSummonBonus?: number;
  skeletonStatHpMult?: number;
  skeletonStatDmgMult?: number;
  doubleStrikeChance?: number;
}

export interface BranchModifiers {
  hpMult?: number;
  damageMult?: number;
  armorBonus?: number;
  rangeBonus?: number;
  speedMult?: number;
  atkSpeedMult?: number;
  aoeRadiusMult?: number;
  aoeRadiusMin?: number;
  aoeSecondaryRatio?: number;
  lifestealBonus?: number;
  reflectBonus?: number;
  siegeBonusAdd?: number;
  siegeBonusSet?: number;
  heroBonusAdd?: number;
  prioritizeBackline?: boolean;
  healMult?: number;
  healAmountAdd?: number;
  healCooldownMult?: number;
  auraRadiusAdd?: number;
  poisonDpsAdd?: number;
  poisonDpsMult?: number;
  poisonDurationAdd?: number;
  slowFactorAdd?: number;
  antiHealAdd?: number;
  stunDuration?: number;
  knockback?: number;
  summonInterval?: number;
  summonIntervalMult?: number;
  summonCountAdd?: number;
  summonCount?: number;
  summonKind?: 'imp' | 'skeleton';
  summonHp?: number;
  summonDamage?: number;
  summonStatMult?: number;
  fireZoneDps?: number;
  fireZoneRadius?: number;
  fireZoneDuration?: number;
  deathExplodeRatio?: number;
  deathExplodeRadius?: number;
  auraArmorAdd?: number;
  auraArmorSet?: number;
  auraDamageMultAdd?: number;
  auraAtkSpeedAdd?: number;
  auraLifestealAdd?: number;
  auraEnemyBurnAdd?: number;
  auraEnemySlowAdd?: number;
  auraHealPerSecAdd?: number;
  auraHealPerSecSet?: number;
  auraRadiusSet?: number;
  auraFactionOnly?: FactionId;
  auraHeroesOnly?: boolean;
  auraNonStackingKey?: string;
  reviveAllyOnce?: boolean;
  cleaveRatio?: number;
  cleaveRadiusSet?: number;
  cleaveBurnDps?: number;
  cleaveBurnDuration?: number;
  armorShredSet?: number;
  armorShredDurationSet?: number;
  factionDamageAuraMultSet?: number;
  skeletonSummonBonusSet?: number;
  skeletonStatHpMultAdd?: number;
  skeletonStatDmgMultAdd?: number;
  doubleStrikeChance?: number;
  critChanceAdd?: number;
  critMultAdd?: number;
}

export interface BranchDef {
  id: BranchKey;
  name: string;
  description: string;
  modifiers: BranchModifiers;
}

export interface HeroAuraDef {
  name: string;
  radius: number;
  description: string;
  armor?: number;
  damageMult?: number;
  atkSpeedMult?: number;
  moveSpeedMult?: number;
  lifesteal?: number;
  aoeRadiusMult?: number;
  healPerSec?: number;
  enemyBurnDps?: number;
  enemySlow?: number;
  enemyAntiHeal?: number;
  factionOnly?: FactionId;
  heroesOnly?: boolean;
  nonStackingKey?: string;
}

export interface HeroDef {
  id: string;
  name: string;
  faction: FactionId;
  classes: ClassId[];
  movementType: MovementType;
  tier: HeroTier;
  cost: number;
  stats: HeroBaseStats;
  aura?: HeroAuraDef;
  tier2A: BranchDef;
  tier2B: BranchDef;
  tier3A: BranchDef;
  tier3B: BranchDef;
  description: string;
}

export interface SynergyTierDef {
  count: number;
  description: string;
  effects: {
    factionOnly?: boolean;
    allArmor?: number;
    allHealMult?: number;
    allRegenPct?: number;
    allDamageMult?: number;
    allAtkSpeedMult?: number;
    allLifesteal?: number;
    allHpMult?: number;
    skeletonOnDeathChance?: number;
    classHpMult?: number;
    classArmor?: number;
    classReflect?: number;
    classAtkSpeedMult?: number;
    classRangeBonus?: number;
    classCritChance?: number;
    classCritMult?: number;
    spellPowerMult?: number;
    mageDamageMult?: number;
    mageArmorPen?: number;
    cooldownReduction?: number;
    extraSpellCharges?: number;
    classMoveSpeedMult?: number;
    classHeroBonus?: number;
    classSiegeBonus?: number;
    summonHpMult?: number;
    summonDamageMult?: number;
    siegeAoeBonus?: number;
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
    freeRerollsPerRound?: number;
    castleHpDelta?: number;
    instantGoldBonus?: number;
    allLifesteal?: number;
    eliteMaxBoardSize?: number;
    eliteHpMult?: number;
    eliteDmgMult?: number;
    obeliskDmgMult?: number;
    obeliskArmorBonus?: number;
    obeliskCaptureMult?: number;
    // Item (hero-equipped) effects
    auraRadius?: number;
    auraArmor?: number;
    auraHpMult?: number;
    auraLifesteal?: number;
    auraBurnDps?: number;
    auraAntiHeal?: number;
    auraAtkSpeedMult?: number;
    auraMoveSpeedMult?: number;
    heroHpMult?: number;
    reflect?: number;
    siegeBonus?: number;
    towerDmgTakenMult?: number;
  };
}

export interface SpellDef {
  id: string;
  faction: CitadelFactionId;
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
  armorDebuff?: number;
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
  fieldSlotsCount: number;
  maxSquads: number;
  maxSquadSize: number;
  maxWaypoints: number;
  sellRefundRatio: number;
  freeRepositionsPerRound: number;
  extraRepositionCost: number;
  mergeCount: number;
  starHpMult: Record<StarLevel, number>;
  starDmgMult: Record<StarLevel, number>;
  doctrineDraftRounds: number[];
  itemDraftRounds: number[];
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
  obeliskDmgBonus: number;
  obeliskSpeedBonus: number;
  obeliskSiegeBonus: number;
  mapObjectCaptureRadius: number;
  mapObjectCaptureSec: number;
  goldMineGoldPerRound: number;
  barracksArmorBonus: number;
  barracksDmgMult: number;
  stablesGroundSpeedMult: number;
  mageTowerGlobalSpellMult: number;
  mageTowerMageHealMult: number;
  obeliskShardEndRoundDamage: number;
  meleeEngageRange: number;
  onHitStunChance: number;
  commandOrders: {
    maxCharges: number;
    startingCharges: number;
    rechargeSec: number;
    soleSurvivorRechargeSec: number;
    captureBonusCharge: number;
    soleSurvivorCleanupSec: number;
    marchSpeedBonus: number;
    marchBurstSec: number;
    disengageGraceSec: number;
    retreatSpeedBonus: number;
    attackDmgBonus: number;
    siegeDmgBonus: number;
    interceptRadius: number;
    patrolRadius: number;
    patrolLeashRadius: number;
    guardLeashRadius: number;
  };
  citadelMagic: {
    cooldownSec: number;
    initialCooldownSec: number;
    mageSynergyCdr: number;
  };
  maxSummonsPerPlayer: number;
  poolCountsByTier: Record<HeroTier, number>;
  shopOddsByTownHall: Record<number, Record<HeroTier, number>>;
  townHall: {
    maxLevel: number;
    upgradeCosts: Record<number, number>;
    maxUnits: Record<number, number>;
    goldBonus: Record<number, number>;
  };
  fortifications: {
    maxLevel: number;
    upgradeCosts: Record<number, number>;
    towerCount: Record<number, number>;
    towerHp: Record<number, number>;
    towerArmor: Record<number, number>;
    towerDamage: Record<number, number>;
    towerRange: number;
    towerAtkCooldown: number;
    towerRoundScaleStart: number;
    towerRoundScalePerRound: number;
    towerRoundScaleMax: number;
    towerSlowFactor: Record<number, number>;
    towerSlowDuration: number;
    towerSplashRadius: Record<number, number>;
    towerSplashRatio: number;
    siegeTowerArmorIgnore: number;
  };
  guild: {
    maxLevel: number;
    upgradeCosts: Record<number, number>;
    spellPowerMult: Record<number, number>;
  };
}

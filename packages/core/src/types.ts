import type { BranchKey, CitadelFactionId, ClassId, FactionId, MapObjectKind, MovementType, RouteId, StarLevel, WaypointTarget } from '@crown/data';

export type MatchPhase = 'LOBBY' | 'PLANNING' | 'BATTLE' | 'ROUND_SUMMARY' | 'GAME_OVER';
export type SquadOrderKind =
  | 'obelisk'
  | 'map_object'
  | 'patrol'
  | 'attack_unit'
  | 'assist_squad'
  | 'siege'
  | 'retreat';
export type SquadStatus =
  | 'marching'
  | 'fighting'
  | 'capturing'
  | 'holding'
  | 'retreating'
  | 'assisting'
  | 'idle'
  | 'wiped';

export interface Vec2 {
  x: number;
  z: number;
}

export interface Obstacle {
  id: string;
  x: number;
  z: number;
  radius: number;
  height: number;
  kind: 'rock' | 'pillar' | 'tree';
  q?: number;
  r?: number;
  clusterId?: string;
}

export interface ArenaHexTile {
  q: number;
  r: number;
  x: number;
  z: number;
  elevation: number;
  kind: 'arena' | 'obelisk' | 'castle' | 'slot' | 'river' | 'bridge' | 'object_pad' | 'rock' | 'tree';
  playerIndex?: number;
  sectorIndex?: number;
  objectId?: string;
}

export interface MapBridge {
  id: string;
  q: number;
  r: number;
  x: number;
  z: number;
  angle: number;
  kind: 'obelisk' | 'sector' | 'object';
}

export interface MapObjectPlacement {
  id: string;
  kind: MapObjectKind;
  x: number;
  z: number;
  q: number;
  r: number;
  captureRadius: number;
  betweenPlayers: [number, number];
}

export interface MapObjectRuntimeState {
  id: string;
  kind: MapObjectKind;
  x: number;
  z: number;
  captureRadius: number;
  ownerPlayerId: string | null;
  capturingPlayerId: string | null;
  progress: number;
  contested: boolean;
  capturedAtRound: number | null;
}

export interface DeploymentSlot {
  slotIndex: number; // 0..14 (3 separated 5-hex squad zones)
  squadId: SquadId; // 1 = left, 2 = center, 3 = right
  playerIndex: number;
  row: number; // 0 = front (2 hexes), 1 = back (3 hexes)
  col: number; // 0..1 (front) or 0..2 (back)
  x: number;
  z: number;
  q?: number;
  r?: number;
}

export interface PlayerCorner {
  playerIndex: number;
  angle: number;
  castlePos: Vec2;
  towerPositions: [Vec2, Vec2];
  slots: DeploymentSlot[];
}

export interface ArenaMap {
  seed: number;
  playerCount: number;
  round: number;
  obstacleLayoutIndex: number;
  arenaRadius: number;
  hexRadius: number;
  hexTiles: ArenaHexTile[];
  obeliskPos: Vec2;
  obeliskCaptureRadius: number;
  corners: PlayerCorner[];
  obstacles: Obstacle[];
  bridges: MapBridge[];
  mapObjects: MapObjectPlacement[];
}

export type SquadId = 1 | 2 | 3;

export interface HeroInstance {
  uid: string;
  defId: string;
  star: StarLevel;
  slotIndex: number | null; // 0..14 on field (maps directly to Squad 1/2/3), null if on bench
  benchIndex: number | null; // 0..6 on bench, null if on field
  route: RouteId;
  waypoints: WaypointTarget[]; // single starting order synced with squadOrders[squadId]
  squadId?: SquadId | null; // derived automatically from slotIndex (1..3)
  tier2Branch: BranchKey | null; // unlocked at 2★
  tier3Branch: BranchKey | null; // unlocked at 3★
  artifactId: string | null; // equipped Hero Item
  investedGold: number;
  purchasedThisRound: boolean;
}

export interface GhostHeroSnapshot {
  uid: string;
  defId: string;
  star: StarLevel;
  slotIndex: number;
  route: RouteId;
  waypoints: WaypointTarget[];
  tier2Branch: BranchKey | null;
  tier3Branch: BranchKey | null;
  artifactId: string | null;
}

export interface PendingDraft {
  kind: 'doctrine' | 'item';
  options: string[];
}

export interface ActiveSynergyInfo {
  id: FactionId | ClassId;
  kind: 'faction' | 'class';
  count: number;
  activeTierCount: number | null;
  nextTierCount: number;
  description: string;
}

export interface FactionSynergyBonus {
  armor: number;
  healMult: number;
  regenPct: number;
  damageMult: number;
  atkSpeedMult: number;
  lifesteal: number;
  hpMult: number;
  skeletonOnDeathChance: number;
}

export interface ComputedPlayerSynergies {
  uniqueHeroCount: number;
  factionCounts: Record<FactionId, number>;
  classCounts: Record<ClassId, number>;
  activeList: ActiveSynergyInfo[];
  dominantFaction: FactionId;
  spellFaction: CitadelFactionId;
  citadelEmblemActive: boolean;
  factionBonuses: Record<FactionId, FactionSynergyBonus>;
  allArmor: number;
  allHealMult: number;
  allRegenPct: number;
  allDamageMult: number;
  allAtkSpeedMult: number;
  allLifesteal: number;
  allHpMult: number;
  skeletonOnDeathChance: number;
  tankHpMult: number;
  tankArmor: number;
  tankReflect: number;
  rangedAtkSpeedMult: number;
  rangedRangeBonus: number;
  rangedCritChance: number;
  rangedCritMult: number;
  spellPowerMult: number;
  mageDamageMult: number;
  mageArmorPen: number;
  cooldownReduction: number;
  extraSpellCharges: number;
  assassinMoveSpeedMult: number;
  assassinHeroBonus: number;
  assassinSiegeBonus: number;
  summonerHpMult: number;
  summonerDmgMult: number;
  siegeBonus: number;
  siegeAoeBonus: number;
}

export interface PlayerState {
  id: string;
  name: string;
  playerIndex: number;
  color: string;
  cosmeticFaction: FactionId;
  citadelFaction: CitadelFactionId;
  isBot: boolean;
  connected: boolean;
  alive: boolean;
  hp: number;
  gold: number;
  townHallLevel: number;
  fortificationsLevel: number;
  guildLevel: number;
  loseStreak: number;
  ready: boolean;
  shop: (string | null)[];
  heroes: HeroInstance[];
  squadOrders: Record<SquadId, WaypointTarget>;
  doctrines: string[];
  itemInventory: string[];
  pendingDraft: PendingDraft | null;
  freeRepositionsLeft: number;
  freeRerollsLeft: number;
  lastMergedUid: string | null;
  mergeSeq: number;
  lastRoundGoldEarned: number;
  lastRoundObeliskGold: number;
  lastRoundDamageTaken: number;
  lastRoundDeployment: GhostHeroSnapshot[];
  eliminatedAtRound: number | null;
}

export type UnitRole = 'hero' | 'summon';

export interface UnitEntity {
  id: string;
  playerId: string;
  playerIndex: number;
  heroUid: string;
  heroDefId: string;
  star: StarLevel;
  tier2Branch: BranchKey | null;
  tier3Branch: BranchKey | null;
  artifactId: string | null;
  faction: FactionId;
  effectiveFactions: FactionId[];
  primaryClass: ClassId;
  classes: ClassId[];
  role: UnitRole;
  summonKind?: 'imp' | 'skeleton';
  route: RouteId;
  squadId: SquadId | null;
  baseMovementType: MovementType;
  isFlying: boolean;
  waypoints: WaypointTarget[];
  waypointIndex: number;
  cachedPath?: Vec2[];
  cachedPathGoalKey?: string;
  cachedPathRepathTimer?: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  facing: number;
  hp: number;
  maxHp: number;
  baseMaxHp: number;
  damage: number;
  armor: number;
  range: number;
  speed: number;
  atkCooldown: number;
  atkTimer: number;
  aoeRadius: number;
  aoeSecondaryRatio?: number;
  cleaveRatio: number;
  cleaveRadius: number;
  cleaveBurnDps: number;
  cleaveBurnDuration: number;
  armorShred: number;
  armorShredDuration: number;
  lifesteal: number;
  reflect: number;
  siegeBonus: number;
  heroBonus: number;
  prioritizeBackline: boolean;
  doubleStrikeChance: number;
  reviveAllyOnce: boolean;
  revivedUsed: boolean;
  healAmount: number;
  healRadius: number;
  healCooldown: number;
  healTimer: number;
  poisonDps: number;
  poisonDuration: number;
  slowFactor: number;
  antiHeal: number;
  stunDurationOnHit: number;
  knockbackOnHit: number;
  fireZoneDps: number;
  fireZoneRadius: number;
  fireZoneDuration: number;
  deathExplodeRatio: number;
  deathExplodeRadius: number;
  towerDmgTakenMult: number;
  auraRadius: number;
  auraArmor: number;
  auraDamageMult: number;
  auraAtkSpeedMult: number;
  auraMoveSpeedMult: number;
  auraLifesteal: number;
  auraAoeRadiusMult: number;
  auraHealPerSec: number;
  auraEnemyBurnDps: number;
  auraEnemySlow: number;
  auraEnemyAntiHeal: number;
  auraHpMult: number;
  auraFactionOnly?: FactionId;
  auraHeroesOnly: boolean;
  auraNonStackingKey?: string;
  factionDamageAuraMinUnique: number;
  factionDamageAuraFaction?: FactionId;
  factionDamageAuraMult: number;
  skeletonSummonBonus: number;
  skeletonStatHpMult: number;
  skeletonStatDmgMult: number;
  summonInterval: number;
  summonTimer: number;
  summonCount: number;
  summonKindSpawn?: 'imp' | 'skeleton';
  summonHp: number;
  summonDamage: number;
  stunTimer: number;
  poisonTimer: number;
  poisonDotDps: number;
  burnTimer: number;
  burnDotDps: number;
  armorDebuffTimer: number;
  armorDebuffAmount: number;
  slowTimer: number;
  slowAmount: number;
  antiHealTimer: number;
  antiHealAmount: number;
  armorBuffTimer: number;
  armorBuffAmount: number;
  alive: boolean;
  attackSeq: number;
  orderBurstTimer: number;
  armorPen: number;
  targetId: string | null;
  frameArmorBonus: number;
  frameDmgMult: number;
  frameAtkSpeedMult: number;
  frameMoveSpeedMult: number;
  frameLifestealBonus: number;
  frameAoeMult: number;
  frameHpMultBonus: number;
  frameAntiHeal: number;
  frameSlow: number;
  radius: number;
  critChance: number;
  critMult: number;
  lifespanTimer?: number;
}

export interface TowerEntity {
  id: string;
  playerId: string;
  playerIndex: number;
  level: number;
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  armor: number;
  damage: number;
  range: number;
  atkCooldown: number;
  atkTimer: number;
  slowFactor: number;
  splashRadius: number;
  splashRatio: number;
  alive: boolean;
}

export interface CastleEntity {
  id: string;
  playerId: string;
  playerIndex: number;
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  roundDamageTaken: number;
  shieldActive: boolean;
  alive: boolean;
}

export interface ObeliskState {
  x: number;
  z: number;
  captureRadius: number;
  ownerPlayerId: string | null;
  capturingPlayerId: string | null;
  progress: number;
  contested: boolean;
  strikeTimer: number;
  goldEarnedThisRound: Record<string, number>;
}

export interface ProjectileEntity {
  id: string;
  playerId: string;
  playerIndex: number;
  sourceUnitId: string;
  kind: 'arrow' | 'bolt' | 'fireball' | 'bomb' | 'light' | 'boulder' | 'tower';
  x: number;
  z: number;
  startX: number;
  startZ: number;
  vx: number;
  vz: number;
  targetX: number;
  targetZ: number;
  targetId: string | null;
  targetKind: 'unit' | 'tower' | 'castle' | 'ground';
  speed: number;
  damage: number;
  aoeRadius: number;
  aoeSecondaryRatio?: number;
  isCrit: boolean;
  color: string;
  poisonDps: number;
  poisonDuration: number;
  slowFactor: number;
  slowDuration?: number;
  antiHeal: number;
  stunDuration: number;
  fireZoneDps: number;
  fireZoneRadius: number;
  fireZoneDuration: number;
  siegeBonus: number;
  towerArmorIgnore?: number;
  armorPen?: number;
  heroBonus: number;
  lifesteal: number;
  fromTower: boolean;
  fromSummon?: boolean;
}

export interface ZoneEffect {
  id: string;
  playerId: string;
  playerIndex: number;
  kind: 'fire' | 'plague' | 'dawn' | 'meteor_burn' | 'frost';
  x: number;
  z: number;
  radius: number;
  remainingSec: number;
  durationSec: number;
  dps: number;
  slowFactor: number;
  antiHeal: number;
  armorDebuff?: number;
  color: string;
  tickTimer: number;
}

export type VfxEventType =
  | 'obelisk_lightning'
  | 'object_captured'
  | 'shard_strike'
  | 'squad_order'
  | 'spell_cast'
  | 'hero_died'
  | 'revive'
  | 'explosion'
  | 'summon'
  | 'castle_hit'
  | 'castle_shield'
  | 'charge_gain'
  | 'heal_pulse'
  | 'gold_gain'
  | 'player_eliminated'
  | 'damage_num';

export interface VfxEvent {
  type: VfxEventType;
  playerId?: string;
  playerIndex?: number;
  x: number;
  z: number;
  targetX?: number;
  targetZ?: number;
  radius?: number;
  amount?: number;
  spellId?: string;
  color?: string;
  text?: string;
  isCrit?: boolean;
  squadId?: SquadId;
  orderKind?: SquadOrderKind;
}

export interface HeroDamageStat {
  heroUid: string;
  defId: string;
  star: StarLevel;
  playerId: string;
  playerIndex: number;
  damage: number;
  healing: number;
  kills: number;
}

export interface SquadBattleOrder {
  kind: SquadOrderKind;
  x: number;
  z: number;
  objectId?: string;
  targetUnitId?: string;
  targetTowerId?: string;
  targetPlayerId?: string;
  targetPlayerIndex?: number;
  targetSquadId?: SquadId;
  issuedAtSec: number;
  burstUntilSec: number;
  disengageUntilSec: number;
}

export interface SquadBattleState {
  id: string; // `${playerId}_sq${squadId}`
  playerId: string;
  playerIndex: number;
  squadId: SquadId;
  initialHeroCount: number;
  aliveHeroCount: number;
  aliveUnitCount: number;
  hp: number;
  maxHp: number;
  centroidX: number;
  centroidZ: number;
  order: SquadBattleOrder;
  status: SquadStatus;
  objectiveCompleted: boolean;
  holdAnchor: Vec2 | null;
  holdRadius: number;
  leashRadius: number;
  label: string;
}

export interface CompactSquadFrame {
  squadId: SquadId;
  playerId: string;
  playerIndex: number;
  initialHeroCount: number;
  aliveHeroCount: number;
  aliveUnitCount: number;
  hp: number;
  maxHp: number;
  x: number;
  z: number;
  status: SquadStatus;
  orderKind: SquadOrderKind;
  targetX: number;
  targetZ: number;
  objectId?: string;
  targetSquadId?: SquadId;
  targetPlayerIndex?: number;
  holdX?: number;
  holdZ?: number;
  holdRadius?: number;
  objectiveCompleted: boolean;
  label: string;
  heroDefIds: string[];
}

export interface BattlePlayerControls {
  commandCharges: number;
  maxCommandCharges: number;
  commandRechargeTimer: number;
  commandRechargeDuration: number;
  spellReady: boolean;
  spellCooldownRemaining: number;
  spellCooldownTotal: number;
  spellChargesLeft: number;
  spellMaxCharges: number;
  spellId: string;
  spellFaction: CitadelFactionId;
  fallenHeroSkeletonsRemaining: number;
  canEndRoundEarly: boolean;
}

export interface BattleState {
  round: number;
  elapsedSec: number;
  suddenDeathRadius: number;
  suddenDeathActive: boolean;
  suddenDeathVfxTimer: number;
  siegeRushTimer: number | null;
  obeliskFinishingCapture: boolean;
  soleSurvivorRefilledPlayerId?: string | null;
  soleSurvivorDeadlineSec?: number | null;
  units: UnitEntity[];
  squads: SquadBattleState[];
  towers: TowerEntity[];
  castles: CastleEntity[];
  obelisk: ObeliskState;
  mapObjects: MapObjectRuntimeState[];
  projectiles: ProjectileEntity[];
  zones: ZoneEffect[];
  controls: Record<string, BattlePlayerControls>;
  damageByHero: Record<string, HeroDamageStat>;
  vfxQueue: VfxEvent[];
  finished: boolean;
  winnerSurvivorId: string | null;
}

export interface RoundSummary {
  round: number;
  survivorPlayerId: string | null;
  obeliskOwnerId: string | null;
  damageStats: HeroDamageStat[];
  playerDeltas: Array<{
    playerId: string;
    playerIndex: number;
    color: string;
    name: string;
    hpBefore: number;
    hpAfter: number;
    damageTaken: number;
    goldEarned: number;
    obeliskGold: number;
    goldMineGold: number;
    shardDamageTaken: number;
    eliminated: boolean;
    activeSynergies: ActiveSynergyInfo[];
  }>;
}

export interface MatchState {
  seed: number;
  round: number;
  phase: MatchPhase;
  phaseTimerSec: number;
  playerCount: number;
  players: PlayerState[];
  pool: Record<string, number>;
  map: ArenaMap;
  mapObjectStates: MapObjectRuntimeState[];
  battle: BattleState | null;
  lastSummary: RoundSummary | null;
  winnerId: string | null;
  uidCounter: number;
}

export interface PublicEnemyView {
  id: string;
  name: string;
  playerIndex: number;
  color: string;
  cosmeticFaction: FactionId;
  citadelFaction: CitadelFactionId;
  isBot: boolean;
  connected: boolean;
  alive: boolean;
  hp: number;
  gold: number;
  townHallLevel: number;
  fortificationsLevel: number;
  guildLevel: number;
  ready: boolean;
  heroCountOnField: number;
  doctrines: string[];
  synergies: ActiveSynergyInfo[];
  dominantFaction: FactionId;
  spellFaction: CitadelFactionId;
  lastRoundDeployment: GhostHeroSnapshot[];
  eliminatedAtRound: number | null;
}

export interface ClientSnapshot {
  round: number;
  phase: MatchPhase;
  phaseTimerSec: number;
  playerCount: number;
  map: ArenaMap;
  mapObjectStates: MapObjectRuntimeState[];
  self: PlayerState & {
    synergies: ComputedPlayerSynergies;
  };
  players: PublicEnemyView[];
  lastSummary: RoundSummary | null;
  winnerId: string | null;
  battleControls: Record<string, BattlePlayerControls> | null;
}

export interface CompactUnitFrame {
  id: string;
  playerId: string;
  playerIndex: number;
  heroUid: string;
  heroDefId: string;
  star: StarLevel;
  tier2Branch: BranchKey | null;
  tier3Branch: BranchKey | null;
  artifactId: string | null;
  faction: FactionId;
  classId: ClassId;
  role: UnitRole;
  summonKind?: 'imp' | 'skeleton';
  squadId: SquadId | null;
  isFlying: boolean;
  x: number;
  z: number;
  facing: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  auraRadius: number;
  stunned: boolean;
  attackSeq: number;
}

export interface BattleFrame {
  elapsedSec: number;
  suddenDeathRadius: number;
  suddenDeathActive: boolean;
  siegeRushActive: boolean;
  siegeRushSec: number | null;
  obeliskFinishingCapture: boolean;
  obelisk: {
    ownerPlayerId: string | null;
    capturingPlayerId: string | null;
    progress: number;
    contested: boolean;
    strikeTimer: number;
  };
  squads: CompactSquadFrame[];
  mapObjects: Array<{
    id: string;
    kind: MapObjectKind;
    ownerPlayerId: string | null;
    capturingPlayerId: string | null;
    progress: number;
    contested: boolean;
    capturedAtRound: number | null;
  }>;
  units: CompactUnitFrame[];
  towers: Array<{
    id: string;
    playerIndex: number;
    x: number;
    z: number;
    hp: number;
    maxHp: number;
    alive: boolean;
  }>;
  castles: Array<{
    id: string;
    playerIndex: number;
    x: number;
    z: number;
    hp: number;
    maxHp: number;
    roundDamageTaken: number;
    shieldActive: boolean;
    alive: boolean;
  }>;
  projectiles: Array<{
    id: string;
    kind: ProjectileEntity['kind'];
    x: number;
    z: number;
    vx: number;
    vz: number;
    progress: number;
    color: string;
    aoeRadius: number;
  }>;
  zones: Array<{
    id: string;
    kind: ZoneEffect['kind'];
    x: number;
    z: number;
    radius: number;
    color: string;
    alpha: number;
  }>;
  damageStats: HeroDamageStat[];
  controls: Record<string, BattlePlayerControls>;
  events: VfxEvent[];
}

export type PlanningCommand =
  | { type: 'reroll_shop' }
  | { type: 'buy_hero'; shopIndex: number }
  | { type: 'sell_hero'; heroUid: string }
  | { type: 'place_hero'; heroUid: string; slotIndex: number }
  | { type: 'move_to_bench'; heroUid: string }
  | { type: 'set_route'; heroUid: string; route: RouteId }
  | { type: 'set_squad_order'; squadId: SquadId; target: WaypointTarget }
  | { type: 'set_waypoints'; heroUids: string[]; waypoints: WaypointTarget[]; detachFromSquad?: boolean; autoFormSquad?: boolean }
  | { type: 'choose_evolution'; heroUid: string; star: 2 | 3; branch: BranchKey }
  | { type: 'upgrade_town_hall' }
  | { type: 'upgrade_fortifications' }
  | { type: 'upgrade_guild' }
  | { type: 'pick_draft_artifact'; artifactId: string }
  | { type: 'equip_item'; heroUid: string; artifactId: string }
  | { type: 'unequip_item'; heroUid: string }
  | { type: 'set_ready'; ready: boolean };

export type BattleCommand =
  | {
      type: 'order_squad';
      squadId: SquadId;
      x: number;
      z: number;
      targetId?: string;
      targetKind?: 'unit' | 'ally_squad' | 'tower' | 'castle' | 'map_object' | 'obelisk' | 'own_castle' | 'ground';
      targetSquadId?: SquadId;
    }
  | { type: 'cast_spell'; x: number; z: number }
  | { type: 'end_battle_early' };

export interface CommandResult {
  ok: boolean;
  error?: string;
}

import type { BranchKey, ClassId, FactionId, RouteId } from '@crown/data';

export type MatchPhase = 'LOBBY' | 'PLANNING' | 'BATTLE' | 'ROUND_SUMMARY' | 'GAME_OVER';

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
}

export interface DeploymentSlot {
  slotIndex: number;
  playerIndex: number;
  x: number;
  z: number;
}

export interface PlayerCorner {
  playerIndex: number;
  angle: number;
  castlePos: Vec2;
  towerPositions: [Vec2, Vec2];
  slots: DeploymentSlot[];
}

export interface ArenaMap {
  playerCount: number;
  round: number;
  obstacleLayoutIndex: number;
  arenaRadius: number;
  obeliskPos: Vec2;
  obeliskCaptureRadius: number;
  corners: PlayerCorner[];
  obstacles: Obstacle[];
}

export interface SquadInstance {
  uid: string;
  defId: string;
  slotIndex: number | null; // 0..5 on field, null if on bench
  benchIndex: number | null; // 0..1 on bench, null if on field
  route: RouteId;
  branch: BranchKey | null;
  mastery: boolean;
  artifactId: string | null;
  investedGold: number;
  purchasedThisRound: boolean;
}

export interface GhostSquadSnapshot {
  uid: string;
  defId: string;
  slotIndex: number;
  route: RouteId;
  branch: BranchKey | null;
  mastery: boolean;
  artifactId: string | null;
}

export interface ActiveSynergyInfo {
  id: FactionId | ClassId;
  kind: 'faction' | 'class';
  count: number;
  activeTierCount: number | null; // null if inactive, else 2 or 4
  description: string;
}

export interface ComputedPlayerSynergies {
  factionCounts: Record<FactionId, number>;
  classCounts: Record<ClassId, number>;
  activeList: ActiveSynergyInfo[];
  dominantFaction: FactionId;
  allArmor: number;
  allHealMult: number;
  allRegenPct: number;
  allDamageMult: number;
  allAtkSpeedMult: number;
  allLifesteal: number;
  allHpMult: number;
  skeletonOnCommanderDeath: number;
  skeletonOnSoldierDeathChance: number;
  tankHpMult: number;
  tankArmor: number;
  tankReflect: number;
  rangedAtkSpeedMult: number;
  rangedRangeBonus: number;
  rangedCritChance: number;
  rangedCritMult: number;
  spellPowerMult: number;
  cooldownReduction: number;
  extraSpellCharges: number;
  assassinMoveSpeedMult: number;
  assassinCommanderBonus: number;
  assassinSiegeBonus: number;
}

export interface PlayerState {
  id: string;
  name: string;
  playerIndex: number;
  color: string;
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
  squads: SquadInstance[];
  globalRelics: string[];
  artifactInventory: string[]; // unequipped commander artifacts
  pendingDraft: string[] | null;
  freeRepositionsLeft: number;
  lastRoundGoldEarned: number;
  lastRoundObeliskGold: number;
  lastRoundDamageTaken: number;
  lastRoundDeployment: GhostSquadSnapshot[];
  eliminatedAtRound: number | null;
}

export type UnitRole = 'soldier' | 'commander' | 'summon';

export interface UnitEntity {
  id: string;
  playerId: string;
  playerIndex: number;
  squadUid: string;
  squadDefId: string;
  branch: BranchKey | null;
  mastery: boolean;
  artifactId: string | null;
  faction: FactionId;
  classId: ClassId;
  role: UnitRole;
  summonKind?: 'imp' | 'skeleton';
  route: RouteId;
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
  lifesteal: number;
  reflect: number;
  siegeBonus: number;
  commanderBonus: number;
  prioritizeCommander: boolean;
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
  // Commander aura & summon stats
  auraRadius: number;
  auraArmor: number;
  auraDamageMult: number;
  auraAtkSpeedMult: number;
  auraMoveSpeedMult: number;
  auraLifesteal: number;
  auraAoeRadiusMult: number;
  auraCommanderBonus: number;
  auraHealPerSec: number;
  auraEnemyBurnDps: number;
  auraEnemySlow: number;
  auraEnemyAntiHeal: number;
  auraHpMult: number;
  summonInterval: number;
  summonTimer: number;
  summonCount: number;
  summonKindSpawn?: 'imp' | 'skeleton';
  summonHp: number;
  summonDamage: number;
  // Status effects (ticking timers)
  stunTimer: number;
  poisonTimer: number;
  poisonDotDps: number;
  slowTimer: number;
  slowAmount: number;
  antiHealTimer: number;
  antiHealAmount: number;
  armorBuffTimer: number;
  armorBuffAmount: number;
  // Live state
  alive: boolean;
  commanderAlive: boolean;
  attackSeq: number;
  rallyTarget: Vec2 | null;
  rallyTimer: number;
  targetId: string | null;
  // Frame-computed aura bonuses
  frameArmorBonus: number;
  frameDmgMult: number;
  frameAtkSpeedMult: number;
  frameMoveSpeedMult: number;
  frameLifestealBonus: number;
  frameAoeMult: number;
  frameCommanderBonus: number;
  frameHpMultBonus: number;
  frameAntiHeal: number;
  frameSlow: number;
  radius: number;
  critChance: number;
  critMult: number;
}

export interface TowerEntity {
  id: string;
  playerId: string;
  playerIndex: number;
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  damage: number;
  range: number;
  atkCooldown: number;
  atkTimer: number;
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
  progress: number; // 0..1
  contested: boolean;
  strikeTimer: number;
  goldEarnedThisRound: Record<string, number>;
}

export interface ProjectileEntity {
  id: string;
  playerId: string;
  playerIndex: number;
  sourceUnitId: string;
  kind: 'arrow' | 'bolt' | 'fireball' | 'bomb' | 'light' | 'tower';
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
  isCrit: boolean;
  color: string;
  poisonDps: number;
  poisonDuration: number;
  slowFactor: number;
  antiHeal: number;
  fireZoneDps: number;
  fireZoneRadius: number;
  fireZoneDuration: number;
  siegeBonus: number;
  commanderBonus: number;
  lifesteal: number;
  fromTower: boolean;
}

export interface ZoneEffect {
  id: string;
  playerId: string;
  playerIndex: number;
  kind: 'fire' | 'plague' | 'dawn' | 'meteor_burn';
  x: number;
  z: number;
  radius: number;
  remainingSec: number;
  durationSec: number;
  dps: number;
  slowFactor: number;
  antiHeal: number;
  color: string;
  tickTimer: number;
}

export type VfxEventType =
  | 'obelisk_lightning'
  | 'horn'
  | 'spell_cast'
  | 'commander_died'
  | 'explosion'
  | 'summon'
  | 'castle_hit'
  | 'castle_shield'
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
}

export interface SquadDamageStat {
  squadUid: string;
  defId: string;
  playerId: string;
  playerIndex: number;
  damage: number;
  healing: number;
  kills: number;
}

export interface BattlePlayerControls {
  hornUsed: boolean;
  spellChargesLeft: number;
  spellId: string;
  spellFaction: FactionId;
}

export interface BattleState {
  round: number;
  elapsedSec: number;
  suddenDeathRadius: number;
  suddenDeathActive: boolean;
  siegeRushTimer: number | null;
  units: UnitEntity[];
  towers: TowerEntity[];
  castles: CastleEntity[];
  obelisk: ObeliskState;
  projectiles: ProjectileEntity[];
  zones: ZoneEffect[];
  controls: Record<string, BattlePlayerControls>;
  damageBySquad: Record<string, SquadDamageStat>;
  vfxQueue: VfxEvent[];
  finished: boolean;
  winnerSurvivorId: string | null;
}

export interface RoundSummary {
  round: number;
  survivorPlayerId: string | null;
  obeliskOwnerId: string | null;
  damageStats: SquadDamageStat[];
  playerDeltas: Array<{
    playerId: string;
    name: string;
    hpBefore: number;
    hpAfter: number;
    damageTaken: number;
    goldEarned: number;
    obeliskGold: number;
    eliminated: boolean;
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
  isBot: boolean;
  connected: boolean;
  alive: boolean;
  hp: number;
  gold: number;
  townHallLevel: number;
  fortificationsLevel: number;
  guildLevel: number;
  ready: boolean;
  squadCountOnField: number;
  globalRelics: string[];
  synergies: ActiveSynergyInfo[];
  lastRoundDeployment: GhostSquadSnapshot[];
  eliminatedAtRound: number | null;
}

export interface ClientSnapshot {
  round: number;
  phase: MatchPhase;
  phaseTimerSec: number;
  playerCount: number;
  map: ArenaMap;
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
  squadUid: string;
  squadDefId: string;
  branch: BranchKey | null;
  mastery: boolean;
  artifactId: string | null;
  faction: FactionId;
  classId: ClassId;
  role: UnitRole;
  summonKind?: 'imp' | 'skeleton';
  x: number;
  z: number;
  facing: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  commanderAlive: boolean;
  auraRadius: number;
  stunned: boolean;
  attackSeq: number;
}

export interface BattleFrame {
  elapsedSec: number;
  suddenDeathRadius: number;
  suddenDeathActive: boolean;
  obelisk: {
    ownerPlayerId: string | null;
    capturingPlayerId: string | null;
    progress: number;
    contested: boolean;
  };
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
  damageStats: SquadDamageStat[];
  controls: Record<string, BattlePlayerControls>;
  events: VfxEvent[];
}

export type PlanningCommand =
  | { type: 'reroll_shop' }
  | { type: 'buy_squad'; shopIndex: number }
  | { type: 'sell_squad'; squadUid: string }
  | { type: 'place_squad'; squadUid: string; slotIndex: number }
  | { type: 'move_to_bench'; squadUid: string }
  | { type: 'set_route'; squadUid: string; route: RouteId }
  | { type: 'choose_branch'; squadUid: string; branch: BranchKey }
  | { type: 'upgrade_mastery'; squadUid: string }
  | { type: 'upgrade_town_hall' }
  | { type: 'upgrade_fortifications' }
  | { type: 'upgrade_guild' }
  | { type: 'pick_draft_artifact'; artifactId: string }
  | { type: 'equip_artifact'; squadUid: string; artifactId: string }
  | { type: 'unequip_artifact'; squadUid: string }
  | { type: 'set_ready'; ready: boolean };

export type BattleCommand =
  | { type: 'cast_horn'; x: number; z: number }
  | { type: 'cast_spell'; x: number; z: number };

export interface CommandResult {
  ok: boolean;
  error?: string;
}

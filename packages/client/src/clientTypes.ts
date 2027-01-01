import type { BranchKey, CitadelFactionId, ClassId, FactionId, MapObjectKind, RouteId, StarLevel, WaypointTarget } from '@crown/data';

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
  slotIndex: number;
  squadId: SquadId;
  playerIndex: number;
  row: number;
  col: number;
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
  slotIndex: number | null;
  benchIndex: number | null;
  route: RouteId;
  waypoints: WaypointTarget[];
  squadId?: SquadId | null;
  tier2Branch: BranchKey | null;
  tier3Branch: BranchKey | null;
  artifactId: string | null;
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
  citadelEmblemActive?: boolean;
  factionBonuses?: Record<FactionId, FactionSynergyBonus>;
  allArmor?: number;
  allHealMult?: number;
  allRegenPct?: number;
  allDamageMult?: number;
  allAtkSpeedMult?: number;
  allLifesteal?: number;
  allHpMult?: number;
  tankHpMult?: number;
  tankArmor?: number;
  tankReflect?: number;
  rangedAtkSpeedMult?: number;
  rangedRangeBonus?: number;
  rangedCritChance?: number;
  rangedCritMult?: number;
  assassinMoveSpeedMult?: number;
  siegeBonus?: number;
  siegeAoeBonus?: number;
  mageDamageMult?: number;
  mageArmorPen?: number;
  extraSpellCharges: number;
}

export interface SelfPlayerState {
  id: string;
  name: string;
  playerIndex: number;
  color: string;
  cosmeticFaction: FactionId;
  citadelFaction: CitadelFactionId;
  isBot: boolean;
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
  squadOrders?: Record<SquadId, WaypointTarget>;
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
  eliminatedAtRound: number | null;
  synergies: ComputedPlayerSynergies;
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

export interface InspectedUnitInfo {
  kind: 'own_hero' | 'enemy_ghost' | 'battle_unit';
  heroUid: string;
  unitId?: string;
  squadId?: SquadId | null;
  defId: string;
  playerId: string;
  playerIndex: number;
  isEnemy: boolean;
  star: StarLevel;
  tier2Branch: BranchKey | null;
  tier3Branch: BranchKey | null;
  artifactId: string | null;
  hp?: number;
  maxHp?: number;
  route?: RouteId;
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
  fallenHeroSkeletonsRemaining?: number;
  canEndRoundEarly: boolean;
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

export interface ClientSnapshot {
  round: number;
  phase: MatchPhase;
  phaseTimerSec: number;
  playerCount: number;
  map: ArenaMap;
  mapObjectStates: MapObjectRuntimeState[];
  self: SelfPlayerState;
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
  role: 'hero' | 'summon';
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

export interface VfxEvent {
  type:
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
    kind: string;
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
    kind: string;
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

export interface LobbyPlayerSlot {
  slotIndex: number;
  playerId: string | null;
  name: string;
  faction: CitadelFactionId;
  isBot: boolean;
  connected: boolean;
  isHost: boolean;
  ready: boolean;
  inLobby: boolean;
}

export interface LobbyState {
  roomCode: string;
  playerCount: number;
  hostPlayerId: string;
  started: boolean;
  slots: LobbyPlayerSlot[];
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

export interface PauseState {
  status: 'running' | 'counting_down' | 'paused' | 'resuming';
  mode: 'solo' | 'online';
  pausedByPlayerId: string | null;
  pausedByName: string | null;
  countdownSec: number;
  pausedElapsedSec: number;
  unpauseLockedSec: number;
  maxPauseRemainingSec: number;
  hasDisconnectedHuman: boolean;
}

export type S2CMessage =
  | { type: 'joined'; roomCode: string; playerId: string; sessionToken: string; lobby: LobbyState }
  | { type: 'lobby_update'; lobby: LobbyState }
  | { type: 'snapshot'; snapshot: ClientSnapshot }
  | { type: 'battle_frame'; frame: BattleFrame }
  | { type: 'emote_dance'; playerId: string; playerIndex: number; playerName: string; danceIndex: number; phrase: string }
  | { type: 'pause_state'; pause: PauseState }
  | { type: 'toast'; level: 'info' | 'warn' | 'error'; text: string }
  | { type: 'reconnect_expired' }
  | { type: 'pong' };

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
  slotIndex: number | null;
  benchIndex: number | null;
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
  activeTierCount: number | null;
  description: string;
}

export interface ComputedPlayerSynergies {
  factionCounts: Record<FactionId, number>;
  classCounts: Record<ClassId, number>;
  activeList: ActiveSynergyInfo[];
  dominantFaction: FactionId;
  extraSpellCharges: number;
}

export interface SelfPlayerState {
  id: string;
  name: string;
  playerIndex: number;
  color: string;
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
  squads: SquadInstance[];
  globalRelics: string[];
  artifactInventory: string[];
  pendingDraft: string[] | null;
  freeRepositionsLeft: number;
  lastRoundGoldEarned: number;
  lastRoundObeliskGold: number;
  lastRoundDamageTaken: number;
  synergies: ComputedPlayerSynergies;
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

export interface BattlePlayerControls {
  hornUsed: boolean;
  spellChargesLeft: number;
  spellId: string;
  spellFaction: FactionId;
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

export interface ClientSnapshot {
  round: number;
  phase: MatchPhase;
  phaseTimerSec: number;
  playerCount: number;
  map: ArenaMap;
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
  squadUid: string;
  squadDefId: string;
  branch: BranchKey | null;
  mastery: boolean;
  artifactId: string | null;
  faction: FactionId;
  classId: ClassId;
  role: 'soldier' | 'commander' | 'summon';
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

export interface VfxEvent {
  type:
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
  damageStats: SquadDamageStat[];
  controls: Record<string, BattlePlayerControls>;
  events: VfxEvent[];
}

export interface LobbyPlayerSlot {
  slotIndex: number;
  playerId: string | null;
  name: string;
  isBot: boolean;
  connected: boolean;
  isHost: boolean;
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

export type S2CMessage =
  | { type: 'joined'; roomCode: string; playerId: string; sessionToken: string; lobby: LobbyState }
  | { type: 'lobby_update'; lobby: LobbyState }
  | { type: 'snapshot'; snapshot: ClientSnapshot }
  | { type: 'battle_frame'; frame: BattleFrame }
  | { type: 'toast'; level: 'info' | 'warn' | 'error'; text: string }
  | { type: 'pong' };

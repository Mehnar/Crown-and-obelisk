import type { CitadelFactionId } from '@crown/data';
import type { BattleCommand, BattleFrame, ClientSnapshot, PlanningCommand } from '@crown/core';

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

export type C2SMessage =
  | { type: 'create_room'; name: string; playerCount: 2 | 3 | 4; faction?: CitadelFactionId; sessionToken?: string }
  | { type: 'join_room'; roomCode: string; name: string; faction?: CitadelFactionId; sessionToken?: string }
  | { type: 'reconnect'; roomCode: string; sessionToken: string }
  | { type: 'set_faction'; faction: CitadelFactionId }
  | { type: 'set_lobby_ready'; ready: boolean }
  | { type: 'set_player_count'; playerCount: 2 | 3 | 4 }
  | { type: 'add_bot' }
  | { type: 'set_slot_faction'; slotIndex: number; faction: CitadelFactionId }
  | { type: 'toggle_bot'; slotIndex: number }
  | { type: 'start_match' }
  | { type: 'return_to_lobby' }
  | { type: 'restart_match' }
  | { type: 'planning_cmd'; cmd: PlanningCommand }
  | { type: 'battle_cmd'; cmd: BattleCommand }
  | { type: 'emote_dance' }
  | { type: 'toggle_pause' }
  | { type: 'leave_room' }
  | { type: 'ping' };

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

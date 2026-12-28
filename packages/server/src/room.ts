import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import type { FactionId } from '@crown/data';
import { BATTLE_DT, MatchEngine } from '@crown/core';
import type { BattleCommand, PlanningCommand } from '@crown/core';
import type { LobbyPlayerSlot, LobbyState, S2CMessage } from './protocol.js';

interface ConnectedClient {
  ws: WebSocket;
  playerId: string;
  roomCode: string;
  sessionToken: string;
}

interface RoomSlot {
  slotIndex: number;
  playerId: string | null;
  sessionToken: string | null;
  name: string;
  faction: FactionId;
  isBot: boolean;
  connected: boolean;
}

const VALID_FACTIONS: ReadonlySet<FactionId> = new Set(['light', 'dark', 'undead']);
const DEFAULT_SLOT_FACTIONS: FactionId[] = ['light', 'dark', 'undead', 'light'];

function sanitizeFaction(raw: unknown, fallback: FactionId): FactionId {
  return typeof raw === 'string' && VALID_FACTIONS.has(raw as FactionId) ? (raw as FactionId) : fallback;
}

const BOT_NAMES = ['Барон Железный', 'Магистр Рок', 'Граф Пепел', 'Владыка Буря'];
const EMOTE_PHRASES = ['ИЗИ!', 'ФЛЕКС!', 'СЮДА!', 'КТО ТУТ БАТЯ?', 'GG WP!', 'НА ЧИЛЛЕ!', 'ТАНЦУЕМ!', 'БАЗА!'];

export class GameRoom {
  public readonly roomCode: string;
  public readonly playerCount: number;
  public hostPlayerId: string;
  public slots: RoomSlot[];
  public engine: MatchEngine | null = null;
  private clients = new Map<string, ConnectedClient>(); // playerId -> client
  private emoteCooldowns = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private snapshotAccum = 0;

  constructor(roomCode: string, playerCount: number, hostId: string, hostName: string, hostToken: string, hostFaction?: FactionId) {
    this.roomCode = roomCode;
    this.playerCount = playerCount;
    this.hostPlayerId = hostId;
    this.slots = [];

    for (let i = 0; i < playerCount; i++) {
      const defFaction = DEFAULT_SLOT_FACTIONS[i % DEFAULT_SLOT_FACTIONS.length];
      if (i === 0) {
        this.slots.push({
          slotIndex: 0,
          playerId: hostId,
          sessionToken: hostToken,
          name: hostName,
          faction: sanitizeFaction(hostFaction, defFaction),
          isBot: false,
          connected: true,
        });
      } else {
        this.slots.push({
          slotIndex: i,
          playerId: null,
          sessionToken: null,
          name: `Пустой слот ${i + 1}`,
          faction: defFaction,
          isBot: false,
          connected: false,
        });
      }
    }
  }

  public getLobbyState(): LobbyState {
    return {
      roomCode: this.roomCode,
      playerCount: this.playerCount,
      hostPlayerId: this.hostPlayerId,
      started: this.engine !== null,
      slots: this.slots.map<LobbyPlayerSlot>((s) => ({
        slotIndex: s.slotIndex,
        playerId: s.playerId,
        name: s.name,
        faction: s.faction,
        isBot: s.isBot,
        connected: s.connected,
        isHost: s.playerId === this.hostPlayerId,
      })),
    };
  }

  public attachClient(client: ConnectedClient): void {
    this.clients.set(client.playerId, client);
    const slot = this.slots.find((s) => s.playerId === client.playerId);
    if (slot) slot.connected = true;
    const p = this.engine?.getPlayer(client.playerId);
    if (p) p.connected = true;
  }

  public detachSocket(ws: WebSocket): void {
    for (const [pid, client] of this.clients.entries()) {
      if (client.ws === ws) {
        this.clients.delete(pid);
        const slot = this.slots.find((s) => s.playerId === pid);
        if (slot && !slot.isBot) slot.connected = false;
        const p = this.engine?.getPlayer(pid);
        if (p) p.connected = false;
        this.broadcastLobby();
        break;
      }
    }
  }

  public isEmpty(): boolean {
    return this.clients.size === 0;
  }

  public hasConnectedHumans(): boolean {
    return this.clients.size > 0;
  }

  public handleExplicitLeave(playerId: string): { shouldDestroy: boolean } {
    this.clients.delete(playerId);
    const slot = this.slots.find((s) => s.playerId === playerId);

    if (!this.engine) {
      if (slot) {
        slot.playerId = null;
        slot.sessionToken = null;
        slot.isBot = false;
        slot.connected = false;
        slot.name = `Пустой слот ${slot.slotIndex + 1}`;
      }
      if (this.hostPlayerId === playerId) {
        const nextHuman = this.slots.find((s) => s.playerId && !s.isBot && s.connected);
        if (nextHuman && nextHuman.playerId) this.hostPlayerId = nextHuman.playerId;
      }
      if (this.clients.size === 0) return { shouldDestroy: true };
      this.broadcastLobby();
      return { shouldDestroy: false };
    }

    // Match in progress
    if (this.clients.size === 0) return { shouldDestroy: true };

    if (slot) {
      slot.isBot = true;
      slot.sessionToken = null;
      slot.connected = true;
    }
    const p = this.engine.getPlayer(playerId);
    if (p) {
      p.isBot = true;
      p.connected = true;
    }
    if (this.engine.state.phase === 'PLANNING') {
      this.engine.runBotsPlanning();
      this.engine.startBattleIfReady();
    }
    this.broadcast({
      type: 'toast',
      level: 'info',
      text: `${slot?.name ?? 'Игрок'} покинул матч — управление передано боту`,
    });
    this.broadcastLobby();
    this.broadcastSnapshots();
    return { shouldDestroy: false };
  }

  public addHuman(name: string, token: string, faction?: FactionId): { playerId: string; slotIndex: number } | null {
    if (this.engine !== null) return null;
    const slot = this.slots.find((s) => !s.playerId && !s.isBot);
    if (!slot) return null;

    const playerId = `p_${crypto.randomBytes(4).toString('hex')}`;
    slot.playerId = playerId;
    slot.sessionToken = token;
    slot.name = name || `Игрок ${slot.slotIndex + 1}`;
    slot.faction = sanitizeFaction(faction, DEFAULT_SLOT_FACTIONS[slot.slotIndex % DEFAULT_SLOT_FACTIONS.length]);
    slot.isBot = false;
    slot.connected = true;
    return { playerId, slotIndex: slot.slotIndex };
  }

  public setFaction(playerId: string, faction: FactionId): string | null {
    if (this.engine !== null) return 'Нельзя сменить сторону после старта матча.';
    if (!VALID_FACTIONS.has(faction)) return 'Неизвестная фракция.';
    const slot = this.slots.find((s) => s.playerId === playerId);
    if (!slot) return 'Игрок не найден.';
    slot.faction = faction;
    this.broadcastLobby();
    return null;
  }

  public findByToken(token: string): RoomSlot | undefined {
    return this.slots.find((s) => s.sessionToken && s.sessionToken === token);
  }

  public toggleBot(requesterId: string, slotIndex: number): string | null {
    if (requesterId !== this.hostPlayerId) return 'Только хост может добавлять ботов.';
    if (this.engine !== null) return 'Матч уже начался.';
    const slot = this.slots[slotIndex];
    if (!slot) return 'Неверный слот.';
    if (slot.playerId === this.hostPlayerId) return 'Нельзя заменить хоста ботом.';

    if (slot.isBot) {
      slot.isBot = false;
      slot.playerId = null;
      slot.sessionToken = null;
      slot.name = `Пустой слот ${slot.slotIndex + 1}`;
      slot.connected = false;
    } else if (!slot.playerId) {
      slot.isBot = true;
      slot.playerId = `bot_${slot.slotIndex}`;
      slot.sessionToken = null;
      slot.name = BOT_NAMES[slot.slotIndex % BOT_NAMES.length];
      slot.connected = true;
    } else {
      return 'Слот занят живым игроком.';
    }
    this.broadcastLobby();
    return null;
  }

  public startMatch(requesterId: string): string | null {
    if (requesterId !== this.hostPlayerId) return 'Только хост может начать игру.';
    const filled = this.slots.filter((s) => s.playerId !== null);
    if (filled.length < 2) {
      return 'Нужно минимум 2 участника (добавьте бота или пригласите друзей).';
    }

    // Fill any empty slots automatically with bots so match shape matches playerCount
    for (const slot of this.slots) {
      if (!slot.playerId) {
        slot.isBot = true;
        slot.playerId = `bot_${slot.slotIndex}`;
        slot.name = BOT_NAMES[slot.slotIndex % BOT_NAMES.length];
        slot.connected = true;
      }
    }

    this.engine = new MatchEngine(
      this.slots.map((s) => ({
        id: s.playerId!,
        name: s.name,
        isBot: s.isBot,
        faction: s.faction,
      })),
    );
    this.engine.runBotsPlanning();

    this.broadcastLobby();
    this.broadcastSnapshots();
    this.startLoop();
    return null;
  }

  public restartMatch(requesterId: string): string | null {
    if (requesterId !== this.hostPlayerId) return 'Только хост может перезапустить матч.';
    this.stopLoop();
    this.engine = null;
    return this.startMatch(requesterId);
  }

  public handlePlanningCmd(playerId: string, cmd: PlanningCommand): void {
    if (!this.engine) return;
    const res = this.engine.applyPlanningCommand(playerId, cmd);
    if (!res.ok && res.error) {
      this.sendTo(playerId, { type: 'toast', level: 'warn', text: res.error });
    }
    this.engine.startBattleIfReady();
    this.broadcastSnapshots();
  }

  public handleBattleCmd(playerId: string, cmd: BattleCommand): void {
    if (!this.engine) return;
    const res = this.engine.applyBattleCommand(playerId, cmd);
    if (!res.ok && res.error) {
      this.sendTo(playerId, { type: 'toast', level: 'warn', text: res.error });
    }
  }

  public handleEmoteDance(playerId: string): void {
    if (!this.engine) return;
    const now = Date.now();
    const last = this.emoteCooldowns.get(playerId) ?? 0;
    if (now - last < 5000) return;
    const slot = this.slots.find((s) => s.playerId === playerId);
    if (!slot) return;
    this.emoteCooldowns.set(playerId, now);
    const danceIndex = Math.floor(Math.random() * 4);
    const phrase = EMOTE_PHRASES[Math.floor(Math.random() * EMOTE_PHRASES.length)];
    this.broadcast({
      type: 'emote_dance',
      playerId,
      playerIndex: slot.slotIndex,
      playerName: slot.name,
      danceIndex,
      phrase,
    });
  }

  public sendSnapshotTo(playerId: string): void {
    if (!this.engine) return;
    this.sendTo(playerId, {
      type: 'snapshot',
      snapshot: this.engine.getClientSnapshot(playerId),
    });
  }

  public broadcastLobby(): void {
    this.broadcast({ type: 'lobby_update', lobby: this.getLobbyState() });
  }

  public broadcastSnapshots(): void {
    if (!this.engine) return;
    for (const [pid, client] of this.clients.entries()) {
      if (client.ws.readyState === client.ws.OPEN) {
        client.ws.send(
          JSON.stringify({
            type: 'snapshot',
            snapshot: this.engine.getClientSnapshot(pid),
          } satisfies S2CMessage),
        );
      }
    }
  }

  public sendTo(playerId: string, msg: S2CMessage): void {
    const client = this.clients.get(playerId);
    if (client && client.ws.readyState === client.ws.OPEN) {
      client.ws.send(JSON.stringify(msg));
    }
  }

  private broadcast(msg: S2CMessage): void {
    const raw = JSON.stringify(msg);
    for (const client of this.clients.values()) {
      if (client.ws.readyState === client.ws.OPEN) {
        client.ws.send(raw);
      }
    }
  }

  private startLoop(): void {
    this.stopLoop();
    this.snapshotAccum = 0;
    this.timer = setInterval(() => this.tick(), Math.round(BATTLE_DT * 1000));
  }

  public stopLoop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private tick(): void {
    if (!this.engine) return;
    const prevPhase = this.engine.state.phase;

    if (prevPhase === 'PLANNING') {
      const changed = this.engine.tickPlanning(BATTLE_DT);
      this.snapshotAccum += BATTLE_DT;
      if (changed || this.snapshotAccum >= 1.0) {
        this.snapshotAccum = 0;
        this.broadcastSnapshots();
      }
    } else if (prevPhase === 'BATTLE') {
      const frame = this.engine.tickBattle(BATTLE_DT);
      if (frame) {
        this.broadcast({ type: 'battle_frame', frame });
      }
      if (this.engine.state.phase !== prevPhase) {
        this.broadcastSnapshots();
      }
    } else if (prevPhase === 'ROUND_SUMMARY') {
      const changed = this.engine.tickSummary(BATTLE_DT);
      if (changed) {
        this.engine.runBotsPlanning();
        this.broadcastSnapshots();
      }
    } else if (prevPhase === 'GAME_OVER') {
      this.stopLoop();
    }
  }
}

export class RoomManager {
  private rooms = new Map<string, GameRoom>();
  private socketToRoom = new Map<WebSocket, GameRoom>();
  private socketToPlayer = new Map<WebSocket, string>();

  public createRoom(
    ws: WebSocket,
    name: string,
    playerCount: number,
    existingToken?: string,
    faction?: FactionId,
  ): void {
    const code = this.generateCode();
    const playerId = `p_${crypto.randomBytes(4).toString('hex')}`;
    const token = existingToken || crypto.randomBytes(12).toString('hex');
    const cleanName = sanitizeName(name, 'Игрок 1');

    const room = new GameRoom(code, Math.max(2, Math.min(4, playerCount)), playerId, cleanName, token, faction);
    this.rooms.set(code, room);
    this.bindSocket(ws, room, playerId, token);

    room.sendTo(playerId, {
      type: 'joined',
      roomCode: code,
      playerId,
      sessionToken: token,
      lobby: room.getLobbyState(),
    });
  }

  public joinRoom(
    ws: WebSocket,
    rawCode: string,
    name: string,
    existingToken?: string,
    isAutoReconnect = false,
    faction?: FactionId,
  ): void {
    const code = rawCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      if (isAutoReconnect) {
        this.sendRaw(ws, { type: 'reconnect_expired' });
      } else {
        this.sendRaw(ws, { type: 'toast', level: 'error', text: `Комната «${code}» не найдена.` });
      }
      return;
    }

    if (isAutoReconnect && (room.engine?.state.phase === 'GAME_OVER' || !existingToken)) {
      this.sendRaw(ws, { type: 'reconnect_expired' });
      return;
    }

    // Attempt reconnect first if token matches
    if (existingToken) {
      const existing = room.findByToken(existingToken);
      if (existing && existing.playerId) {
        this.bindSocket(ws, room, existing.playerId, existingToken);
        room.sendTo(existing.playerId, {
          type: 'joined',
          roomCode: code,
          playerId: existing.playerId,
          sessionToken: existingToken,
          lobby: room.getLobbyState(),
        });
        room.broadcastLobby();
        room.sendSnapshotTo(existing.playerId);
        return;
      }
    }

    if (isAutoReconnect) {
      this.sendRaw(ws, { type: 'reconnect_expired' });
      return;
    }

    const token = existingToken || crypto.randomBytes(12).toString('hex');
    const added = room.addHuman(sanitizeName(name, 'Гость'), token, faction);
    if (!added) {
      this.sendRaw(ws, { type: 'toast', level: 'error', text: 'Комната заполнена или игра уже идёт.' });
      return;
    }

    this.bindSocket(ws, room, added.playerId, token);
    room.sendTo(added.playerId, {
      type: 'joined',
      roomCode: code,
      playerId: added.playerId,
      sessionToken: token,
      lobby: room.getLobbyState(),
    });
    room.broadcastLobby();
  }

  public getRoomForSocket(ws: WebSocket): { room: GameRoom; playerId: string } | null {
    const room = this.socketToRoom.get(ws);
    const playerId = this.socketToPlayer.get(ws);
    if (!room || !playerId) return null;
    return { room, playerId };
  }

  public leaveRoom(ws: WebSocket): void {
    const room = this.socketToRoom.get(ws);
    const playerId = this.socketToPlayer.get(ws);
    this.socketToRoom.delete(ws);
    this.socketToPlayer.delete(ws);
    if (!room || !playerId) return;
    const { shouldDestroy } = room.handleExplicitLeave(playerId);
    if (shouldDestroy) {
      room.stopLoop();
      this.rooms.delete(room.roomCode);
    }
  }

  public handleDisconnect(ws: WebSocket): void {
    const room = this.socketToRoom.get(ws);
    this.socketToRoom.delete(ws);
    this.socketToPlayer.delete(ws);
    if (!room) return;
    room.detachSocket(ws);

    // Clean up empty lobby rooms after grace period
    if (room.isEmpty()) {
      setTimeout(() => {
        if (room.isEmpty()) {
          room.stopLoop();
          this.rooms.delete(room.roomCode);
        }
      }, 60_000).unref();
    }
  }

  private bindSocket(ws: WebSocket, room: GameRoom, playerId: string, token: string): void {
    this.socketToRoom.set(ws, room);
    this.socketToPlayer.set(ws, playerId);
    room.attachClient({ ws, playerId, roomCode: room.roomCode, sessionToken: token });
  }

  private generateCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += chars[Math.floor(Math.random() * chars.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return crypto.randomBytes(2).toString('hex').toUpperCase();
  }

  private sendRaw(ws: WebSocket, msg: S2CMessage): void {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }
}

function sanitizeName(raw: string, fallback: string): string {
  const clean = (raw ?? '').trim().slice(0, 18);
  return clean || fallback;
}

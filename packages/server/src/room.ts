import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import type { CitadelFactionId } from '@crown/data';
import { BATTLE_DT, MatchEngine } from '@crown/core';
import type { BattleCommand, PlanningCommand } from '@crown/core';
import type { LobbyPlayerSlot, LobbyState, PauseState, S2CMessage } from './protocol.js';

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
  faction: CitadelFactionId;
  isBot: boolean;
  connected: boolean;
  ready: boolean;
  inLobby: boolean;
}

const VALID_FACTIONS: ReadonlySet<CitadelFactionId> = new Set(['light', 'dark', 'undead', 'arcane']);
const DEFAULT_SLOT_FACTIONS: CitadelFactionId[] = ['light', 'dark', 'undead', 'arcane'];

function sanitizeFaction(raw: unknown, fallback: CitadelFactionId): CitadelFactionId {
  return typeof raw === 'string' && VALID_FACTIONS.has(raw as CitadelFactionId) ? (raw as CitadelFactionId) : fallback;
}

const BOT_NAMES = ['Барон Железный', 'Магистр Рок', 'Граф Пепел', 'Владыка Буря'];
const EMOTE_PHRASES = ['ИЗИ!', 'ФЛЕКС!', 'СЮДА!', 'КТО ТУТ БАТЯ?', 'GG WP!', 'НА ЧИЛЛЕ!', 'ТАНЦУЕМ!', 'БАЗА!'];

const ONLINE_PAUSE_COUNTDOWN_SEC = 3.0;
const ONLINE_RESUME_COUNTDOWN_SEC = 3.0;
const ONLINE_PAUSE_COOLDOWN_SEC = 90.0;
const ONLINE_UNPAUSE_LOCK_CONNECTED_SEC = 10.0;
const ONLINE_UNPAUSE_LOCK_DISCONNECTED_SEC = 30.0;
const ONLINE_MAX_PAUSE_CONNECTED_SEC = 120.0;
const ONLINE_MAX_PAUSE_DISCONNECTED_SEC = 300.0;

export class GameRoom {
  public readonly roomCode: string;
  public playerCount: number;
  public hostPlayerId: string;
  public slots: RoomSlot[];
  public engine: MatchEngine | null = null;
  private clients = new Map<string, ConnectedClient>(); // playerId -> client
  private emoteCooldowns = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private snapshotAccum = 0;
  private pauseStatus: PauseState['status'] = 'running';
  private pausedByPlayerId: string | null = null;
  private pausedByName: string | null = null;
  private pauseCountdownSec = 0;
  private pausedElapsedSec = 0;
  private unpauseLockedSec = 0;
  private maxPauseRemainingSec = 0;
  private roomMatchClockSec = 0;
  private pauseCooldownUntil = new Map<string, number>();
  private pauseBroadcastAccum = 0;

  constructor(roomCode: string, playerCount: number, hostId: string, hostName: string, hostToken: string, hostFaction?: CitadelFactionId) {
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
          ready: false,
          inLobby: true,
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
          ready: false,
          inLobby: false,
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
        ready: s.isBot ? true : s.ready,
        inLobby: s.isBot ? true : s.inLobby,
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
        if (slot && !slot.isBot) {
          slot.connected = false;
          if (!this.engine) slot.ready = false;
        }
        const p = this.engine?.getPlayer(pid);
        if (p) p.connected = false;
        if (this.engine && this.pauseStatus === 'paused' && !this.isSoloMatch()) {
          this.unpauseLockedSec = Math.max(
            this.unpauseLockedSec,
            Math.max(0, ONLINE_UNPAUSE_LOCK_DISCONNECTED_SEC - this.pausedElapsedSec),
          );
          this.maxPauseRemainingSec = Math.max(
            this.maxPauseRemainingSec,
            Math.max(0, ONLINE_MAX_PAUSE_DISCONNECTED_SEC - this.pausedElapsedSec),
          );
          this.broadcastPauseState();
        }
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

    if (!this.engine || this.engine.state.phase === 'GAME_OVER') {
      if (slot) {
        slot.playerId = null;
        slot.sessionToken = null;
        slot.isBot = false;
        slot.connected = false;
        slot.ready = false;
        slot.inLobby = false;
        slot.name = `Пустой слот ${slot.slotIndex + 1}`;
      }
      if (this.hostPlayerId === playerId) {
        const nextHuman = this.slots.find((s) => s.playerId && !s.isBot && s.connected);
        if (nextHuman && nextHuman.playerId) {
          this.hostPlayerId = nextHuman.playerId;
          nextHuman.ready = false;
        }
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
      slot.ready = true;
      slot.inLobby = true;
    }
    if (this.hostPlayerId === playerId) {
      const nextHuman = this.slots.find((s) => s.playerId && !s.isBot && s.connected);
      if (nextHuman && nextHuman.playerId) this.hostPlayerId = nextHuman.playerId;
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
    if (this.pauseStatus !== 'running' && (this.isSoloMatch() || this.pausedByPlayerId === playerId)) {
      this.unpauseLockedSec = 0;
      if (this.isSoloMatch()) this.maxPauseRemainingSec = 0;
      this.broadcastPauseState();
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

  public addHuman(name: string, token: string, faction?: CitadelFactionId): { playerId: string; slotIndex: number } | null {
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
    slot.ready = false;
    slot.inLobby = true;
    return { playerId, slotIndex: slot.slotIndex };
  }

  public setFaction(playerId: string, faction: CitadelFactionId): string | null {
    if (this.engine !== null) return 'Нельзя сменить сторону после старта матча.';
    if (!VALID_FACTIONS.has(faction)) return 'Неизвестная фракция.';
    const slot = this.slots.find((s) => s.playerId === playerId);
    if (!slot) return 'Игрок не найден.';
    if (slot.faction !== faction) {
      slot.faction = faction;
      slot.ready = false;
    }
    slot.inLobby = true;
    this.broadcastLobby();
    return null;
  }

  public setLobbyReady(playerId: string, ready: boolean): string | null {
    if (this.engine !== null) return 'Матч уже начался.';
    const slot = this.slots.find((s) => s.playerId === playerId && !s.isBot);
    if (!slot) return 'Игрок не найден.';
    if (playerId === this.hostPlayerId) return null;
    slot.inLobby = true;
    slot.ready = Boolean(ready);
    this.broadcastLobby();
    return null;
  }

  public findByToken(token: string): RoomSlot | undefined {
    return this.slots.find((s) => s.sessionToken && s.sessionToken === token);
  }

  private pickUniqueBotName(): string {
    const used = new Set(this.slots.map((s) => s.name));
    for (const candidate of BOT_NAMES) {
      if (!used.has(candidate)) return candidate;
    }
    let idx = 1;
    while (used.has(`ИИ-бот ${idx}`)) idx++;
    return `ИИ-бот ${idx}`;
  }

  private pickBotFaction(slotIndex: number): CitadelFactionId {
    const counts: Record<CitadelFactionId, number> = { light: 0, dark: 0, undead: 0, arcane: 0 };
    for (const s of this.slots) {
      if (s.playerId) counts[s.faction] = (counts[s.faction] ?? 0) + 1;
    }
    const order: CitadelFactionId[] = ['light', 'dark', 'undead', 'arcane'];
    let best: CitadelFactionId = DEFAULT_SLOT_FACTIONS[slotIndex % DEFAULT_SLOT_FACTIONS.length];
    let bestCount = Infinity;
    for (const f of order) {
      if (counts[f] < bestCount) {
        bestCount = counts[f];
        best = f;
      }
    }
    return best;
  }

  public setPlayerCount(requesterId: string, rawCount: number): string | null {
    if (requesterId !== this.hostPlayerId) return 'Только хост может менять число участников.';
    if (this.engine !== null) return 'Матч уже начался.';
    if (rawCount !== 2 && rawCount !== 3 && rawCount !== 4) {
      return 'Неверный формат матча (доступно 2–4 участника).';
    }
    const nextCount = rawCount;
    if (nextCount === this.playerCount) return null;

    if (nextCount > this.playerCount) {
      for (let i = this.playerCount; i < nextCount; i++) {
        this.slots.push({
          slotIndex: i,
          playerId: null,
          sessionToken: null,
          name: `Пустой слот ${i + 1}`,
          faction: DEFAULT_SLOT_FACTIONS[i % DEFAULT_SLOT_FACTIONS.length],
          isBot: false,
          connected: false,
          ready: false,
          inLobby: false,
        });
      }
    } else {
      const humans = this.slots
        .filter((s) => s.playerId !== null && !s.isBot)
        .sort((a, b) => (a.playerId === this.hostPlayerId ? -1 : b.playerId === this.hostPlayerId ? 1 : a.slotIndex - b.slotIndex));
      if (humans.length > nextCount) {
        return 'В комнате больше живых игроков, чем выбранный формат.';
      }
      const bots = this.slots.filter((s) => s.isBot);
      const nextSlots: RoomSlot[] = [];

      for (const h of humans) {
        nextSlots.push({ ...h, slotIndex: nextSlots.length });
      }
      for (const b of bots) {
        if (nextSlots.length >= nextCount) break;
        const idx = nextSlots.length;
        nextSlots.push({ ...b, slotIndex: idx, playerId: `bot_${idx}` });
      }
      while (nextSlots.length < nextCount) {
        const idx = nextSlots.length;
        nextSlots.push({
          slotIndex: idx,
          playerId: null,
          sessionToken: null,
          name: `Пустой слот ${idx + 1}`,
          faction: DEFAULT_SLOT_FACTIONS[idx % DEFAULT_SLOT_FACTIONS.length],
          isBot: false,
          connected: false,
          ready: false,
          inLobby: false,
        });
      }
      this.slots = nextSlots;
    }

    this.playerCount = nextCount;
    this.broadcastLobby();
    return null;
  }

  public addBot(requesterId: string): string | null {
    if (requesterId !== this.hostPlayerId) return 'Только хост может добавлять ботов.';
    if (this.engine !== null) return 'Матч уже начался.';

    let slot = this.slots.find((s) => !s.playerId && !s.isBot);
    if (!slot && this.playerCount < 4) {
      const idx = this.playerCount;
      this.playerCount += 1;
      slot = {
        slotIndex: idx,
        playerId: null,
        sessionToken: null,
        name: `Пустой слот ${idx + 1}`,
        faction: DEFAULT_SLOT_FACTIONS[idx % DEFAULT_SLOT_FACTIONS.length],
        isBot: false,
        connected: false,
        ready: false,
        inLobby: false,
      };
      this.slots.push(slot);
    }
    if (!slot) return 'В комнате уже максимум 4 участника.';

    const botName = this.pickUniqueBotName();
    const botFaction = this.pickBotFaction(slot.slotIndex);
    slot.isBot = true;
    slot.playerId = `bot_${slot.slotIndex}`;
    slot.sessionToken = null;
    slot.name = botName;
    slot.faction = botFaction;
    slot.connected = true;
    slot.ready = true;
    slot.inLobby = true;
    this.broadcastLobby();
    return null;
  }

  public setSlotFaction(requesterId: string, slotIndex: number, faction: CitadelFactionId): string | null {
    if (requesterId !== this.hostPlayerId) return 'Только хост может менять фракцию ботов.';
    if (this.engine !== null) return 'Матч уже начался.';
    if (!VALID_FACTIONS.has(faction)) return 'Неизвестная фракция.';
    const slot = this.slots[slotIndex];
    if (!slot) return 'Неверный слот.';
    if (!slot.isBot) return 'Фракцию можно менять только у ботов.';
    slot.faction = faction;
    this.broadcastLobby();
    return null;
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
      slot.ready = false;
      slot.inLobby = false;
    } else if (!slot.playerId) {
      const botName = this.pickUniqueBotName();
      const botFaction = this.pickBotFaction(slot.slotIndex);
      slot.isBot = true;
      slot.playerId = `bot_${slot.slotIndex}`;
      slot.sessionToken = null;
      slot.name = botName;
      slot.faction = botFaction;
      slot.connected = true;
      slot.ready = true;
      slot.inLobby = true;
    } else if (!slot.connected) {
      slot.playerId = null;
      slot.sessionToken = null;
      slot.isBot = false;
      slot.connected = false;
      slot.ready = false;
      slot.inLobby = false;
      slot.name = `Пустой слот ${slot.slotIndex + 1}`;
    } else {
      return 'Слот занят живым игроком.';
    }
    this.broadcastLobby();
    return null;
  }

  public startMatch(requesterId: string): string | null {
    if (requesterId !== this.hostPlayerId) return 'Только хост может начать игру.';
    if (this.engine !== null) return 'Матч уже идёт.';
    const filled = this.slots.filter((s) => s.playerId !== null);
    if (filled.length < 2) {
      return 'Нужно минимум 2 участника (добавьте бота или пригласите друзей).';
    }

    const otherHumans = this.slots.filter(
      (s) => s.playerId !== null && !s.isBot && s.playerId !== this.hostPlayerId,
    );
    const offline = otherHumans.find((s) => !s.connected);
    if (offline) {
      return `Игрок ${offline.name} не в сети. Дождитесь переподключения или уберите слот.`;
    }
    const notInLobby = otherHumans.find((s) => !s.inLobby);
    if (notInLobby) {
      return `Игрок ${notInLobby.name} ещё не вернулся в лобби.`;
    }
    const notReady = otherHumans.find((s) => !s.ready);
    if (notReady) {
      return `Не все игроки готовы (ждём: ${notReady.name}).`;
    }

    // Fill any empty slots automatically with bots so match shape matches playerCount
    for (const slot of this.slots) {
      if (!slot.playerId) {
        const botName = this.pickUniqueBotName();
        const botFaction = this.pickBotFaction(slot.slotIndex);
        slot.isBot = true;
        slot.playerId = `bot_${slot.slotIndex}`;
        slot.name = botName;
        slot.faction = botFaction;
        slot.connected = true;
        slot.ready = true;
        slot.inLobby = true;
      }
    }

    for (const slot of this.slots) {
      slot.inLobby = false;
      slot.ready = slot.isBot;
    }

    this.resetPauseState();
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
    this.broadcastPauseState();
    this.startLoop();
    return null;
  }

  public returnToLobby(requesterId: string): string | null {
    const slot = this.slots.find((s) => s.playerId === requesterId && !s.isBot);
    if (!slot) return 'Игрок не найден.';

    if (this.engine !== null) {
      if (this.engine.state.phase !== 'GAME_OVER') {
        return 'Вернуться в лобби можно только после завершения матча.';
      }
      this.stopLoop();
      this.resetPauseState();
      this.engine = null;
      for (const s of this.slots) {
        if (s.isBot) {
          s.playerId = `bot_${s.slotIndex}`;
          s.connected = true;
          s.ready = true;
          s.inLobby = true;
        } else {
          s.ready = false;
          s.inLobby = false;
        }
      }
    }

    slot.inLobby = true;
    this.broadcastLobby();
    return null;
  }

  public restartMatch(requesterId: string): string | null {
    return this.returnToLobby(requesterId);
  }

  private isSoloMatch(): boolean {
    return this.slots.filter((s) => s.playerId !== null && !s.isBot).length <= 1;
  }

  private hasDisconnectedHuman(): boolean {
    return this.slots.some((s) => s.playerId !== null && !s.isBot && !s.connected);
  }

  private resetPauseState(): void {
    this.pauseStatus = 'running';
    this.pausedByPlayerId = null;
    this.pausedByName = null;
    this.pauseCountdownSec = 0;
    this.pausedElapsedSec = 0;
    this.unpauseLockedSec = 0;
    this.maxPauseRemainingSec = 0;
    this.roomMatchClockSec = 0;
    this.pauseCooldownUntil.clear();
    this.pauseBroadcastAccum = 0;
  }

  public getPauseState(): PauseState {
    return {
      status: this.pauseStatus,
      mode: this.isSoloMatch() ? 'solo' : 'online',
      pausedByPlayerId: this.pausedByPlayerId,
      pausedByName: this.pausedByName,
      countdownSec: Math.max(0, Math.ceil(this.pauseCountdownSec)),
      pausedElapsedSec: Math.max(0, Math.floor(this.pausedElapsedSec)),
      unpauseLockedSec: Math.max(0, Math.ceil(this.unpauseLockedSec)),
      maxPauseRemainingSec: Math.max(0, Math.ceil(this.maxPauseRemainingSec)),
      hasDisconnectedHuman: this.hasDisconnectedHuman(),
    };
  }

  public broadcastPauseState(): void {
    this.broadcast({ type: 'pause_state', pause: this.getPauseState() });
  }

  public sendPauseStateTo(playerId: string): void {
    this.sendTo(playerId, { type: 'pause_state', pause: this.getPauseState() });
  }

  public handleTogglePause(playerId: string): void {
    if (!this.engine || this.engine.state.phase === 'GAME_OVER') return;
    const slot = this.slots.find((s) => s.playerId === playerId && !s.isBot);
    if (!slot) return;

    if (this.isSoloMatch()) {
      if (this.pauseStatus === 'running') {
        this.pauseStatus = 'paused';
        this.pausedByPlayerId = playerId;
        this.pausedByName = slot.name;
        this.pauseCountdownSec = 0;
        this.pausedElapsedSec = 0;
        this.unpauseLockedSec = 0;
        this.maxPauseRemainingSec = 0;
        this.pauseBroadcastAccum = 0;
        this.broadcastPauseState();
      } else {
        this.pauseStatus = 'running';
        this.pausedByPlayerId = null;
        this.pausedByName = null;
        this.pauseCountdownSec = 0;
        this.pausedElapsedSec = 0;
        this.unpauseLockedSec = 0;
        this.maxPauseRemainingSec = 0;
        this.pauseBroadcastAccum = 0;
        this.broadcastPauseState();
        this.broadcastSnapshots();
      }
      return;
    }

    // Online Dota-2-style pause
    if (this.pauseStatus === 'running') {
      const cdUntil = this.pauseCooldownUntil.get(playerId) ?? 0;
      if (this.roomMatchClockSec < cdUntil) {
        this.sendTo(playerId, {
          type: 'toast',
          level: 'warn',
          text: `Пауза на перезарядке (ещё ${Math.ceil(cdUntil - this.roomMatchClockSec)}с)`,
        });
        return;
      }
      this.pauseStatus = 'counting_down';
      this.pausedByPlayerId = playerId;
      this.pausedByName = slot.name;
      this.pauseCountdownSec = ONLINE_PAUSE_COUNTDOWN_SEC;
      this.pauseCooldownUntil.set(playerId, this.roomMatchClockSec + ONLINE_PAUSE_COOLDOWN_SEC);
      this.broadcast({ type: 'toast', level: 'info', text: `⏸ ${slot.name} ставит паузу...` });
      this.broadcastPauseState();
    } else if (this.pauseStatus === 'counting_down') {
      if (playerId === this.pausedByPlayerId) {
        this.pauseStatus = 'running';
        this.pausedByPlayerId = null;
        this.pausedByName = null;
        this.pauseCountdownSec = 0;
        this.pauseCooldownUntil.delete(playerId);
        this.broadcast({ type: 'toast', level: 'info', text: `${slot.name} отменил паузу` });
        this.broadcastPauseState();
      }
    } else if (this.pauseStatus === 'paused') {
      if (playerId !== this.pausedByPlayerId && this.unpauseLockedSec > 0) {
        this.sendTo(playerId, {
          type: 'toast',
          level: 'warn',
          text: `Снять паузу можно через ${Math.ceil(this.unpauseLockedSec)}с`,
        });
        return;
      }
      this.pauseStatus = 'resuming';
      this.pauseCountdownSec = ONLINE_RESUME_COUNTDOWN_SEC;
      this.broadcast({ type: 'toast', level: 'info', text: `▶ ${slot.name} снимает паузу...` });
      this.broadcastPauseState();
    }
  }

  public handlePlanningCmd(playerId: string, cmd: PlanningCommand): void {
    if (!this.engine) return;
    if (this.pauseStatus === 'paused' || this.pauseStatus === 'resuming') {
      this.sendTo(playerId, {
        type: 'toast',
        level: 'warn',
        text: 'Игра на паузе — нажмите F9 для продолжения',
      });
      return;
    }
    const res = this.engine.applyPlanningCommand(playerId, cmd);
    if (!res.ok && res.error) {
      this.sendTo(playerId, { type: 'toast', level: 'warn', text: res.error });
    }
    this.engine.startBattleIfReady();
    this.broadcastSnapshots();
  }

  public handleBattleCmd(playerId: string, cmd: BattleCommand): void {
    if (!this.engine) return;
    if (this.pauseStatus === 'paused' || this.pauseStatus === 'resuming') {
      this.sendTo(playerId, {
        type: 'toast',
        level: 'warn',
        text: 'Игра на паузе — нажмите F9 для продолжения',
      });
      return;
    }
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
    this.advanceTick(BATTLE_DT);
  }

  public advanceTick(dt = BATTLE_DT): void {
    if (!this.engine) return;

    if (this.pauseStatus === 'counting_down') {
      const prevWhole = Math.ceil(this.pauseCountdownSec);
      this.pauseCountdownSec = Math.max(0, this.pauseCountdownSec - dt);
      const nextWhole = Math.ceil(this.pauseCountdownSec);
      if (this.pauseCountdownSec <= 0) {
        const dc = this.hasDisconnectedHuman();
        this.pauseStatus = 'paused';
        this.pauseCountdownSec = 0;
        this.pausedElapsedSec = 0;
        this.unpauseLockedSec = dc ? ONLINE_UNPAUSE_LOCK_DISCONNECTED_SEC : ONLINE_UNPAUSE_LOCK_CONNECTED_SEC;
        this.maxPauseRemainingSec = dc ? ONLINE_MAX_PAUSE_DISCONNECTED_SEC : ONLINE_MAX_PAUSE_CONNECTED_SEC;
        this.pauseBroadcastAccum = 0;
        this.broadcastPauseState();
        return;
      }
      if (nextWhole !== prevWhole) this.broadcastPauseState();
    } else if (this.pauseStatus === 'paused') {
      const prevElapsed = Math.floor(this.pausedElapsedSec);
      this.pausedElapsedSec += dt;
      if (!this.isSoloMatch()) {
        this.unpauseLockedSec = Math.max(0, this.unpauseLockedSec - dt);
        this.maxPauseRemainingSec = Math.max(0, this.maxPauseRemainingSec - dt);
        if (this.maxPauseRemainingSec <= 0) {
          this.pauseStatus = 'resuming';
          this.pauseCountdownSec = ONLINE_RESUME_COUNTDOWN_SEC;
          this.broadcast({ type: 'toast', level: 'info', text: 'Время паузы истекло — продолжение игры...' });
          this.broadcastPauseState();
          return;
        }
      }
      this.pauseBroadcastAccum += dt;
      if (Math.floor(this.pausedElapsedSec) !== prevElapsed || this.pauseBroadcastAccum >= 1.0) {
        this.pauseBroadcastAccum = 0;
        this.broadcastPauseState();
      }
      return;
    } else if (this.pauseStatus === 'resuming') {
      const prevWhole = Math.ceil(this.pauseCountdownSec);
      this.pauseCountdownSec = Math.max(0, this.pauseCountdownSec - dt);
      const nextWhole = Math.ceil(this.pauseCountdownSec);
      if (this.pauseCountdownSec <= 0) {
        this.pauseStatus = 'running';
        this.pausedByPlayerId = null;
        this.pausedByName = null;
        this.pauseCountdownSec = 0;
        this.pausedElapsedSec = 0;
        this.unpauseLockedSec = 0;
        this.maxPauseRemainingSec = 0;
        this.broadcastPauseState();
        this.broadcastSnapshots();
        return;
      }
      if (nextWhole !== prevWhole) this.broadcastPauseState();
      return;
    }

    this.roomMatchClockSec += dt;
    const prevPhase = this.engine.state.phase;

    if (prevPhase === 'PLANNING') {
      const prevWhole = Math.ceil(this.engine.state.phaseTimerSec);
      const changed = this.engine.tickPlanning(dt);
      const nextWhole = Math.ceil(this.engine.state.phaseTimerSec);
      this.snapshotAccum += dt;
      if (changed || nextWhole !== prevWhole || this.snapshotAccum >= 1.0) {
        this.snapshotAccum = 0;
        this.broadcastSnapshots();
      }
    } else if (prevPhase === 'BATTLE') {
      const frame = this.engine.tickBattle(dt);
      if (frame) {
        this.broadcast({ type: 'battle_frame', frame });
      }
      if (this.engine.state.phase !== prevPhase) {
        this.broadcastSnapshots();
      }
    } else if (prevPhase === 'ROUND_SUMMARY') {
      const changed = this.engine.tickSummary(dt);
      if (changed) {
        this.engine.runBotsPlanning();
        this.broadcastSnapshots();
      }
    } else if (prevPhase === 'GAME_OVER') {
      this.resetPauseState();
      this.broadcastPauseState();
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
    faction?: CitadelFactionId,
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
    faction?: CitadelFactionId,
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
        if (!room.engine) existing.inLobby = true;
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
        room.sendPauseStateTo(existing.playerId);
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

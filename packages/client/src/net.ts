import type { CitadelFactionId } from '@crown/data';
import type { BattleCommand, PlanningCommand, S2CMessage } from './clientTypes.js';

export type ServerListener = (msg: S2CMessage) => void;

export class NetClient {
  private ws: WebSocket | null = null;
  private listeners = new Set<ServerListener>();
  private statusListeners = new Set<(connected: boolean) => void>();
  public roomCode: string | null = null;
  public playerId: string | null = null;
  public sessionToken: string | null = null;
  private shouldReconnect = true;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;

  constructor() {
    this.sessionToken = localStorage.getItem('co_session_token');
    this.roomCode = localStorage.getItem('co_room_code');
  }

  public onMessage(cb: ServerListener): void {
    this.listeners.add(cb);
  }

  public onStatus(cb: (connected: boolean) => void): void {
    this.statusListeners.add(cb);
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  public connect(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopPing();

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.statusListeners.forEach((cb) => cb(true));
      this.pingTimer = window.setInterval(() => {
        this.send({ type: 'ping' });
      }, 25_000);
      if (this.roomCode && this.sessionToken) {
        this.send({
          type: 'reconnect',
          roomCode: this.roomCode,
          sessionToken: this.sessionToken,
        });
      }
    };

    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      try {
        const msg = JSON.parse(ev.data) as S2CMessage;
        if (msg.type === 'pong') return;
        if (msg.type === 'reconnect_expired') {
          this.clearSavedRoom();
          return;
        }
        if (msg.type === 'joined') {
          this.roomCode = msg.roomCode;
          this.playerId = msg.playerId;
          this.sessionToken = msg.sessionToken;
          localStorage.setItem('co_session_token', msg.sessionToken);
          localStorage.setItem('co_room_code', msg.roomCode);
        }
        this.listeners.forEach((cb) => cb(msg));
      } catch {
        // ignore malformed packet
      }
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.stopPing();
      this.statusListeners.forEach((cb) => cb(false));
      if (this.shouldReconnect && this.reconnectTimer === null) {
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = null;
          this.connect();
        }, 2000);
      }
    };
  }

  public saveRoom(roomCode: string): void {
    this.roomCode = roomCode;
    localStorage.setItem('co_room_code', roomCode);
  }

  public clearSavedRoom(): void {
    this.roomCode = null;
    localStorage.removeItem('co_room_code');
  }

  public leaveRoom(): void {
    this.send({ type: 'leave_room' });
    this.playerId = null;
    this.clearSavedRoom();
  }

  public send(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  public createRoom(name: string, playerCount: 2 | 3 | 4, faction?: CitadelFactionId): void {
    this.send({ type: 'create_room', name, playerCount, faction, sessionToken: this.sessionToken ?? undefined });
  }

  public joinRoom(roomCode: string, name: string, faction?: CitadelFactionId): void {
    this.send({ type: 'join_room', roomCode, name, faction, sessionToken: this.sessionToken ?? undefined });
  }

  public setFaction(faction: CitadelFactionId): void {
    this.send({ type: 'set_faction', faction });
  }

  public setLobbyReady(ready: boolean): void {
    this.send({ type: 'set_lobby_ready', ready });
  }

  public setPlayerCount(playerCount: 2 | 3 | 4): void {
    this.send({ type: 'set_player_count', playerCount });
  }

  public addBot(): void {
    this.send({ type: 'add_bot' });
  }

  public setSlotFaction(slotIndex: number, faction: CitadelFactionId): void {
    this.send({ type: 'set_slot_faction', slotIndex, faction });
  }

  public toggleBot(slotIndex: number): void {
    this.send({ type: 'toggle_bot', slotIndex });
  }

  public startMatch(): void {
    this.send({ type: 'start_match' });
  }

  public returnToLobby(): void {
    this.send({ type: 'return_to_lobby' });
  }

  public restartMatch(): void {
    this.returnToLobby();
  }

  public sendPlanning(cmd: PlanningCommand): void {
    this.send({ type: 'planning_cmd', cmd });
  }

  public sendBattle(cmd: BattleCommand): void {
    this.send({ type: 'battle_cmd', cmd });
  }

  public sendEmoteDance(): void {
    this.send({ type: 'emote_dance' });
  }

  public togglePause(): void {
    this.send({ type: 'toggle_pause' });
  }
}

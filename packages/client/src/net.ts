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

  public connect(): void {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.statusListeners.forEach((cb) => cb(true));
      // Keep-alive ping
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as S2CMessage;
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
      this.statusListeners.forEach((cb) => cb(false));
      if (this.shouldReconnect) {
        setTimeout(() => this.connect(), 2000);
      }
    };
  }

  public send(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  public createRoom(name: string, playerCount: 2 | 3 | 4): void {
    this.send({ type: 'create_room', name, playerCount, sessionToken: this.sessionToken ?? undefined });
  }

  public joinRoom(roomCode: string, name: string): void {
    this.send({ type: 'join_room', roomCode, name, sessionToken: this.sessionToken ?? undefined });
  }

  public toggleBot(slotIndex: number): void {
    this.send({ type: 'toggle_bot', slotIndex });
  }

  public startMatch(): void {
    this.send({ type: 'start_match' });
  }

  public restartMatch(): void {
    this.send({ type: 'restart_match' });
  }

  public sendPlanning(cmd: PlanningCommand): void {
    this.send({ type: 'planning_cmd', cmd });
  }

  public sendBattle(cmd: BattleCommand): void {
    this.send({ type: 'battle_cmd', cmd });
  }
}

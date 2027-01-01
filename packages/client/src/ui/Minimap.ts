import { BALANCE, PLAYER_COLORS } from '@crown/data';
import type { BattleFrame, ClientSnapshot, SquadId } from '../clientTypes.js';
import { SQUAD_COLORS } from './icons.js';

export interface MinimapCameraState {
  targetX: number;
  targetZ: number;
  dist: number;
  yaw: number;
  baseYaw: number;
}

export interface MinimapCallbacks {
  onPanToWorld: (x: number, z: number) => void;
  onOrderAtWorld: (x: number, z: number) => void;
}

const MINIMAP_SIZE = 176;
const ARENA_PAD = 72;

/**
 * Interactive circular tactical minimap displayed in the bottom-left during Battle.
 * Rotated by `-baseYaw` so the player's own castle always sits at the bottom.
 */
export class Minimap {
  private wrapEl: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private cb: MinimapCallbacks;
  private isDragging = false;
  private lastBaseYaw = 0;

  constructor(cb: MinimapCallbacks) {
    this.cb = cb;

    this.wrapEl = document.createElement('div');
    this.wrapEl.className = 'panel minimap-wrap';
    this.wrapEl.style.display = 'none';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'minimap-canvas';
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = MINIMAP_SIZE * dpr;
    this.canvas.height = MINIMAP_SIZE * dpr;
    this.canvas.style.width = `${MINIMAP_SIZE}px`;
    this.canvas.style.height = `${MINIMAP_SIZE}px`;
    this.ctx = this.canvas.getContext('2d');
    if (this.ctx) this.ctx.scale(dpr, dpr);

    const hint = document.createElement('div');
    hint.className = 'minimap-hint';
    hint.textContent = 'ЛКМ: камера • ПКМ: приказ';

    this.wrapEl.appendChild(this.canvas);
    this.wrapEl.appendChild(hint);

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      const pt = this.pointerToWorld(e.clientX, e.clientY);
      if (e.button === 0) {
        this.isDragging = true;
        this.cb.onPanToWorld(pt.x, pt.z);
      } else if (e.button === 2) {
        this.cb.onOrderAtWorld(pt.x, pt.z);
      }
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.isDragging) return;
      const pt = this.pointerToWorld(e.clientX, e.clientY);
      this.cb.onPanToWorld(pt.x, pt.z);
    });
    window.addEventListener('mouseup', () => {
      this.isDragging = false;
    });
  }

  public getElement(): HTMLElement {
    return this.wrapEl;
  }

  public show(): void {
    this.wrapEl.style.display = 'flex';
  }

  public hide(): void {
    this.isDragging = false;
    this.wrapEl.style.display = 'none';
  }

  private worldToCanvas(wx: number, wz: number, baseYaw: number): { x: number; y: number } {
    // Rotate by -baseYaw so own castle (sin(baseYaw), cos(baseYaw)) maps to (0, +1) -> bottom of radar
    const cos = Math.cos(-baseYaw);
    const sin = Math.sin(-baseYaw);
    const rx = wx * cos - wz * sin;
    const rz = wx * sin + wz * cos;
    const half = MINIMAP_SIZE / 2;
    const scale = (half - 6) / ARENA_PAD;
    return { x: half + rx * scale, y: half + rz * scale };
  }

  private pointerToWorld(clientX: number, clientY: number): { x: number; z: number } {
    const rect = this.canvas.getBoundingClientRect();
    const cx = clientX - rect.left;
    const cy = clientY - rect.top;
    const half = MINIMAP_SIZE / 2;
    const scale = (half - 6) / ARENA_PAD;
    let rx = (cx - half) / scale;
    let rz = (cy - half) / scale;
    const maxR = BALANCE.arenaRadius - 2;
    const len = Math.hypot(rx, rz);
    if (len > maxR) {
      rx = (rx / len) * maxR;
      rz = (rz / len) * maxR;
    }
    // Inverse rotate by +baseYaw
    const cos = Math.cos(this.lastBaseYaw);
    const sin = Math.sin(this.lastBaseYaw);
    return {
      x: rx * cos - rz * sin,
      z: rx * sin + rz * cos,
    };
  }

  public update(
    snapshot: ClientSnapshot,
    frame: BattleFrame | null,
    selectedSquadId: SquadId | null,
    camState: MinimapCameraState | null,
  ): void {
    const ctx = this.ctx;
    if (!ctx || this.wrapEl.style.display === 'none') return;

    const selfCorner = snapshot.map.corners[snapshot.self.playerIndex];
    const baseYaw = camState?.baseYaw ?? (selfCorner ? Math.atan2(selfCorner.castlePos.x, selfCorner.castlePos.z) : 0);
    this.lastBaseYaw = baseYaw;

    const half = MINIMAP_SIZE / 2;
    const radius = half - 4;
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.008);

    ctx.clearRect(0, 0, MINIMAP_SIZE, MINIMAP_SIZE);

    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, radius, 0, Math.PI * 2);
    ctx.clip();

    // Arena background
    const bg = ctx.createRadialGradient(half, half, 6, half, half, radius);
    bg.addColorStop(0, '#1e293b');
    bg.addColorStop(1, '#0f172a');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, MINIMAP_SIZE, MINIMAP_SIZE);

    // Subtle river divider ring around Obelisk
    const scale = (half - 6) / ARENA_PAD;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.32)';
    ctx.lineWidth = Math.max(2, 3.6 * scale);
    ctx.beginPath();
    ctx.arc(half, half, 11.4 * scale, 0, Math.PI * 2);
    ctx.stroke();

    // Bridges
    ctx.fillStyle = 'rgba(203, 213, 225, 0.45)';
    for (const br of snapshot.map.bridges ?? []) {
      const p = this.worldToCanvas(br.x, br.z, baseYaw);
      ctx.fillRect(p.x - 1.8, p.y - 1.8, 3.6, 3.6);
    }

    // Central Obelisk ring
    const obPos = this.worldToCanvas(snapshot.map.obeliskPos.x, snapshot.map.obeliskPos.z, baseYaw);
    const obOwner = frame?.obelisk.ownerPlayerId
      ? snapshot.players.find((pl) => pl.id === frame.obelisk.ownerPlayerId)
      : null;
    ctx.beginPath();
    ctx.arc(obPos.x, obPos.y, Math.max(5.5, snapshot.map.obeliskCaptureRadius * scale), 0, Math.PI * 2);
    ctx.fillStyle = frame?.obelisk.contested
      ? `rgba(245, 158, 11, ${0.35 + pulse * 0.3})`
      : obOwner
        ? `${obOwner.color}55`
        : 'rgba(56, 189, 248, 0.25)';
    ctx.fill();
    ctx.strokeStyle = frame?.obelisk.contested ? '#fbbf24' : obOwner?.color ?? '#38bdf8';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Neutral map objects (diamonds)
    for (const mo of snapshot.map.mapObjects) {
      const st = frame?.mapObjects.find((o) => o.id === mo.id);
      const owner = st?.ownerPlayerId ? snapshot.players.find((pl) => pl.id === st.ownerPlayerId) : null;
      const p = this.worldToCanvas(mo.x, mo.z, baseYaw);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = st?.contested ? '#fbbf24' : owner?.color ?? '#94a3b8';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.1;
      ctx.fillRect(-3.6, -3.6, 7.2, 7.2);
      ctx.strokeRect(-3.6, -3.6, 7.2, 7.2);
      ctx.restore();
      if (st?.contested) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 6 + pulse * 2.5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.75)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // Selected squad live order line
    if (frame && selectedSquadId) {
      const mySq = frame.squads?.find(
        (s) => s.playerId === snapshot.self.id && s.squadId === selectedSquadId && s.aliveUnitCount > 0,
      );
      if (mySq && mySq.status !== 'idle' && mySq.status !== 'wiped') {
        const from = this.worldToCanvas(mySq.x, mySq.z, baseYaw);
        const to = this.worldToCanvas(mySq.targetX, mySq.targetZ, baseYaw);
        ctx.save();
        ctx.strokeStyle = SQUAD_COLORS[selectedSquadId];
        ctx.globalAlpha = 0.85;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Towers
    if (frame) {
      for (const t of frame.towers) {
        if (!t.alive) continue;
        const p = this.worldToCanvas(t.x, t.z, baseYaw);
        ctx.fillStyle = PLAYER_COLORS[t.playerIndex] ?? '#cbd5e1';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1;
        ctx.fillRect(p.x - 2.6, p.y - 2.6, 5.2, 5.2);
        ctx.strokeRect(p.x - 2.6, p.y - 2.6, 5.2, 5.2);
      }
    }

    // Castles
    for (const c of snapshot.map.corners) {
      const live = frame?.castles.find((bc) => bc.playerIndex === c.playerIndex);
      const pl = snapshot.players.find((x) => x.playerIndex === c.playerIndex);
      if ((live && !live.alive) || (!live && pl && !pl.alive)) continue;
      const p = this.worldToCanvas(c.castlePos.x, c.castlePos.z, baseYaw);
      ctx.fillStyle = pl?.color ?? PLAYER_COLORS[c.playerIndex] ?? '#fff';
      ctx.strokeStyle = c.playerIndex === snapshot.self.playerIndex ? '#fde047' : '#0f172a';
      ctx.lineWidth = c.playerIndex === snapshot.self.playerIndex ? 1.8 : 1.2;
      ctx.fillRect(p.x - 5.2, p.y - 5.2, 10.4, 10.4);
      ctx.strokeRect(p.x - 5.2, p.y - 5.2, 10.4, 10.4);
      if (live?.shieldActive) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 7.6, 0, Math.PI * 2);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
    }

    // Living units
    if (frame) {
      for (const u of frame.units) {
        if (!u.alive) continue;
        const p = this.worldToCanvas(u.x, u.z, baseYaw);
        const isSelSq =
          selectedSquadId !== null &&
          u.playerId === snapshot.self.id &&
          u.squadId === selectedSquadId &&
          u.role === 'hero';
        const r = u.role === 'summon' ? 1.4 : isSelSq ? 3.2 : 2.3;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = PLAYER_COLORS[u.playerIndex] ?? '#fff';
        ctx.fill();
        if (isSelSq) {
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }
    }

    // Camera viewport frame
    if (camState) {
      const cp = this.worldToCanvas(camState.targetX, camState.targetZ, baseYaw);
      const halfW = Math.max(12, Math.min(48, camState.dist * 0.25 * scale));
      const halfH = Math.max(9, Math.min(38, camState.dist * 0.16 * scale));
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(cp.x - halfW, cp.y - halfH, halfW * 2, halfH * 2);
    }

    ctx.restore();

    // Outer tactical ring border
    ctx.beginPath();
    ctx.arc(half, half, radius, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
}

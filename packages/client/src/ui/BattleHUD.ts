import { BALANCE, CITADEL_MAP, HERO_MAP, MAP_OBJECT_MAP, PLAYER_COLORS, SPELL_BY_FACTION, SYNERGY_MAP } from '@crown/data';
import type { CitadelFactionId, ClassId, FactionId } from '@crown/data';
import type { BattleFrame, ClientSnapshot, HeroDamageStat, LobbyState } from '../clientTypes.js';
import { classIcon, factionIcon, mergeStars } from './icons.js';

export interface BattleHudCallbacks {
  onSelectTargeting: (mode: 'horn' | 'spell' | null) => void;
  onRestart: () => void;
  onLeaveMatch?: () => void;
}

export class BattleHUD {
  private obeliskEl: HTMLElement;
  private meterEl: HTMLElement;
  private barEl: HTMLElement;
  private logEl: HTMLElement;
  private summaryEl: HTMLElement;
  private gameoverEl: HTMLElement;
  private cb: BattleHudCallbacks;
  private portraits: Record<string, string>;
  private logs: string[] = [];
  private activeMode: 'horn' | 'spell' | null = null;
  private lastControlsKey = '';
  private lastHudRefreshMs = 0;
  private meterSuppressed = false;

  constructor(cb: BattleHudCallbacks, portraits: Record<string, string>) {
    this.cb = cb;
    this.portraits = portraits;

    this.obeliskEl = document.createElement('div');
    this.obeliskEl.className = 'panel obelisk-widget';
    this.obeliskEl.style.display = 'none';

    this.meterEl = document.createElement('div');
    this.meterEl.className = 'panel damage-meter';
    this.meterEl.style.display = 'none';

    this.barEl = document.createElement('div');
    this.barEl.className = 'panel battle-bar';
    this.barEl.style.display = 'none';

    this.logEl = document.createElement('div');
    this.logEl.className = 'panel battle-log';
    this.logEl.style.display = 'none';

    this.summaryEl = document.createElement('div');
    this.summaryEl.className = 'modal-backdrop';
    this.summaryEl.style.display = 'none';

    this.gameoverEl = document.createElement('div');
    this.gameoverEl.className = 'modal-backdrop';
    this.gameoverEl.style.display = 'none';
  }

  public getElements(): HTMLElement[] {
    return [this.obeliskEl, this.meterEl, this.barEl, this.logEl, this.summaryEl, this.gameoverEl];
  }

  public setActiveMode(mode: 'horn' | 'spell' | null): void {
    this.activeMode = mode;
  }

  public setMeterSuppressed(suppressed: boolean): void {
    this.meterSuppressed = suppressed;
    if (suppressed) this.meterEl.style.display = 'none';
  }

  public pushLog(text: string): void {
    this.logs.unshift(text);
    if (this.logs.length > 4) this.logs.pop();
    this.renderLogs();
  }

  public clearLogs(): void {
    this.logs = [];
    this.renderLogs();
  }

  public hideAll(): void {
    this.obeliskEl.style.display = 'none';
    this.meterEl.style.display = 'none';
    this.barEl.style.display = 'none';
    this.logEl.style.display = 'none';
    this.summaryEl.style.display = 'none';
    this.gameoverEl.style.display = 'none';
    this.activeMode = null;
    this.lastControlsKey = '';
    this.lastHudRefreshMs = 0;
    this.clearLogs();
  }

  private renderLogs(): void {
    if (this.logs.length === 0) {
      this.logEl.style.display = 'none';
      return;
    }
    this.logEl.innerHTML = this.logs.map((l) => `<div>${l}</div>`).join('');
  }

  public updateFromSnapshot(snapshot: ClientSnapshot): void {
    if (snapshot.phase === 'BATTLE') {
      this.obeliskEl.style.display = 'flex';
      this.logEl.style.display = this.logs.length > 0 ? 'flex' : 'none';
      if (snapshot.self.alive) {
        this.barEl.style.display = 'flex';
        this.renderControls(snapshot, snapshot.battleControls?.[snapshot.self.id] ?? null);
      } else {
        this.barEl.style.display = 'none';
        this.activeMode = null;
      }
    } else {
      this.barEl.style.display = 'none';
      this.obeliskEl.style.display = 'none';
      this.meterEl.style.display = 'none';
      this.logEl.style.display = 'none';
      this.activeMode = null;
      this.lastControlsKey = '';
      this.lastHudRefreshMs = 0;
    }

    if (snapshot.phase === 'ROUND_SUMMARY' && snapshot.lastSummary) {
      this.summaryEl.style.display = 'flex';
      const s = snapshot.lastSummary;
      const topStats = (s.damageStats ?? []).slice(0, 6);
      const maxDmg = Math.max(1, ...topStats.map((d) => d.damage));

      this.summaryEl.innerHTML = `
        <div class="panel modal-card" style="width:min(620px,100%)">
          <h2 style="text-align:center;color:var(--gold);">Итоги раунда ${s.round}</h2>
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${s.playerDeltas
              .map((d) => {
                const isWinner = s.survivorPlayerId === d.playerId;
                const hasObelisk = s.obeliskOwnerId === d.playerId;
                const pColor = d.color ?? PLAYER_COLORS[d.playerIndex] ?? '#3b82f6';
                const syns = d.activeSynergies ?? [];
                const synHtml =
                  syns.length > 0
                    ? syns
                        .map((syn) => {
                          const sDef = SYNERGY_MAP[syn.id];
                          const sColor = sDef?.color ?? '#94a3b8';
                          const icon =
                            syn.kind === 'faction'
                              ? factionIcon(syn.id as FactionId, 13)
                              : classIcon(syn.id as ClassId, 13);
                          return `<span class="summary-syn-pill" style="border-color:${sColor};color:${sColor};background:${sColor}20;">${icon} ${sDef?.name ?? syn.id} (${syn.count})</span>`;
                        })
                        .join('')
                    : `<span class="summary-syn-empty">Без активных комбинаций</span>`;
                return `
              <div class="summary-row summary-row-rich ${isWinner ? 'summary-winner' : ''}">
                <div class="summary-top-line">
                  <span style="display:flex;align-items:center;gap:6px;min-width:0;">
                    <span class="color-dot" style="background:${pColor};margin-right:0;flex-shrink:0;"></span>
                    <strong>${d.name}${d.eliminated ? ' (ВЫБЫЛ)' : ''}</strong>
                    ${isWinner ? `<span class="summary-tag tag-win">👑 Выжил</span>` : ''}
                    ${hasObelisk ? `<span class="summary-tag tag-ob">🔷 Обелиск</span>` : ''}
                  </span>
                  <span style="white-space:nowrap;">
                    <span style="color:#fca5a5">-${d.damageTaken} HP</span>
                    ${d.shardDamageTaken > 0 ? `<span style="color:#38bdf8;font-size:11px;"> (Оск. -${d.shardDamageTaken})</span>` : ''}
                    (❤ ${d.hpAfter}) •
                    <span style="color:var(--gold)">+${d.goldEarned}g</span>
                    ${d.obeliskGold > 0 ? `<span style="color:#38bdf8">(Обел. +${d.obeliskGold}g)</span>` : ''}
                    ${d.goldMineGold > 0 ? `<span style="color:#fbbf24">(Шахт. +${d.goldMineGold}g)</span>` : ''}
                  </span>
                </div>
                <div class="summary-syn-row">${synHtml}</div>
              </div>
            `;
              })
              .join('')}
          </div>
          ${
            topStats.length > 0
              ? `
            <div style="margin-top:6px;">
              <div class="side-title" style="margin-bottom:5px;">Топ урона героев</div>
              ${this.renderDamageBarsHtml(topStats, maxDmg)}
            </div>
          `
              : ''
          }
          <div style="text-align:center;font-size:13px;color:var(--text-muted);">Следующий раунд начнётся через пару секунд...</div>
        </div>
      `;
    } else {
      this.summaryEl.style.display = 'none';
    }

    if (snapshot.phase === 'GAME_OVER') {
      const winner = snapshot.players.find((p) => p.id === snapshot.winnerId);
      const isMe = winner?.id === snapshot.self.id;
      this.gameoverEl.style.display = 'flex';
      this.gameoverEl.innerHTML = `
        <div class="panel modal-card" style="width:min(460px,100%);text-align:center;">
          <h1 style="color:${isMe ? 'var(--gold)' : '#f87171'};font-size:34px;">
            ${isMe ? 'ПОБЕДА!' : 'ПОРАЖЕНИЕ'}
          </h1>
          <p style="font-size:16px;">Победитель матча: <strong style="color:${winner?.color ?? '#fff'}">${winner?.name ?? 'Ничья'}</strong></p>
          <p style="font-size:14px;color:var(--text-muted);">Сыграно раундов: ${snapshot.round}</p>
          <div id="co-gameover-lobby-hint" class="gameover-lobby-hint" style="display:none;"></div>
          <div style="display:flex;gap:8px;justify-content:center;">
            <button id="co-restart" class="btn btn-gold" style="flex:1;padding:12px;font-size:15px;">Сыграть ещё раз</button>
            <button id="co-gameover-leave" class="btn" style="flex:1;padding:12px;font-size:15px;">В главное меню</button>
          </div>
        </div>
      `;
      this.gameoverEl.querySelector('#co-restart')?.addEventListener('click', () => this.cb.onRestart());
      this.gameoverEl.querySelector('#co-gameover-leave')?.addEventListener('click', () => this.cb.onLeaveMatch?.());
    } else {
      this.gameoverEl.style.display = 'none';
    }
  }

  public updateGameOverLobbyHint(lobby: LobbyState | null, myPlayerId: string | null): void {
    const hintEl = this.gameoverEl.querySelector<HTMLElement>('#co-gameover-lobby-hint');
    if (!hintEl) return;
    if (!lobby || lobby.started) {
      hintEl.style.display = 'none';
      return;
    }
    const humans = lobby.slots.filter((s) => s.playerId !== null && !s.isBot && s.connected);
    const waitingInLobby = humans.filter((s) => s.inLobby && s.playerId !== myPlayerId);
    if (waitingInLobby.length === 0) {
      hintEl.style.display = 'none';
      return;
    }
    const names = waitingInLobby.map((s) => s.name).join(', ');
    hintEl.textContent = `В лобби уже ждут (${waitingInLobby.length}/${humans.length}): ${names} — нажмите «Сыграть ещё раз»`;
    hintEl.style.display = 'block';
  }

  public updateFromBattleFrame(snapshot: ClientSnapshot, frame: BattleFrame): void {
    if (snapshot.phase !== 'BATTLE') return;
    if (snapshot.self.alive) {
      const ctrl = frame.controls[snapshot.self.id] ?? null;
      this.renderControls(snapshot, ctrl);
    }

    // Throttle Obelisk & Damage Meter DOM updates to 4 Hz (250ms)
    const now = performance.now();
    if (now - this.lastHudRefreshMs < 250) return;
    this.lastHudRefreshMs = now;

    this.obeliskEl.style.display = 'flex';
    const owner = snapshot.players.find((p) => p.id === frame.obelisk.ownerPlayerId);
    const capturer = snapshot.players.find((p) => p.id === frame.obelisk.capturingPlayerId);
    const isRecapturing = Boolean(owner && capturer && capturer.id !== owner.id);
    const barColor = frame.obelisk.contested
      ? '#f59e0b'
      : isRecapturing
        ? capturer!.color
        : owner?.color ?? capturer?.color ?? '#38bdf8';
    const label = frame.obelisk.contested
      ? 'ОБЕЛИСК: СПОРНЫЙ'
      : isRecapturing
        ? `ПЕРЕЗАХВАТ: ${capturer!.name} (влад. ${owner!.name})`
        : owner
          ? `ОБЕЛИСК: ${owner.name}`
          : capturer
            ? `ЗАХВАТ: ${capturer.name}`
            : 'ОБЕЛИСК: НЕЙТРАЛЕН';
    const pct = owner && !isRecapturing ? 100 : Math.round(frame.obelisk.progress * 100);

    const selfCitadel = CITADEL_MAP[snapshot.self.citadelFaction ?? 'light'];
    const rushDur = selfCitadel?.openingRushSec ?? 0;
    const rushLeft =
      snapshot.self.alive && rushDur > 0 && frame.elapsedSec <= rushDur
        ? Math.max(0, rushDur - frame.elapsedSec)
        : 0;
    const rushPct = rushDur > 0 ? Math.max(0, Math.min(100, Math.round((rushLeft / rushDur) * 100))) : 0;

    this.obeliskEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:800;width:100%;">
        <span style="color:${barColor}">${label}</span>
        <span>${pct}%</span>
      </div>
      <div class="obelisk-track">
        <div class="obelisk-fill" style="width:${pct}%;background:${barColor};"></div>
      </div>
      ${
        rushLeft > 0 && selfCitadel
          ? `<div class="chaos-rush-badge">
              <span>🔥 НАТИСК ХАОСА (${Math.ceil(rushLeft)}с) • +${Math.round(selfCitadel.openingRushMoveSpeedMult * 100)}% бег • +${Math.round(selfCitadel.openingRushAtkSpeedMult * 100)}% АС • +${selfCitadel.openingRushArmorBonus} бр.</span>
              <div class="chaos-rush-track"><div class="chaos-rush-fill" style="width:${rushPct}%;"></div></div>
            </div>`
          : ''
      }
      ${
        owner
          ? `<div style="font-size:10px;font-weight:700;color:#bae6fd;margin-top:2px;letter-spacing:0.02em;">⚡ Бафф: +${Math.round(BALANCE.obeliskDmgBonus * 100)}% урон • +${Math.round(BALANCE.obeliskSiegeBonus * 100)}% осада • +${Math.round(BALANCE.obeliskSpeedBonus * 100)}% скор.</div>`
          : ''
      }
      ${
        frame.mapObjects && frame.mapObjects.length > 0
          ? `<div class="battle-obj-pills">
              ${frame.mapObjects
                .map((mo) => {
                  const oDef = MAP_OBJECT_MAP[mo.kind];
                  const oOwner = mo.ownerPlayerId ? snapshot.players.find((pl) => pl.id === mo.ownerPlayerId) : null;
                  const c = mo.contested ? '#f59e0b' : oOwner?.color ?? '#64748b';
                  return `<span class="battle-obj-pill" style="border-color:${c}" title="${oDef?.description ?? ''}">
                    <span class="color-dot" style="background:${c};margin-right:0;width:7px;height:7px;"></span>
                    ${oDef?.icon ?? ''} ${oDef?.shortName ?? mo.kind}
                  </span>`;
                })
                .join('')}
            </div>`
          : ''
      }
      ${
        frame.obeliskFinishingCapture
          ? `<div class="sd-badge" style="background:rgba(56,189,248,0.22);border-color:#38bdf8;color:#e0f2fe;">⚡ ДОЗАХВАТ ОБЪЕКТОВ...</div>`
          : frame.siegeRushActive
            ? `<div class="sd-badge" style="background:rgba(249,115,22,0.28);border-color:#fb923c;color:#ffedd5;">⚔ ШТУРМ ЗАМКОВ (+35% скор.)</div>`
            : ''
      }
    `;

    if (!this.meterSuppressed && frame.damageStats && frame.damageStats.length > 0) {
      this.meterEl.style.display = 'flex';
      const top = frame.damageStats.slice(0, 7);
      const maxDmg = Math.max(1, ...top.map((d) => d.damage));
      this.meterEl.innerHTML = `
        <div class="side-title">Урон героев</div>
        ${this.renderDamageBarsHtml(top, maxDmg)}
      `;
    } else if (this.meterSuppressed) {
      this.meterEl.style.display = 'none';
    }

    if (this.logs.length > 0) this.logEl.style.display = 'flex';
  }

  private renderDamageBarsHtml(stats: HeroDamageStat[], maxDmg: number): string {
    return stats
      .map((st) => {
        const def = HERO_MAP[st.defId];
        const color = PLAYER_COLORS[st.playerIndex] ?? '#3b82f6';
        const pct = Math.max(4, Math.round((st.damage / maxDmg) * 100));
        const pSrc = this.portraits[st.defId];
        const avatar = pSrc
          ? `<img class="dmg-portrait" src="${pSrc}" alt="" draggable="false" />`
          : def
            ? factionIcon(def.faction, 14)
            : '';
        return `
          <div class="dmg-row">
            <div class="dmg-head">
              <span class="dmg-name">${avatar} <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${def?.name ?? st.defId}</span> ${mergeStars(st.star)}</span>
              <span style="white-space:nowrap;">${st.damage}${st.kills > 0 ? ` <span style="color:#fca5a5">(${st.kills}☠)</span>` : ''}</span>
            </div>
            <div class="dmg-track">
              <div class="dmg-fill" style="width:${pct}%;background:${color};"></div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  private renderControls(
    snapshot: ClientSnapshot,
    ctrl: { hornUsed: boolean; spellChargesLeft: number; spellFaction: CitadelFactionId } | null,
  ): void {
    const citadelId: CitadelFactionId = snapshot.self.citadelFaction ?? snapshot.self.synergies.spellFaction ?? 'light';
    const spellFaction = ctrl?.spellFaction ?? citadelId;
    const key = `${ctrl?.hornUsed ? 1 : 0}|${ctrl?.spellChargesLeft ?? 0}|${spellFaction}|${this.activeMode ?? ''}`;
    if (key === this.lastControlsKey) return;
    this.lastControlsKey = key;

    const spell = SPELL_BY_FACTION[spellFaction];
    const hornDisabled = !ctrl || ctrl.hornUsed;
    const spellDisabled = !ctrl || ctrl.spellChargesLeft <= 0;

    this.barEl.innerHTML = `
      <button id="co-horn" class="btn action-btn ${this.activeMode === 'horn' ? 'btn-active' : ''}" ${hornDisabled ? 'disabled' : ''}>
        <strong style="display:flex;align-items:center;gap:6px;"><span class="kbd">1</span> Боевой рог ${ctrl?.hornUsed ? '(исп.)' : '(1)'}</strong>
        <span class="sub">Объект/Обелиск: Захват → возврат • Замок/Башня: Прорыв (+${Math.round(BALANCE.hornSiegeDmgBonus * 100)}%) • Враг: Фокус • Земля: Сбор</span>
      </button>
      <button id="co-spell" class="btn action-btn ${this.activeMode === 'spell' ? 'btn-active' : ''}" ${spellDisabled ? 'disabled' : ''}>
        <strong style="color:${spell.color};display:flex;align-items:center;gap:6px;"><span class="kbd">2</span> ${factionIcon(spell.faction, 15)} ${spell.name} (${ctrl?.spellChargesLeft ?? 0})</strong>
        <span class="sub">${spell.description}</span>
      </button>
    `;

    this.barEl.querySelector('#co-horn')?.addEventListener('click', () => {
      if (hornDisabled) return;
      this.activeMode = this.activeMode === 'horn' ? null : 'horn';
      this.cb.onSelectTargeting(this.activeMode);
    });
    this.barEl.querySelector('#co-spell')?.addEventListener('click', () => {
      if (spellDisabled) return;
      this.activeMode = this.activeMode === 'spell' ? null : 'spell';
      this.cb.onSelectTargeting(this.activeMode);
    });
  }
}

import { BALANCE, CITADEL_MAP, HERO_MAP, MAP_OBJECT_MAP, PLAYER_COLORS, SPELL_BY_FACTION, SYNERGY_MAP } from '@crown/data';
import type { CitadelFactionId, ClassId, FactionId } from '@crown/data';
import type { BattleFrame, BattlePlayerControls, ClientSnapshot, CompactSquadFrame, HeroDamageStat, LobbyState, SquadId } from '../clientTypes.js';
import { SQUAD_COLORS, SQUAD_IDS, classIcon, factionIcon, mergeStars } from './icons.js';

export interface BattleHudCallbacks {
  onSelectSquad: (squadId: SquadId) => void;
  onFocusSquad: (squadId: SquadId) => void;
  onToggleSpell: () => void;
  onEndBattleEarly: () => void;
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
  private activeSpellMode = false;
  private selectedSquadId: SquadId | null = null;
  private lastControlsKey = '';
  private lastHudRefreshMs = 0;
  private lastSquadClickMs = 0;
  private lastSquadClickId: SquadId | null = null;
  private meterSuppressed = false;
  private chargeFlashTimer: number | null = null;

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

  public setActiveMode(mode: 'spell' | null): void {
    this.activeSpellMode = mode === 'spell';
  }

  public setSelectedSquad(squadId: SquadId | null): void {
    this.selectedSquadId = squadId;
  }

  public setMeterSuppressed(suppressed: boolean): void {
    this.meterSuppressed = suppressed;
    if (suppressed) this.meterEl.style.display = 'none';
  }

  public flashChargeGain(): void {
    const el = this.barEl.querySelector<HTMLElement>('.cmd-charges');
    if (!el) return;
    el.classList.remove('is-charge-flash');
    void el.offsetWidth;
    el.classList.add('is-charge-flash');
    if (this.chargeFlashTimer !== null) window.clearTimeout(this.chargeFlashTimer);
    this.chargeFlashTimer = window.setTimeout(() => {
      this.chargeFlashTimer = null;
      this.barEl.querySelector('.cmd-charges')?.classList.remove('is-charge-flash');
    }, 900);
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
    this.activeSpellMode = false;
    this.selectedSquadId = null;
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
        this.renderControls(snapshot, snapshot.battleControls?.[snapshot.self.id] ?? null, []);
      } else {
        this.barEl.style.display = 'none';
        this.activeSpellMode = false;
      }
    } else {
      this.barEl.style.display = 'none';
      this.obeliskEl.style.display = 'none';
      this.meterEl.style.display = 'none';
      this.logEl.style.display = 'none';
      this.activeSpellMode = false;
      this.lastControlsKey = '';
      this.lastHudRefreshMs = 0;
    }

    if (snapshot.phase === 'ROUND_SUMMARY' && snapshot.lastSummary) {
      this.summaryEl.style.display = 'flex';
      const s = snapshot.lastSummary;
      const topStats = (s.damageStats ?? []).slice(0, 6);
      const maxDmg = Math.max(1, ...topStats.map((d) => d.damage));
      const mvp = topStats.length > 0 && topStats[0].damage > 0 ? topStats[0] : null;
      const mvpDef = mvp ? HERO_MAP[mvp.defId] : null;
      const mvpOwner = mvp ? snapshot.players.find((pl) => pl.playerIndex === mvp.playerIndex) : null;
      const mvpHtml =
        mvp && mvpDef
          ? `<div class="summary-mvp-card" style="border-color:${mvpOwner?.color ?? 'var(--gold)'}88;">
              <div class="summary-mvp-badge">🏆 MVP РАУНДА</div>
              <div class="summary-mvp-main">
                ${this.portraits[mvpDef.id] ? `<img class="summary-mvp-portrait" src="${this.portraits[mvpDef.id]}" alt="" draggable="false" />` : factionIcon(mvpDef.faction, 28)}
                <div class="summary-mvp-meta">
                  <div class="summary-mvp-name">${mvpDef.name} ${mergeStars(mvp.star)}</div>
                  <div class="summary-mvp-owner" style="color:${mvpOwner?.color ?? 'var(--text-muted)'}">${mvpOwner?.name ?? ''}</div>
                </div>
                <div class="summary-mvp-stats">
                  <strong>${mvp.damage}</strong><span>урона${mvp.kills > 0 ? ` • ${mvp.kills}☠` : ''}</span>
                </div>
              </div>
            </div>`
          : '';

      this.summaryEl.innerHTML = `
        <div class="panel modal-card" style="width:min(620px,100%)">
          <h2 style="text-align:center;color:var(--gold);">Итоги раунда ${s.round}</h2>
          ${mvpHtml}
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
      this.renderControls(snapshot, ctrl, frame.squads ?? []);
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
          ? `<div style="font-size:10px;font-weight:700;color:#bae6fd;margin-top:2px;letter-spacing:0.02em;display:flex;justify-content:space-between;gap:8px;">
              <span>⚡ +${Math.round(BALANCE.obeliskDmgBonus * 100)}% урон • +${Math.round(BALANCE.obeliskSiegeBonus * 100)}% осада • +${Math.round(BALANCE.obeliskSpeedBonus * 100)}% скор.</span>
              <span style="color:#fde047;white-space:nowrap;">⚡ через ${Math.ceil(frame.obelisk.strikeTimer ?? 0)}с</span>
            </div>`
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
            ? `<div class="sd-badge" style="background:rgba(249,115,22,0.28);border-color:#fb923c;color:#ffedd5;">⚔ ДОБИВАНИЕ (${frame.siegeRushSec ?? 0}с) • +35% скор.</div>`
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

  private formatSquadStatus(sq: CompactSquadFrame): { text: string; cls: string } {
    switch (sq.status) {
      case 'wiped':
        return { text: '☠ Погиб', cls: 'st-wiped' };
      case 'fighting':
        return { text: `⚔ Бой (${sq.label})`, cls: 'st-fighting' };
      case 'capturing':
        return { text: `⚑ Захват: ${sq.label}`, cls: 'st-capturing' };
      case 'holding':
        return { text: `🛡 ${sq.label}`, cls: 'st-holding' };
      case 'retreating':
        return { text: '↩ Отход домой', cls: 'st-retreating' };
      case 'assisting':
        return { text: `🤝 ${sq.label}`, cls: 'st-assisting' };
      case 'idle':
        return { text: '✦ Свободен!', cls: 'st-idle' };
      default:
        return { text: `➡ ${sq.label}`, cls: 'st-marching' };
    }
  }

  private renderControls(
    snapshot: ClientSnapshot,
    ctrl: BattlePlayerControls | null,
    allSquads: CompactSquadFrame[],
  ): void {
    const mySquads = new Map<SquadId, CompactSquadFrame>();
    for (const s of allSquads) {
      if (s.playerId === snapshot.self.id) mySquads.set(s.squadId, s);
    }
    const citadelId: CitadelFactionId = snapshot.self.citadelFaction ?? snapshot.self.synergies.spellFaction ?? 'light';
    const spellFaction = ctrl?.spellFaction ?? citadelId;
    const sqSig = SQUAD_IDS.map((id) => {
      const s = mySquads.get(id);
      return s ? `${id}:${s.aliveHeroCount}/${s.initialHeroCount}:${Math.round((s.hp / Math.max(1, s.maxHp)) * 100)}:${s.status}:${s.label}` : `${id}:empty`;
    }).join('|');
    const rechargeTick = ctrl ? Math.ceil(ctrl.commandRechargeTimer) : 0;
    const spellCdTick = ctrl ? Math.ceil(ctrl.spellCooldownRemaining) : 0;
    const key =
      `${this.selectedSquadId ?? ''}|${this.activeSpellMode ? 1 : 0}|${ctrl?.commandCharges ?? 0}/${ctrl?.maxCommandCharges ?? BALANCE.commandOrders.maxCharges}|${rechargeTick}|` +
      `${ctrl?.spellChargesLeft ?? 0}/${ctrl?.spellMaxCharges ?? 1}|${spellCdTick}|${ctrl?.canEndRoundEarly ? 1 : 0}|${spellFaction}|${sqSig}`;
    if (key === this.lastControlsKey) return;
    this.lastControlsKey = key;

    const spell = SPELL_BY_FACTION[spellFaction];
    const charges = ctrl?.commandCharges ?? 0;
    const maxCharges = ctrl?.maxCommandCharges ?? BALANCE.commandOrders.maxCharges;
    const rechargePct =
      ctrl && ctrl.commandRechargeDuration > 0 && charges < maxCharges
        ? Math.max(0, Math.min(100, Math.round(((ctrl.commandRechargeDuration - ctrl.commandRechargeTimer) / ctrl.commandRechargeDuration) * 100)))
        : charges >= maxCharges
          ? 100
          : 0;
    const spellCharges = ctrl?.spellChargesLeft ?? 0;
    const spellDisabled = !ctrl || spellCharges <= 0;
    const spellCdPct =
      ctrl && ctrl.spellCooldownTotal > 0 && spellCharges < ctrl.spellMaxCharges
        ? Math.max(0, Math.min(100, Math.round(((ctrl.spellCooldownTotal - ctrl.spellCooldownRemaining) / ctrl.spellCooldownTotal) * 100)))
        : 100;

    this.barEl.innerHTML = `
      <div class="cmd-squads">
        ${SQUAD_IDS.map((id) => {
          const sq = mySquads.get(id);
          const color = SQUAD_COLORS[id];
          const isSelected = this.selectedSquadId === id && Boolean(sq && sq.aliveUnitCount > 0);
          if (!sq) {
            return `<button class="cmd-squad-btn is-empty" style="--sq-color:${color}" disabled>
              <span class="cmd-sq-top"><span class="kbd">${id}</span><span class="cmd-sq-name">Пуст</span></span>
            </button>`;
          }
          const wiped = sq.aliveUnitCount <= 0;
          const st = this.formatSquadStatus(sq);
          const hpPct = Math.max(0, Math.min(100, Math.round((sq.hp / Math.max(1, sq.maxHp)) * 100)));
          const portraits = sq.heroDefIds.slice(0, 4).map((defId) => {
            const src = this.portraits[defId];
            return src ? `<img class="cmd-sq-avatar" src="${src}" alt="" draggable="false" />` : '';
          }).join('');
          return `<button class="cmd-squad-btn ${isSelected ? 'is-selected' : ''} ${wiped ? 'is-wiped' : ''} ${sq.status === 'idle' ? 'is-idle-pulse' : ''}"
            style="--sq-color:${color}" data-cmd-sq="${id}" ${wiped ? 'disabled' : ''}>
            <span class="cmd-sq-top">
              <span class="squad-chip-num" style="background:${color}">${id}</span>
              <span class="cmd-sq-avatars">${portraits}</span>
              <span class="cmd-sq-cnt">${sq.aliveHeroCount}/${sq.initialHeroCount}</span>
            </span>
            <span class="cmd-sq-hp"><span class="cmd-sq-hp-fill" style="width:${hpPct}%;background:${color};"></span></span>
            <span class="cmd-sq-status ${st.cls}">${st.text}</span>
          </button>`;
        }).join('')}
      </div>

      <div class="cmd-charges" title="Общие заряды приказов отрядам. Выберите отряд [1–3] и нажмите ПКМ по карте.">
        <div class="cmd-charges-title">Приказы (ПКМ)</div>
        <div class="cmd-charge-pips">
          ${Array.from({ length: maxCharges }, (_, i) => `<span class="cmd-pip ${i < charges ? 'is-full' : ''}">⚡</span>`).join('')}
        </div>
        <div class="cmd-recharge-track"><div class="cmd-recharge-fill" style="width:${rechargePct}%;"></div></div>
        <div class="cmd-recharge-sub">${charges < maxCharges ? `+1 через ${rechargeTick}с` : 'Макс.'}</div>
      </div>

      <button id="co-spell" class="btn cmd-spell-btn ${this.activeSpellMode ? 'btn-active' : ''}" ${spellDisabled ? 'disabled' : ''}>
        <strong style="color:${spell.color};display:flex;align-items:center;gap:5px;white-space:nowrap;">
          <span class="kbd">R</span> ${factionIcon(spell.faction, 15)} ${spell.name}
        </strong>
        <span class="cmd-spell-sub">${spellCharges > 0 ? `Готово (×${spellCharges})` : `КД: ${spellCdTick}с`}</span>
        <span class="cmd-recharge-track"><span class="cmd-recharge-fill" style="width:${spellCdPct}%;background:${spell.color};display:block;height:100%;"></span></span>
      </button>

      ${
        ctrl?.canEndRoundEarly
          ? `<button id="co-end-early" class="btn btn-gold cmd-end-btn" title="Остались только ваши юниты — можно досрочно завершить раунд">⏭ Завершить</button>`
          : ''
      }
    `;

    this.barEl.querySelectorAll<HTMLButtonElement>('[data-cmd-sq]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sqId = Number(btn.dataset.cmdSq) as SquadId;
        const now = performance.now();
        if (this.lastSquadClickId === sqId && now - this.lastSquadClickMs < 350) {
          this.cb.onFocusSquad(sqId);
        } else {
          this.cb.onSelectSquad(sqId);
        }
        this.lastSquadClickId = sqId;
        this.lastSquadClickMs = now;
      });
    });

    this.barEl.querySelector('#co-spell')?.addEventListener('click', () => {
      if (spellDisabled) return;
      this.cb.onToggleSpell();
    });

    this.barEl.querySelector('#co-end-early')?.addEventListener('click', () => {
      this.cb.onEndBattleEarly();
    });
  }
}

import {
  ARTIFACT_MAP,
  BALANCE,
  CLASS_NAMES,
  FACTION_NAMES,
  HEROES,
  HERO_MAP,
  ROUTE_NAMES,
  SPELL_BY_FACTION,
  SYNERGY_MAP,
  TIER_COLORS,
} from '@crown/data';
import type { BranchKey, ClassId, FactionId, RouteId } from '@crown/data';
import type {
  BattleFrame,
  ClientSnapshot,
  HeroInstance,
  InspectedUnitInfo,
  PlanningCommand,
} from '../clientTypes.js';
import { classIcon, factionIcon, mergeStars } from './icons.js';
import type { HoverPopover } from './Popover.js';

export interface PlanningCallbacks {
  onCommand: (cmd: PlanningCommand) => void;
  onSelectHero: (uid: string | null) => void;
  onClearInspect: () => void;
  onToggleMute: () => void;
  onFocusCastle: () => void;
  onEmoteDance?: () => void;
  isMuted: () => boolean;
}

function needsEvolutionChoice(h: HeroInstance): boolean {
  return (h.star >= 2 && !h.tier2Branch) || (h.star >= 3 && !h.tier3Branch);
}

function getEffectiveMaxUnits(townHallLevel: number, doctrines: string[]): number {
  let cap = BALANCE.townHall.maxUnits[townHallLevel] ?? 3;
  for (const id of doctrines) {
    const eliteCap = ARTIFACT_MAP[id]?.effects.eliteMaxBoardSize;
    if (eliteCap !== undefined && eliteCap < cap) {
      cap = eliteCap;
    }
  }
  return cap;
}

function heroesForSynergy(id: FactionId | ClassId, kind: 'faction' | 'class'): string[] {
  return HEROES.filter((h) =>
    kind === 'faction' ? h.faction === id : h.classes.includes(id as ClassId),
  ).map((h) => h.name);
}

export class PlanningHUD {
  private topEl: HTMLElement;
  private leftEl: HTMLElement;
  private rightEl: HTMLElement;
  private bottomEl: HTMLElement;
  private cb: PlanningCallbacks;
  private portraits: Record<string, string>;
  private popover: HoverPopover;
  private topKey = '';
  private leftKey = '';
  private bottomKey = '';
  private inspectorKey = '';

  constructor(cb: PlanningCallbacks, portraits: Record<string, string>, popover: HoverPopover) {
    this.cb = cb;
    this.portraits = portraits;
    this.popover = popover;
    this.topEl = document.createElement('div');
    this.topEl.className = 'top-bar';
    this.leftEl = document.createElement('div');
    this.leftEl.className = 'left-rail';
    this.rightEl = document.createElement('div');
    this.rightEl.className = 'panel right-inspector';
    this.bottomEl = document.createElement('div');
    this.bottomEl.className = 'bottom-dock';
  }

  public getElements(): HTMLElement[] {
    return [this.topEl, this.leftEl, this.rightEl, this.bottomEl];
  }

  public invalidate(): void {
    this.topKey = '';
    this.leftKey = '';
    this.bottomKey = '';
    this.inspectorKey = '';
  }

  private portraitHtml(defId: string, faction: FactionId, clsName = 'hero-portrait', fallbackSize = 30): string {
    const src = this.portraits[defId];
    if (src) {
      return `<img class="${clsName}" src="${src}" alt="" draggable="false" />`;
    }
    return `<div class="${clsName} portrait-fallback">${factionIcon(faction, fallbackSize)}</div>`;
  }

  public update(
    snapshot: ClientSnapshot,
    selectedHeroUid: string | null,
    inspectedUnit: InspectedUnitInfo | null = null,
  ): void {
    const isPlanning = snapshot.phase === 'PLANNING';
    this.renderTopBar(snapshot);
    this.renderLeftRail(snapshot);

    if (isPlanning) {
      this.bottomEl.style.display = 'flex';
      this.renderBottomDock(snapshot, selectedHeroUid);
      if (selectedHeroUid) {
        this.renderInspector(snapshot, selectedHeroUid);
      } else if (inspectedUnit) {
        this.renderReadonlyInspector(snapshot, inspectedUnit);
      } else {
        this.inspectorKey = '';
        this.rightEl.style.display = 'none';
      }
    } else {
      this.bottomEl.style.display = 'none';
      if (inspectedUnit) {
        this.renderReadonlyInspector(snapshot, inspectedUnit);
      } else {
        this.inspectorKey = '';
        this.rightEl.style.display = 'none';
      }
    }
  }

  public updateLiveBattleStats(frame: BattleFrame): void {
    const timerEl = this.topEl.querySelector('.phase-timer');
    if (timerEl) {
      const rem = Math.max(0, Math.ceil(BALANCE.battleDurationSec - frame.elapsedSec));
      timerEl.textContent = `${rem}с`;
    }
    for (const c of frame.castles) {
      const hpEl = this.topEl.querySelector(`[data-player-hp="${c.playerIndex}"]`);
      if (hpEl) hpEl.textContent = `❤ ${Math.max(0, Math.round(c.hp))}`;
    }
  }

  private renderTopBar(snapshot: ClientSnapshot): void {
    const newKey =
      `${snapshot.round}|${snapshot.phase}|${this.cb.isMuted() ? 1 : 0}|${snapshot.self.ready ? 1 : 0}|${snapshot.self.alive ? 1 : 0}|` +
      snapshot.players
        .map(
          (p) =>
            `${p.id}:${p.hp}:${p.gold}:${p.alive ? 1 : 0}:${p.ready ? 1 : 0}:${p.townHallLevel}:${p.fortificationsLevel}:${p.guildLevel}:${p.heroCountOnField}`,
        )
        .join(',');
    if (newKey === this.topKey) {
      const timerEl = this.topEl.querySelector('.phase-timer');
      if (timerEl) timerEl.textContent = `${snapshot.phaseTimerSec}с`;
      return;
    }
    this.topKey = newKey;

    const phaseLabel =
      snapshot.phase === 'PLANNING'
        ? 'ПЛАНИРОВАНИЕ'
        : snapshot.phase === 'BATTLE'
          ? 'БИТВА'
          : snapshot.phase === 'ROUND_SUMMARY'
            ? 'ИТОГИ'
            : 'ФИНАЛ';

    const readyBtn =
      snapshot.phase === 'PLANNING' && snapshot.self.alive
        ? `<button id="co-ready-btn" class="btn btn-ready ${snapshot.self.ready ? 'is-ready' : ''}">
            <span>${snapshot.self.ready ? 'Отмена' : 'ГОТОВ'}</span>
            <span class="kbd kbd-light">G</span>
          </button>`
        : '';

    this.topEl.innerHTML = `
      <div class="top-group">
        <div class="panel phase-badge">
          <span>Р${snapshot.round}</span>
          <span style="color:var(--text-muted)">•</span>
          <span>${phaseLabel}</span>
          <span class="phase-timer">${snapshot.phaseTimerSec}с</span>
        </div>
        <button id="co-cam-home" class="btn btn-icon-kbd" title="К моему замку (C)">
          <span>🏰</span><span class="kbd">C</span>
        </button>
        <button id="co-emote-dance" class="btn btn-icon-kbd" title="Порофлить / Танец (T)">
          <span>🕺</span><span class="kbd">T</span>
        </button>
        <button id="co-mute" class="btn btn-icon-kbd" title="Звук">${this.cb.isMuted() ? '🔇' : '🔊'}</button>
      </div>

      <div class="top-group players-strip">
        ${snapshot.players
          .map(
            (p) => `
          <div class="player-pill ${p.id === snapshot.self.id ? 'is-self' : ''} ${!p.alive ? 'is-dead' : ''}">
            <span class="color-dot" style="background:${p.color};margin-right:0"></span>
            <div style="flex:1;min-width:0;">
              <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
                <span class="pill-name">${p.name}</span>
                <span class="pill-lvl">Р${p.townHallLevel}/У${p.fortificationsLevel}/Г${p.guildLevel}</span>
              </div>
              <div class="pill-stats">
                <span class="hp-mini" data-player-hp="${p.playerIndex}">❤ ${p.hp}</span> • 🪙 ${p.gold} • ⚔ ${p.heroCountOnField} ${p.ready && snapshot.phase === 'PLANNING' ? '✓' : ''}
              </div>
            </div>
          </div>
        `,
          )
          .join('')}
      </div>

      <div class="top-group">
        ${readyBtn}
      </div>
    `;

    this.topEl.querySelector('#co-mute')?.addEventListener('click', () => this.cb.onToggleMute());
    this.topEl.querySelector('#co-emote-dance')?.addEventListener('click', () => this.cb.onEmoteDance?.());
    this.topEl.querySelector('#co-cam-home')?.addEventListener('click', () => this.cb.onFocusCastle());
    this.topEl.querySelector('#co-ready-btn')?.addEventListener('click', () => {
      this.cb.onCommand({ type: 'set_ready', ready: !snapshot.self.ready });
    });
  }

  private renderLeftRail(snapshot: ClientSnapshot): void {
    const p = snapshot.self;
    const synList = p.synergies.activeList;
    const dominantSpell = SPELL_BY_FACTION[p.synergies.dominantFaction];
    const fieldCount = p.heroes.filter((h) => h.slotIndex !== null).length;
    const maxUnits = getEffectiveMaxUnits(p.townHallLevel, p.doctrines);
    const pendingEvos = p.heroes.filter(needsEvolutionChoice);

    const newKey =
      `${snapshot.phase}|${fieldCount}|${maxUnits}|${dominantSpell.id}|${pendingEvos.map((h) => `${h.uid}:${h.star}`).join(',')}|` +
      synList.map((s) => `${s.id}:${s.count}:${s.activeTierCount ?? 0}:${s.nextTierCount}`).join(',') +
      `|${p.doctrines.join(',')}|${p.itemInventory.join(',')}`;
    if (newKey === this.leftKey) return;
    this.leftKey = newKey;
    this.popover.hide();

    this.leftEl.innerHTML = `
      ${
        pendingEvos.length > 0 && snapshot.phase === 'PLANNING'
          ? `
        <button id="co-next-evo" class="panel evo-banner-btn">
          <span>⚡ Эволюция (${pendingEvos.length}) <span class="kbd kbd-dark">Tab</span></span>
          <span style="font-size:11px;opacity:0.85;">Выбрать ветку бесплатно</span>
        </button>
      `
          : ''
      }

      <div class="panel side-box">
        <div class="side-title">Синергии (${fieldCount}/${maxUnits})</div>
        <div class="syn-note">Только уникальные герои</div>
        ${
          synList.length === 0
            ? `<div class="muted-note">Купите героев внизу, чтобы собрать синергии.</div>`
            : synList
                .map((s) => {
                  const def = SYNERGY_MAP[s.id];
                  const active = s.activeTierCount !== null;
                  const icon =
                    s.kind === 'faction'
                      ? factionIcon(s.id as FactionId, 16)
                      : classIcon(s.id as ClassId, 16);
                  return `
                    <div class="syn-item ${active ? 'active' : ''}" data-syn-id="${s.id}" style="border-left-color:${def?.color ?? '#94a3b8'}">
                      <div class="syn-row-head">
                        <span style="display:flex;align-items:center;gap:6px;">${icon}<strong>${def?.name ?? s.id}</strong></span>
                        <span style="color:${active ? def?.color : 'var(--text-muted)'};font-weight:800;">${s.count}/${active ? s.activeTierCount : s.nextTierCount}</span>
                      </div>
                      <div class="syn-desc">${s.description}</div>
                    </div>
                  `;
                })
                .join('')
        }
        <div class="spell-foot">
          ${factionIcon(dominantSpell.faction, 14)}
          <span>Магия: <strong style="color:${dominantSpell.color}">${dominantSpell.name}</strong></span>
        </div>
      </div>

      ${
        p.doctrines.length > 0 || p.itemInventory.length > 0
          ? `
        <div class="panel side-box">
          <div class="side-title">Доктрины и сумка</div>
          ${p.doctrines
            .map((id) => {
              const a = ARTIFACT_MAP[id];
              return a
                ? `<div class="syn-item active" style="border-left-color:${a.color}"><strong>${a.name}</strong><div class="syn-desc">${a.description}</div></div>`
                : '';
            })
            .join('')}
          ${p.itemInventory
            .map((id) => {
              const a = ARTIFACT_MAP[id];
              return a
                ? `<div class="syn-item" style="border-left-color:${a.color}"><strong>${a.name}</strong> <span style="color:var(--gold);font-size:11px;">(сумка)</span><div class="syn-desc">Выберите героя → Экипировать</div></div>`
                : '';
            })
            .join('')}
        </div>
      `
          : ''
      }
    `;

    this.leftEl.querySelector('#co-next-evo')?.addEventListener('click', () => {
      if (pendingEvos[0]) this.cb.onSelectHero(pendingEvos[0].uid);
    });

    // Instant hover popovers on synergies showing all tiers + roster!
    this.leftEl.querySelectorAll<HTMLElement>('[data-syn-id]').forEach((el) => {
      el.addEventListener('mouseenter', () => {
        const synId = el.dataset.synId as FactionId | ClassId;
        const def = SYNERGY_MAP[synId];
        if (!def) return;
        const roster = heroesForSynergy(synId, def.kind);
        const count =
          def.kind === 'faction'
            ? p.synergies.factionCounts[synId as FactionId]
            : p.synergies.classCounts[synId as ClassId];
        this.popover.show(
          el,
          `
            <div class="pop-head">
              <strong style="color:${def.color};font-size:15px;">${def.name}</strong>
              <span class="pop-chip">${count} уник.</span>
            </div>
            <div class="pop-tiers">
              ${def.tiers
                .map(
                  (t) =>
                    `<div class="${count >= t.count ? 'pop-tier-active' : ''}"><strong>(${t.count}):</strong> ${t.description}</div>`,
                )
                .join('')}
            </div>
            <div class="pop-foot"><strong>Герои:</strong> ${roster.join(', ')}</div>
          `,
        );
      });
      el.addEventListener('mouseleave', () => this.popover.hide());
    });
  }

  private renderEvolutionBlock(
    hero: HeroInstance,
    starReq: 2 | 3,
    branchA: { name: string; description: string },
    branchB: { name: string; description: string },
    picked: BranchKey | null,
  ): string {
    const unlocked = hero.star >= starReq;
    const title = starReq === 2 ? '2★ Специализация (бесплатно)' : '3★ Финальная эволюция (бесплатно)';
    const starTag = starReq === 2 ? mergeStars(2) : mergeStars(3);

    if (!unlocked) {
      return `
        <div class="evo-section evo-locked">
          <div class="evo-title">${starTag} <span>${starReq === 2 ? 'Откроется на 2★ (3 копии)' : 'Откроется на 3★ (3× 2★)'}</span></div>
          <div class="evo-preview-row">
            <span><strong>${branchA.name}</strong></span>
            <span style="color:var(--text-muted)">или</span>
            <span><strong>${branchB.name}</strong></span>
          </div>
        </div>
      `;
    }

    const pairs: Array<[BranchKey, { name: string; description: string }]> = [
      ['branchA', branchA],
      ['branchB', branchB],
    ];

    return `
      <div class="evo-section ${!picked ? 'evo-needs-choice' : ''}">
        <div class="side-title" style="display:flex;align-items:center;gap:6px;">
          ${starTag} <span>${title}</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;">
          ${pairs
            .map(([bk, b]) => {
              const isPicked = picked === bk;
              const disabled = picked !== null;
              return `
                <div class="branch-card ${isPicked ? 'picked' : ''}">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                    <strong style="font-size:13px;">${b.name}</strong>
                    ${
                      isPicked
                        ? `<span style="color:var(--gold);font-size:11px;font-weight:800;">ВЫБРАНО</span>`
                        : !disabled
                          ? `<button class="btn btn-sm btn-gold" data-evo-star="${starReq}" data-evo-branch="${bk}">Выбрать</button>`
                          : ''
                    }
                  </div>
                  <div style="font-size:11px;color:var(--text-muted);line-height:1.35;">${b.description}</div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  private renderReadonlyInspector(snapshot: ClientSnapshot, info: InspectedUnitInfo): void {
    const def = HERO_MAP[info.defId];
    if (!def) {
      this.inspectorKey = '';
      this.rightEl.style.display = 'none';
      return;
    }

    const owner = snapshot.players.find((pl) => pl.id === info.playerId);
    const tierColor = TIER_COLORS[def.tier];
    const hpMax = info.maxHp ?? Math.round(def.stats.hp * BALANCE.starHpMult[info.star]);
    const hpCur = info.hp ?? hpMax;
    const dmg = Math.round(def.stats.damage * BALANCE.starDmgMult[info.star]);
    const newKey = `ro|${info.kind}|${info.heroUid}|${info.unitId ?? ''}|${info.star}|${hpCur}|${hpMax}|${info.tier2Branch ?? ''}|${info.tier3Branch ?? ''}|${info.artifactId ?? ''}`;
    this.rightEl.style.display = 'flex';
    if (newKey === this.inspectorKey) return;
    this.inspectorKey = newKey;

    const b2 = info.tier2Branch === 'branchA' ? def.tier2A : info.tier2Branch === 'branchB' ? def.tier2B : null;
    const b3 = info.tier3Branch === 'branchA' ? def.tier3A : info.tier3Branch === 'branchB' ? def.tier3B : null;
    const art = info.artifactId ? ARTIFACT_MAP[info.artifactId] : null;

    this.rightEl.innerHTML = `
      <div class="inspector-head">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
          <div class="inspector-portrait-wrap" style="border-color:${tierColor}">
            ${this.portraitHtml(def.id, def.faction, 'inspector-portrait', 32)}
          </div>
          <div style="min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;">
              <strong style="font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${def.name}</strong>
              ${mergeStars(info.star)}
            </div>
            <div style="font-size:11px;font-weight:800;color:${info.isEnemy ? '#fca5a5' : '#93c5fd'};margin-top:2px;">
              ${info.isEnemy ? `ВРАГ • ${owner?.name ?? ''}` : 'ВАШ ГЕРОЙ'}
            </div>
            <div class="inspector-tags">
              <span class="tag-pill">${factionIcon(def.faction, 13)} ${FACTION_NAMES[def.faction]}</span>
              ${def.classes.map((cid) => `<span class="tag-pill">${classIcon(cid, 13)} ${CLASS_NAMES[cid]}</span>`).join('')}
            </div>
          </div>
        </div>
        <button id="co-close-insp" class="btn btn-sm" title="Закрыть (Esc)">✕</button>
      </div>

      <div class="inspector-stats">
        <span>❤ <strong>${hpCur}/${hpMax}</strong></span>
        <span>⚔ <strong>${dmg}</strong></span>
        <span>🛡 <strong>${def.stats.armor}</strong></span>
        <span>📏 <strong>${def.stats.range}</strong></span>
      </div>

      ${
        def.aura
          ? `<div class="inspector-aura">Аура: <strong style="color:var(--gold)">${def.aura.name}</strong> — ${def.aura.description}</div>`
          : `<div class="inspector-aura">${def.description}</div>`
      }

      <div class="evo-section ${b2 ? '' : 'evo-locked'}">
        <div class="evo-title">${mergeStars(2)} <span>2★ Специализация</span></div>
        ${
          b2
            ? `<div class="branch-card picked"><strong style="font-size:12px;">${b2.name}</strong><div style="font-size:11px;color:var(--text-muted);">${b2.description}</div></div>`
            : `<div style="font-size:11px;color:var(--text-muted);">Не выбрана (${info.star < 2 ? '1★ герой' : 'ожидается'})</div>`
        }
      </div>

      <div class="evo-section ${b3 ? '' : 'evo-locked'}">
        <div class="evo-title">${mergeStars(3)} <span>3★ Финальная эволюция</span></div>
        ${
          b3
            ? `<div class="branch-card picked"><strong style="font-size:12px;">${b3.name}</strong><div style="font-size:11px;color:var(--text-muted);">${b3.description}</div></div>`
            : `<div style="font-size:11px;color:var(--text-muted);">Не выбрана</div>`
        }
      </div>

      <div>
        <div class="side-title" style="margin-bottom:4px;">Предмет героя</div>
        ${
          art
            ? `<div class="branch-card picked">
                <strong style="font-size:12px;color:${art.color}">${art.name}</strong>
                <div style="font-size:11px;color:var(--text-muted);">${art.description}</div>
              </div>`
            : `<div style="font-size:12px;color:var(--text-muted);">Нет предмета</div>`
        }
      </div>

      ${
        info.route
          ? `<div class="muted-note" style="text-align:center;">Маршрут прошлого раунда: <strong>${ROUTE_NAMES[info.route]}</strong></div>`
          : ''
      }
    `;

    this.rightEl.querySelector('#co-close-insp')?.addEventListener('click', () => {
      this.cb.onClearInspect();
    });
  }

  private renderInspector(snapshot: ClientSnapshot, selectedHeroUid: string | null): void {
    const hero = snapshot.self.heroes.find((h) => h.uid === selectedHeroUid);
    if (!hero) {
      this.inspectorKey = '';
      this.rightEl.style.display = 'none';
      return;
    }
    const def = HERO_MAP[hero.defId];
    if (!def) {
      this.inspectorKey = '';
      this.rightEl.style.display = 'none';
      return;
    }

    const newKey =
      `own|${hero.uid}|${hero.star}|${hero.slotIndex ?? 'b'}|${hero.route}|` +
      `${hero.tier2Branch ?? ''}|${hero.tier3Branch ?? ''}|${hero.artifactId ?? ''}|` +
      `${snapshot.self.gold}|${snapshot.self.freeRepositionsLeft}|${snapshot.self.itemInventory.join(',')}`;
    this.rightEl.style.display = 'flex';
    if (newKey === this.inspectorKey) return;
    this.inspectorKey = newKey;

    const tierColor = TIER_COLORS[def.tier];
    const hp = Math.round(def.stats.hp * BALANCE.starHpMult[hero.star]);
    const dmg = Math.round(def.stats.damage * BALANCE.starDmgMult[hero.star]);
    const refund = Math.max(1, Math.floor(hero.investedGold * BALANCE.sellRefundRatio));
    const equippedArt = hero.artifactId ? ARTIFACT_MAP[hero.artifactId] : null;
    const isOldFieldHero = !hero.purchasedThisRound && hero.slotIndex !== null;
    const routeCostLabel =
      isOldFieldHero && snapshot.self.freeRepositionsLeft <= 0 ? ` (${BALANCE.extraRepositionCost}g)` : '';

    this.rightEl.innerHTML = `
      <div class="inspector-head">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
          <div class="inspector-portrait-wrap" style="border-color:${tierColor}">
            ${this.portraitHtml(def.id, def.faction, 'inspector-portrait', 32)}
          </div>
          <div style="min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;">
              <strong style="font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${def.name}</strong>
              ${mergeStars(hero.star)}
            </div>
            <div style="font-size:11px;color:${tierColor};font-weight:800;margin-top:1px;">
              Тир ${def.tier} • ${def.cost}g
            </div>
            <div class="inspector-tags">
              <span class="tag-pill">${factionIcon(def.faction, 13)} ${FACTION_NAMES[def.faction]}</span>
              ${def.classes.map((cid) => `<span class="tag-pill">${classIcon(cid, 13)} ${CLASS_NAMES[cid]}</span>`).join('')}
            </div>
          </div>
        </div>
        <button id="co-close-insp" class="btn btn-sm" title="Закрыть (Esc)">✕</button>
      </div>

      <div class="inspector-stats">
        <span>❤ <strong>${hp}</strong></span>
        <span>⚔ <strong>${dmg}</strong></span>
        <span>🛡 <strong>${def.stats.armor}</strong></span>
        <span>📏 <strong>${def.stats.range}</strong></span>
      </div>

      ${
        def.aura
          ? `<div class="inspector-aura">Аура: <strong style="color:var(--gold)">${def.aura.name}</strong> — ${def.aura.description}</div>`
          : `<div class="inspector-aura">${def.description}</div>`
      }

      ${this.renderEvolutionBlock(hero, 2, def.tier2A, def.tier2B, hero.tier2Branch)}
      ${this.renderEvolutionBlock(hero, 3, def.tier3A, def.tier3B, hero.tier3Branch)}

      <div>
        <div class="side-title" style="margin-bottom:5px;">Маршрут${routeCostLabel}</div>
        <div class="route-grid">
          ${(['center', 'guard', 'left', 'right'] as RouteId[])
            .map((r) => {
              const titles: Record<RouteId, string> = {
                center: 'Голубые стрелки → идти в центр и захватывать Обелиск',
                guard: 'Зелёные стрелки → охранять ваши башни до 35с (Внезапной смерти)',
                left: 'Оранжевые стрелки → фланговый рейд на замок соседа слева',
                right: 'Фиолетовые стрелки → фланговый рейд на замок соседа справа',
              };
              return `<button class="btn btn-sm ${hero.route === r ? 'btn-active' : ''}" data-route="${r}" title="${titles[r]}">${ROUTE_NAMES[r]}</button>`;
            })
            .join('')}
        </div>
        <div class="route-hint">${
          hero.route === 'center'
            ? 'Голубые стрелки → захват Обелиска в центре'
            : hero.route === 'guard'
              ? 'Зелёные стрелки → оборона у ваших башен до 35с'
              : hero.route === 'left'
                ? 'Оранжевые стрелки → рейд на левого соседа'
                : 'Фиолетовые стрелки → рейд на правого соседа'
        }</div>
      </div>

      <div>
        <div class="side-title" style="margin-bottom:4px;">Предмет героя</div>
        ${
          equippedArt
            ? `<div class="branch-card picked" style="flex-direction:row;justify-content:space-between;align-items:center;">
                <div>
                  <strong style="font-size:12px;color:${equippedArt.color}">${equippedArt.name}</strong>
                  <div style="font-size:11px;color:var(--text-muted);">${equippedArt.description}</div>
                </div>
                <button id="co-unequip" class="btn btn-sm">Снять</button>
              </div>`
            : `<div style="font-size:12px;color:var(--text-muted);">Нет предмета</div>`
        }
        ${
          snapshot.self.itemInventory.length > 0
            ? `<div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:5px;">
                ${snapshot.self.itemInventory
                  .map((aid) => {
                    const a = ARTIFACT_MAP[aid];
                    return a ? `<button class="btn btn-sm" data-equip="${aid}">+ ${a.name}</button>` : '';
                  })
                  .join('')}
              </div>`
            : ''
        }
      </div>

      <div style="display:flex;gap:6px;">
        ${
          hero.slotIndex !== null
            ? `<button id="co-to-bench" class="btn btn-sm btn-kbd-row" style="flex:1;"><span>В резерв</span><span class="kbd">B</span></button>`
            : `<span style="font-size:11px;color:var(--gold);flex:1;align-self:center;">Кликни / перетащи на 4×3</span>`
        }
        <button id="co-sell" class="btn btn-sm btn-danger btn-kbd-row" style="flex:1;"><span>+${refund}g</span><span class="kbd">X</span></button>
      </div>
    `;

    this.rightEl.querySelector('#co-close-insp')?.addEventListener('click', () => this.cb.onSelectHero(null));
    this.rightEl.querySelectorAll<HTMLButtonElement>('[data-route]').forEach((btn) => {
      btn.addEventListener('click', () =>
        this.cb.onCommand({ type: 'set_route', heroUid: hero.uid, route: btn.dataset.route as RouteId }),
      );
    });
    this.rightEl.querySelectorAll<HTMLButtonElement>('[data-evo-branch]').forEach((btn) => {
      btn.addEventListener('click', () =>
        this.cb.onCommand({
          type: 'choose_evolution',
          heroUid: hero.uid,
          star: Number(btn.dataset.evoStar) as 2 | 3,
          branch: btn.dataset.evoBranch as BranchKey,
        }),
      );
    });
    this.rightEl.querySelector('#co-unequip')?.addEventListener('click', () => {
      this.cb.onCommand({ type: 'unequip_item', heroUid: hero.uid });
    });
    this.rightEl.querySelectorAll<HTMLButtonElement>('[data-equip]').forEach((btn) => {
      btn.addEventListener('click', () =>
        this.cb.onCommand({ type: 'equip_item', heroUid: hero.uid, artifactId: btn.dataset.equip! }),
      );
    });
    this.rightEl.querySelector('#co-to-bench')?.addEventListener('click', () => {
      this.cb.onCommand({ type: 'move_to_bench', heroUid: hero.uid });
    });
    this.rightEl.querySelector('#co-sell')?.addEventListener('click', () => {
      this.cb.onCommand({ type: 'sell_hero', heroUid: hero.uid });
      this.cb.onSelectHero(null);
    });
  }

  private renderBottomDock(snapshot: ClientSnapshot, selectedHeroUid: string | null): void {
    const p = snapshot.self;
    const benchSlots = Array.from({ length: BALANCE.benchSlots }, (_, idx) => p.heroes.find((h) => h.benchIndex === idx) ?? null);
    const ownedSig = p.heroes
      .map((h) => `${h.uid}:${h.defId}:${h.star}:${h.benchIndex ?? ''}:${h.slotIndex ?? ''}:${h.artifactId ? 1 : 0}:${needsEvolutionChoice(h) ? 1 : 0}`)
      .join(',');

    const newKey =
      `${p.gold}|${p.freeRerollsLeft}|${p.freeRepositionsLeft}|${p.townHallLevel}|${p.fortificationsLevel}|${p.guildLevel}|` +
      `${p.doctrines.join(',')}|${p.shop.join(',')}|${ownedSig}|${selectedHeroUid ?? ''}|` +
      `${Object.values(p.synergies.factionCounts).join(',')}|${Object.values(p.synergies.classCounts).join(',')}`;
    if (newKey === this.bottomKey) return;
    this.bottomKey = newKey;
    this.popover.hide();

    const thCost = BALANCE.townHall.upgradeCosts[p.townHallLevel + 1];
    const fortCost = BALANCE.fortifications.upgradeCosts[p.fortificationsLevel + 1];
    const guildCost = BALANCE.guild.upgradeCosts[p.guildLevel + 1];
    const maxUnits = getEffectiveMaxUnits(p.townHallLevel, p.doctrines);
    const fieldCount = p.heroes.filter((h) => h.slotIndex !== null).length;

    const countByDefAndStar = new Map<string, { s1: number; s2: number }>();
    const fieldDefSet = new Set(p.heroes.filter((h) => h.slotIndex !== null).map((h) => h.defId));
    for (const h of p.heroes) {
      const rec = countByDefAndStar.get(h.defId) ?? { s1: 0, s2: 0 };
      if (h.star === 1) rec.s1++;
      else if (h.star === 2) rec.s2++;
      countByDefAndStar.set(h.defId, rec);
    }

    const rerollLabel =
      p.freeRerollsLeft > 0 ? `Обновить (БЕСПЛ. ×${p.freeRerollsLeft})` : `Обновить (${BALANCE.rerollCost}g)`;
    const rerollDisabled = p.freeRerollsLeft <= 0 && p.gold < BALANCE.rerollCost;

    this.bottomEl.innerHTML = `
      <div class="panel dock-panel castle-upgrades">
        <div class="side-title">Замок • Поле: ${fieldCount}/${maxUnits}</div>
        <button id="co-up-th" data-castle-pop="th" class="btn upgrade-btn" ${thCost === undefined || p.gold < thCost ? 'disabled' : ''}>
          <span class="btn-kbd-left"><span class="kbd">F</span><span>Ратуша Lv${p.townHallLevel}</span></span>
          <span style="color:var(--gold)">${thCost !== undefined ? `${thCost}g` : 'MAX'}</span>
        </button>
        <button id="co-up-fort" data-castle-pop="fort" class="btn upgrade-btn" ${fortCost === undefined || p.gold < fortCost ? 'disabled' : ''}>
          <span>Укрепления Lv${p.fortificationsLevel} (${BALANCE.fortifications.towerCount[p.fortificationsLevel]} баш.)</span>
          <span style="color:var(--gold)">${fortCost !== undefined ? `${fortCost}g` : 'MAX'}</span>
        </button>
        <button id="co-up-guild" data-castle-pop="guild" class="btn upgrade-btn" ${guildCost === undefined || p.gold < guildCost ? 'disabled' : ''}>
          <span>Гильдия Lv${p.guildLevel} (×${BALANCE.guild.spellPowerMult[p.guildLevel]})</span>
          <span style="color:var(--gold)">${guildCost !== undefined ? `${guildCost}g` : 'MAX'}</span>
        </button>
        <div class="dock-meta-line">Перестановок бесплатно: <strong>${p.freeRepositionsLeft}</strong></div>
      </div>

      <div class="dock-center">
        <div class="panel bench-strip-panel">
          <div class="bench-strip-title">Резерв (${BALANCE.benchSlots})</div>
          <div class="bench-strip">
            ${benchSlots
              .map((h, idx) => {
                if (!h) {
                  return `<div class="bench-cell empty"><span>${idx + 1}</span></div>`;
                }
                const def = HERO_MAP[h.defId];
                const tierColor = def ? TIER_COLORS[def.tier] : '#94a3b8';
                const evo = needsEvolutionChoice(h);
                return `
                  <button class="bench-cell occupied ${h.uid === selectedHeroUid ? 'selected' : ''} ${evo ? 'has-evo' : ''}"
                    style="border-color:${h.uid === selectedHeroUid ? '#fff' : tierColor}"
                    data-bench-uid="${h.uid}">
                    ${def ? this.portraitHtml(def.id, def.faction, 'bench-portrait', 20) : ''}
                    <div class="bench-stars">${mergeStars(h.star)}</div>
                    ${h.artifactId ? `<span class="bench-item-dot"></span>` : ''}
                    ${evo ? `<span class="evo-alert">ВЕТКА!</span>` : ''}
                    <div class="bench-name">${def?.name ?? ''}</div>
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>

        <div class="panel dock-panel shop-area">
          <div class="shop-header">
            <div style="display:flex;align-items:center;gap:12px;min-width:0;">
              <span class="gold-chip">🪙 ${p.gold}g</span>
              <span class="shop-legend">
                <span style="color:${TIER_COLORS[1]}">● 1g</span>
                <span style="color:${TIER_COLORS[2]}">● 2g</span>
                <span style="color:${TIER_COLORS[3]}">● 3g</span>
                <span style="color:${TIER_COLORS[4]}">● 4g</span>
                <span style="color:${TIER_COLORS[5]}">● 5g</span>
              </span>
            </div>
            <button id="co-reroll" class="btn btn-gold btn-kbd-row" ${rerollDisabled ? 'disabled' : ''}>
              <span>${rerollLabel}</span>
              <span class="kbd kbd-dark">R</span>
            </button>
          </div>

          <div class="shop-cards">
            ${p.shop
              .map((defId, idx) => {
                if (!defId) {
                  return `<button class="shop-card empty-slot" disabled><span>Куплено</span></button>`;
                }
                const def = HERO_MAP[defId];
                if (!def) return '';
                const tierColor = TIER_COLORS[def.tier];
                const canAfford = p.gold >= def.cost;
                const rec = countByDefAndStar.get(def.id) ?? { s1: 0, s2: 0 };
                const willMerge3 = rec.s1 >= 2 && rec.s2 >= 2;
                const willMerge2 = rec.s1 >= 2;
                const mergeBadge = willMerge3
                  ? `<span class="merge-badge merge-3">→ ★★★!</span>`
                  : willMerge2
                    ? `<span class="merge-badge merge-2">2/3 → ★★!</span>`
                    : rec.s1 === 1
                      ? `<span class="merge-badge merge-1">1/3</span>`
                      : '';

                const matchesFaction = p.synergies.factionCounts[def.faction] > 0;
                const matchesClass = def.classes.some((cid) => p.synergies.classCounts[cid] > 0);
                const synMatch = matchesFaction || matchesClass;

                return `
                  <button class="shop-card ${synMatch ? 'syn-match' : ''} ${willMerge2 ? 'can-merge' : ''}"
                    style="--tier-color:${tierColor};border-color:${willMerge2 ? '#fbbf24' : tierColor}"
                    data-buy="${idx}" data-shop-def="${def.id}" ${canAfford ? '' : 'disabled'}>
                    <div class="shop-portrait-box" style="background:radial-gradient(circle at 50% 60%, ${tierColor}33, rgba(10,15,24,0.8))">
                      ${this.portraitHtml(def.id, def.faction, 'hero-portrait', 34)}
                      <span class="shop-price">${def.cost}g</span>
                      ${mergeBadge}
                    </div>
                    <div class="shop-minimal-foot">
                      <span class="shop-name" style="color:${tierColor}">${def.name}</span>
                      <span class="shop-icon-row">
                        ${factionIcon(def.faction, 16)}
                        ${def.classes.map((cid) => classIcon(cid, 15)).join('')}
                      </span>
                    </div>
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>
      </div>
    `;

    this.bottomEl.querySelector('#co-up-th')?.addEventListener('click', () => this.cb.onCommand({ type: 'upgrade_town_hall' }));
    this.bottomEl.querySelector('#co-up-fort')?.addEventListener('click', () => this.cb.onCommand({ type: 'upgrade_fortifications' }));
    this.bottomEl.querySelector('#co-up-guild')?.addEventListener('click', () => this.cb.onCommand({ type: 'upgrade_guild' }));
    this.bottomEl.querySelector('#co-reroll')?.addEventListener('click', () => this.cb.onCommand({ type: 'reroll_shop' }));

    this.bottomEl.querySelectorAll<HTMLButtonElement>('[data-buy]').forEach((btn) => {
      btn.addEventListener('click', () =>
        this.cb.onCommand({ type: 'buy_hero', shopIndex: Number(btn.dataset.buy) }),
      );
    });

    // Instant rich popovers on Shop Cards
    this.bottomEl.querySelectorAll<HTMLElement>('[data-shop-def]').forEach((card) => {
      card.addEventListener('mouseenter', () => {
        const def = HERO_MAP[card.dataset.shopDef!];
        if (!def) return;
        const alreadyOnField = fieldDefSet.has(def.id);
        const synDeltas: string[] = [];
        if (!alreadyOnField) {
          const fSyn = SYNERGY_MAP[def.faction];
          const fc = p.synergies.factionCounts[def.faction];
          const fNext = fSyn?.tiers.find((t) => t.count > fc)?.count ?? fc + 1;
          const fHits = fSyn?.tiers.some((t) => t.count === fc + 1);
          synDeltas.push(
            `<span class="${fHits ? 'pop-hit' : ''}">${FACTION_NAMES[def.faction]}: ${fc}/${fNext} → ${fc + 1}/${fNext}${fHits ? ' ✓' : ''}</span>`,
          );
          for (const cid of def.classes) {
            const cSyn = SYNERGY_MAP[cid];
            const cc = p.synergies.classCounts[cid];
            const cNext = cSyn?.tiers.find((t) => t.count > cc)?.count ?? cc + 1;
            const cHits = cSyn?.tiers.some((t) => t.count === cc + 1);
            synDeltas.push(
              `<span class="${cHits ? 'pop-hit' : ''}">${CLASS_NAMES[cid]}: ${cc}/${cNext} → ${cc + 1}/${cNext}${cHits ? ' ✓' : ''}</span>`,
            );
          }
        } else {
          synDeltas.push(`<span style="color:var(--gold)">Дубликат для слияния 3-в-1 (не даёт +1 к синергии)</span>`);
        }

        this.popover.show(
          card,
          `
            <div class="pop-head">
              <div>
                <div style="font-size:15px;font-weight:800;color:${TIER_COLORS[def.tier]}">${def.name}</div>
                <div class="pop-sub">${factionIcon(def.faction, 14)} ${FACTION_NAMES[def.faction]} • ${def.classes.map((c) => `${classIcon(c, 13)} ${CLASS_NAMES[c]}`).join(' / ')}</div>
              </div>
              <span class="pop-chip">${def.cost}g</span>
            </div>
            <div class="pop-stats">
              <span>❤ <strong>${def.stats.hp}</strong></span>
              <span>⚔ <strong>${def.stats.damage}</strong></span>
              <span>🛡 <strong>${def.stats.armor}</strong></span>
              <span>📏 <strong>${def.stats.range}</strong></span>
            </div>
            <div class="pop-body">
              ${
                def.aura
                  ? `<div><strong style="color:var(--gold)">Аура «${def.aura.name}»:</strong> ${def.aura.description}</div>`
                  : `<div>${def.description}</div>`
              }
            </div>
            <div class="pop-evo">
              <div>${mergeStars(2)} <strong>${def.tier2A.name}</strong> <span style="opacity:0.5">|</span> <strong>${def.tier2B.name}</strong></div>
              <div>${mergeStars(3)} <strong>${def.tier3A.name}</strong> <span style="opacity:0.5">|</span> <strong>${def.tier3B.name}</strong></div>
            </div>
            <div class="pop-foot pop-deltas">${synDeltas.join('')}</div>
          `,
        );
      });
      card.addEventListener('mouseleave', () => this.popover.hide());
    });

    // Instant popovers on Castle Upgrades
    this.bottomEl.querySelectorAll<HTMLElement>('[data-castle-pop]').forEach((btn) => {
      btn.addEventListener('mouseenter', () => {
        const kind = btn.dataset.castlePop!;
        let title = '';
        let body = '';
        let extra = '';
        if (kind === 'th') {
          title = `Ратуша (Lv${p.townHallLevel})`;
          body = 'Увеличивает лимит героев на поле (3 → 8), доход золота каждый раунд (+0..+5g) и шанс выпадения редких героев (2g–5g) в магазине.';
          extra = 'Горячая клавиша: <span class="kbd">F</span>';
        } else if (kind === 'fort') {
          title = `Укрепления (Lv${p.fortificationsLevel})`;
          body = 'Защитные башни перед вашим Замком: Lv1 — 1 башня (420 HP / 34 ур.), Lv2 — 2 башни (560 HP / 44 ур.), Lv3 — 2 усиленные башни (780 HP / 58 ур.).';
        } else {
          title = `Гильдия (Lv${p.guildLevel})`;
          body = 'Усиливает глобальную магию [2] в бою (урон, лечение и DoT): Lv1 ×1.0 → Lv2 ×1.45 → Lv3 ×1.95.';
        }
        this.popover.show(
          btn,
          `
            <div class="pop-head"><strong style="color:var(--gold);font-size:15px;">${title}</strong></div>
            <div class="pop-body">${body}</div>
            ${extra ? `<div class="pop-foot">${extra}</div>` : ''}
          `,
        );
      });
      btn.addEventListener('mouseleave', () => this.popover.hide());
    });

    // Instant popovers on Bench Heroes
    this.bottomEl.querySelectorAll<HTMLElement>('[data-bench-uid]').forEach((el) => {
      el.addEventListener('click', () => this.cb.onSelectHero(el.dataset.benchUid!));
      el.addEventListener('mouseenter', () => {
        const h = p.heroes.find((it) => it.uid === el.dataset.benchUid);
        const def = h ? HERO_MAP[h.defId] : null;
        if (!h || !def) return;
        const art = h.artifactId ? ARTIFACT_MAP[h.artifactId] : null;
        this.popover.show(
          el,
          `
            <div class="pop-head">
              <strong style="color:${TIER_COLORS[def.tier]};font-size:14px;">${def.name} ${mergeStars(h.star)}</strong>
              <span class="pop-chip">${def.cost}g</span>
            </div>
            <div class="pop-body">
              ${def.aura ? `<div><strong>${def.aura.name}:</strong> ${def.aura.description}</div>` : `<div>${def.description}</div>`}
              ${art ? `<div style="color:${art.color};margin-top:4px;">● Предмет: <strong>${art.name}</strong></div>` : ''}
              ${needsEvolutionChoice(h) ? `<div style="color:#fde047;font-weight:800;margin-top:4px;">⚡ Доступна бесплатная ветка!</div>` : ''}
            </div>
          `,
        );
      });
      el.addEventListener('mouseleave', () => this.popover.hide());
    });
  }
}

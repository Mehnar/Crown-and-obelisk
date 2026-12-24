import {
  ARTIFACT_MAP,
  BALANCE,
  CLASS_NAMES,
  HERO_MAP,
  ROUTE_NAMES,
  SPELL_BY_FACTION,
  SYNERGY_MAP,
  TIER_COLORS,
} from '@crown/data';
import type { BranchKey, ClassId, FactionId, RouteId } from '@crown/data';
import type { BattleFrame, ClientSnapshot, HeroInstance, PlanningCommand } from '../clientTypes.js';
import { classIcon, factionIcon, mergeStars } from './icons.js';

export interface PlanningCallbacks {
  onCommand: (cmd: PlanningCommand) => void;
  onSelectHero: (uid: string | null) => void;
  onToggleMute: () => void;
  onFocusCastle: () => void;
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

export class PlanningHUD {
  private topEl: HTMLElement;
  private leftEl: HTMLElement;
  private rightEl: HTMLElement;
  private bottomEl: HTMLElement;
  private cb: PlanningCallbacks;
  private portraits: Record<string, string>;
  private topKey = '';
  private leftKey = '';
  private bottomKey = '';
  private inspectorKey = '';

  constructor(cb: PlanningCallbacks, portraits: Record<string, string>) {
    this.cb = cb;
    this.portraits = portraits;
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

  private portraitHtml(defId: string, faction: FactionId, clsName = 'hero-portrait', fallbackSize = 26): string {
    const src = this.portraits[defId];
    if (src) {
      return `<img class="${clsName}" src="${src}" alt="" draggable="false" />`;
    }
    return `<div class="${clsName} portrait-fallback">${factionIcon(faction, fallbackSize)}</div>`;
  }

  public update(snapshot: ClientSnapshot, selectedHeroUid: string | null): void {
    const isPlanning = snapshot.phase === 'PLANNING';
    this.renderTopBar(snapshot);
    this.renderLeftRail(snapshot);

    if (isPlanning) {
      this.bottomEl.style.display = 'flex';
      this.renderBottomDock(snapshot, selectedHeroUid);
      this.renderInspector(snapshot, selectedHeroUid);
    } else {
      this.bottomEl.style.display = 'none';
      this.rightEl.style.display = 'none';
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
        ? `<button id="co-ready-btn" class="btn btn-ready ${snapshot.self.ready ? 'is-ready' : ''}">${snapshot.self.ready ? 'Отмена' : 'ГОТОВ'}</button>`
        : '';

    this.topEl.innerHTML = `
      <div class="top-group">
        <div class="panel phase-badge">
          <span>Р${snapshot.round}</span>
          <span style="color:var(--text-muted)">•</span>
          <span>${phaseLabel}</span>
          <span class="phase-timer">${snapshot.phaseTimerSec}с</span>
        </div>
        <button id="co-cam-home" class="btn btn-sm" title="К моему замку (C)">🏰</button>
        <button id="co-mute" class="btn btn-sm">${this.cb.isMuted() ? '🔇' : '🔊'}</button>
      </div>

      <div class="top-group players-strip">
        ${snapshot.players
          .map(
            (p) => `
          <div class="player-pill ${p.id === snapshot.self.id ? 'is-self' : ''} ${!p.alive ? 'is-dead' : ''}">
            <span class="color-dot" style="background:${p.color};margin-right:0"></span>
            <div style="flex:1;min-width:0;">
              <div style="display:flex;justify-content:space-between;gap:6px;align-items:center;">
                <span style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:118px;">${p.name}</span>
                <span style="font-size:9px;color:var(--text-muted);">Р${p.townHallLevel}/У${p.fortificationsLevel}/Г${p.guildLevel}</span>
              </div>
              <div style="font-size:11px;color:var(--text-muted);">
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
      `${fieldCount}|${maxUnits}|${dominantSpell.id}|${pendingEvos.map((h) => `${h.uid}:${h.star}`).join(',')}|` +
      synList.map((s) => `${s.id}:${s.count}:${s.activeTierCount ?? 0}:${s.nextTierCount}`).join(',') +
      `|${p.doctrines.join(',')}|${p.itemInventory.join(',')}`;
    if (newKey === this.leftKey) return;
    this.leftKey = newKey;

    this.leftEl.innerHTML = `
      ${
        pendingEvos.length > 0 && snapshot.phase === 'PLANNING'
          ? `
        <button id="co-next-evo" class="panel evo-banner-btn">
          <span>⚡ Доступна эволюция (${pendingEvos.length})</span>
          <span style="font-size:10px;opacity:0.85;">Нажми → выбрать ветку</span>
        </button>
      `
          : ''
      }

      <div class="panel side-box">
        <div class="side-title">Синергии (${fieldCount}/${maxUnits})</div>
        <div class="syn-note">Считаются только уникальные герои</div>
        ${
          synList.length === 0
            ? `<div style="font-size:11px;color:var(--text-muted);">Купите героев внизу, чтобы собрать синергии.</div>`
            : synList
                .map((s) => {
                  const def = SYNERGY_MAP[s.id];
                  const active = s.activeTierCount !== null;
                  const icon =
                    s.kind === 'faction'
                      ? factionIcon(s.id as FactionId, 13)
                      : classIcon(s.id as ClassId, 13);
                  return `
                    <div class="syn-item ${active ? 'active' : ''}" style="border-left-color:${def?.color ?? '#94a3b8'}">
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
                        <span style="display:flex;align-items:center;gap:4px;">${icon}<strong>${def?.name ?? s.id}</strong></span>
                        <span style="color:${active ? def?.color : 'var(--text-muted)'};font-weight:700;">${s.count}/${active ? s.activeTierCount : s.nextTierCount}</span>
                      </div>
                      <div class="syn-desc">${s.description}</div>
                    </div>
                  `;
                })
                .join('')
        }
        <div style="font-size:10px;color:var(--text-muted);margin-top:2px;display:flex;align-items:center;gap:4px;">
          ${factionIcon(dominantSpell.faction, 12)}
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
                ? `<div class="syn-item" style="border-left-color:${a.color}"><strong>${a.name}</strong> <span style="color:var(--gold);font-size:10px;">(предмет)</span><div class="syn-desc">Выберите героя → Экипировать</div></div>`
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
        <div class="side-title" style="display:flex;align-items:center;gap:5px;">
          ${starTag} <span>${title}</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:5px;">
          ${pairs
            .map(([bk, b]) => {
              const isPicked = picked === bk;
              const disabled = picked !== null;
              return `
                <div class="branch-card ${isPicked ? 'picked' : ''}">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                    <strong style="font-size:12px;">${b.name}</strong>
                    ${
                      isPicked
                        ? `<span style="color:var(--gold);font-size:10px;font-weight:700;">ВЫБРАНО</span>`
                        : !disabled
                          ? `<button class="btn btn-sm btn-gold" data-evo-star="${starReq}" data-evo-branch="${bk}">Выбрать</button>`
                          : ''
                    }
                  </div>
                  <div style="font-size:10px;color:var(--text-muted);line-height:1.35;">${b.description}</div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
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
      `${hero.uid}|${hero.star}|${hero.slotIndex ?? 'b'}|${hero.route}|` +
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
        <div style="display:flex;align-items:center;gap:8px;min-width:0;">
          <div class="inspector-portrait-wrap" style="border-color:${tierColor}">
            ${this.portraitHtml(def.id, def.faction, 'inspector-portrait', 28)}
          </div>
          <div style="min-width:0;">
            <div style="display:flex;align-items:center;gap:5px;">
              <strong style="font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${def.name}</strong>
              ${mergeStars(hero.star)}
            </div>
            <div style="font-size:10px;color:${tierColor};font-weight:700;margin-top:1px;">
              Тир ${def.tier} • ${def.cost}g
            </div>
            <div class="inspector-tags">
              <span class="tag-pill">${factionIcon(def.faction, 11)} ${SYNERGY_MAP[def.faction]?.name ?? def.faction}</span>
              ${def.classes.map((cid) => `<span class="tag-pill">${classIcon(cid, 11)} ${CLASS_NAMES[cid]}</span>`).join('')}
            </div>
          </div>
        </div>
        <button id="co-close-insp" class="btn btn-sm">✕</button>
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
          : `<div class="inspector-aura" style="color:var(--text-muted);">${def.description}</div>`
      }

      ${this.renderEvolutionBlock(hero, 2, def.tier2A, def.tier2B, hero.tier2Branch)}
      ${this.renderEvolutionBlock(hero, 3, def.tier3A, def.tier3B, hero.tier3Branch)}

      <div>
        <div class="side-title" style="margin-bottom:4px;">Маршрут${routeCostLabel}</div>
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
                  <strong style="font-size:11px;color:${equippedArt.color}">${equippedArt.name}</strong>
                  <div style="font-size:10px;color:var(--text-muted);">${equippedArt.description}</div>
                </div>
                <button id="co-unequip" class="btn btn-sm">Снять</button>
              </div>`
            : `<div style="font-size:11px;color:var(--text-muted);">Нет предмета</div>`
        }
        ${
          snapshot.self.itemInventory.length > 0
            ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:5px;">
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
            ? `<button id="co-to-bench" class="btn btn-sm" style="flex:1;">В резерв</button>`
            : `<span style="font-size:10px;color:var(--gold);flex:1;align-self:center;">Кликните или перетащите на 4×3</span>`
        }
        <button id="co-sell" class="btn btn-sm btn-danger" style="flex:1;">Продать (+${refund}g)</button>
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

    const thCost = BALANCE.townHall.upgradeCosts[p.townHallLevel + 1];
    const fortCost = BALANCE.fortifications.upgradeCosts[p.fortificationsLevel + 1];
    const guildCost = BALANCE.guild.upgradeCosts[p.guildLevel + 1];
    const maxUnits = getEffectiveMaxUnits(p.townHallLevel, p.doctrines);
    const fieldCount = p.heroes.filter((h) => h.slotIndex !== null).length;

    const countByDefAndStar = new Map<string, { s1: number; s2: number }>();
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
        <div class="side-title">Замок • На поле: ${fieldCount}/${maxUnits}</div>
        <button id="co-up-th" class="btn upgrade-btn" title="Увеличивает лимит героев на поле (3→8), доход золота каждый раунд и шанс редких героев (2g–5g) в магазине." ${thCost === undefined || p.gold < thCost ? 'disabled' : ''}>
          <span>Ратуша Lv${p.townHallLevel} (${BALANCE.townHall.maxUnits[p.townHallLevel]} гер.)</span>
          <span style="color:var(--gold)">${thCost !== undefined ? `${thCost}g` : 'MAX'}</span>
        </button>
        <button id="co-up-fort" class="btn upgrade-btn" title="Защитные башни перед вашим Замком: Lv1 — 1 башня (420 HP / 34 ур.), Lv2 — 2 башни (560 HP / 44 ур.), Lv3 — 2 башни (780 HP / 58 ур.)." ${fortCost === undefined || p.gold < fortCost ? 'disabled' : ''}>
          <span>Укрепления Lv${p.fortificationsLevel} (${BALANCE.fortifications.towerCount[p.fortificationsLevel]} баш.)</span>
          <span style="color:var(--gold)">${fortCost !== undefined ? `${fortCost}g` : 'MAX'}</span>
        </button>
        <button id="co-up-guild" class="btn upgrade-btn" title="Усиливает глобальную магию [2] в бою (урон, лечение и DoT): Lv1 ×1.0, Lv2 ×1.45, Lv3 ×1.95." ${guildCost === undefined || p.gold < guildCost ? 'disabled' : ''}>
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
                    data-bench-uid="${h.uid}" title="${def?.name ?? h.defId}">
                    ${def ? this.portraitHtml(def.id, def.faction, 'bench-portrait', 18) : ''}
                    <div class="bench-stars">${mergeStars(h.star)}</div>
                    ${h.artifactId ? `<span class="bench-item-dot" title="Предмет экипирован"></span>` : ''}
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
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <span class="gold-chip">🪙 ${p.gold}g</span>
              <span class="shop-legend">
                <span style="color:${TIER_COLORS[1]}">● 1g</span>
                <span style="color:${TIER_COLORS[2]}">● 2g</span>
                <span style="color:${TIER_COLORS[3]}">● 3g</span>
                <span style="color:${TIER_COLORS[4]}">● 4g</span>
                <span style="color:${TIER_COLORS[5]}">● 5g</span>
              </span>
            </div>
            <button id="co-reroll" class="btn btn-sm btn-gold" ${rerollDisabled ? 'disabled' : ''}>
              ${rerollLabel}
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
                    data-buy="${idx}" ${canAfford ? '' : 'disabled'}>
                    <div class="shop-portrait-box" style="background:radial-gradient(circle at 50% 60%, ${tierColor}33, rgba(15,23,42,0.75))">
                      ${this.portraitHtml(def.id, def.faction, 'hero-portrait', 28)}
                      <span class="shop-price">${def.cost}g</span>
                      ${mergeBadge}
                      ${synMatch ? `<span class="syn-chip-abs">СИНЕРГИЯ</span>` : ''}
                    </div>
                    <div class="shop-info">
                      <div class="shop-name" style="color:${tierColor}">${def.name}</div>
                      <div class="shop-tags">
                        ${factionIcon(def.faction, 11)}
                        ${def.classes.map((cid) => `${classIcon(cid, 11)} ${CLASS_NAMES[cid]}`).join(' · ')}
                      </div>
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
    this.bottomEl.querySelectorAll<HTMLElement>('[data-bench-uid]').forEach((el) => {
      el.addEventListener('click', () => this.cb.onSelectHero(el.dataset.benchUid!));
    });
  }
}

import {
  ARTIFACT_MAP,
  BALANCE,
  CLASS_NAMES,
  FACTION_NAMES,
  ROUTE_NAMES,
  SPELL_BY_FACTION,
  SQUAD_MAP,
  SYNERGY_MAP,
} from '@crown/data';
import type { BranchKey, RouteId } from '@crown/data';
import type { BattleFrame, ClientSnapshot, PlanningCommand } from '../clientTypes.js';
import { classIcon, factionIcon, tierStars } from './icons.js';

export interface PlanningCallbacks {
  onCommand: (cmd: PlanningCommand) => void;
  onSelectSquad: (uid: string | null) => void;
  onToggleMute: () => void;
  onFocusCastle: () => void;
  isMuted: () => boolean;
}

export class PlanningHUD {
  private topEl: HTMLElement;
  private leftEl: HTMLElement;
  private rightEl: HTMLElement;
  private bottomEl: HTMLElement;
  private cb: PlanningCallbacks;
  private topKey = '';
  private leftKey = '';
  private bottomKey = '';
  private inspectorKey = '';

  constructor(cb: PlanningCallbacks) {
    this.cb = cb;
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

  public update(snapshot: ClientSnapshot, selectedSquadUid: string | null): void {
    const isPlanning = snapshot.phase === 'PLANNING';
    this.renderTopBar(snapshot);
    this.renderLeftRail(snapshot);

    if (isPlanning) {
      this.bottomEl.style.display = 'flex';
      this.renderBottomDock(snapshot, selectedSquadUid);
      this.renderInspector(snapshot, selectedSquadUid);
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
        .map((p) => `${p.id}:${p.hp}:${p.gold}:${p.alive ? 1 : 0}:${p.ready ? 1 : 0}:${p.townHallLevel}:${p.fortificationsLevel}:${p.guildLevel}`)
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
                <span class="hp-mini" data-player-hp="${p.playerIndex}">❤ ${p.hp}</span> • 🪙 ${p.gold} ${p.ready && snapshot.phase === 'PLANNING' ? '✓' : ''}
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
    const synList = snapshot.self.synergies.activeList;
    const dominantSpell = SPELL_BY_FACTION[snapshot.self.synergies.dominantFaction];
    const fieldCount = snapshot.self.squads.filter((s) => s.slotIndex !== null).length;
    const newKey =
      `${fieldCount}|${snapshot.self.townHallLevel}|${dominantSpell.id}|` +
      synList.map((s) => `${s.id}:${s.count}:${s.activeTierCount ?? 0}`).join(',') +
      `|${snapshot.self.globalRelics.join(',')}|${snapshot.self.artifactInventory.join(',')}`;
    if (newKey === this.leftKey) return;
    this.leftKey = newKey;

    this.leftEl.innerHTML = `
      <div class="panel side-box">
        <div class="side-title">Синергии (${snapshot.self.squads.filter((s) => s.slotIndex !== null).length}/${BALANCE.townHall.maxSquads[snapshot.self.townHallLevel]})</div>
        ${
          synList.length === 0
            ? `<div style="font-size:11px;color:var(--text-muted);">Купите отряды внизу, чтобы собрать синергии.</div>`
            : synList
                .map((s) => {
                  const def = SYNERGY_MAP[s.id];
                  const active = s.activeTierCount !== null;
                  const icon =
                    s.kind === 'faction'
                      ? factionIcon(s.id as 'light' | 'dark' | 'undead', 13)
                      : classIcon(s.id as 'tank' | 'ranged' | 'mage' | 'assassin', 13);
                  return `
                    <div class="syn-item ${active ? 'active' : ''}" style="border-left-color:${def?.color ?? '#94a3b8'}">
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
                        <span style="display:flex;align-items:center;gap:4px;">${icon}<strong>${def?.name ?? s.id}</strong></span>
                        <span style="color:${active ? def?.color : 'var(--text-muted)'};font-weight:700;">${s.count}/${active ? s.activeTierCount : 2}</span>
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
        snapshot.self.globalRelics.length > 0 || snapshot.self.artifactInventory.length > 0
          ? `
        <div class="panel side-box">
          <div class="side-title">Артефакты</div>
          ${snapshot.self.globalRelics
            .map((id) => {
              const a = ARTIFACT_MAP[id];
              return a
                ? `<div class="syn-item active" style="border-left-color:${a.color}"><strong>${a.name}</strong><div class="syn-desc">${a.description}</div></div>`
                : '';
            })
            .join('')}
          ${snapshot.self.artifactInventory
            .map((id) => {
              const a = ARTIFACT_MAP[id];
              return a
                ? `<div class="syn-item" style="border-left-color:${a.color}"><strong>${a.name}</strong> <span style="color:var(--gold);font-size:10px;">(сумка)</span><div class="syn-desc">Выберите отряд → Экипировать</div></div>`
                : '';
            })
            .join('')}
        </div>
      `
          : ''
      }
    `;
  }

  private renderInspector(snapshot: ClientSnapshot, selectedSquadUid: string | null): void {
    const sq = snapshot.self.squads.find((s) => s.uid === selectedSquadUid);
    if (!sq) {
      this.inspectorKey = '';
      this.rightEl.style.display = 'none';
      return;
    }
    const def = SQUAD_MAP[sq.defId];
    if (!def) {
      this.inspectorKey = '';
      this.rightEl.style.display = 'none';
      return;
    }

    const newKey = `${sq.uid}|${sq.slotIndex ?? 'b'}|${sq.route}|${sq.branch ?? ''}|${sq.mastery ? 1 : 0}|${sq.artifactId ?? ''}|${snapshot.self.gold}|${snapshot.self.freeRepositionsLeft}|${snapshot.self.artifactInventory.join(',')}`;
    this.rightEl.style.display = 'flex';
    if (newKey === this.inspectorKey) return;
    this.inspectorKey = newKey;
    const refund = Math.floor(sq.investedGold * BALANCE.sellRefundRatio);
    const equippedArt = sq.artifactId ? ARTIFACT_MAP[sq.artifactId] : null;
    const isOldFieldSq = !sq.purchasedThisRound && sq.slotIndex !== null;
    const routeCostLabel =
      isOldFieldSq && snapshot.self.freeRepositionsLeft <= 0 ? ` (${BALANCE.extraRepositionCost}g)` : '';

    this.rightEl.innerHTML = `
      <div class="inspector-head">
        <div style="display:flex;align-items:center;gap:6px;">
          ${factionIcon(def.faction, 18)}
          <div>
            <strong style="font-size:15px;">${def.name}</strong>
            <div style="font-size:11px;color:var(--text-muted);display:flex;align-items:center;gap:4px;">
              ${classIcon(def.classId, 11)} ${CLASS_NAMES[def.classId]} • ${tierStars(def.tier)}
            </div>
          </div>
        </div>
        <button id="co-close-insp" class="btn btn-sm">✕</button>
      </div>

      <div style="font-size:11px;color:var(--text-muted);">
        ❤ ${def.soldier.hp} • ⚔ ${def.soldier.damage} • 🛡 ${def.soldier.armor} • Бойцов: ${def.soldierCount}+Командир
      </div>

      <div style="font-size:11px;color:var(--text-muted);background:rgba(15,23,42,0.55);padding:6px 8px;border-radius:6px;">
        Аура: <strong style="color:var(--gold)">${def.aura.name}</strong> — ${def.aura.description}
      </div>

      <div>
        <div class="side-title" style="margin-bottom:5px;">Маршрут${routeCostLabel}</div>
        <div class="route-grid">
          ${(['center', 'guard', 'left', 'right'] as RouteId[])
            .map(
              (r) => `<button class="btn btn-sm ${sq.route === r ? 'btn-active' : ''}" data-route="${r}">${ROUTE_NAMES[r]}</button>`,
            )
            .join('')}
        </div>
      </div>

      <div>
        <div class="side-title" style="margin-bottom:5px;">Ветка Командира (${BALANCE.branchCost}g)</div>
        <div style="display:flex;flex-direction:column;gap:5px;">
          ${(['branchA', 'branchB'] as BranchKey[])
            .map((bk) => {
              const b = def[bk];
              const picked = sq.branch === bk;
              const disabled = sq.branch !== null || snapshot.self.gold < BALANCE.branchCost;
              return `
                <div class="branch-card ${picked ? 'picked' : ''}">
                  <div style="display:flex;justify-content:space-between;align-items:center;">
                    <strong style="font-size:12px;">${b.name}</strong>
                    ${
                      picked
                        ? `<span style="color:var(--gold);font-size:10px;font-weight:700;">ВЫБРАНО</span>`
                        : `<button class="btn btn-sm btn-gold" data-branch="${bk}" ${disabled ? 'disabled' : ''}>${BALANCE.branchCost}g</button>`
                    }
                  </div>
                  <div style="font-size:10px;color:var(--text-muted);">${b.description}</div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>

      <button id="co-mastery" class="btn btn-sm ${sq.mastery ? 'btn-active' : 'btn-gold'}" ${sq.mastery || snapshot.self.gold < BALANCE.masteryCost ? 'disabled' : ''}>
        ${sq.mastery ? '✓ Мастерство (+25% HP/урон)' : `Мастерство (+25% HP/урон) — ${BALANCE.masteryCost}g`}
      </button>

      <div>
        <div class="side-title" style="margin-bottom:4px;">Артефакт Командира</div>
        ${
          equippedArt
            ? `<div class="branch-card picked" style="flex-direction:row;justify-content:space-between;align-items:center;">
                <div>
                  <strong style="font-size:11px;color:${equippedArt.color}">${equippedArt.name}</strong>
                  <div style="font-size:10px;color:var(--text-muted);">${equippedArt.description}</div>
                </div>
                <button id="co-unequip" class="btn btn-sm">Снять</button>
              </div>`
            : `<div style="font-size:11px;color:var(--text-muted);">Нет артефакта</div>`
        }
        ${
          snapshot.self.artifactInventory.length > 0
            ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:5px;">
                ${snapshot.self.artifactInventory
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
          sq.slotIndex !== null
            ? `<button id="co-to-bench" class="btn btn-sm" style="flex:1;">В резерв</button>`
            : `<span style="font-size:11px;color:var(--gold);flex:1;">Кликните слот на поле</span>`
        }
        <button id="co-sell" class="btn btn-sm btn-danger" style="flex:1;">Продать (+${refund}g)</button>
      </div>
    `;

    this.rightEl.querySelector('#co-close-insp')?.addEventListener('click', () => this.cb.onSelectSquad(null));
    this.rightEl.querySelectorAll<HTMLButtonElement>('[data-route]').forEach((btn) => {
      btn.addEventListener('click', () =>
        this.cb.onCommand({ type: 'set_route', squadUid: sq.uid, route: btn.dataset.route as RouteId }),
      );
    });
    this.rightEl.querySelectorAll<HTMLButtonElement>('[data-branch]').forEach((btn) => {
      btn.addEventListener('click', () =>
        this.cb.onCommand({ type: 'choose_branch', squadUid: sq.uid, branch: btn.dataset.branch as BranchKey }),
      );
    });
    this.rightEl.querySelector('#co-mastery')?.addEventListener('click', () => {
      this.cb.onCommand({ type: 'upgrade_mastery', squadUid: sq.uid });
    });
    this.rightEl.querySelector('#co-unequip')?.addEventListener('click', () => {
      this.cb.onCommand({ type: 'unequip_artifact', squadUid: sq.uid });
    });
    this.rightEl.querySelectorAll<HTMLButtonElement>('[data-equip]').forEach((btn) => {
      btn.addEventListener('click', () =>
        this.cb.onCommand({ type: 'equip_artifact', squadUid: sq.uid, artifactId: btn.dataset.equip! }),
      );
    });
    this.rightEl.querySelector('#co-to-bench')?.addEventListener('click', () => {
      this.cb.onCommand({ type: 'move_to_bench', squadUid: sq.uid });
    });
    this.rightEl.querySelector('#co-sell')?.addEventListener('click', () => {
      this.cb.onCommand({ type: 'sell_squad', squadUid: sq.uid });
      this.cb.onSelectSquad(null);
    });
  }

  private renderBottomDock(snapshot: ClientSnapshot, selectedSquadUid: string | null): void {
    const p = snapshot.self;
    const benchSlots = [0, 1].map((idx) => p.squads.find((s) => s.benchIndex === idx) ?? null);
    const newKey =
      `${p.gold}|${p.freeRepositionsLeft}|${p.townHallLevel}|${p.fortificationsLevel}|${p.guildLevel}|` +
      `${p.shop.join(',')}|${benchSlots.map((s) => s?.uid ?? '').join(',')}|${selectedSquadUid ?? ''}|` +
      `${Object.values(p.synergies.factionCounts).join(',')}|${Object.values(p.synergies.classCounts).join(',')}`;
    if (newKey === this.bottomKey) return;
    this.bottomKey = newKey;

    const thCost = BALANCE.townHall.upgradeCosts[p.townHallLevel + 1];
    const fortCost = BALANCE.fortifications.upgradeCosts[p.fortificationsLevel + 1];
    const guildCost = BALANCE.guild.upgradeCosts[p.guildLevel + 1];

    this.bottomEl.innerHTML = `
      <div class="panel dock-panel castle-upgrades">
        <div class="side-title">Замок • Перестановок: ${p.freeRepositionsLeft}</div>
        <button id="co-up-th" class="btn upgrade-btn" ${thCost === undefined || p.gold < thCost ? 'disabled' : ''}>
          <span>Ратуша Lv${p.townHallLevel} (${BALANCE.townHall.maxSquads[p.townHallLevel]} отр.)</span>
          <span style="color:var(--gold)">${thCost !== undefined ? `${thCost}g` : 'MAX'}</span>
        </button>
        <button id="co-up-fort" class="btn upgrade-btn" ${fortCost === undefined || p.gold < fortCost ? 'disabled' : ''}>
          <span>Укрепления Lv${p.fortificationsLevel} (${BALANCE.fortifications.towerCount[p.fortificationsLevel]} баш.)</span>
          <span style="color:var(--gold)">${fortCost !== undefined ? `${fortCost}g` : 'MAX'}</span>
        </button>
        <button id="co-up-guild" class="btn upgrade-btn" ${guildCost === undefined || p.gold < guildCost ? 'disabled' : ''}>
          <span>Гильдия Lv${p.guildLevel} (×${BALANCE.guild.spellPowerMult[p.guildLevel]})</span>
          <span style="color:var(--gold)">${guildCost !== undefined ? `${guildCost}g` : 'MAX'}</span>
        </button>
      </div>

      <div class="panel dock-panel shop-area">
        <div class="shop-header">
          <div style="display:flex;align-items:center;gap:12px;">
            <span class="gold-chip">🪙 ${p.gold}g</span>
            <span style="color:var(--text-muted)">Магазин отрядов (общий пул)</span>
          </div>
          <button id="co-reroll" class="btn btn-sm btn-gold" ${p.gold < BALANCE.rerollCost ? 'disabled' : ''}>
            Обновить (${BALANCE.rerollCost}g)
          </button>
        </div>

        <div class="shop-cards">
          ${p.shop
            .map((defId, idx) => {
              if (!defId) {
                return `<button class="shop-card" disabled><span style="color:var(--text-muted);font-size:11px;">Куплено</span></button>`;
              }
              const def = SQUAD_MAP[defId];
              if (!def) return '';
              const canAfford = p.gold >= def.cost;
              const matchesFaction = p.synergies.factionCounts[def.faction] > 0;
              const matchesClass = p.synergies.classCounts[def.classId] > 0;
              const synMatch = matchesFaction || matchesClass;
              const fColor =
                def.faction === 'light' ? 'var(--light)' : def.faction === 'dark' ? 'var(--dark)' : 'var(--undead)';
              return `
                <button class="shop-card ${synMatch ? 'syn-match' : ''}" data-buy="${idx}" ${canAfford ? '' : 'disabled'}>
                  <div class="shop-card-top">
                    <span style="color:${fColor};display:flex;align-items:center;gap:4px;">${factionIcon(def.faction, 12)}${def.name}</span>
                    <span style="color:var(--gold)">${def.cost}g</span>
                  </div>
                  <div class="shop-tags" style="display:flex;align-items:center;gap:4px;">
                    ${classIcon(def.classId, 11)} ${CLASS_NAMES[def.classId]} • ${tierStars(def.tier)} ${synMatch ? `<span class="syn-chip">СИНЕРГИЯ</span>` : ''}
                  </div>
                  <div style="font-size:10px;color:var(--text-muted);">❤ ${def.soldier.hp} • ⚔ ${def.soldier.damage} • ${def.aura.name}</div>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      <div class="panel dock-panel bench-area">
        <div class="side-title">Резерв (2)</div>
        ${benchSlots
          .map((sq, idx) => {
            if (!sq) {
              return `<div class="bench-slot"><span style="color:var(--text-muted)">Пустой слот ${idx + 1}</span></div>`;
            }
            const def = SQUAD_MAP[sq.defId];
            return `
              <div class="bench-slot occupied ${sq.uid === selectedSquadUid ? 'selected' : ''}" data-bench-uid="${sq.uid}">
                <strong>${def ? factionIcon(def.faction, 11) : ''} ${def?.name ?? sq.defId}</strong>
                <span style="color:var(--text-muted);font-size:10px;">Нажми → клик слот поля</span>
              </div>
            `;
          })
          .join('')}
      </div>
    `;

    this.bottomEl.querySelector('#co-up-th')?.addEventListener('click', () => this.cb.onCommand({ type: 'upgrade_town_hall' }));
    this.bottomEl.querySelector('#co-up-fort')?.addEventListener('click', () => this.cb.onCommand({ type: 'upgrade_fortifications' }));
    this.bottomEl.querySelector('#co-up-guild')?.addEventListener('click', () => this.cb.onCommand({ type: 'upgrade_guild' }));
    this.bottomEl.querySelector('#co-reroll')?.addEventListener('click', () => this.cb.onCommand({ type: 'reroll_shop' }));

    this.bottomEl.querySelectorAll<HTMLButtonElement>('[data-buy]').forEach((btn) => {
      btn.addEventListener('click', () =>
        this.cb.onCommand({ type: 'buy_squad', shopIndex: Number(btn.dataset.buy) }),
      );
    });
    this.bottomEl.querySelectorAll<HTMLElement>('[data-bench-uid]').forEach((el) => {
      el.addEventListener('click', () => this.cb.onSelectSquad(el.dataset.benchUid!));
    });
  }
}

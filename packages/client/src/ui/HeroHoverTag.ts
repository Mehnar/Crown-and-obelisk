import { CLASS_NAMES, FACTION_NAMES, HERO_MAP, MAP_OBJECT_MAP, ROUTE_NAMES, TIER_COLORS } from '@crown/data';
import type { WaypointTarget } from '@crown/data';
import type { ClientSnapshot, InspectedUnitInfo } from '../clientTypes.js';
import { SQUAD_COLORS, classIcon, factionIcon, mergeStars } from './icons.js';

function formatHoverWaypoint(wp: WaypointTarget, snapshot: ClientSnapshot): string {
  if (wp.kind === 'obelisk') return '🔷 Обелиск';
  if (wp.kind === 'guard') return '🛡 Охрана';
  if (wp.kind === 'position') return '📍 Позиция';
  if (wp.kind === 'map_object') {
    const obj = snapshot.map.mapObjects.find((o) => o.id === wp.objectId);
    const def = obj ? MAP_OBJECT_MAP[obj.kind] : null;
    return `${def?.icon ?? '⚑'} ${def?.shortName ?? 'Объект'}`;
  }
  const p = snapshot.players.find((pl) => pl.playerIndex === wp.playerIndex);
  return `🏰 ${p?.name.slice(0, 8) ?? `Замок ${wp.playerIndex + 1}`}`;
}

/**
 * Lightweight pointer-events-none nameplate displayed right above a hovered hero
 * on the 3D/2D arena so players can identify any unit model at a glance.
 */
export class HeroHoverTag {
  private el: HTMLElement;
  private portraits: Record<string, string>;
  private lastKey = '';

  constructor(portraits: Record<string, string>) {
    this.portraits = portraits;
    this.el = document.createElement('div');
    this.el.className = 'hero-hover-tag';
    this.el.style.display = 'none';
  }

  public getElement(): HTMLElement {
    return this.el;
  }

  public show(info: InspectedUnitInfo, snapshot: ClientSnapshot, screenX: number, screenY: number): void {
    const def = HERO_MAP[info.defId];
    if (!def) {
      this.hide();
      return;
    }

    const tierColor = TIER_COLORS[def.tier];
    const owner = snapshot.players.find((p) => p.id === info.playerId);
    const inBattle = snapshot.phase === 'BATTLE';
    const hpText =
      inBattle && info.hp !== undefined && info.maxHp !== undefined
        ? `${info.hp}/${info.maxHp}`
        : `${info.maxHp ?? def.stats.hp}`;
    const isSpectator = !snapshot.self.alive;
    const ownHero =
      !info.isEnemy && !isSpectator
        ? snapshot.self.heroes.find((h) => h.uid === info.heroUid) ?? null
        : null;
    const wpSig = ownHero?.waypoints?.length ? JSON.stringify(ownHero.waypoints) : '';
    const key = `${isSpectator ? 1 : 0}|${snapshot.phase}|${info.kind}|${info.heroUid}|${info.unitId ?? ''}|${info.star}|${hpText}|${info.route ?? ''}|${ownHero?.squadId ?? ''}|${wpSig}|${info.isEnemy ? 1 : 0}`;

    if (key !== this.lastKey) {
      this.lastKey = key;
      const pSrc = this.portraits[def.id];
      const portraitHtml = pSrc
        ? `<img class="hero-hover-portrait" src="${pSrc}" alt="" draggable="false" />`
        : `<span class="hero-hover-portrait-fb">${factionIcon(def.faction, 22)}</span>`;

      let squadBadgeHtml = '';
      if (ownHero && ownHero.slotIndex !== null && ownHero.squadId) {
        squadBadgeHtml = ` <span class="hero-hover-squad" style="background:${SQUAD_COLORS[ownHero.squadId]}">Отряд ${ownHero.squadId}</span>`;
      } else if (info.squadId && !info.isEnemy && !isSpectator) {
        squadBadgeHtml = ` <span class="hero-hover-squad" style="background:${SQUAD_COLORS[info.squadId]}">Отряд ${info.squadId}</span>`;
      }

      const ownerLine = isSpectator
        ? `<span class="hero-hover-owner"><span class="color-dot" style="background:${owner?.color ?? '#94a3b8'};margin-right:0;"></span>${owner?.name ?? ''}${owner?.isBot ? ' (ИИ)' : ''}${info.kind === 'enemy_ghost' ? ' (прошлый раунд)' : ''}</span>`
        : info.isEnemy
          ? `<span class="hero-hover-owner"><span class="color-dot" style="background:${owner?.color ?? '#ef4444'};margin-right:0;"></span>Враг • ${owner?.name ?? ''}${info.kind === 'enemy_ghost' ? ' (прошлый раунд)' : ''}</span>`
          : `<span class="hero-hover-owner is-own">Ваш герой${squadBadgeHtml}</span>`;

      let routeBadgeHtml = '';
      if (snapshot.phase === 'PLANNING' && ownHero?.waypoints?.length) {
        const wpsText = ownHero.waypoints.map((w) => formatHoverWaypoint(w, snapshot)).join(' → ');
        routeBadgeHtml = `<span class="hero-hover-route">${wpsText}</span>`;
      } else if (info.route) {
        const routeIcon =
          info.route === 'center'
            ? '🔷'
            : info.route === 'left'
              ? '←'
              : info.route === 'right'
                ? '→'
                : info.route === 'guard'
                  ? '🛡'
                  : '';
        routeBadgeHtml = `<span class="hero-hover-route">${routeIcon} ${ROUTE_NAMES[info.route]}</span>`;
      }

      const hint =
        !info.isEnemy && snapshot.phase === 'PLANNING'
          ? 'ЛКМ — карточка • Перетащить на гекс отряда — сменить отряд • ПКМ — резерв'
          : !info.isEnemy && snapshot.phase === 'BATTLE'
            ? 'ЛКМ — выбрать отряд • ПКМ по карте — отдать приказ'
            : 'ЛКМ — подробнее';

      this.el.innerHTML = `
        <div class="hero-hover-head">
          <div class="hero-hover-pwrap" style="border-color:${tierColor}">${portraitHtml}</div>
          <div style="min-width:0;">
            <div class="hero-hover-name" style="color:${tierColor}">${def.name} ${mergeStars(info.star)}</div>
            ${ownerLine}
          </div>
        </div>
        <div class="hero-hover-meta">
          <span class="tag-pill">${factionIcon(def.faction, 12)} ${FACTION_NAMES[def.faction]}</span>
          ${def.classes.map((cid) => `<span class="tag-pill">${classIcon(cid, 12)} ${CLASS_NAMES[cid]}</span>`).join('')}
          <span class="tag-pill move-pill ${def.movementType === 'flying' ? 'is-fly' : 'is-ground'}">${def.movementType === 'flying' ? '🪽 Лет.' : '🥾 Пеш.'}</span>
        </div>
        <div class="hero-hover-stats">
          <span>❤ <strong>${hpText}</strong></span>
          <span>⚔ <strong>${def.stats.damage}</strong></span>
          <span>🛡 <strong>${def.stats.armor}</strong></span>
          ${routeBadgeHtml}
        </div>
        <div class="hero-hover-foot">${hint}</div>
      `;
    }

    this.el.style.display = 'flex';
    const rect = this.el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 10;

    let left = screenX - rect.width / 2;
    let top = screenY - rect.height - 14;
    if (top < pad) {
      top = screenY + 26;
    }
    left = Math.max(pad, Math.min(vw - rect.width - pad, left));
    top = Math.max(pad, Math.min(vh - rect.height - pad, top));

    this.el.style.left = `${Math.round(left)}px`;
    this.el.style.top = `${Math.round(top)}px`;
  }

  public hide(): void {
    if (this.el.style.display !== 'none') {
      this.el.style.display = 'none';
    }
  }
}

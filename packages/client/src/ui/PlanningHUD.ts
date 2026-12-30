import {
  ARTIFACT_MAP,
  BALANCE,
  CITADEL_MAP,
  CLASS_NAMES,
  FACTION_NAMES,
  HEROES,
  HERO_MAP,
  MAP_OBJECT_MAP,
  ROUTE_NAMES,
  SPELL_BY_FACTION,
  SYNERGY_MAP,
  TIER_COLORS,
} from '@crown/data';
import type { BranchKey, BranchModifiers, CitadelFactionId, ClassId, FactionId, HeroDef, StarLevel, WaypointTarget } from '@crown/data';
import type {
  ActiveSynergyInfo,
  BattleFrame,
  ClientSnapshot,
  HeroInstance,
  InspectedUnitInfo,
  PlanningCommand,
  PublicEnemyView,
  SquadId,
} from '../clientTypes.js';
import { SQUAD_COLORS, SQUAD_IDS, citadelAvatarHtml, classIcon, factionIcon, mergeStars } from './icons.js';
import type { HoverPopover } from './Popover.js';

export interface PlanningCallbacks {
  onCommand: (cmd: PlanningCommand) => void;
  onSelectHero: (uid: string | null) => void;
  onSelectHeroes?: (uids: string[]) => void;
  onSelectSquad?: (squadId: SquadId) => void;
  onAssignSquad?: (squadId: SquadId, heroUids: string[], mode: 'set' | 'add' | 'remove', focusSquad?: boolean) => void;
  onClearSquad?: (squadId: SquadId) => void;
  onToggleSelectHero?: (uid: string) => void;
  onToggleAppendWaypoint?: (active: boolean) => void;
  onAssignWaypoint?: (target: WaypointTarget, appendNext: boolean) => void;
  onRemoveWaypointAt?: (index: number) => void;
  onClearInspect: () => void;
  onToggleMute: () => void;
  onFocusCastle: () => void;
  onFocusObelisk?: () => void;
  onClickPlayerPill?: (playerId: string, playerIndex: number) => void;
  onEmoteDance?: () => void;
  onOpenOnboarding?: () => void;
  onLeaveMatch?: () => void;
  onBenchDragMove?: (heroUid: string | null, clientX: number, clientY: number) => { slotIndex: number | null; occupied: boolean; blocked: boolean };
  onBenchDragDrop?: (heroUid: string, slotIndex: number) => void;
  isMuted: () => boolean;
}

function pluralHero(n: number): string {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs >= 11 && abs <= 19) return 'героев';
  if (last === 1) return 'герой';
  if (last >= 2 && last <= 4) return 'героя';
  return 'героев';
}

const WP_NUMS = ['①', '②', '③', '④', '⑤'] as const;
function wpNum(idx: number): string {
  return WP_NUMS[idx] ?? String(idx + 1);
}

function sameWp(a: WaypointTarget | null | undefined, b: WaypointTarget | null | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'map_object' && b.kind === 'map_object') return a.objectId === b.objectId;
  if (a.kind === 'castle' && b.kind === 'castle') return a.playerIndex === b.playerIndex;
  return true;
}

function formatShortWp(wp: WaypointTarget, snapshot: ClientSnapshot): string {
  if (wp.kind === 'obelisk') return '🔷';
  if (wp.kind === 'guard') return '🛡';
  if (wp.kind === 'map_object') {
    const obj = snapshot.map.mapObjects.find((o) => o.id === wp.objectId);
    const def = obj ? MAP_OBJECT_MAP[obj.kind] : null;
    return def?.icon ?? '⚑';
  }
  return '🏰';
}

function formatWaypointLabel(wp: WaypointTarget, snapshot: ClientSnapshot): string {
  if (wp.kind === 'obelisk') return '🔷 Обелиск';
  if (wp.kind === 'guard') return '🛡 Охрана';
  if (wp.kind === 'map_object') {
    const obj = snapshot.map.mapObjects.find((o) => o.id === wp.objectId);
    const def = obj ? MAP_OBJECT_MAP[obj.kind] : null;
    return `${def?.icon ?? '⚑'} ${def?.shortName ?? 'Объект'}`;
  }
  const p = snapshot.players.find((pl) => pl.playerIndex === wp.playerIndex);
  return `🏰 ${p?.name ?? `Замок ${wp.playerIndex + 1}`}`;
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

interface HeroLiveStats {
  hp: number;
  baseHp: number;
  dmg: number;
  baseDmg: number;
  dps: number;
  armor: number;
  baseArmor: number;
  range: number;
  baseRange: number;
  speed: number;
  baseSpeed: number;
  traits: string[];
}

function isSquishyRangedDef(def: HeroDef): boolean {
  return def.stats.range > 3.5 && !def.classes.includes('siege') && !def.classes.includes('tank');
}
void isSquishyRangedDef;

function applyBranchPreview(acc: {
  hpMult: number;
  dmgMult: number;
  armorAdd: number;
  rangeAdd: number;
  atkSpeedMult: number;
  speedMult: number;
  lifestealAdd: number;
  siegeBonusAdd: number;
  critChanceAdd: number;
  aoeRadius: number;
  cleaveRatio: number;
  cleaveRadius: number;
  cleaveBurnDps: number;
  armorShred: number;
  stunSec: number;
  prioritizeBackline: boolean;
}, mod?: BranchModifiers): void {
  if (!mod) return;
  if (mod.hpMult) acc.hpMult *= mod.hpMult;
  if (mod.damageMult) acc.dmgMult *= mod.damageMult;
  if (mod.armorBonus) acc.armorAdd += mod.armorBonus;
  if (mod.rangeBonus) acc.rangeAdd += mod.rangeBonus;
  if (mod.atkSpeedMult) acc.atkSpeedMult *= mod.atkSpeedMult;
  if (mod.speedMult) acc.speedMult *= mod.speedMult;
  if (mod.lifestealBonus) acc.lifestealAdd += mod.lifestealBonus;
  if (mod.siegeBonusAdd) acc.siegeBonusAdd += mod.siegeBonusAdd;
  if (mod.siegeBonusSet !== undefined) acc.siegeBonusAdd = mod.siegeBonusSet;
  if (mod.critChanceAdd) acc.critChanceAdd += mod.critChanceAdd;
  if (mod.aoeRadiusMult) acc.aoeRadius *= mod.aoeRadiusMult;
  if (mod.aoeRadiusMin) acc.aoeRadius = Math.max(acc.aoeRadius, mod.aoeRadiusMin);
  if (mod.cleaveRatio) acc.cleaveRatio = Math.max(acc.cleaveRatio, mod.cleaveRatio);
  if (mod.cleaveRadiusSet !== undefined) acc.cleaveRadius = mod.cleaveRadiusSet;
  if (mod.cleaveBurnDps !== undefined) acc.cleaveBurnDps = Math.max(acc.cleaveBurnDps, mod.cleaveBurnDps);
  if (mod.armorShredSet !== undefined) acc.armorShred = mod.armorShredSet;
  if (mod.stunDuration) acc.stunSec = Math.max(acc.stunSec, mod.stunDuration);
  if (mod.prioritizeBackline) acc.prioritizeBackline = true;
}

function computeHeroLiveStats(
  def: HeroDef,
  star: StarLevel,
  tier2Branch: BranchKey | null,
  tier3Branch: BranchKey | null,
  artifactId: string | null,
  snapshot: ClientSnapshot,
  isOwn: boolean,
): HeroLiveStats {
  const baseHp = Math.round(def.stats.hp * BALANCE.starHpMult[star]);
  const baseDmg = Math.round(def.stats.damage * BALANCE.starDmgMult[star]);
  const baseArmor = def.stats.armor;
  const baseRange = def.stats.range;
  const baseSpeed = def.stats.speed;

  const acc = {
    hpMult: 1,
    dmgMult: 1,
    armorAdd: 0,
    rangeAdd: 0,
    atkSpeedMult: 1,
    speedMult: 1,
    lifestealAdd: def.stats.lifesteal ?? 0,
    siegeBonusAdd: def.stats.siegeBonus ?? 0,
    critChanceAdd: 0,
    aoeRadius: def.stats.aoeRadius ?? 0,
    cleaveRatio: def.stats.cleaveRatio ?? 0,
    cleaveRadius: def.stats.cleaveRadius ?? 2.6,
    cleaveBurnDps: def.stats.cleaveBurnDps ?? 0,
    armorShred: def.stats.armorShred ?? 0,
    stunSec: def.stats.stunDuration ?? 0,
    prioritizeBackline: Boolean(def.stats.prioritizeBackline),
  };

  if (tier2Branch === 'branchA') applyBranchPreview(acc, def.tier2A.modifiers);
  else if (tier2Branch === 'branchB') applyBranchPreview(acc, def.tier2B.modifiers);
  if (tier3Branch === 'branchA') applyBranchPreview(acc, def.tier3A.modifiers);
  else if (tier3Branch === 'branchB') applyBranchPreview(acc, def.tier3B.modifiers);

  let hpBonus = 0;
  let dmgMult = 1;
  let atkSpeedMult = acc.atkSpeedMult;

  if (artifactId) {
    const item = ARTIFACT_MAP[artifactId]?.effects;
    if (item) {
      if (item.heroHpMult) acc.hpMult *= 1 + item.heroHpMult;
      if (item.siegeBonus) acc.siegeBonusAdd += item.siegeBonus;
      if (item.auraArmor) acc.armorAdd += item.auraArmor;
      if (item.auraAtkSpeedMult) atkSpeedMult *= 1 + item.auraAtkSpeedMult;
      if (item.auraMoveSpeedMult) acc.speedMult *= 1 + item.auraMoveSpeedMult;
      if (item.auraLifesteal) acc.lifestealAdd += item.auraLifesteal;
    }
  }

  if (isOwn) {
    const syn = snapshot.self.synergies;
    const isTank = def.classes.includes('tank');
    const isRanged = def.classes.includes('ranged');
    const isMage = def.classes.includes('mage');
    const isAssassin = def.classes.includes('assassin');
    const isSiege = def.classes.includes('siege');

    hpBonus += (syn.allHpMult ?? 0) + (isTank ? (syn.tankHpMult ?? 0) : 0);
    acc.armorAdd += (syn.allArmor ?? 0) + (isTank ? (syn.tankArmor ?? 0) : 0);
    dmgMult *= (1 + (syn.allDamageMult ?? 0)) * (isMage ? (syn.mageDamageMult ?? 1) : 1);
    atkSpeedMult *= (syn.allAtkSpeedMult ?? 1) * (isRanged ? (syn.rangedAtkSpeedMult ?? 1) : 1);
    acc.lifestealAdd += syn.allLifesteal ?? 0;
    if (isRanged) {
      acc.rangeAdd += syn.rangedRangeBonus ?? 0;
      acc.critChanceAdd += syn.rangedCritChance ?? 0;
    }
    if (isAssassin) acc.speedMult *= syn.assassinMoveSpeedMult ?? 1;
    if (isSiege) {
      acc.siegeBonusAdd += syn.siegeBonus ?? 0;
      acc.aoeRadius += syn.siegeAoeBonus ?? 0;
    }

    const fb = syn.factionBonuses?.[def.faction];
    if (fb) {
      hpBonus += fb.hpMult;
      acc.armorAdd += fb.armor;
      dmgMult *= 1 + fb.damageMult;
      atkSpeedMult *= 1 + fb.atkSpeedMult;
      acc.lifestealAdd += fb.lifesteal;
    }

    const deployedCount = snapshot.self.heroes.filter((h) => h.slotIndex !== null).length;
    for (const dId of snapshot.self.doctrines) {
      const fx = ARTIFACT_MAP[dId]?.effects;
      if (!fx) continue;
      if (fx.allLifesteal) acc.lifestealAdd += fx.allLifesteal;
      if (fx.eliteMaxBoardSize && deployedCount <= fx.eliteMaxBoardSize) {
        if (fx.eliteHpMult) hpBonus += fx.eliteHpMult;
        if (fx.eliteDmgMult) dmgMult *= 1 + fx.eliteDmgMult;
      }
    }

    // Include live bonuses from owned neutral map objects!
    for (const mo of snapshot.mapObjectStates ?? []) {
      if (mo.ownerPlayerId !== snapshot.self.id) continue;
      if (mo.kind === 'barracks') {
        acc.armorAdd += BALANCE.barracksArmorBonus;
        dmgMult *= 1 + BALANCE.barracksDmgMult;
      } else if (mo.kind === 'stables' && def.movementType === 'ground') {
        acc.speedMult *= 1 + BALANCE.stablesGroundSpeedMult;
      }
    }
  }

  const hp = Math.round(baseHp * acc.hpMult * (1 + hpBonus));
  const dmg = Math.round(baseDmg * acc.dmgMult * dmgMult);
  const effCd = Math.max(0.28, def.stats.atkCooldown / Math.max(0.5, atkSpeedMult));
  const dps = Math.round(dmg / effCd);
  const armor = Math.round(baseArmor + acc.armorAdd);
  const range = Math.round((baseRange + acc.rangeAdd) * 10) / 10;
  const speed = Math.round(baseSpeed * acc.speedMult * 10) / 10;

  const traits: string[] = [];
  if (acc.lifestealAdd >= 0.05) traits.push(`Вампиризм ${Math.round(acc.lifestealAdd * 100)}%`);
  if (acc.siegeBonusAdd >= 0.1) traits.push(`Осада +${Math.round(acc.siegeBonusAdd * 100)}%`);
  if (acc.critChanceAdd >= 0.05) traits.push(`Крит ${Math.round(acc.critChanceAdd * 100)}%`);
  if (acc.aoeRadius >= 0.5) traits.push(`Сплеш ${acc.aoeRadius.toFixed(1)}`);
  if (acc.cleaveRatio > 0) traits.push(`Рассеч. ${Math.round(acc.cleaveRatio * 100)}% (R${acc.cleaveRadius.toFixed(1)})`);
  if (acc.cleaveBurnDps > 0) traits.push(`Горение ${acc.cleaveBurnDps}/с`);
  if (acc.armorShred > 0) traits.push(`-${acc.armorShred} брони`);
  if (acc.stunSec > 0) traits.push(`Оглуш. ${acc.stunSec.toFixed(1)}с`);
  if (acc.prioritizeBackline) traits.push('Бьёт тыл');

  return { hp, baseHp, dmg, baseDmg, dps, armor, baseArmor, range, baseRange, speed, baseSpeed, traits };
}

function sortSynergies(list: ActiveSynergyInfo[]): ActiveSynergyInfo[] {
  return [...list].sort((a, b) => {
    const aAct = a.activeTierCount !== null ? 1 : 0;
    const bAct = b.activeTierCount !== null ? 1 : 0;
    if (aAct !== bAct) return bAct - aAct;
    const aDef = SYNERGY_MAP[a.id];
    const bDef = SYNERGY_MAP[b.id];
    if (aAct === 1) {
      const aTierIdx = aDef ? aDef.tiers.findIndex((t) => t.count === a.activeTierCount) : 0;
      const bTierIdx = bDef ? bDef.tiers.findIndex((t) => t.count === b.activeTierCount) : 0;
      if (aTierIdx !== bTierIdx) return bTierIdx - aTierIdx;
      return b.count - a.count;
    }
    const aRatio = a.nextTierCount > 0 ? a.count / a.nextTierCount : 0;
    const bRatio = b.nextTierCount > 0 ? b.count / b.nextTierCount : 0;
    if (Math.abs(aRatio - bRatio) > 0.001) return bRatio - aRatio;
    return b.count - a.count;
  });
}

function resolveSpectatedPlayer(snapshot: ClientSnapshot, spectatePlayerId: string | null): PublicEnemyView | null {
  if (spectatePlayerId) {
    const exact = snapshot.players.find((p) => p.id === spectatePlayerId && p.alive);
    if (exact) return exact;
  }
  const alive = snapshot.players.filter((p) => p.alive);
  if (alive.length === 0) return null;
  return [...alive].sort((a, b) => b.hp - a.hp || a.playerIndex - b.playerIndex)[0];
}

function statCell(icon: string, label: string, val: string | number, buffed: boolean, title: string): string {
  return `<span title="${title}" class="${buffed ? 'stat-buffed' : ''}">${icon} <strong>${val}</strong>${label}</span>`;
}

export class PlanningHUD {
  private topEl: HTMLElement;
  private leftEl: HTMLElement;
  private rightEl: HTMLElement;
  private bottomEl: HTMLElement;
  private dragGhostEl: HTMLElement;
  private countdownEl: HTMLElement;
  private cb: PlanningCallbacks;
  private portraits: Record<string, string>;
  private popover: HoverPopover;
  private lastSnapshot: ClientSnapshot | null = null;
  private benchDrag: { heroUid: string; startX: number; startY: number; started: boolean; lastSlot: number | null } | null = null;
  private suppressBenchClickUntil = 0;
  private fieldFullWarningUntil = 0;
  private fieldFullWarningTimer: number | null = null;
  private lastSelectedHeroUid: string | null = null;
  private selectedHeroUids = new Set<string>();
  private activeSquadId: SquadId | null = null;
  private appendWaypointMode = false;
  private spectatePlayerId: string | null = null;
  private topKey = '';
  private leftKey = '';
  private bottomKey = '';
  private inspectorKey = '';
  private lastCountdownRendered = '';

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
    this.dragGhostEl = document.createElement('div');
    this.dragGhostEl.className = 'bench-drag-ghost';
    this.dragGhostEl.style.display = 'none';
    this.countdownEl = document.createElement('div');
    this.countdownEl.className = 'battle-countdown-banner';
    this.countdownEl.style.display = 'none';

    window.addEventListener('mousemove', (e) => {
      if (!this.benchDrag) return;
      if (!this.benchDrag.started) {
        if (Math.hypot(e.clientX - this.benchDrag.startX, e.clientY - this.benchDrag.startY) <= 6) return;
        this.benchDrag.started = true;
        this.popover.hide();
      }
      const res = this.cb.onBenchDragMove?.(this.benchDrag.heroUid, e.clientX, e.clientY) ?? {
        slotIndex: null,
        occupied: false,
        blocked: false,
      };
      this.benchDrag.lastSlot = res.slotIndex;
      this.renderDragGhost(this.benchDrag.heroUid, e.clientX, e.clientY, res);
    });

    window.addEventListener('mouseup', () => {
      if (!this.benchDrag) return;
      const { heroUid, started, lastSlot } = this.benchDrag;
      this.benchDrag = null;
      if (started) {
        this.dragGhostEl.style.display = 'none';
        this.cb.onBenchDragMove?.(null, 0, 0);
        if (lastSlot !== null) {
          this.cb.onBenchDragDrop?.(heroUid, lastSlot);
        }
        this.suppressBenchClickUntil = performance.now() + 180;
      }
    });

    window.addEventListener('blur', () => {
      if (this.benchDrag) {
        this.benchDrag = null;
        this.dragGhostEl.style.display = 'none';
        this.cb.onBenchDragMove?.(null, 0, 0);
      }
    });

    window.addEventListener('resize', () => {
      this.syncInspectorLayout();
    });
  }

  private syncInspectorLayout(): void {
    if (this.rightEl.style.display === 'none') return;
    const rightRect = this.rightEl.getBoundingClientRect();
    const dockVisible = this.bottomEl.style.display !== 'none';
    const dockRect = dockVisible ? this.bottomEl.getBoundingClientRect() : null;
    if (dockRect && dockRect.height > 0 && dockRect.right > rightRect.left - 4) {
      this.rightEl.style.maxHeight = `${Math.max(200, Math.floor(dockRect.top - rightRect.top - 10))}px`;
    } else {
      this.rightEl.style.maxHeight = `${Math.max(260, Math.floor(window.innerHeight - rightRect.top - 26))}px`;
    }
  }

  public getElements(): HTMLElement[] {
    return [this.topEl, this.leftEl, this.rightEl, this.bottomEl, this.dragGhostEl, this.countdownEl];
  }

  public setBenchDropState(active: boolean, overBench: boolean): void {
    const panel = this.bottomEl.querySelector<HTMLElement>('.bench-strip-panel');
    if (!panel) return;
    panel.classList.toggle('bench-drop-ready', active);
    panel.classList.toggle('bench-drop-hover', active && overBench);
    const hint = panel.querySelector<HTMLElement>('.bench-drop-hint');
    if (hint) {
      hint.textContent = overBench
        ? '⬇ Отпустите — убрать в резерв!'
        : '⬇ Перетащите сюда, чтобы убрать в резерв';
    }
  }

  private renderDragGhost(
    heroUid: string,
    clientX: number,
    clientY: number,
    res: { slotIndex: number | null; occupied: boolean; blocked: boolean },
  ): void {
    const snap = this.lastSnapshot;
    const h = snap?.self.heroes.find((it) => it.uid === heroUid);
    const def = h ? HERO_MAP[h.defId] : null;
    if (!snap || !h || !def) {
      this.dragGhostEl.style.display = 'none';
      return;
    }
    const hardCap = BALANCE.townHall.maxUnits[snap.self.townHallLevel] ?? 3;
    const fieldCount = snap.self.heroes.filter((it) => it.slotIndex !== null).length;

    let statusCls = '';
    let statusText = 'Перетащите на гекс поля';
    if (res.blocked) {
      statusCls = 'blocked';
      statusText = `🔒 Поле заполнено (${fieldCount}/${hardCap})! На героя — замена`;
    } else if (res.occupied) {
      statusCls = 'swap';
      statusText = '⇄ Поменять местами';
    } else if (res.slotIndex !== null) {
      statusCls = 'ok';
      statusText = '⬇ Поставить на гекс';
    }

    this.dragGhostEl.innerHTML = `
      <div class="bench-ghost-top">
        ${this.portraitHtml(def.id, def.faction, 'bench-ghost-portrait', 20)}
        <div>
          <strong style="color:${TIER_COLORS[def.tier]};font-size:12px;">${def.name}</strong>
          <div>${mergeStars(h.star)}</div>
        </div>
      </div>
      <div class="bench-ghost-status ${statusCls}">${statusText}</div>
    `;
    this.dragGhostEl.style.display = 'flex';
    this.dragGhostEl.style.left = `${Math.round(Math.min(window.innerWidth - 220, clientX + 14))}px`;
    this.dragGhostEl.style.top = `${Math.round(Math.max(10, clientY - 22))}px`;
  }

  public invalidate(): void {
    this.topKey = '';
    this.leftKey = '';
    this.bottomKey = '';
    this.inspectorKey = '';
    this.lastCountdownRendered = '';
  }

  public hideAll(): void {
    this.topEl.style.display = 'none';
    this.leftEl.style.display = 'none';
    this.rightEl.style.display = 'none';
    this.bottomEl.style.display = 'none';
    this.dragGhostEl.style.display = 'none';
    this.countdownEl.style.display = 'none';
    this.benchDrag = null;
    if (this.fieldFullWarningTimer !== null) {
      window.clearTimeout(this.fieldFullWarningTimer);
      this.fieldFullWarningTimer = null;
    }
    this.fieldFullWarningUntil = 0;
    this.invalidate();
  }

  public triggerFieldFullWarning(): void {
    this.fieldFullWarningUntil = performance.now() + 4500;
    if (this.fieldFullWarningTimer !== null) {
      window.clearTimeout(this.fieldFullWarningTimer);
    }
    this.bottomKey = '';
    if (this.lastSnapshot && this.lastSnapshot.phase === 'PLANNING') {
      this.renderBottomDock(this.lastSnapshot, this.lastSelectedHeroUid);
    }
    this.fieldFullWarningTimer = window.setTimeout(() => {
      this.fieldFullWarningTimer = null;
      this.fieldFullWarningUntil = 0;
      this.bottomKey = '';
      if (this.lastSnapshot && this.lastSnapshot.phase === 'PLANNING') {
        this.renderBottomDock(this.lastSnapshot, this.lastSelectedHeroUid);
      }
    }, 4600);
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
    selectedHeroUids: Set<string>,
    inspectedUnit: InspectedUnitInfo | null = null,
    appendWaypointMode = false,
    spectatePlayerId: string | null = null,
    activeSquadId: SquadId | null = null,
  ): void {
    const isPlanning = snapshot.phase === 'PLANNING';
    const isSpectator = !snapshot.self.alive;
    this.lastSnapshot = snapshot;
    this.selectedHeroUids = new Set(selectedHeroUids);
    this.activeSquadId = activeSquadId;
    this.appendWaypointMode = appendWaypointMode;
    this.spectatePlayerId = spectatePlayerId;
    const singleUid = selectedHeroUids.size === 1 ? [...selectedHeroUids][0] : null;
    this.lastSelectedHeroUid = singleUid;
    const watched = isSpectator ? resolveSpectatedPlayer(snapshot, spectatePlayerId) : null;

    this.renderTopBar(snapshot, watched);
    this.renderCountdownBanner(snapshot);
    this.renderLeftRail(snapshot, watched);

    this.bottomEl.classList.toggle('spectator-dock', isSpectator);

    if (isSpectator) {
      if (snapshot.phase === 'GAME_OVER') {
        this.bottomEl.style.display = 'none';
      } else {
        this.bottomEl.style.display = 'flex';
        this.renderSpectatorDock(snapshot, watched);
      }
      if (inspectedUnit) {
        this.renderReadonlyInspector(snapshot, inspectedUnit);
      } else {
        this.inspectorKey = '';
        this.rightEl.style.display = 'none';
      }
      this.syncInspectorLayout();
      return;
    }

    if (isPlanning) {
      this.bottomEl.style.display = 'flex';
      this.renderBottomDock(snapshot, singleUid);
      if (activeSquadId !== null || selectedHeroUids.size > 1) {
        this.renderSquadInspector(snapshot, selectedHeroUids);
      } else if (singleUid) {
        this.renderInspector(snapshot, singleUid);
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
    this.syncInspectorLayout();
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
    if (frame.mapObjects && this.lastSnapshot) {
      const selfId = this.lastSnapshot.self.id;
      for (const mo of frame.mapObjects) {
        const row = this.leftEl.querySelector(`[data-obj-assign="${mo.id}"] .obj-owner`) as HTMLElement | null;
        if (!row) continue;
        const owner = mo.ownerPlayerId ? this.lastSnapshot.players.find((pl) => pl.id === mo.ownerPlayerId) : null;
        const dotColor = mo.contested ? '#f59e0b' : owner?.color ?? '#475569';
        const label = mo.contested
          ? 'Спорн.'
          : owner
            ? owner.id === selfId
              ? 'Ваш'
              : owner.name.slice(0, 8)
            : 'Нейтр.';
        row.style.color = mo.contested ? '#fbbf24' : owner ? owner.color : '#94a3b8';
        row.innerHTML = `<span class="color-dot" style="background:${dotColor};margin-right:0;width:7px;height:7px;"></span> ${label}`;
      }
    }
  }

  private buildPlayerPopoverHtml(snapshot: ClientSnapshot, playerId: string): string {
    const p = snapshot.players.find((pl) => pl.id === playerId);
    if (!p) return '';
    const maxUnits = getEffectiveMaxUnits(p.townHallLevel, p.doctrines);
    const syns = sortSynergies(p.synergies ?? []);
    const citadelId: CitadelFactionId = p.citadelFaction ?? p.cosmeticFaction ?? 'light';
    const citadel = CITADEL_MAP[citadelId];
    const dominantSpell = SPELL_BY_FACTION[p.spellFaction ?? citadelId];
    const ownedObjs = (snapshot.mapObjectStates ?? []).filter((o) => o.ownerPlayerId === p.id);

    const synsHtml =
      syns.length === 0
        ? `<div class="muted-note">${p.alive ? 'Пока нет героев на поле' : `Выбыл на раунде ${p.eliminatedAtRound ?? snapshot.round}`}</div>`
        : `<div class="player-pop-syns">
            ${syns
              .map((s) => {
                const def = SYNERGY_MAP[s.id];
                const color = def?.color ?? '#94a3b8';
                const active = s.activeTierCount !== null;
                const maxTier = def ? def.tiers[def.tiers.length - 1].count : s.nextTierCount;
                const isMax = active && s.activeTierCount === maxTier;
                const isAlmost = !active && s.count === s.nextTierCount - 1;
                const icon =
                  s.kind === 'faction'
                    ? factionIcon(s.id as FactionId, 14)
                    : classIcon(s.id as ClassId, 14);
                const badge = isMax
                  ? `<span class="syn-tier-pill" style="background:${color}33;border-color:${color};color:${color}">МАКС</span>`
                  : active
                    ? `<span class="syn-tier-pill" style="background:${color}22;border-color:${color};color:${color}">АКТИВНА</span>`
                    : isAlmost
                      ? `<span class="syn-almost-pill">Ещё 1!</span>`
                      : '';
                return `<div class="player-pop-syn ${active ? 'is-active' : ''}" style="border-left-color:${color}">
                  <div class="player-pop-syn-row">
                    <span class="syn-title-wrap">${icon}<strong>${def?.name ?? s.id}</strong>${badge}</span>
                    <span style="color:${active ? color : isAlmost ? '#fde047' : 'var(--text-muted)'};font-weight:800;">${s.count}/${active ? s.activeTierCount : s.nextTierCount}</span>
                  </div>
                  ${active ? `<div class="player-pop-syn-desc">${s.description}</div>` : ''}
                </div>`;
              })
              .join('')}
          </div>`;

    const doctrinesHtml =
      p.doctrines.length > 0
        ? `<div class="player-pop-chips">
            ${p.doctrines
              .map((id) => {
                const a = ARTIFACT_MAP[id];
                return a
                  ? `<span class="player-pop-chip" style="border-color:${a.color}88;color:${a.color}">${a.name}</span>`
                  : '';
              })
              .join('')}
          </div>`
        : '';

    const objsHtml =
      ownedObjs.length > 0
        ? `<div class="player-pop-chips">
            ${ownedObjs
              .map((o) => {
                const d = MAP_OBJECT_MAP[o.kind];
                return d
                  ? `<span class="player-pop-chip" style="border-color:${d.color}88;color:${d.color}">${d.icon} ${d.shortName}</span>`
                  : '';
              })
              .join('')}
          </div>`
        : '';

    const footText =
      !snapshot.self.alive && p.alive
        ? 'Клик — наблюдать за игроком и его синергиями'
        : 'Клик — перевести камеру на замок';

    return `
      <div class="player-pop-head">
        <div class="player-pop-identity">
          ${citadelAvatarHtml(citadelId, 'pill-faction-portrait', p.color)}
          <div>
            <strong style="font-size:14px;color:${p.color}">${p.name}${p.isBot ? ' <span class="pill-bot-tag">ИИ</span>' : ''}${!p.alive ? ' <span style="color:#f87171;font-size:11px;">(ВЫБЫЛ)</span>' : ''}</strong>
            <div class="player-pop-meta">❤ ${p.hp} • 🪙 ${p.gold} • ⚔ ${p.heroCountOnField}/${maxUnits} • Р${p.townHallLevel}/У${p.fortificationsLevel}/Г${p.guildLevel}</div>
          </div>
        </div>
      </div>
      ${
        citadel
          ? `<div class="player-pop-syn is-active" style="border-left-color:${citadel.color};margin-top:2px;">
              <div class="player-pop-syn-row">
                <span class="syn-title-wrap">${factionIcon(citadel.id, 13)}<strong style="color:${citadel.color}">${citadel.name}</strong></span>
              </div>
              <div class="player-pop-syn-desc">${citadel.emblemSummary} • ${citadel.passiveSummary}</div>
            </div>`
          : ''
      }
      <div class="side-title" style="margin-top:2px;">⚡ Синергии</div>
      ${synsHtml}
      <div class="spell-foot" style="margin-top:2px;">
        ${factionIcon(dominantSpell.faction, 14)}
        <span>Магия: <strong style="color:${dominantSpell.color}">${dominantSpell.name}</strong></span>
      </div>
      ${doctrinesHtml}
      ${objsHtml}
      <div class="player-pop-foot">${footText}</div>
    `;
  }

  private renderCountdownBanner(snapshot: ClientSnapshot): void {
    const show =
      snapshot.phase === 'PLANNING' &&
      snapshot.phaseTimerSec <= 10 &&
      snapshot.phaseTimerSec >= 1;
    if (!show) {
      this.countdownEl.style.display = 'none';
      this.lastCountdownRendered = '';
      return;
    }

    const sec = Math.ceil(snapshot.phaseTimerSec);
    const isCritical = sec <= 3;
    const hasNewUnits =
      snapshot.self.alive &&
      snapshot.self.heroes.some((h) => h.slotIndex !== null && h.purchasedThisRound);
    const renderKey = `${snapshot.round}|${sec}|${snapshot.self.alive ? 1 : 0}|${snapshot.self.ready ? 1 : 0}|${hasNewUnits ? 1 : 0}`;
    this.countdownEl.style.display = 'flex';
    this.countdownEl.classList.toggle('is-critical', isCritical);
    if (renderKey === this.lastCountdownRendered) return;
    this.lastCountdownRendered = renderKey;

    let subText = 'Завершите расстановку и приказы!';
    if (!snapshot.self.alive) {
      subText = 'Наблюдение';
    } else if (snapshot.self.ready) {
      subText = 'Вы готовы — ждём остальных';
    } else if (hasNewUnits) {
      subText = '⚠ Проверьте маршрут новых юнитов!';
    }

    this.countdownEl.innerHTML = `
      <span class="countdown-label">⚔ БОЙ ЧЕРЕЗ</span>
      <span class="countdown-num">${sec}</span>
      <span class="countdown-sub">${subText}</span>
    `;
  }

  private renderTopBar(snapshot: ClientSnapshot, watched: PublicEnemyView | null): void {
    const isSpectator = !snapshot.self.alive;
    const watchedId = watched?.id ?? '';
    const isCountdown = snapshot.phase === 'PLANNING' && snapshot.phaseTimerSec <= 10 && snapshot.phaseTimerSec >= 1;
    const isCritical = isCountdown && snapshot.phaseTimerSec <= 3;
    const newKey =
      `${snapshot.round}|${snapshot.phase}|${this.cb.isMuted() ? 1 : 0}|${snapshot.self.ready ? 1 : 0}|${snapshot.self.alive ? 1 : 0}|${watchedId}|` +
      snapshot.players
        .map(
          (p) =>
            `${p.id}:${p.hp}:${p.gold}:${p.alive ? 1 : 0}:${p.ready ? 1 : 0}:${p.townHallLevel}:${p.fortificationsLevel}:${p.guildLevel}:${p.heroCountOnField}`,
        )
        .join(',');
    if (newKey === this.topKey) {
      const badgeEl = this.topEl.querySelector('.phase-badge');
      badgeEl?.classList.toggle('is-countdown', isCountdown);
      badgeEl?.classList.toggle('is-critical', isCritical);
      const timerEl = this.topEl.querySelector('.phase-timer');
      if (timerEl) {
        timerEl.textContent = `${snapshot.phaseTimerSec}с`;
        timerEl.classList.toggle('is-critical', isCritical);
      }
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
        : isSpectator && snapshot.phase !== 'GAME_OVER'
          ? `<div class="panel spec-top-badge">👁 Наблюдение</div>`
          : '';

    this.topEl.innerHTML = `
      <div class="top-group">
        <div class="panel phase-badge ${isCountdown ? 'is-countdown' : ''} ${isCritical ? 'is-critical' : ''}">
          <span>Р${snapshot.round}</span>
          <span style="color:var(--text-muted)">•</span>
          <span>${phaseLabel}</span>
          <span class="phase-timer ${isCritical ? 'is-critical' : ''}">${snapshot.phaseTimerSec}с</span>
        </div>
        ${
          !isSpectator
            ? `<button id="co-cam-home" class="btn btn-icon-kbd" title="К моему замку (C)">
                <span>🏰</span><span class="kbd">C</span>
              </button>
              <button id="co-emote-dance" class="btn btn-icon-kbd" title="Порофлить / Танец (T)">
                <span>🕺</span><span class="kbd">T</span>
              </button>`
            : ''
        }
        <button id="co-mute" class="btn btn-icon-kbd" title="Звук">${this.cb.isMuted() ? '🔇' : '🔊'}</button>
        <button id="co-help" class="btn btn-icon-kbd btn-help" title="Правила и обучение (H)"><span style="font-weight:900;font-size:12px;">? Правила</span></button>
        <button id="co-leave" class="btn btn-icon-kbd btn-leave" title="Выйти в главное меню"><span style="font-size:11px;font-weight:800;">Выход</span></button>
      </div>

      <div class="top-group players-strip ${snapshot.players.length >= 4 ? 'players-4' : ''}">
        ${snapshot.players
          .map((p) => {
            const isSpec = isSpectator && p.id === watchedId;
            return `
          <div class="player-pill ${p.id === snapshot.self.id ? 'is-self' : ''} ${!p.alive ? 'is-dead' : ''} ${isSpec ? 'is-spectating' : ''}" data-player-id="${p.id}" data-player-index="${p.playerIndex}">
            ${citadelAvatarHtml(p.citadelFaction ?? p.cosmeticFaction ?? 'light', 'pill-faction-portrait', p.color)}
            <div style="flex:1;min-width:0;">
              <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
                <span class="pill-name">${isSpec ? '👁 ' : ''}${p.name}${p.isBot ? ' <span class="pill-bot-tag">ИИ</span>' : ''}</span>
                <span class="pill-lvl">Р${p.townHallLevel}/У${p.fortificationsLevel}/Г${p.guildLevel}</span>
              </div>
              <div class="pill-stats">
                <span class="hp-mini" data-player-hp="${p.playerIndex}">❤ ${p.hp}</span> • 🪙 ${p.gold} • ⚔ ${p.heroCountOnField} ${p.ready && snapshot.phase === 'PLANNING' ? '✓' : ''}
              </div>
            </div>
          </div>
        `;
          })
          .join('')}
      </div>

      <div class="top-group">
        ${readyBtn}
      </div>
    `;

    this.topEl.querySelector('#co-mute')?.addEventListener('click', () => this.cb.onToggleMute());
    this.topEl.querySelector('#co-help')?.addEventListener('click', () => this.cb.onOpenOnboarding?.());
    this.topEl.querySelector('#co-leave')?.addEventListener('click', () => this.cb.onLeaveMatch?.());
    this.topEl.querySelector('#co-emote-dance')?.addEventListener('click', () => this.cb.onEmoteDance?.());
    this.topEl.querySelector('#co-cam-home')?.addEventListener('click', () => this.cb.onFocusCastle());
    this.topEl.querySelector('#co-ready-btn')?.addEventListener('click', () => {
      this.cb.onCommand({ type: 'set_ready', ready: !snapshot.self.ready });
    });

    this.topEl.querySelectorAll<HTMLElement>('.player-pill[data-player-id]').forEach((pill) => {
      const pid = pill.dataset.playerId!;
      const pIdx = Number(pill.dataset.playerIndex);
      pill.addEventListener('mouseenter', () => {
        if (!this.lastSnapshot) return;
        const html = this.buildPlayerPopoverHtml(this.lastSnapshot, pid);
        if (html) this.popover.show(pill, html, 'below');
      });
      pill.addEventListener('mouseleave', () => this.popover.hide());
      pill.addEventListener('click', () => {
        this.popover.hide();
        this.cb.onClickPlayerPill?.(pid, pIdx);
      });
    });
  }

  private renderSpectatorDock(snapshot: ClientSnapshot, watched: PublicEnemyView | null): void {
    const alivePlayers = snapshot.players.filter((p) => p.alive);
    const watchedId = watched?.id ?? '';
    const newKey =
      `spec|${snapshot.round}|${snapshot.self.eliminatedAtRound ?? ''}|${watchedId}|` +
      alivePlayers.map((p) => `${p.id}:${p.hp}:${p.heroCountOnField}`).join(',');
    if (newKey === this.bottomKey) return;
    this.bottomKey = newKey;

    this.bottomEl.innerHTML = `
      <div class="panel spec-bar">
        <div class="spec-badge">
          <strong>👁 РЕЖИМ НАБЛЮДЕНИЯ</strong>
          <span>Вы выбыли на раунде ${snapshot.self.eliminatedAtRound ?? snapshot.round}</span>
        </div>
        <div class="spec-players">
          ${alivePlayers
            .map((p) => {
              const active = p.id === watchedId;
              return `<button type="button" class="btn btn-sm spec-player-btn ${active ? 'btn-active' : ''}" data-spec-pid="${p.id}" data-spec-idx="${p.playerIndex}">
                ${citadelAvatarHtml(p.citadelFaction ?? p.cosmeticFaction ?? 'light', 'spec-portrait', p.color)}
                <span class="color-dot" style="background:${p.color};margin-right:0;width:8px;height:8px;"></span>
                <strong>${p.name}</strong>
                <span class="spec-stats">❤ ${p.hp} • ⚔ ${p.heroCountOnField}</span>
              </button>`;
            })
            .join('')}
        </div>
        <div class="spec-actions">
          <button type="button" id="co-spec-obelisk" class="btn btn-sm">🔷 Обелиск</button>
          <button type="button" id="co-spec-leave" class="btn btn-sm btn-leave">Выйти</button>
        </div>
      </div>
    `;

    this.bottomEl.querySelectorAll<HTMLButtonElement>('[data-spec-pid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onClickPlayerPill?.(btn.dataset.specPid!, Number(btn.dataset.specIdx));
      });
    });
    this.bottomEl.querySelector('#co-spec-obelisk')?.addEventListener('click', () => this.cb.onFocusObelisk?.());
    this.bottomEl.querySelector('#co-spec-leave')?.addEventListener('click', () => this.cb.onLeaveMatch?.());
  }

  private renderLeftRail(snapshot: ClientSnapshot, watched: PublicEnemyView | null): void {
    const isSpectator = !snapshot.self.alive;
    this.leftEl.classList.toggle('is-spectator', isSpectator);

    const p = snapshot.self;
    const rawSynList = isSpectator ? (watched?.synergies ?? []) : p.synergies.activeList;
    const synList = sortSynergies(rawSynList);
    const activeSynCount = synList.filter((s) => s.activeTierCount !== null).length;
    const citadelId: CitadelFactionId = isSpectator
      ? (watched?.citadelFaction ?? watched?.cosmeticFaction ?? 'light')
      : (p.citadelFaction ?? p.cosmeticFaction ?? 'light');
    const citadel = CITADEL_MAP[citadelId];
    const dominantSpell = SPELL_BY_FACTION[
      isSpectator
        ? (watched?.spellFaction ?? citadelId)
        : (p.synergies.spellFaction ?? citadelId)
    ];
    const emblemActive = !isSpectator && Boolean(p.synergies.citadelEmblemActive);
    const fieldCount = isSpectator
      ? (watched?.heroCountOnField ?? 0)
      : p.heroes.filter((h) => h.slotIndex !== null).length;
    const maxUnits = isSpectator
      ? getEffectiveMaxUnits(watched?.townHallLevel ?? 1, watched?.doctrines ?? [])
      : getEffectiveMaxUnits(p.townHallLevel, p.doctrines);
    const doctrines = isSpectator ? (watched?.doctrines ?? []) : p.doctrines;
    const itemInventory = isSpectator ? [] : p.itemInventory;
    const pendingEvos = isSpectator ? [] : p.heroes.filter(needsEvolutionChoice);

    const mapObjSig = (snapshot.mapObjectStates ?? []).map((o) => `${o.id}:${o.ownerPlayerId ?? ''}`).join(',');
    const newKey =
      `${isSpectator ? `spec:${watched?.id ?? ''}` : 'self'}|${snapshot.phase}|${fieldCount}|${maxUnits}|${dominantSpell.id}|${this.selectedHeroUids.size}|${this.appendWaypointMode ? 1 : 0}|${mapObjSig}|${pendingEvos.map((h) => `${h.uid}:${h.star}`).join(',')}|` +
      synList.map((s) => `${s.id}:${s.count}:${s.activeTierCount ?? 0}:${s.nextTierCount}`).join(',') +
      `|${doctrines.join(',')}|${itemInventory.join(',')}`;
    if (newKey === this.leftKey) return;
    this.leftKey = newKey;
    this.popover.hide();

    const mapObjStates = snapshot.mapObjectStates ?? [];
    const mapObjectsHtml =
      mapObjStates.length > 0
        ? `<div class="panel side-box obj-panel">
            <div class="side-title">🗺 Объекты карты (${mapObjStates.length})</div>
            <div class="obj-list">
              ${mapObjStates
                .map((mo) => {
                  const def = MAP_OBJECT_MAP[mo.kind];
                  const owner = mo.ownerPlayerId ? snapshot.players.find((pl) => pl.id === mo.ownerPlayerId) : null;
                  const dotColor = owner?.color ?? '#475569';
                  const canAssign = !isSpectator && this.selectedHeroUids.size > 0 && snapshot.phase === 'PLANNING';
                  return `<button class="obj-row ${canAssign ? 'clickable' : ''}" data-obj-assign="${mo.id}" title="${def?.description ?? ''}">
                    <span class="obj-ico">${def?.icon ?? '⚑'}</span>
                    <span class="obj-name">${def?.shortName ?? mo.kind}</span>
                    <span class="obj-owner" style="color:${owner ? owner.color : '#94a3b8'}">
                      <span class="color-dot" style="background:${dotColor};margin-right:0;width:7px;height:7px;"></span>
                      ${owner ? (!isSpectator && owner.id === p.id ? 'Ваш' : owner.name.slice(0, 8)) : 'Нейтр.'}
                    </span>
                  </button>`;
                })
                .join('')}
            </div>
          </div>`
        : '';

    const synTitleHtml = isSpectator
      ? watched
        ? `<div class="side-title">👁 <span style="color:${watched.color}">${watched.name}</span> (${fieldCount}/${maxUnits})</div>`
        : `<div class="side-title">👁 Наблюдение</div>`
      : `<div class="side-title">⚡ Синергии (${fieldCount}/${maxUnits})</div>`;

    const synNoteText = isSpectator
      ? 'Режим наблюдения • кликните игрока сверху или снизу для смены'
      : 'Собирай уникальных героев — комбо дают мощные баффы!';

    const emptySynText = isSpectator
      ? watched
        ? 'У игрока пока нет героев на поле.'
        : 'Нет живых игроков.'
      : 'Купите героев внизу, чтобы собрать синергии.';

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
      ${mapObjectsHtml}

      <div class="panel side-box syn-panel">
        <div class="syn-panel-head">
          ${synTitleHtml}
          <span class="syn-active-count ${activeSynCount > 0 ? 'has-active' : ''}">Активно: ${activeSynCount}</span>
        </div>
        ${isSpectator ? `<div class="syn-note">${synNoteText}</div>` : ''}
        ${
          synList.length === 0
            ? `<div class="muted-note">${emptySynText}</div>`
            : `<div class="syn-list">${synList
                .map((s) => {
                  const def = SYNERGY_MAP[s.id];
                  const color = def?.color ?? '#94a3b8';
                  const active = s.activeTierCount !== null;
                  const maxTier = def ? def.tiers[def.tiers.length - 1].count : s.nextTierCount;
                  const tierIdx = active && def ? def.tiers.findIndex((t) => t.count === s.activeTierCount) : -1;
                  const isMaxTier = active && s.activeTierCount === maxTier;
                  const isAlmost = !active && s.count === s.nextTierCount - 1;
                  const icon =
                    s.kind === 'faction'
                      ? factionIcon(s.id as FactionId, 15)
                      : classIcon(s.id as ClassId, 15);

                  let pipsHtml = '';
                  if (def) {
                    let prevReq = 0;
                    pipsHtml = def.tiers
                      .map((t, idx) => {
                        const segLen = t.count - prevReq;
                        const seg = Array.from({ length: segLen }, (_, j) => {
                          const pipNum = prevReq + j + 1;
                          const filled = s.count >= pipNum;
                          return `<span class="syn-pip ${filled ? 'filled' : ''}" ${filled ? `style="background:${color};box-shadow:0 0 6px ${color}88"` : ''}></span>`;
                        }).join('');
                        prevReq = t.count;
                        return `${idx > 0 ? `<span class="syn-pip-sep"></span>` : ''}${seg}`;
                      })
                      .join('');
                  }

                  const badgeHtml = isMaxTier
                    ? `<span class="syn-tier-pill" style="background:${color}33;border-color:${color};color:${color}">МАКС</span>`
                    : active
                      ? `<span class="syn-tier-pill" style="background:${color}22;border-color:${color};color:${color}">АКТИВНА</span>`
                      : isAlmost
                        ? `<span class="syn-almost-pill">Ещё 1!</span>`
                        : '';

                  const isBoostedByCitadel =
                    emblemActive &&
                    citadel !== undefined &&
                    s.kind === citadel.emblemKind &&
                    s.id === citadel.emblemTarget;
                  const emblemChipHtml = isBoostedByCitadel
                    ? `<span class="citadel-emblem-tag" title="+1 от Цитадели ${citadel.name}">🏰+1</span>`
                    : '';

                  return `
                    <div class="syn-item ${active ? `active syn-tier-${tierIdx + 1}` : ''} ${isAlmost ? 'syn-almost' : ''}" data-syn-id="${s.id}" data-syn-count="${s.count}" style="--syn-color:${color};border-left-color:${color}">
                      <div class="syn-row-head">
                        <span class="syn-title-wrap">${icon}<strong>${def?.name ?? s.id}</strong>${emblemChipHtml}${badgeHtml}</span>
                        <span style="color:${active ? color : isAlmost ? '#fde047' : 'var(--text-muted)'};font-weight:800;font-size:11.5px;">${s.count}/${active ? s.activeTierCount : s.nextTierCount}</span>
                      </div>
                      <div class="syn-pips">${pipsHtml}</div>
                    </div>
                  `;
                })
                .join('')}</div>`
        }
        <div class="spell-foot citadel-spell-foot" data-citadel-pop="${citadelId}">
          ${factionIcon(dominantSpell.faction, 14)}
          <span><strong>${citadel?.shortName ?? citadelId}</strong> • Магия: <strong style="color:${dominantSpell.color}">${dominantSpell.name}</strong></span>
        </div>
      </div>

      ${
        doctrines.length > 0 || itemInventory.length > 0
          ? `
        <div class="panel side-box">
          <div class="side-title">${isSpectator ? 'Доктрины игрока' : 'Доктрины и сумка'}</div>
          <div class="relic-chips">
            ${doctrines
              .map((id) => {
                const a = ARTIFACT_MAP[id];
                return a
                  ? `<span class="relic-chip is-doctrine" data-relic-id="${id}" data-relic-kind="doctrine" style="border-left-color:${a.color};color:${a.color}">${a.name}</span>`
                  : '';
              })
              .join('')}
            ${itemInventory
              .map((id) => {
                const a = ARTIFACT_MAP[id];
                return a
                  ? `<span class="relic-chip is-item" data-relic-id="${id}" data-relic-kind="item" style="border-left-color:${a.color}">🎒 ${a.name}</span>`
                  : '';
              })
              .join('')}
          </div>
        </div>
      `
          : ''
      }
    `;

    this.leftEl.querySelector('#co-next-evo')?.addEventListener('click', () => {
      if (pendingEvos[0]) this.cb.onSelectHero(pendingEvos[0].uid);
    });

    this.leftEl.querySelectorAll<HTMLButtonElement>('[data-obj-assign]').forEach((btn) => {
      const objId = btn.dataset.objAssign!;
      btn.addEventListener('click', () => {
        if (isSpectator || this.selectedHeroUids.size === 0 || snapshot.phase !== 'PLANNING') return;
        this.cb.onAssignWaypoint?.({ kind: 'map_object', objectId: objId }, this.appendWaypointMode);
      });
      btn.addEventListener('mouseenter', () => {
        if (!this.lastSnapshot) return;
        const st = (this.lastSnapshot.mapObjectStates ?? []).find((o) => o.id === objId);
        const def = st ? MAP_OBJECT_MAP[st.kind] : null;
        if (!def) return;
        const owner = st?.ownerPlayerId
          ? this.lastSnapshot.players.find((pl) => pl.id === st.ownerPlayerId)
          : null;
        const statusHtml = st?.contested
          ? `<span style="color:#fbbf24;font-weight:800;">⚔ Спорный</span>`
          : owner
            ? `<span style="color:${owner.color};font-weight:800;">Владелец: ${owner.name}</span>`
            : `<span style="color:#94a3b8;font-weight:700;">Нейтральный объект</span>`;
        this.popover.show(
          btn,
          `
            <div class="pop-head">
              <strong style="color:${def.color};font-size:14px;">${def.icon} ${def.name}</strong>
            </div>
            <div style="font-size:11.5px;">${statusHtml}</div>
            <div class="pop-foot" style="border-top:none;padding-top:0;">${def.description}</div>
          `,
        );
      });
      btn.addEventListener('mouseleave', () => this.popover.hide());
    });

    // Instant hover popovers on synergies showing all tiers + roster!
    this.leftEl.querySelectorAll<HTMLElement>('[data-syn-id]').forEach((el) => {
      el.addEventListener('mouseenter', () => {
        const synId = el.dataset.synId as FactionId | ClassId;
        const def = SYNERGY_MAP[synId];
        if (!def) return;
        const roster = heroesForSynergy(synId, def.kind);
        const count = Number(el.dataset.synCount ?? '0');
        const hasEmblem =
          emblemActive &&
          citadel !== undefined &&
          def.kind === citadel.emblemKind &&
          synId === citadel.emblemTarget;
        this.popover.show(
          el,
          `
            <div class="pop-head">
              <strong style="color:${def.color};font-size:15px;">${def.name}</strong>
              <span class="pop-chip">${count} ${hasEmblem ? '(вкл. +1 от Цитадели)' : 'уник.'}</span>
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

    const citadelFoot = this.leftEl.querySelector<HTMLElement>('[data-citadel-pop]');
    if (citadelFoot && citadel) {
      citadelFoot.addEventListener('mouseenter', () => {
        this.popover.show(
          citadelFoot,
          `
            <div class="pop-head">
              <strong style="color:${citadel.color};font-size:14px;">${citadel.name}</strong>
              <span class="pop-chip">Цитадель</span>
            </div>
            <div class="pop-body">
              <div style="margin-bottom:4px;"><strong>Эмблема:</strong> ${citadel.emblemSummary}</div>
              <div><strong>Пассивка:</strong> ${citadel.passiveSummary}</div>
            </div>
            <div class="pop-foot"><strong>Магия [2]:</strong> <span style="color:${dominantSpell.color}">${dominantSpell.name}</span> — ${dominantSpell.description}</div>
          `,
        );
      });
      citadelFoot.addEventListener('mouseleave', () => this.popover.hide());
    }

    this.leftEl.querySelectorAll<HTMLElement>('[data-relic-id]').forEach((el) => {
      el.addEventListener('mouseenter', () => {
        const id = el.dataset.relicId!;
        const kind = el.dataset.relicKind;
        const a = ARTIFACT_MAP[id];
        if (!a) return;
        const badge = kind === 'item' ? 'Предмет в сумке' : 'Доктрина';
        this.popover.show(
          el,
          `
            <div class="pop-head">
              <strong style="color:${a.color};font-size:14px;">${a.name}</strong>
              <span class="pop-chip">${badge}</span>
            </div>
            <div class="pop-body">${a.description}</div>
            ${kind === 'item' ? '<div class="pop-foot">Выберите героя → Экипировать</div>' : ''}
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
    const live = computeHeroLiveStats(
      def,
      info.star,
      info.tier2Branch ?? null,
      info.tier3Branch ?? null,
      info.artifactId ?? null,
      snapshot,
      !info.isEnemy,
    );
    const hpMax = info.maxHp ?? live.hp;
    const hpCur = info.hp ?? hpMax;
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
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong style="font-size:14px;line-height:1.15;">${def.name}</strong>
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

      <div class="inspector-stats inspector-stats-5">
        ${statCell('❤', '', `${hpCur}/${hpMax}`, live.hp > live.baseHp, 'Здоровье')}
        ${statCell('⚔', ` <small>(${live.dps})</small>`, live.dmg, live.dmg > live.baseDmg, 'Урон за удар (DPS в скобках)')}
        ${statCell('🛡', '', live.armor, live.armor > live.baseArmor, 'Броня')}
        ${statCell('📏', '', live.range, live.range > live.baseRange, 'Дальность атаки')}
        ${statCell('💨', '', live.speed, live.speed > live.baseSpeed, 'Скорость бега')}
      </div>
      ${
        live.traits.length > 0
          ? `<div class="trait-chips">${live.traits.map((t) => `<span class="trait-chip">${t}</span>`).join('')}</div>`
          : ''
      }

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

  private buildSquadPopoverHtml(snapshot: ClientSnapshot, squadId: SquadId): string {
    const color = SQUAD_COLORS[squadId];
    const members = snapshot.self.heroes
      .filter((h) => h.slotIndex !== null && h.squadId === squadId)
      .sort((a, b) => (a.slotIndex ?? 0) - (b.slotIndex ?? 0));

    if (members.length === 0) {
      return `
        <div class="pop-head">
          <span class="syn-title-wrap"><span class="squad-chip-num" style="background:${color}">${squadId}</span><strong style="color:${color};font-size:14px;">Отряд ${squadId} (пуст)</strong></span>
        </div>
        <div class="pop-body">Объединяет героев с общим маршрутом между раундами. Новые герои автоматически перенимают маршрут отряда.</div>
        <div class="pop-foot">ЛКМ: открыть и добавить героев • Ctrl+${squadId}: сохранить выделенных • Клавиша ${squadId}</div>
      `;
    }

    const ownsCarpet = (snapshot.mapObjectStates ?? []).some(
      (o) => o.kind === 'magic_carpet' && o.ownerPlayerId === snapshot.self.id,
    );
    const flyCount = members.filter((h) => HERO_MAP[h.defId]?.movementType === 'flying' || ownsCarpet).length;
    const groundCount = members.length - flyCount;
    const wps: WaypointTarget[] = members[0].waypoints?.length
      ? members[0].waypoints.slice(0, BALANCE.maxWaypoints)
      : [{ kind: 'obelisk' }];
    const routeLine = wps.map((w, i) => `${wpNum(i)} ${formatWaypointLabel(w, snapshot)}`).join(' → ');

    return `
      <div class="pop-head">
        <span class="syn-title-wrap"><span class="squad-chip-num" style="background:${color}">${squadId}</span><strong style="color:${color};font-size:14px;">Отряд ${squadId} (${members.length})</strong></span>
        <span class="pop-chip">🪽 ${flyCount} • 🥾 ${groundCount}</span>
      </div>
      <div class="squad-pop-route"><strong>Маршрут:</strong> ${routeLine}</div>
      <div class="squad-pop-members">
        ${members
          .map((h) => {
            const d = HERO_MAP[h.defId];
            if (!d) return '';
            const isFly = d.movementType === 'flying' || ownsCarpet;
            return `<div class="squad-pop-member">
              ${this.portraitHtml(d.id, d.faction, 'squad-pop-avatar', 16)}
              <span class="squad-pop-name">${d.name}</span>
              ${mergeStars(h.star)}
              <span style="font-size:10px;opacity:0.9;">${isFly ? '🪽' : '🥾'}</span>
            </div>`;
          })
          .join('')}
      </div>
      <div class="pop-foot">ЛКМ: открыть состав и маршрут • ПКМ: расформировать • Shift+${squadId}: добавить выделенных</div>
    `;
  }

  private renderWaypointButtonsHtml(
    snapshot: ClientSnapshot,
    currentWps: WaypointTarget[],
    opts?: { mixedByIndex?: boolean[]; maxLen?: number; title?: string },
  ): string {
    const mixedByIndex = opts?.mixedByIndex ?? [];
    const headerTitle = opts?.title ?? 'Приказы (бесплатно)';
    const maxWps = BALANCE.maxWaypoints;
    const displayLen = Math.min(maxWps, Math.max(currentWps.length, opts?.maxLen ?? currentWps.length, 1));
    const wp1 = currentWps[0] ?? { kind: 'obelisk' };
    const enemies = snapshot.players.filter((pl) => pl.alive && pl.id !== snapshot.self.id);
    const objects = snapshot.map.mapObjects ?? [];

    const activeRef: WaypointTarget | null = this.appendWaypointMode
      ? null
      : mixedByIndex[0]
        ? null
        : wp1;
    const isTargetActive = (cand: WaypointTarget) => activeRef !== null && sameWp(activeRef, cand);

    const isOwnedObj = (objectId: string) =>
      (snapshot.mapObjectStates ?? []).some((s) => s.id === objectId && s.ownerPlayerId === snapshot.self.id);

    const chipsHtml = Array.from({ length: displayLen }, (_, idx) => {
      const wp = currentWps[idx];
      const isMixed = Boolean(mixedByIndex[idx]);
      const canRemove = displayLen > 1 && (idx > 0 || !isMixed);
      const rmBtn = canRemove
        ? ` <button class="wp-clear-btn" data-wp-remove="${idx}" title="Убрать точку ${wpNum(idx)}">✕</button>`
        : '';
      if (isMixed) {
        return `<span class="wp-chip wp-${idx + 1} wp-mixed"><strong>${wpNum(idx)}</strong> Разные${rmBtn}</span>`;
      }
      if (!wp) return '';
      const ownedBadge =
        wp.kind === 'map_object' && isOwnedObj(wp.objectId)
          ? `<span class="wp-owned-tag" title="Уже ваш — в бою отряд сразу перейдёт дальше">✓ ваш</span>`
          : '';
      return `<span class="wp-chip wp-${idx + 1}"><strong>${wpNum(idx)}</strong> ${formatWaypointLabel(wp, snapshot)}${ownedBadge}${rmBtn}</span>`;
    }).join('');

    const canAddMore = currentWps.length < maxWps;

    return `
      <div class="route-compass-box wp-box">
        <div class="side-title" style="margin-bottom:5px;display:flex;justify-content:space-between;align-items:center;">
          <span>${headerTitle}</span>
          <span style="font-size:9.5px;color:var(--text-muted);font-weight:700;">ПКМ ① • Shift+ПКМ +②..${wpNum(maxWps - 1)}</span>
        </div>
        <div class="wp-chips-row">
          ${chipsHtml}
          ${
            canAddMore
              ? `<button class="btn btn-sm wp-add-btn ${this.appendWaypointMode ? 'btn-active' : ''}" data-wp-toggle-add>
                  ${this.appendWaypointMode ? `Кликните цель ${wpNum(currentWps.length)}...` : `+ Точка ${wpNum(currentWps.length)}`}
                </button>`
              : ''
          }
        </div>
        <div class="wp-quick-grid">
          <button class="btn btn-sm wp-target-btn ${isTargetActive({ kind: 'obelisk' }) ? 'btn-active' : ''}" data-wp-kind="obelisk">🔷 Обелиск</button>
          <button class="btn btn-sm wp-target-btn ${isTargetActive({ kind: 'guard' }) ? 'btn-active' : ''}" data-wp-kind="guard" title="Держит позицию перед своим замком (агро R=15). Если врагов рядом нет, снимается через 14с или при захвате Обелиска врагом (также: ПКМ по своему замку).">🛡 Охрана</button>
          ${objects
            .map((o) => {
              const def = MAP_OBJECT_MAP[o.kind];
              const active = isTargetActive({ kind: 'map_object', objectId: o.id });
              const owned = isOwnedObj(o.id);
              return `<button class="btn btn-sm wp-target-btn ${active ? 'btn-active' : ''}" data-wp-kind="map_object" data-wp-obj="${o.id}" title="${def?.description ?? ''}${owned ? ' (уже ваш)' : ''}">${def?.icon ?? '⚑'} ${def?.shortName ?? o.kind}${owned ? ' ✓' : ''}</button>`;
            })
            .join('')}
          ${enemies
            .map((en) => {
              const active = isTargetActive({ kind: 'castle', playerIndex: en.playerIndex });
              return `<button class="btn btn-sm wp-target-btn ${active ? 'btn-active' : ''}" data-wp-kind="castle" data-wp-player="${en.playerIndex}" style="border-color:${en.color}88">🏰 ${en.name.slice(0, 8)}</button>`;
            })
            .join('')}
        </div>
        <div class="route-hint">${
          this.appendWaypointMode
            ? `Выберите точку ${wpNum(currentWps.length)} (кнопкой выше или ПКМ по карте)`
            : `До ${maxWps} точек маршрута • После точек: отряд идёт к ближайшему незащищённому замку`
        }</div>
      </div>
    `;
  }

  private bindWaypointButtons(container: HTMLElement): void {
    container.querySelector('[data-wp-toggle-add]')?.addEventListener('click', () => {
      this.cb.onToggleAppendWaypoint?.(!this.appendWaypointMode);
    });
    container.querySelectorAll<HTMLButtonElement>('[data-wp-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.wpRemove);
        if (Number.isFinite(idx)) this.cb.onRemoveWaypointAt?.(idx);
      });
    });
    container.querySelectorAll<HTMLButtonElement>('[data-wp-kind]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.dataset.wpKind;
        let target: WaypointTarget = { kind: 'obelisk' };
        if (kind === 'guard') target = { kind: 'guard' };
        else if (kind === 'map_object' && btn.dataset.wpObj) target = { kind: 'map_object', objectId: btn.dataset.wpObj };
        else if (kind === 'castle' && btn.dataset.wpPlayer !== undefined) {
          target = { kind: 'castle', playerIndex: Number(btn.dataset.wpPlayer) };
        }
        this.cb.onAssignWaypoint?.(target, this.appendWaypointMode);
      });
    });
  }

  private renderSquadInspector(snapshot: ClientSnapshot, selectedUids: Set<string>): void {
    const isPersistentSquad = this.activeSquadId !== null;
    const squadId = this.activeSquadId;
    const fieldHeroes = snapshot.self.heroes
      .filter((h) => h.slotIndex !== null)
      .sort((a, b) => (a.slotIndex ?? 0) - (b.slotIndex ?? 0));
    const heroes = isPersistentSquad
      ? fieldHeroes.filter((h) => h.squadId === squadId)
      : fieldHeroes.filter((h) => selectedUids.has(h.uid));

    if (!isPersistentSquad && heroes.length <= 1) {
      if (heroes.length === 1) this.renderInspector(snapshot, heroes[0].uid);
      else {
        this.inspectorKey = '';
        this.rightEl.style.display = 'none';
      }
      return;
    }

    const squadColor = squadId ? SQUAD_COLORS[squadId] : 'var(--gold)';
    const ownsCarpet = (snapshot.mapObjectStates ?? []).some(
      (o) => o.kind === 'magic_carpet' && o.ownerPlayerId === snapshot.self.id,
    );
    const flyCount = heroes.filter((h) => HERO_MAP[h.defId]?.movementType === 'flying' || ownsCarpet).length;
    const groundCount = heroes.length - flyCount;

    const fieldSig = fieldHeroes
      .map((h) => `${h.uid}:${h.star}:${needsEvolutionChoice(h) ? 1 : 0}:${h.squadId ?? ''}:${JSON.stringify(h.waypoints ?? [])}`)
      .join(';');
    const newKey = `squad|${squadId ?? ''}|${[...selectedUids].sort().join(',')}|${this.appendWaypointMode ? 1 : 0}|${fieldSig}|${ownsCarpet ? 1 : 0}|${(snapshot.mapObjectStates ?? []).map((o) => o.ownerPlayerId ?? '').join(',')}`;
    this.rightEl.style.display = 'flex';
    if (newKey === this.inspectorKey) return;
    this.inspectorKey = newKey;
    this.popover.hide();

    const getHeroWps = (h: HeroInstance): WaypointTarget[] =>
      h.waypoints?.length ? h.waypoints.slice(0, BALANCE.maxWaypoints) : [{ kind: 'obelisk' as const }];
    const firstWps: WaypointTarget[] = heroes.length > 0 ? getHeroWps(heroes[0]) : [{ kind: 'obelisk' }];
    const maxWpsLen = heroes.length > 0 ? Math.max(...heroes.map((h) => getHeroWps(h).length)) : 1;
    const mixedByIndex = Array.from({ length: maxWpsLen }, (_, i) =>
      heroes.some((h) => !sameWp(getHeroWps(h)[i] ?? null, firstWps[i] ?? null)),
    );

    if (isPersistentSquad && squadId !== null) {
      const otherFieldHeroes = fieldHeroes.filter((fh) => fh.squadId !== squadId);
      const unassignedFieldHeroes = otherFieldHeroes.filter((fh) => !fh.squadId);

      this.rightEl.innerHTML = `
        <div class="squad-tabs-row">
          ${SQUAD_IDS.map((id) => {
            const cnt = fieldHeroes.filter((h) => h.squadId === id).length;
            const c = SQUAD_COLORS[id];
            const active = id === squadId;
            return `<button class="squad-tab-btn ${active ? 'active' : ''}" style="--sq-color:${c}" data-switch-squad="${id}" title="Открыть Отряд ${id} (клавиша ${id})">
              <span class="squad-chip-num" style="background:${cnt > 0 || active ? c : `${c}88`}">${id}</span>
              <span>${cnt > 0 ? `×${cnt}` : 'пуст'}</span>
            </button>`;
          }).join('')}
        </div>

        <div class="inspector-head">
          <div>
            <strong style="font-size:15px;color:${squadColor};display:flex;align-items:center;gap:6px;">
              <span class="squad-chip-num" style="background:${squadColor}">${squadId}</span>
              <span>Отряд ${squadId} (${heroes.length})</span>
            </strong>
            <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">
              ${heroes.length > 0 ? `🪽 ${flyCount} лет. • 🥾 ${groundCount} пеш. • Общий маршрут между раундами` : 'Пустой отряд • Добавьте героев ниже или с карты'}
            </div>
          </div>
          <div style="display:flex;gap:4px;align-items:center;">
            ${
              heroes.length > 0
                ? `<button id="co-clear-squad" class="btn btn-sm btn-danger" title="Расформировать отряд (маршруты героев сохранятся)">Расформ.</button>`
                : ''
            }
            <button id="co-close-insp" class="btn btn-sm" title="Закрыть панель отряда (Esc)">✕</button>
          </div>
        </div>

        <div class="squad-section">
          <div class="squad-section-head">
            <span class="side-title">Состав отряда (${heroes.length})</span>
          </div>
          ${
            heroes.length > 0
              ? `<div class="squad-member-list">
                  ${heroes
                    .map((h) => {
                      const d = HERO_MAP[h.defId];
                      if (!d) return '';
                      const isFly = d.movementType === 'flying' || ownsCarpet;
                      const evoDot = needsEvolutionChoice(h) ? `<span class="squad-evo-dot" title="Доступна эволюция">⚡</span>` : '';
                      return `<div class="squad-member-row">
                        <button class="squad-member-main" data-pick-single="${h.uid}" title="Открыть карточку: ${d.name}">
                          ${this.portraitHtml(d.id, d.faction, 'squad-member-portrait', 20)}
                          <div class="squad-member-meta">
                            <span class="squad-member-name">${d.name} ${evoDot}</span>
                            <span class="squad-member-sub">${mergeStars(h.star)} • ${isFly ? '🪽 Лет.' : '🥾 Пеш.'}</span>
                          </div>
                        </button>
                        <button class="squad-member-remove" data-squad-remove-uid="${h.uid}" title="Убрать ${d.name} из Отряда ${squadId}">✕</button>
                      </div>`;
                    })
                    .join('')}
                </div>`
              : `<div class="squad-empty-callout"><strong>Как собрать Отряд ${squadId}:</strong><br/>1. Нажмите <strong>«+»</strong> у героев с поля ниже (или <code>Shift/Ctrl+ЛКМ</code> по ним на карте).<br/>2. Задайте общий маршрут ниже или <strong>ПКМ по карте</strong> — он сохранится на все следующие раунды.</div>`
          }
        </div>

        <div class="squad-add-section">
          <div class="squad-section-head">
            <span class="side-title">Добавить с поля</span>
            ${
              unassignedFieldHeroes.length >= 2
                ? `<button id="co-squad-add-free" class="btn btn-sm squad-add-all-btn" style="--sq-color:${squadColor}" title="Добавить всех героев без отряда">+ Всех свободных (${unassignedFieldHeroes.length})</button>`
                : ''
            }
          </div>
          ${
            fieldHeroes.length === 0
              ? `<div class="muted-note">Поставьте героев на поле из магазина или резерва.</div>`
              : otherFieldHeroes.length === 0
                ? `<div class="muted-note">Все герои с поля уже в этом отряде.</div>`
                : `<div class="squad-add-list">
                    ${otherFieldHeroes
                      .map((fh) => {
                        const fd = HERO_MAP[fh.defId];
                        if (!fd) return '';
                        const isFly = fd.movementType === 'flying' || ownsCarpet;
                        const fromBadge = fh.squadId
                          ? `<span class="squad-add-from" style="background:${SQUAD_COLORS[fh.squadId]}" title="Сейчас в Отряде ${fh.squadId}">${fh.squadId}</span>`
                          : '';
                        return `<button class="squad-add-pill" style="--sq-color:${squadColor}" data-squad-add-uid="${fh.uid}" title="${fh.squadId ? `Перевести ${fd.name} из Отряда ${fh.squadId} в Отряд ${squadId}` : `Добавить ${fd.name} в Отряд ${squadId}`}${heroes.length > 0 ? ' (переймёт маршрут отряда)' : ''}">
                          ${this.portraitHtml(fd.id, fd.faction, 'squad-add-portrait', 16)}
                          <span class="squad-add-info">
                            <span class="squad-add-name">${fd.name}</span>
                            <span class="squad-add-sub">${mergeStars(fh.star)} ${isFly ? '🪽' : '🥾'}</span>
                          </span>
                          ${fromBadge}
                          <span class="squad-add-plus">+</span>
                        </button>`;
                      })
                      .join('')}
                  </div>`
          }
        </div>

        ${
          heroes.length > 0
            ? this.renderWaypointButtonsHtml(snapshot, firstWps, {
                mixedByIndex,
                maxLen: maxWpsLen,
                title: `Общий маршрут Отряда ${squadId} (бесплатно)`,
              })
            : `<div class="muted-note" style="text-align:center;">Добавьте хотя бы одного героя, чтобы задать общий маршрут отряда.</div>`
        }

        <div class="muted-note" style="text-align:center;">Shift/Ctrl+ЛКМ по герою на поле: быстро добавить/убрать • Клик по портрету: карточка героя • Esc: выйти</div>
      `;

      this.rightEl.querySelector('#co-close-insp')?.addEventListener('click', () => this.cb.onSelectHero(null));
      this.rightEl.querySelector('#co-clear-squad')?.addEventListener('click', () => {
        this.cb.onClearSquad?.(squadId);
      });
      this.rightEl.querySelectorAll<HTMLButtonElement>('[data-switch-squad]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextId = Number(btn.dataset.switchSquad) as SquadId;
          this.cb.onSelectSquad?.(nextId);
        });
      });
      this.rightEl.querySelectorAll<HTMLButtonElement>('[data-pick-single]').forEach((btn) => {
        this.bindHeroSelectButton(btn, btn.dataset.pickSingle!, true);
      });
      this.rightEl.querySelectorAll<HTMLButtonElement>('[data-squad-remove-uid]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const uid = btn.dataset.squadRemoveUid!;
          this.cb.onAssignSquad?.(squadId, [uid], 'remove', false);
        });
      });
      this.rightEl.querySelectorAll<HTMLButtonElement>('[data-squad-add-uid]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const uid = btn.dataset.squadAddUid!;
          this.cb.onAssignSquad?.(squadId, [uid], 'add', true);
        });
      });
      this.rightEl.querySelector('#co-squad-add-free')?.addEventListener('click', () => {
        if (unassignedFieldHeroes.length > 0) {
          this.cb.onAssignSquad?.(squadId, unassignedFieldHeroes.map((h) => h.uid), 'add', true);
        }
      });
      if (heroes.length > 0) {
        this.bindWaypointButtons(this.rightEl);
      }
      return;
    }

    // Temporary multi-selection (squadId === null)
    this.rightEl.innerHTML = `
      <div class="inspector-head">
        <div>
          <strong style="font-size:15px;color:${squadColor};">Выбрано героев: ${heroes.length}</strong>
          <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">
            Временное выделение • 🪽 ${flyCount} лет. • 🥾 ${groundCount} пеш.
          </div>
        </div>
        <button id="co-close-insp" class="btn btn-sm" title="Снять выделение (Esc)">✕</button>
      </div>

      <div class="squad-save-box">
        <div class="hero-squad-head">
          <span class="squad-bar-label" style="color:var(--gold);">Сохранить как постоянный отряд</span>
          <span class="kbd">Ctrl+1–4</span>
        </div>
        <div class="hero-squad-sub">Сохранит состав и общий маршрут на следующие раунды:</div>
        <div class="squad-save-grid">
          ${SQUAD_IDS.map((id) => {
            const members = fieldHeroes.filter((h) => h.squadId === id);
            const cnt = members.length;
            const c = SQUAD_COLORS[id];
            if (cnt === 0) {
              return `<button class="hero-squad-btn" style="--sq-color:${c}" data-save-squad="${id}" title="Создать Отряд ${id} из выделенных (Ctrl+${id})">
                <span class="squad-chip-num" style="background:${c}">${id}</span>
                <span class="hero-squad-btn-lbl">Создать</span>
                <small>Ctrl+${id}</small>
              </button>`;
            }
            const routeText = getHeroWps(members[0]).map((w) => formatShortWp(w, snapshot)).join('→');
            return `<div class="squad-save-slot" style="--sq-color:${c}">
              <button class="hero-squad-btn" style="flex:1;--sq-color:${c}" data-add-squad="${id}" title="Добавить выделенных в Отряд ${id} (Shift+${id}) — переймут маршрут ${routeText}">
                <span class="squad-chip-num" style="background:${c}">${id}</span>
                <span class="hero-squad-btn-lbl">+ Доб.</span>
                <small>×${cnt}</small>
              </button>
              <button class="squad-overwrite-btn" style="--sq-color:${c}" data-save-squad="${id}" title="Перезаписать Отряд ${id} только текущим выделением (Ctrl+${id})">↺</button>
            </div>`;
          }).join('')}
        </div>
      </div>

      <div class="squad-member-list">
        ${heroes
          .map((h) => {
            const d = HERO_MAP[h.defId];
            if (!d) return '';
            const isFly = d.movementType === 'flying' || ownsCarpet;
            const hwps = getHeroWps(h);
            const wpShort = hwps.map((w) => formatShortWp(w, snapshot)).join('→');
            const sqBadge = h.squadId
              ? `<span class="squad-add-from" style="background:${SQUAD_COLORS[h.squadId]}" title="В Отряде ${h.squadId}">Отр.${h.squadId}</span>`
              : '';
            return `<div class="squad-member-row">
              <button class="squad-member-main" data-pick-single="${h.uid}" title="Открыть карточку: ${d.name}">
                ${this.portraitHtml(d.id, d.faction, 'squad-member-portrait', 20)}
                <div class="squad-member-meta">
                  <span class="squad-member-name">${d.name} ${sqBadge}</span>
                  <span class="squad-member-sub">${mergeStars(h.star)} • ${isFly ? '🪽' : '🥾'} • ${wpShort}</span>
                </div>
              </button>
              <button class="squad-member-remove" data-temp-remove-uid="${h.uid}" title="Убрать ${d.name} из выделения">✕</button>
            </div>`;
          })
          .join('')}
      </div>

      ${this.renderWaypointButtonsHtml(snapshot, firstWps, { mixedByIndex, maxLen: maxWpsLen })}

      <div class="muted-note" style="text-align:center;">ПКМ по карте — маршрут всем ${heroes.length} сразу • Shift/Ctrl+ЛКМ — добавить/убрать героя • Ctrl+1–4 перезаписать / Shift+1–4 добавить</div>
    `;

    this.rightEl.querySelector('#co-close-insp')?.addEventListener('click', () => this.cb.onSelectHero(null));
    this.rightEl.querySelectorAll<HTMLButtonElement>('[data-save-squad]').forEach((btn) => {
      const id = Number(btn.dataset.saveSquad) as SquadId;
      btn.addEventListener('click', () => {
        this.popover.hide();
        this.cb.onAssignSquad?.(id, heroes.map((h) => h.uid), 'set', true);
      });
      btn.addEventListener('mouseenter', () => {
        if (!this.lastSnapshot) return;
        this.popover.show(btn, this.buildSquadPopoverHtml(this.lastSnapshot, id));
      });
      btn.addEventListener('mouseleave', () => this.popover.hide());
    });
    this.rightEl.querySelectorAll<HTMLButtonElement>('[data-add-squad]').forEach((btn) => {
      const id = Number(btn.dataset.addSquad) as SquadId;
      btn.addEventListener('click', () => {
        this.popover.hide();
        this.cb.onAssignSquad?.(id, heroes.map((h) => h.uid), 'add', true);
      });
      btn.addEventListener('mouseenter', () => {
        if (!this.lastSnapshot) return;
        this.popover.show(btn, this.buildSquadPopoverHtml(this.lastSnapshot, id));
      });
      btn.addEventListener('mouseleave', () => this.popover.hide());
    });
    this.rightEl.querySelectorAll<HTMLButtonElement>('[data-pick-single]').forEach((btn) => {
      this.bindHeroSelectButton(btn, btn.dataset.pickSingle!, true);
    });
    this.rightEl.querySelectorAll<HTMLButtonElement>('[data-temp-remove-uid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = btn.dataset.tempRemoveUid!;
        this.cb.onToggleSelectHero?.(uid);
      });
    });
    this.bindWaypointButtons(this.rightEl);
  }

  private bindHeroSelectButton(
    btn: HTMLButtonElement,
    uid: string,
    allowModifierToggle: boolean,
  ): void {
    let handledModifierDown = false;
    btn.addEventListener('mousedown', (e) => {
      if (
        allowModifierToggle &&
        (e.button === 0 || (e.button === 2 && e.ctrlKey)) &&
        (e.ctrlKey || e.metaKey || e.shiftKey)
      ) {
        e.preventDefault();
        handledModifierDown = true;
        this.cb.onToggleSelectHero?.(uid);
      }
    });
    btn.addEventListener('click', (e) => {
      if (handledModifierDown) {
        handledModifierDown = false;
        return;
      }
      if (allowModifierToggle && (e.ctrlKey || e.metaKey || e.shiftKey)) {
        this.cb.onToggleSelectHero?.(uid);
      } else {
        this.cb.onSelectHero(uid);
      }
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

    const fieldHeroes = snapshot.self.heroes
      .filter((h) => h.slotIndex !== null)
      .sort((a, b) => (a.slotIndex ?? 0) - (b.slotIndex ?? 0));
    const synSig = `${snapshot.self.doctrines.join(',')}|${snapshot.self.synergies.activeList.map((a) => `${a.id}:${a.activeTierCount ?? 0}`).join(',')}`;
    const objSig = (snapshot.mapObjectStates ?? []).map((o) => `${o.id}:${o.ownerPlayerId ?? ''}`).join(',');
    const heroWps: WaypointTarget[] = hero.waypoints?.length
      ? hero.waypoints.slice(0, BALANCE.maxWaypoints)
      : [{ kind: 'obelisk' }];

    const rosterSqSig = fieldHeroes.map((h) => `${h.uid}:${h.squadId ?? ''}:${h.purchasedThisRound ? 1 : 0}:${JSON.stringify(h.waypoints ?? [])}`).join(',');
    const newKey =
      `own|${hero.uid}|${hero.star}|${hero.slotIndex ?? 'b'}|${hero.squadId ?? ''}|${hero.purchasedThisRound ? 1 : 0}|${rosterSqSig}|${JSON.stringify(heroWps)}|${this.appendWaypointMode ? 1 : 0}|` +
      `${hero.tier2Branch ?? ''}|${hero.tier3Branch ?? ''}|${hero.artifactId ?? ''}|` +
      `${snapshot.self.gold}|${snapshot.self.itemInventory.join(',')}|${synSig}|${objSig}`;
    this.rightEl.style.display = 'flex';
    if (newKey === this.inspectorKey) return;
    this.inspectorKey = newKey;

    const ownsCarpet = (snapshot.mapObjectStates ?? []).some(
      (o) => o.kind === 'magic_carpet' && o.ownerPlayerId === snapshot.self.id,
    );
    const isEffectivelyFlying = def.movementType === 'flying' || ownsCarpet;
    const tierColor = TIER_COLORS[def.tier];
    const live = computeHeroLiveStats(def, hero.star, hero.tier2Branch, hero.tier3Branch, hero.artifactId, snapshot, true);
    const refund = Math.max(1, Math.floor(hero.investedGold * BALANCE.sellRefundRatio));
    const equippedArt = hero.artifactId ? ARTIFACT_MAP[hero.artifactId] : null;
    const hasEvoChoice = needsEvolutionChoice(hero);

    const curRosterIdx = fieldHeroes.findIndex((h) => h.uid === hero.uid);
    const prevHero = fieldHeroes.length > 1 ? fieldHeroes[(curRosterIdx - 1 + fieldHeroes.length) % fieldHeroes.length] : null;
    const nextHero = fieldHeroes.length > 1 ? fieldHeroes[(curRosterIdx + 1) % fieldHeroes.length] : null;

    const evoHtml = `
      ${this.renderEvolutionBlock(hero, 2, def.tier2A, def.tier2B, hero.tier2Branch)}
      ${this.renderEvolutionBlock(hero, 3, def.tier3A, def.tier3B, hero.tier3Branch)}
    `;

    this.rightEl.innerHTML = `
      ${
        fieldHeroes.length > 1
          ? `<div class="roster-strip">
              <button class="btn btn-sm roster-nav" data-select-uid="${prevHero?.uid ?? ''}" title="Предыдущий герой">◀</button>
              <div class="roster-pills">
                ${fieldHeroes
                  .map((fh) => {
                    const fd = HERO_MAP[fh.defId];
                    if (!fd) return '';
                    const isCur = fh.uid === hero.uid;
                    const firstWp = fh.waypoints?.[0];
                    const rDot =
                      firstWp?.kind === 'map_object' ? '#fbbf24' : firstWp?.kind === 'castle' ? '#f97316' : firstWp?.kind === 'guard' ? '#4ade80' : '#38bdf8';
                    const sqBadge = fh.squadId
                      ? `<span class="roster-squad-badge" style="background:${SQUAD_COLORS[fh.squadId]}">${fh.squadId}</span>`
                      : '';
                    const newBadge = fh.purchasedThisRound
                      ? `<span class="roster-new-dot" title="Новый юнит (1 ход)">NEW</span>`
                      : '';
                    return `<button class="roster-pill ${isCur ? 'active' : ''} ${needsEvolutionChoice(fh) ? 'evo' : ''}" data-select-uid="${fh.uid}" title="${fd.name}${fh.squadId ? ` (Отряд ${fh.squadId})` : ''}${fh.purchasedThisRound ? ' • Новый юнит!' : ''} (Ctrl/⌘+ЛКМ — добавить в отряд)">
                      ${this.portraitHtml(fd.id, fd.faction, 'roster-portrait', 18)}
                      ${sqBadge}
                      ${newBadge}
                      <span class="roster-route-dot" style="background:${rDot}"></span>
                    </button>`;
                  })
                  .join('')}
              </div>
              <button class="btn btn-sm roster-nav" data-select-uid="${nextHero?.uid ?? ''}" title="Следующий герой">▶</button>
            </div>`
          : ''
      }

      <div class="inspector-head">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
          <div class="inspector-portrait-wrap" style="border-color:${tierColor}">
            ${this.portraitHtml(def.id, def.faction, 'inspector-portrait', 32)}
          </div>
          <div style="min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong style="font-size:14px;line-height:1.15;">${def.name}</strong>
              ${mergeStars(hero.star)}
            </div>
            <div style="font-size:11px;color:${tierColor};font-weight:800;margin-top:1px;">
              Тир ${def.tier} • ${def.cost}g • <span class="move-inline ${isEffectivelyFlying ? 'is-fly' : 'is-ground'}">${isEffectivelyFlying ? (def.movementType === 'ground' ? '🪽 Полёт (Левитация)' : '🪽 Летающий') : '🥾 Пеший'}</span>
            </div>
            <div class="inspector-tags">
              <span class="tag-pill">${factionIcon(def.faction, 13)} ${FACTION_NAMES[def.faction]}</span>
              ${def.classes.map((cid) => `<span class="tag-pill">${classIcon(cid, 13)} ${CLASS_NAMES[cid]}</span>`).join('')}
            </div>
          </div>
        </div>
        <button id="co-close-insp" class="btn btn-sm" title="Закрыть (Esc)">✕</button>
      </div>

      <div class="inspector-stats inspector-stats-5">
        ${statCell('❤', '', live.hp, live.hp > live.baseHp, 'Итоговое здоровье с бонусами')}
        ${statCell('⚔', ` <small>(${live.dps})</small>`, live.dmg, live.dmg > live.baseDmg, 'Итоговый урон (DPS в скобках)')}
        ${statCell('🛡', '', live.armor, live.armor > live.baseArmor, 'Броня')}
        ${statCell('📏', '', live.range, live.range > live.baseRange, 'Дальность атаки')}
        ${statCell('💨', '', live.speed, live.speed > live.baseSpeed, 'Скорость бега')}
      </div>
      ${
        live.traits.length > 0
          ? `<div class="trait-chips">${live.traits.map((t) => `<span class="trait-chip">${t}</span>`).join('')}</div>`
          : ''
      }

      ${hasEvoChoice ? evoHtml : ''}

      ${
        hero.slotIndex !== null && hero.purchasedThisRound
          ? `<div class="hero-new-banner">🔥 Новый юнит (1 ход) — его яркий маршрут и подставка подсвечены на карте</div>`
          : ''
      }

      ${
        hero.slotIndex !== null
          ? (() => {
              const curSq = hero.squadId ?? null;
              const sqColor = curSq ? SQUAD_COLORS[curSq] : '';
              const sqMembers = curSq ? fieldHeroes.filter((fh) => fh.squadId === curSq) : [];
              const sqWpShort = heroWps.map((w) => formatShortWp(w, snapshot)).join('→');
              if (curSq) {
                return `<div class="hero-squad-box in-squad" style="--sq-color:${sqColor}">
                  <div class="hero-squad-head">
                    <span class="syn-title-wrap">
                      <span class="squad-chip-num" style="background:${sqColor}">${curSq}</span>
                      <strong style="color:${sqColor};font-size:12px;">В Отряде ${curSq}</strong>
                      <span class="muted-note">(${sqMembers.length} • ${sqWpShort})</span>
                    </span>
                    <div class="hero-squad-actions">
                      <button class="btn btn-sm" data-open-squad="${curSq}" title="Открыть состав и общий маршрут Отряда ${curSq}">Весь отряд [${curSq}]</button>
                      <button class="squad-assign-btn detach" data-hero-squad-clear="1" title="Убрать ${def.name} из Отряда ${curSq}">✕</button>
                    </div>
                  </div>
                  <div class="hero-squad-switch-row">
                    <span class="squad-bar-label">Перевести:</span>
                    <div class="hero-squad-grid" style="flex:1;">
                      ${SQUAD_IDS.filter((id) => id !== curSq)
                        .map((id) => {
                          const members = fieldHeroes.filter((fh) => fh.squadId === id);
                          const cnt = members.length;
                          const wpIcon =
                            cnt > 0
                              ? formatShortWp(members[0].waypoints?.[0] ?? { kind: 'obelisk' }, snapshot)
                              : '';
                          return `<button class="hero-squad-btn" style="--sq-color:${SQUAD_COLORS[id]}" data-hero-squad="${id}" title="Перевести в Отряд ${id}${cnt > 0 ? ' (переймёт маршрут отряда)' : ''}">
                            <span class="squad-chip-num" style="background:${SQUAD_COLORS[id]}">${id}</span>
                            <span class="hero-squad-btn-lbl">${cnt > 0 ? `×${cnt}` : 'Создать'}</span>
                            ${wpIcon ? `<small>${wpIcon}</small>` : ''}
                          </button>`;
                        })
                        .join('')}
                    </div>
                  </div>
                </div>`;
              }
              return `<div class="hero-squad-box">
                <div class="hero-squad-head">
                  <span class="syn-title-wrap">
                    <span class="squad-bar-label">Отряд</span>
                    <span class="hero-hover-nosquad" style="margin-left:0;">Без отряда</span>
                  </span>
                  <span class="kbd">Ctrl+1–4</span>
                </div>
                <div class="hero-squad-sub">Общий маршрут сохраняется между раундами. Выберите слот:</div>
                <div class="hero-squad-grid">
                  ${SQUAD_IDS.map((id) => {
                    const members = fieldHeroes.filter((fh) => fh.squadId === id);
                    const cnt = members.length;
                    const wpIcon =
                      cnt > 0
                        ? formatShortWp(members[0].waypoints?.[0] ?? { kind: 'obelisk' }, snapshot)
                        : '';
                    return `<button class="hero-squad-btn" style="--sq-color:${SQUAD_COLORS[id]}" data-hero-squad="${id}" title="${cnt > 0 ? `Добавить в Отряд ${id} (переймёт маршрут отряда)` : `Создать Отряд ${id} с этим героем`}">
                      <span class="squad-chip-num" style="background:${SQUAD_COLORS[id]}">${id}</span>
                      <span class="hero-squad-btn-lbl">${cnt > 0 ? '+ В отряд' : 'Создать'}</span>
                      ${cnt > 0 ? `<small>×${cnt} ${wpIcon}</small>` : ''}
                    </button>`;
                  }).join('')}
                </div>
                <div class="hero-squad-tip">Выбрать несколько героев: Shift/Ctrl+ЛКМ или рамка</div>
              </div>`;
            })()
          : `<div class="hero-bench-squad-note">📦 <strong>Герой в резерве</strong> — выставите на гексы 5×3 (клик по гексу или перетаскивание), чтобы задать маршрут и добавить в отряд.</div>`
      }

      ${
        hero.slotIndex !== null && hero.squadId
          ? `<div class="hero-squad-detach-note">⚠ Приказ ниже изменит маршрут только для <strong>${def.name}</strong> и открепит его от Отряда ${hero.squadId}. Для общего пути нажмите <strong>«Весь отряд [${hero.squadId}]»</strong>.</div>`
          : ''
      }

      ${this.renderWaypointButtonsHtml(snapshot, heroWps)}

      <div class="hero-item-box ${!equippedArt && snapshot.self.itemInventory.length > 0 ? 'has-available' : ''}">
        <div class="side-title" style="margin-bottom:2px;">Предмет героя${!equippedArt && snapshot.self.itemInventory.length > 0 ? ` • 🎒 Доступно: ${snapshot.self.itemInventory.length}` : ''}</div>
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
            ? `<div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:4px;">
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

      ${
        !hasEvoChoice
          ? `<details class="evo-accordion">
              <summary>${mergeStars(hero.star)} Эволюции (2★ / 3★) — ${hero.tier2Branch || hero.tier3Branch ? 'выбраны' : 'посмотреть ветки'}</summary>
              <div class="evo-accordion-body">${evoHtml}</div>
            </details>`
          : ''
      }

      <div style="display:flex;gap:6px;">
        ${
          hero.slotIndex !== null
            ? `<button id="co-to-bench" class="btn btn-sm btn-kbd-row" style="flex:1;"><span>В резерв</span><span class="kbd">B</span></button>`
            : `<span style="font-size:11px;color:var(--gold);flex:1;align-self:center;">Кликни / перетащи на 5×3</span>`
        }
        <button id="co-sell" class="btn btn-sm btn-danger btn-kbd-row" style="flex:1;"><span>+${refund}g</span><span class="kbd">X</span></button>
      </div>
    `;

    this.rightEl.querySelector('#co-close-insp')?.addEventListener('click', () => this.cb.onSelectHero(null));
    this.rightEl.querySelectorAll<HTMLButtonElement>('[data-select-uid]').forEach((btn) => {
      const uid = btn.dataset.selectUid;
      if (!uid) return;
      this.bindHeroSelectButton(btn, uid, !btn.classList.contains('roster-nav'));
    });
    this.bindWaypointButtons(this.rightEl);
    this.rightEl.querySelectorAll<HTMLButtonElement>('[data-open-squad]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.openSquad) as SquadId;
        this.cb.onSelectSquad?.(id);
      });
    });
    this.rightEl.querySelectorAll<HTMLButtonElement>('[data-hero-squad]').forEach((btn) => {
      const id = Number(btn.dataset.heroSquad) as SquadId;
      btn.addEventListener('click', () => {
        this.popover.hide();
        if (hero.squadId === id) {
          this.cb.onSelectSquad?.(id);
        } else {
          this.cb.onAssignSquad?.(id, [hero.uid], 'add', false);
        }
      });
      btn.addEventListener('mouseenter', () => {
        if (!this.lastSnapshot) return;
        this.popover.show(btn, this.buildSquadPopoverHtml(this.lastSnapshot, id));
      });
      btn.addEventListener('mouseleave', () => this.popover.hide());
    });
    this.rightEl.querySelector<HTMLButtonElement>('[data-hero-squad-clear]')?.addEventListener('click', () => {
      if (hero.squadId) {
        this.cb.onAssignSquad?.(hero.squadId, [hero.uid], 'remove', false);
      }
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
      .map((h) => `${h.uid}:${h.defId}:${h.star}:${h.benchIndex ?? ''}:${h.slotIndex ?? ''}:${h.squadId ?? ''}:${JSON.stringify(h.waypoints ?? [])}:${h.artifactId ? 1 : 0}:${needsEvolutionChoice(h) ? 1 : 0}`)
      .join(',');
    const selFieldSig = [...this.selectedHeroUids].filter((uid) => p.heroes.some((h) => h.uid === uid && h.slotIndex !== null)).sort().join(',');

    const showFullWarning = performance.now() < this.fieldFullWarningUntil;
    const newKey =
      `${snapshot.round}|${p.gold}|${p.freeRerollsLeft}|${p.freeRepositionsLeft}|${p.townHallLevel}|${p.fortificationsLevel}|${p.guildLevel}|` +
      `${p.doctrines.join(',')}|${p.shop.join(',')}|${ownedSig}|${selectedHeroUid ?? ''}|${this.activeSquadId ?? ''}|${selFieldSig}|${showFullWarning ? 1 : 0}|` +
      `${Object.values(p.synergies.factionCounts).join(',')}|${Object.values(p.synergies.classCounts).join(',')}`;
    if (newKey === this.bottomKey) return;
    this.bottomKey = newKey;
    this.popover.hide();

    const thCost = BALANCE.townHall.upgradeCosts[p.townHallLevel + 1];
    const citadel = CITADEL_MAP[p.citadelFaction ?? p.cosmeticFaction ?? 'light'];
    const baseFortCost = BALANCE.fortifications.upgradeCosts[p.fortificationsLevel + 1];
    const fortCost =
      baseFortCost !== undefined
        ? Math.max(1, baseFortCost - (citadel?.fortificationsDiscount ?? 0))
        : undefined;
    const baseGuildCost = BALANCE.guild.upgradeCosts[p.guildLevel + 1];
    const guildCost =
      baseGuildCost !== undefined
        ? Math.max(1, baseGuildCost - (citadel?.guildDiscount ?? 0))
        : undefined;
    const maxUnits = getEffectiveMaxUnits(p.townHallLevel, p.doctrines);
    const hardCap = BALANCE.townHall.maxUnits[p.townHallLevel] ?? 3;
    const fieldCount = p.heroes.filter((h) => h.slotIndex !== null).length;
    const benchCount = p.heroes.filter((h) => h.benchIndex !== null).length;
    const isFieldFull = fieldCount >= hardCap;
    const canUpgradeTh = thCost !== undefined && p.gold >= thCost;
    const selHero = selectedHeroUid ? p.heroes.find((h) => h.uid === selectedHeroUid) ?? null : null;
    const selDef = selHero ? HERO_MAP[selHero.defId] ?? null : null;

    const ownedByDef = new Map<
      string,
      { s1: number; s2: number; s3: number; onField: boolean; onBench: boolean; maxStar: StarLevel }
    >();
    const fieldDefSet = new Set<string>();
    for (const h of p.heroes) {
      const rec = ownedByDef.get(h.defId) ?? {
        s1: 0,
        s2: 0,
        s3: 0,
        onField: false,
        onBench: false,
        maxStar: 1 as StarLevel,
      };
      if (h.star === 1) rec.s1++;
      else if (h.star === 2) rec.s2++;
      else if (h.star === 3) rec.s3++;
      if (h.slotIndex !== null) {
        rec.onField = true;
        fieldDefSet.add(h.defId);
      }
      if (h.benchIndex !== null) rec.onBench = true;
      if (h.star > rec.maxStar) rec.maxStar = h.star;
      ownedByDef.set(h.defId, rec);
    }

    const rerollLabel =
      p.freeRerollsLeft > 0 ? `Обновить (БЕСПЛ. ×${p.freeRerollsLeft})` : `Обновить (${BALANCE.rerollCost}g)`;
    const rerollDisabled = p.freeRerollsLeft <= 0 && p.gold < BALANCE.rerollCost;

    const selectedFieldUids = [...this.selectedHeroUids].filter((uid) =>
      p.heroes.some((h) => h.uid === uid && h.slotIndex !== null),
    );

    const anySquadOccupied = p.heroes.some((h) => h.slotIndex !== null && h.squadId !== null);
    let fieldCapBarHtml: string;
    if (showFullWarning) {
      fieldCapBarHtml = `<div class="panel field-cap-bar is-full-alert">
          <span>🔒 <strong>Больше героев поставить нельзя (${fieldCount}/${hardCap})!</strong></span>
          <span class="cap-sub">${benchCount > 0 ? 'Перетащите на героя для замены или улучшите Ратушу' : 'Улучшите Ратушу для нового слота'}</span>
          ${
            thCost !== undefined
              ? `<button id="co-cap-up-th" class="btn btn-sm ${canUpgradeTh ? 'btn-gold' : ''}" ${canUpgradeTh ? '' : 'disabled'}>⬆ Ратуша [F] (${thCost}g → +1)</button>`
              : `<span class="cap-max">МАКС</span>`
          }
        </div>`;
    } else if (this.activeSquadId !== null) {
      const sqId = this.activeSquadId;
      const sqColor = SQUAD_COLORS[sqId];
      const sqMembers = p.heroes.filter((h) => h.slotIndex !== null && h.squadId === sqId);
      fieldCapBarHtml = `<div class="panel field-cap-bar has-selected" style="border-color:${sqColor}">
          <span class="syn-title-wrap"><span class="squad-chip-num" style="background:${sqColor}">${sqId}</span><strong>Отряд ${sqId} (${sqMembers.length})</strong></span>
          <span class="cap-sub">• ${sqMembers.length > 0 ? 'ПКМ по карте — общий маршрут • Shift/Ctrl+ЛКМ по герою — добавить/убрать' : 'Добавьте героев кнопкой «+» справа или Shift/Ctrl+ЛКМ по карте'}</span>
          <span class="cap-pill">⚔ ${fieldCount}/${hardCap}</span>
        </div>`;
    } else if (selectedFieldUids.length >= 2) {
      fieldCapBarHtml = `<div class="panel field-cap-bar has-selected">
          <span>✦ Выбрано: <strong>${selectedFieldUids.length} ${pluralHero(selectedFieldUids.length)}</strong></span>
          <span class="cap-sub">• Кликните по отряду выше или нажмите Ctrl+1–4, чтобы сохранить • ПКМ — общий маршрут</span>
          <span class="cap-pill">⚔ ${fieldCount}/${hardCap}</span>
        </div>`;
    } else if (selHero && selDef) {
      if (selHero.slotIndex === null) {
        const selHint = isFieldFull
          ? 'Кликните на героя поля для замены'
          : 'Кликните на свободный гекс 5×3 (в отряд — после выставления)';
        fieldCapBarHtml = `<div class="panel field-cap-bar has-selected">
            <span>✦ <strong>${selDef.name}</strong> ${mergeStars(selHero.star)} <span class="cap-sub">(Резерв)</span></span>
            <span class="cap-sub">• ${selHint}</span>
            <span class="cap-pill">⚔ ${fieldCount}/${hardCap}</span>
          </div>`;
      } else if (selHero.squadId) {
        const sqColor = SQUAD_COLORS[selHero.squadId];
        fieldCapBarHtml = `<div class="panel field-cap-bar has-selected" style="border-color:${sqColor}">
            <span class="syn-title-wrap">✦ <strong>${selDef.name}</strong> ${mergeStars(selHero.star)} <span class="hero-hover-squad" style="background:${sqColor};margin-left:2px;">Отряд ${selHero.squadId}</span></span>
            <span class="cap-sub">• Клавиша ${selHero.squadId} — весь отряд • ПКМ — личный путь (открепит)</span>
            <span class="cap-pill">⚔ ${fieldCount}/${hardCap}</span>
          </div>`;
      } else {
        fieldCapBarHtml = `<div class="panel field-cap-bar has-selected">
            <span>✦ <strong>${selDef.name}</strong> ${mergeStars(selHero.star)} <span class="cap-sub">(без отряда)</span></span>
            <span class="cap-sub">• В отряд: кликните 1–4 выше или Ctrl+1–4 • Ещё: Shift/Ctrl+ЛКМ</span>
            <span class="cap-pill">⚔ ${fieldCount}/${hardCap}</span>
          </div>`;
      }
    } else if (isFieldFull) {
      fieldCapBarHtml = `<div class="panel field-cap-bar at-cap">
          <span>⚔ На поле: <strong>${fieldCount} / ${hardCap}</strong></span>
          <span class="cap-sub">• Улучшите Ратушу [F] для нового слота</span>
        </div>`;
    } else {
      fieldCapBarHtml = `<div class="panel field-cap-bar has-room">
          <span>⚔ На поле: <strong>${fieldCount} / ${hardCap}</strong></span>
          <span class="cap-sub">• Можно поставить ещё ${hardCap - fieldCount}${maxUnits < hardCap ? ` (Элита ≤${maxUnits})` : ''}</span>
        </div>`;
    }

    let squadBarCueHtml = '';
    if (this.activeSquadId !== null) {
      squadBarCueHtml = `<span class="squad-bar-cue" style="color:${SQUAD_COLORS[this.activeSquadId]}">Открыт Отряд ${this.activeSquadId}</span>`;
    } else if (selectedFieldUids.length > 0) {
      squadBarCueHtml = `<span class="squad-bar-cue is-action">Ctrl+1–4 или клик →</span>`;
    } else if (selHero && selHero.slotIndex === null) {
      squadBarCueHtml = `<span class="squad-bar-cue">Резерв: сначала на поле</span>`;
    } else if (fieldCount > 0 && !anySquadOccupied) {
      squadBarCueHtml = `<span class="squad-bar-cue">1–4 или клик — собрать</span>`;
    }

    this.bottomEl.innerHTML = `
      <div class="panel dock-panel castle-upgrades">
        <div class="side-title">Замок • Поле: ${fieldCount}/${hardCap}</div>
        <button id="co-up-th" data-castle-pop="th" class="btn upgrade-btn ${showFullWarning && canUpgradeTh ? 'th-upgrade-pulse' : ''}" ${thCost === undefined || p.gold < thCost ? 'disabled' : ''}>
          <span class="btn-kbd-left"><span class="kbd">F</span><span>Ратуша Lv${p.townHallLevel}${isFieldFull && thCost !== undefined ? ' (+1)' : ''}</span></span>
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
        <div class="dock-meta-line">Перестановка и приказы: <strong style="color:#4ade80">Бесплатно</strong></div>
      </div>

      <div class="dock-center">
        <div class="panel squad-bar">
          <span class="squad-bar-label">Отряды</span>
          ${squadBarCueHtml}
          ${SQUAD_IDS.map((id) => {
            const members = p.heroes
              .filter((h) => h.slotIndex !== null && h.squadId === id)
              .sort((a, b) => (a.slotIndex ?? 0) - (b.slotIndex ?? 0));
            const isActive = this.activeSquadId === id;
            const color = SQUAD_COLORS[id];
            const addableSelected = selectedFieldUids.filter(
              (uid) => !members.some((m) => m.uid === uid),
            );
            if (members.length > 0) {
              const firstWps = members[0].waypoints?.length ? members[0].waypoints : [{ kind: 'obelisk' as const }];
              const wpShort = firstWps.map((w) => formatShortWp(w, snapshot)).join('→');
              const shownMembers = members.slice(0, 4);
              const extraCount = members.length - shownMembers.length;
              const portraitsHtml = `<span class="squad-chip-portraits">${shownMembers
                .map((m) => {
                  const md = HERO_MAP[m.defId];
                  return md ? this.portraitHtml(md.id, md.faction, 'squad-chip-avatar', 12) : '';
                })
                .join('')}${extraCount > 0 ? `<span class="squad-chip-more">+${extraCount}</span>` : ''}</span>`;
              const quickAddHtml =
                addableSelected.length > 0 && !isActive
                  ? `<span class="squad-chip-add" role="button" tabindex="0" data-squad-quick-add="${id}" title="Добавить выбранных (${addableSelected.length}) в Отряд ${id} (переймут маршрут отряда)">+${addableSelected.length}</span>`
                  : '';
              return `<button class="squad-chip occupied ${isActive ? 'active' : ''}" style="--sq-color:${color}" data-squad-chip="${id}">
                <span class="squad-chip-num" style="background:${color}">${id}</span>
                ${portraitsHtml}
                <span class="squad-chip-wp">${wpShort}</span>
                <span class="squad-chip-cnt">×${members.length}</span>
                ${quickAddHtml}
              </button>`;
            }
            const hasSel = selectedFieldUids.length > 0;
            const emptyTitle = hasSel
              ? `Сохранить выбранных (${selectedFieldUids.length}) в Отряд ${id} (Ctrl+${id})`
              : `Открыть Отряд ${id} (клавиша ${id}), чтобы собрать состав`;
            return `<button class="squad-chip empty ${isActive ? 'active' : ''} ${hasSel ? 'can-save' : ''}" style="--sq-color:${color}" data-squad-chip="${id}" title="${emptyTitle}">
              <span class="squad-chip-num" style="background:${isActive ? color : `${color}88`}">${id}</span>
              <span class="squad-chip-plus">+</span>
              <span class="squad-chip-empty-txt">${hasSel ? `В Отряд ${id}` : 'Пуст'}</span>
            </button>`;
          }).join('')}
        </div>
        ${fieldCapBarHtml}
        <div class="panel bench-strip-panel">
          <div class="bench-strip-title">Резерв (${BALANCE.benchSlots})</div>
          <div class="bench-drop-hint">⬇ Перетащите сюда, чтобы убрать в резерв</div>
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
                    style="border-color:${h.uid === selectedHeroUid ? '#fde047' : tierColor}"
                    data-bench-uid="${h.uid}">
                    ${h.uid === selectedHeroUid ? `<span class="bench-sel-badge">ВЫБРАН</span>` : ''}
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
                const rec = ownedByDef.get(def.id) ?? {
                  s1: 0,
                  s2: 0,
                  s3: 0,
                  onField: false,
                  onBench: false,
                  maxStar: 1 as StarLevel,
                };
                const willMerge3 = rec.s1 >= 2 && rec.s2 >= 2;
                const willMerge2 = rec.s1 >= 2 && !willMerge3;
                const canCollect = (rec.s1 === 1 || rec.s2 >= 1) && !willMerge2 && !willMerge3;
                const alreadyMaxed = rec.s3 >= 1 && rec.s1 === 0 && rec.s2 === 0;
                const isNearS3 = canCollect && rec.s2 >= 2;
                const isOwned = rec.s1 + rec.s2 + rec.s3 > 0;

                let mergeBadge = '';
                if (willMerge3) {
                  mergeBadge = `<span class="merge-badge merge-3">★ → ★★★!</span>`;
                } else if (willMerge2) {
                  mergeBadge = `<span class="merge-badge merge-2">⬆ 2/3 → ★★!</span>`;
                } else if (canCollect) {
                  if (rec.s2 >= 2 && rec.s1 === 1) {
                    mergeBadge = `<span class="merge-badge merge-near-s3">★★×2 + 1/3</span>`;
                  } else if (rec.s2 >= 2 && rec.s1 === 0) {
                    mergeBadge = `<span class="merge-badge merge-near-s3">★★×2 → ★★★</span>`;
                  } else if (rec.s2 === 1 && rec.s1 === 1) {
                    mergeBadge = `<span class="merge-badge merge-collect">★★ + 1/3</span>`;
                  } else if (rec.s2 === 1 && rec.s1 === 0) {
                    mergeBadge = `<span class="merge-badge merge-collect">Есть ★★</span>`;
                  } else {
                    mergeBadge = `<span class="merge-badge merge-collect">1/3 → ★★</span>`;
                  }
                } else if (alreadyMaxed) {
                  mergeBadge = `<span class="merge-badge merge-maxed">✓ Есть ★★★</span>`;
                }

                const locBadge = isOwned
                  ? rec.onField
                    ? `<span class="shop-loc-badge is-field">⚔ На поле</span>`
                    : rec.onBench
                      ? `<span class="shop-loc-badge is-bench">📦 Резерв</span>`
                      : ''
                  : '';

                const alreadyOnField = fieldDefSet.has(def.id);
                const matchesFaction = p.synergies.factionCounts[def.faction] > 0;
                const matchesClass = def.classes.some((cid) => p.synergies.classCounts[cid] > 0);
                const synMatch = matchesFaction || matchesClass;

                let willActivateSyn = false;
                if (!alreadyOnField) {
                  const fSyn = SYNERGY_MAP[def.faction];
                  const fc = p.synergies.factionCounts[def.faction];
                  const fJump =
                    fc === 0 && citadel?.emblemKind === 'faction' && citadel.emblemTarget === def.faction
                      ? 2
                      : 1;
                  if (fSyn?.tiers.some((t) => fc < t.count && fc + fJump >= t.count)) willActivateSyn = true;
                  for (const cid of def.classes) {
                    const cSyn = SYNERGY_MAP[cid];
                    const cc = p.synergies.classCounts[cid];
                    const cJump =
                      cc === 0 && citadel?.emblemKind === 'class' && citadel.emblemTarget === cid
                        ? 2
                        : 1;
                    if (cSyn?.tiers.some((t) => cc < t.count && cc + cJump >= t.count)) willActivateSyn = true;
                  }
                }
                const synBadge =
                  willActivateSyn && !willMerge2 && !willMerge3
                    ? `<span class="syn-shop-badge">⚡ +Комбо!</span>`
                    : '';

                const ownershipClasses = [
                  willMerge3 ? 'shop-owned-merge3 can-merge' : '',
                  willMerge2 ? 'shop-owned-merge2 can-merge' : '',
                  canCollect ? 'shop-owned-collect' : '',
                  isNearS3 ? 'shop-near-s3' : '',
                  canCollect && rec.onField ? 'shop-on-field' : '',
                  alreadyMaxed ? 'shop-owned-maxed' : '',
                ]
                  .filter(Boolean)
                  .join(' ');
                const cardBorder = willMerge3
                  ? '#fde047'
                  : willMerge2
                    ? '#fbbf24'
                    : isNearS3
                      ? '#f59e0b'
                      : canCollect
                        ? '#34d399'
                        : alreadyMaxed
                          ? '#94a3b8'
                          : willActivateSyn
                            ? '#38bdf8'
                            : tierColor;

                return `
                  <button class="shop-card ${synMatch ? 'syn-match' : ''} ${willActivateSyn ? 'syn-activate' : ''} ${ownershipClasses}"
                    style="--tier-color:${tierColor};border-color:${cardBorder}"
                    data-buy="${idx}" data-shop-def="${def.id}" ${canAfford ? '' : 'disabled'}>
                    <div class="shop-portrait-box" style="background:radial-gradient(circle at 50% 60%, ${tierColor}33, rgba(10,15,24,0.8))">
                      ${this.portraitHtml(def.id, def.faction, 'hero-portrait', 34)}
                      <span class="shop-price ${canAfford ? '' : 'unaffordable'}">${def.cost}g</span>
                      <span class="shop-move-badge ${def.movementType === 'flying' ? 'is-fly' : 'is-ground'}" title="${def.movementType === 'flying' ? 'Летающий: игнорирует реку, скалы и деревья' : 'Пеший: ходит по мостам'}">${def.movementType === 'flying' ? '🪽' : '🥾'}</span>
                      ${mergeBadge || synBadge ? `<div class="shop-top-left-badges">${mergeBadge}${synBadge}</div>` : ''}
                      ${locBadge}
                    </div>
                    <div class="shop-minimal-foot">
                      <span class="shop-name" style="color:${tierColor}">${def.name}</span>
                      <span class="shop-icon-row">
                        <span class="shop-syn-ico ${matchesFaction ? 'syn-icon-lit' : ''}">${factionIcon(def.faction, 16)}</span>
                        ${def.classes.map((cid) => `<span class="shop-syn-ico ${p.synergies.classCounts[cid] > 0 ? 'syn-icon-lit' : ''}">${classIcon(cid, 15)}</span>`).join('')}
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
    this.bottomEl.querySelector('#co-cap-up-th')?.addEventListener('click', () => this.cb.onCommand({ type: 'upgrade_town_hall' }));
    this.bottomEl.querySelector('#co-up-fort')?.addEventListener('click', () => this.cb.onCommand({ type: 'upgrade_fortifications' }));
    this.bottomEl.querySelector('#co-up-guild')?.addEventListener('click', () => this.cb.onCommand({ type: 'upgrade_guild' }));
    this.bottomEl.querySelector('#co-reroll')?.addEventListener('click', () => this.cb.onCommand({ type: 'reroll_shop' }));

    this.bottomEl.querySelectorAll<HTMLElement>('[data-squad-quick-add]').forEach((plusBtn) => {
      const id = Number(plusBtn.dataset.squadQuickAdd) as SquadId;
      plusBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.popover.hide();
        const members = p.heroes.filter((h) => h.slotIndex !== null && h.squadId === id);
        const addable = selectedFieldUids.filter((uid) => !members.some((m) => m.uid === uid));
        if (addable.length > 0) {
          this.cb.onAssignSquad?.(id, addable, 'add', true);
        }
      });
    });

    this.bottomEl.querySelectorAll<HTMLButtonElement>('[data-squad-chip]').forEach((btn) => {
      const id = Number(btn.dataset.squadChip) as SquadId;
      let handledCtrlDown = false;
      btn.addEventListener('mousedown', (e) => {
        if ((e.button === 0 || (e.button === 2 && e.ctrlKey)) && e.ctrlKey && !e.shiftKey) {
          e.preventDefault();
          handledCtrlDown = true;
          this.popover.hide();
          if (selectedFieldUids.length > 0) {
            this.cb.onAssignSquad?.(id, selectedFieldUids, 'set', true);
          } else {
            this.cb.onSelectSquad?.(id);
          }
        }
      });
      btn.addEventListener('click', (e) => {
        if (handledCtrlDown) {
          handledCtrlDown = false;
          return;
        }
        this.popover.hide();
        const members = p.heroes.filter((h) => h.slotIndex !== null && h.squadId === id);
        if (e.shiftKey && selectedFieldUids.length > 0) {
          this.cb.onAssignSquad?.(id, selectedFieldUids, 'add', true);
        } else if (members.length === 0 && selectedFieldUids.length > 0 && this.activeSquadId !== id) {
          this.cb.onAssignSquad?.(id, selectedFieldUids, 'set', true);
        } else {
          this.cb.onSelectSquad?.(id);
        }
      });
      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (e.ctrlKey) return;
        this.popover.hide();
        const members = p.heroes.filter((h) => h.slotIndex !== null && h.squadId === id);
        if (members.length > 0) {
          this.cb.onClearSquad?.(id);
        }
      });
      btn.addEventListener('mouseenter', () => {
        if (!this.lastSnapshot) return;
        this.popover.show(btn, this.buildSquadPopoverHtml(this.lastSnapshot, id));
      });
      btn.addEventListener('mouseleave', () => this.popover.hide());
    });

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
          const fJump =
            fc === 0 && citadel?.emblemKind === 'faction' && citadel.emblemTarget === def.faction
              ? 2
              : 1;
          const fNextVal = fc + fJump;
          const fNext = fSyn?.tiers.find((t) => t.count > fc)?.count ?? fNextVal;
          const fHits = fSyn?.tiers.some((t) => fc < t.count && fNextVal >= t.count);
          synDeltas.push(
            `<span class="${fHits ? 'pop-hit' : ''}">${FACTION_NAMES[def.faction]}: ${fc}/${fNext} → ${fNextVal}/${fNext}${fJump === 2 ? ' (🏰+1)' : ''}${fHits ? ' ✓' : ''}</span>`,
          );
          for (const cid of def.classes) {
            const cSyn = SYNERGY_MAP[cid];
            const cc = p.synergies.classCounts[cid];
            const cJump =
              cc === 0 && citadel?.emblemKind === 'class' && citadel.emblemTarget === cid
                ? 2
                : 1;
            const cNextVal = cc + cJump;
            const cNext = cSyn?.tiers.find((t) => t.count > cc)?.count ?? cNextVal;
            const cHits = cSyn?.tiers.some((t) => cc < t.count && cNextVal >= t.count);
            synDeltas.push(
              `<span class="${cHits ? 'pop-hit' : ''}">${CLASS_NAMES[cid]}: ${cc}/${cNext} → ${cNextVal}/${cNext}${cJump === 2 ? ' (🏰+1)' : ''}${cHits ? ' ✓' : ''}</span>`,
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
                <div class="pop-sub">${factionIcon(def.faction, 14)} ${FACTION_NAMES[def.faction]} • ${def.classes.map((c) => `${classIcon(c, 13)} ${CLASS_NAMES[c]}`).join(' / ')} • ${def.movementType === 'flying' ? '🪽 Летающий' : '🥾 Пеший'}</div>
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
          body = 'Увеличивает лимит героев на поле (4 → 9), доход золота каждый раунд (+0..+5g) и шанс выпадения редких героев (2g–5g) в магазине.';
          extra = 'Горячая клавиша: <span class="kbd">F</span>';
        } else if (kind === 'fort') {
          const fc = BALANCE.fortifications;
          const fortDisc = citadel?.fortificationsDiscount ?? 0;
          const c2 = Math.max(1, fc.upgradeCosts[2] - fortDisc);
          const c3 = Math.max(1, fc.upgradeCosts[3] - fortDisc);
          const rScale = Math.min(
            fc.towerRoundScaleMax,
            1 + Math.max(0, snapshot.round - (fc.towerRoundScaleStart - 1)) * fc.towerRoundScalePerRound,
          );
          const scaleStr = rScale.toFixed(2).replace(/\.?0+$/, '');
          const maxScaleStr = fc.towerRoundScaleMax.toFixed(2).replace(/\.?0+$/, '');
          const scaleNote =
            snapshot.round >= fc.towerRoundScaleStart
              ? ` Сейчас (р.${snapshot.round}): ×${scaleStr} HP и урона (макс. ×${maxScaleStr}).`
              : ` С р.${fc.towerRoundScaleStart}: +${Math.round(fc.towerRoundScalePerRound * 100)}% HP и урона за раунд (макс. ×${maxScaleStr}).`;
          title = `Укрепления (Lv${p.fortificationsLevel})`;
          body =
            `Защитные башни перед вашим Замком (R=${fc.towerRange} = 4 гекса, взаимное прикрытие союзных башен и замка, кд ${fc.towerAtkCooldown}с; приоритет: герои → призывы, ×2.5 урона по призывам).` +
            scaleNote +
            `<br>• <strong>Lv1:</strong> ${fc.towerCount[1]} баш. (${fc.towerHp[1]} HP, ${fc.towerArmor[1]} бр., ${fc.towerDamage[1]} ур.)` +
            `<br>• <strong>Lv2 (${c2}g):</strong> ${fc.towerCount[2]} баш. (${fc.towerHp[2]} HP, ${fc.towerArmor[2]} бр., ${fc.towerDamage[2]} ур., замедление -${Math.round(fc.towerSlowFactor[2] * 100)}%)` +
            `<br>• <strong>Lv3 (${c3}g):</strong> ${fc.towerCount[3]} крист. баш. (${fc.towerHp[3]} HP, ${fc.towerArmor[3]} бр., ${fc.towerDamage[3]} ур., замедление -${Math.round(fc.towerSlowFactor[3] * 100)}% + сплеш R=${fc.towerSplashRadius[3]} на ${Math.round(fc.towerSplashRatio * 100)}%).`;
          extra = `Осадники и герои с осадным бонусом игнорируют <strong>${Math.round(fc.siegeTowerArmorIgnore * 100)}%</strong> брони башен.${fortDisc > 0 ? ` Скидка Цитадели: <strong>-${fortDisc}g</strong>.` : ''}`;
        } else {
          const guildDisc = citadel?.guildDiscount ?? 0;
          const spellBonusPct = Math.round((citadel?.globalSpellPowerBonus ?? 0) * 100);
          title = `Гильдия (Lv${p.guildLevel})`;
          body = `Усиливает глобальную магию [2] в бою (урон, лечение, DoT и срез брони): Lv1 ×1.0 → Lv2 (${Math.max(1, BALANCE.guild.upgradeCosts[2] - guildDisc)}g) ×1.45 → Lv3 (${Math.max(1, BALANCE.guild.upgradeCosts[3] - guildDisc)}g) ×1.95.`;
          const extras: string[] = [];
          if (guildDisc > 0) extras.push(`Скидка Цитадели: <strong>-${guildDisc}g</strong>.`);
          if (spellBonusPct > 0) extras.push(`Бонус Цитадели: <strong>+${spellBonusPct}%</strong> к силе магии [2].`);
          extra = extras.join(' ');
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

    // Bench heroes: drag onto 3D field hexes + click to select + instant hover popovers
    this.bottomEl.querySelectorAll<HTMLElement>('[data-bench-uid]').forEach((el) => {
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        this.benchDrag = {
          heroUid: el.dataset.benchUid!,
          startX: e.clientX,
          startY: e.clientY,
          started: false,
          lastSlot: null,
        };
      });
      el.addEventListener('click', () => {
        if (performance.now() < this.suppressBenchClickUntil) return;
        this.cb.onSelectHero(el.dataset.benchUid!);
      });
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

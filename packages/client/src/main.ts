import './ui/styles.css';
import './scene/theme.css';
import { BALANCE, HERO_MAP, MAP_OBJECT_MAP, SPELL_BY_FACTION } from '@crown/data';
import type { WaypointTarget } from '@crown/data';
import { SoundEngine } from './audio.js';
import type { ClientSnapshot, InspectedUnitInfo, LobbyState, SquadId } from './clientTypes.js';
import { NetClient } from './net.js';
import { SceneManager } from './scene/SceneManager.js';
import { createHeroPortraits, initVisualAssets } from './scene/visualBootstrap.js';
import { ArtifactModal } from './ui/ArtifactModal.js';
import { BattleHUD } from './ui/BattleHUD.js';
import { HeroHoverTag } from './ui/HeroHoverTag.js';
import { LobbyUI } from './ui/LobbyUI.js';
import { OnboardingModal } from './ui/OnboardingModal.js';
import { PlanningHUD } from './ui/PlanningHUD.js';
import { HoverPopover } from './ui/Popover.js';

const canvasRoot = document.getElementById('canvas-root')!;
const uiRoot = document.getElementById('ui-root')!;

const sound = new SoundEngine();
const net = new NetClient();
const heroPortraits = createHeroPortraits();
const popover = new HoverPopover();
const heroHoverTag = new HeroHoverTag(heroPortraits);

let currentLobby: LobbyState | null = null;
let currentSnapshot: ClientSnapshot | null = null;
let selectedHeroUids = new Set<string>();
let activeSquadId: SquadId | null = null;
let appendWaypointMode = false;
let inspectedUnit: InspectedUnitInfo | null = null;
let activeBattleTargetMode: 'horn' | 'spell' | null = null;
let cameraCenteredForPlayer = false;
let prevPhase: string = 'LOBBY';
let spectatePlayerId: string | null = null;
let prevSelfAlive = true;
// Disable browser right-click context menu globally across the entire game window
window.addEventListener('contextmenu', (e) => e.preventDefault());

let pendingQuickPlayCount: (2 | 3 | 4) | null = null;
let lastSeenMergeSeq = 0;
let onboardingOfferedForMatch = false;
let viewingGameOver = false;
let lastCountdownKey = '';

const toastContainer = document.createElement('div');
toastContainer.className = 'toast-container';

const targetPreviewEl = document.createElement('div');
targetPreviewEl.className = 'horn-cursor-tip';
targetPreviewEl.style.display = 'none';

const mapObjTipEl = document.createElement('div');
mapObjTipEl.className = 'map-obj-tip';
mapObjTipEl.style.display = 'none';

const HINT_PLANNING =
  `1–4: Отряды (Ctrl+1–4 сохр., Shift+1–4 доб.) • Ctrl/⌘+ЛКМ или рамка: Выбор • ПКМ: Точка ① • Shift+ПКМ: +Точка (до ${BALANCE.maxWaypoints}) • R: Реролл • F: Ратуша • G: Готов • H: Правила`;
const HINT_BATTLE =
  '[1] Боевой рог (объект/Обелиск: захват с возвратом • башня/замок: прорыв • враг: фокус • земля: сбор) • [2] Магия • WASD/ПКМ-драг: Камера • H: Правила';
const HINT_SPECTATOR =
  '👁 Режим наблюдения • Наведите на игрока сверху: синергии • Клик: камера и состав • ЛКМ по юниту: статы • WASD/ПКМ-драг: камера • H: правила';

const hintBar = document.createElement('div');
hintBar.className = 'hint-bar';
hintBar.textContent = HINT_PLANNING;

function sameWp(a: WaypointTarget, b: WaypointTarget): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'map_object' && b.kind === 'map_object') return a.objectId === b.objectId;
  if (a.kind === 'castle' && b.kind === 'castle') return a.playerIndex === b.playerIndex;
  return true;
}

function getSingleSelectedUid(): string | null {
  return selectedHeroUids.size === 1 ? [...selectedHeroUids][0] : null;
}

function getFieldSquadUids(snapshot: ClientSnapshot, squadId: SquadId): string[] {
  return snapshot.self.heroes
    .filter((h) => h.slotIndex !== null && h.squadId === squadId)
    .map((h) => h.uid);
}

function selectSquad(squadId: SquadId): void {
  if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING' || !currentSnapshot.self.alive) return;
  const uids = getFieldSquadUids(currentSnapshot, squadId);
  activeSquadId = squadId;
  selectedHeroUids = new Set(uids);
  appendWaypointMode = false;
  scene.setAppendWaypointMode(false);
  inspectedUnit = null;
  sound.click();
  scene.applySnapshot(currentSnapshot, selectedHeroUids);
  syncHud();
}

function pluralHero(n: number): string {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs >= 11 && abs <= 19) return 'героев';
  if (last === 1) return 'герой';
  if (last >= 2 && last <= 4) return 'героя';
  return 'героев';
}

function formatWpShortText(wp: WaypointTarget, snapshot: ClientSnapshot): string {
  if (wp.kind === 'obelisk') return '🔷 Обелиск';
  if (wp.kind === 'guard') return '🛡 Охрана';
  if (wp.kind === 'map_object') {
    const obj = snapshot.map.mapObjects.find((o) => o.id === wp.objectId);
    const def = obj ? MAP_OBJECT_MAP[obj.kind] : null;
    return `${def?.icon ?? '⚑'} ${def?.shortName ?? 'Объект'}`;
  }
  const p = snapshot.players.find((pl) => pl.playerIndex === wp.playerIndex);
  return `🏰 ${p?.name.slice(0, 8) ?? `Замок ${wp.playerIndex + 1}`}`;
}

function formatRouteSummary(wps: WaypointTarget[] | undefined, snapshot: ClientSnapshot): string {
  const list = wps && wps.length > 0 ? wps.slice(0, BALANCE.maxWaypoints) : [{ kind: 'obelisk' as const }];
  return list.map((w) => formatWpShortText(w, snapshot)).join(' → ');
}

function notifyMoveToBenchIfInSquad(heroUid: string): void {
  if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
  const h = currentSnapshot.self.heroes.find((it) => it.uid === heroUid);
  if (h && h.slotIndex !== null && h.squadId) {
    const name = HERO_MAP[h.defId]?.name ?? 'Герой';
    showToast(
      `${name} убран в резерв`,
      'info',
      `Откреплён от Отряда ${h.squadId} (в отряде остаются только герои на поле)`,
    );
  }
}

function assignHeroesToSquadCmd(
  squadId: SquadId,
  heroUids: string[],
  mode: 'set' | 'add' | 'remove',
  focusSquad = false,
): void {
  if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING' || !currentSnapshot.self.alive) return;
  const fieldUids = heroUids.filter((uid) =>
    currentSnapshot!.self.heroes.some((h) => h.uid === uid && h.slotIndex !== null),
  );
  if (mode !== 'remove' && fieldUids.length === 0) {
    if (selectedHeroUids.size > 0) {
      showToast(
        'Герой в резерве — в отряд можно добавить только с поля',
        'warn',
        `Выставьте героя на гексы 5×3, затем нажмите Ctrl+${squadId} или кликните по отряду`,
      );
    } else {
      showToast(
        'Сначала выделите героев на поле',
        'warn',
        `ЛКМ, рамка или Shift/Ctrl+ЛКМ по героям, затем Ctrl+${squadId} • или клавиша ${squadId}, чтобы открыть Отряд ${squadId}`,
      );
    }
    return;
  }
  const targetUids = mode === 'remove' ? heroUids : fieldUids;
  if (targetUids.length === 0) return;

  const existingMembers = currentSnapshot.self.heroes.filter(
    (h) => h.slotIndex !== null && h.squadId === squadId,
  );
  const addedHeroes = fieldUids
    .map((uid) => currentSnapshot!.self.heroes.find((h) => h.uid === uid))
    .filter((h): h is NonNullable<typeof h> => Boolean(h));

  if (mode === 'set' || (mode === 'add' && (focusSquad || activeSquadId === squadId))) {
    activeSquadId = squadId;
    if (mode === 'set') {
      selectedHeroUids = new Set(fieldUids);
    } else {
      const next = new Set(getFieldSquadUids(currentSnapshot, squadId));
      for (const uid of fieldUids) next.add(uid);
      selectedHeroUids = next;
    }
    inspectedUnit = null;
  } else if (mode === 'remove' && activeSquadId === squadId) {
    const remaining = getFieldSquadUids(currentSnapshot, squadId).filter((uid) => !targetUids.includes(uid));
    selectedHeroUids = new Set(remaining);
  }

  appendWaypointMode = false;
  scene.setAppendWaypointMode(false);
  sound.click();
  net.sendPlanning({ type: 'assign_squad', squadId, heroUids: targetUids, mode });

  if (mode === 'set') {
    const route = formatRouteSummary(addedHeroes[0]?.waypoints, currentSnapshot);
    showToast(
      `Отряд ${squadId} сохранён (${addedHeroes.length} ${pluralHero(addedHeroes.length)})`,
      'success',
      `Общий маршрут: ${route} • Клавиша ${squadId} — выбрать • ПКМ по карте — сменить путь`,
    );
  } else if (mode === 'add') {
    const routeSource = existingMembers.length > 0 ? existingMembers[0]?.waypoints : addedHeroes[0]?.waypoints;
    const route = formatRouteSummary(routeSource, currentSnapshot);
    const newMembers = addedHeroes.filter((h) => h.squadId !== squadId);
    const totalCount = new Set([...existingMembers.map((h) => h.uid), ...fieldUids]).size;
    if (newMembers.length === 1) {
      const name = HERO_MAP[newMembers[0].defId]?.name ?? 'Герой';
      if (existingMembers.length > 0) {
        showToast(
          `${name} добавлен в Отряд ${squadId}`,
          'success',
          `Перенял общий маршрут: ${route} • Всего в отряде: ${totalCount}`,
        );
      } else {
        showToast(
          `Создан Отряд ${squadId}: ${name}`,
          'success',
          `Нажмите ${squadId} или Shift/Ctrl+ЛКМ по другим героям, чтобы добавить их`,
        );
      }
    } else if (newMembers.length > 1) {
      showToast(
        `В Отряд ${squadId} добавлено +${newMembers.length} (всего ${totalCount})`,
        'success',
        `Общий маршрут: ${route}`,
      );
    }
  } else if (mode === 'remove') {
    const removedHeroes = targetUids
      .map((uid) => currentSnapshot!.self.heroes.find((h) => h.uid === uid))
      .filter((h): h is NonNullable<typeof h> => Boolean(h));
    if (removedHeroes.length === 1) {
      const name = HERO_MAP[removedHeroes[0].defId]?.name ?? 'Герой';
      showToast(
        `${name} убран из Отряда ${squadId}`,
        'info',
        'Текущий маршрут героя сохранён индивидуально',
      );
    } else if (removedHeroes.length > 1) {
      showToast(
        `Из Отряда ${squadId} убрано: ${removedHeroes.length}`,
        'info',
        'Их текущие маршруты сохранены индивидуально',
      );
    }
  }

  scene.applySnapshot(currentSnapshot, selectedHeroUids);
  syncHud();
}

function saveSelectionAsSquad(squadId: SquadId, mode: 'set' | 'add'): void {
  if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING' || !currentSnapshot.self.alive) return;
  const fieldUids = [...selectedHeroUids].filter((uid) =>
    currentSnapshot!.self.heroes.some((h) => h.uid === uid && h.slotIndex !== null),
  );
  if (fieldUids.length === 0) {
    if (selectedHeroUids.size > 0) {
      showToast(
        'Герой в резерве — в отряд можно добавить только с поля',
        'warn',
        `Выставьте героя на гексы 5×3, затем нажмите Ctrl+${squadId} или кликните по отряду`,
      );
    } else {
      showToast(
        'Сначала выделите героев на поле',
        'warn',
        `ЛКМ, рамка или Shift/Ctrl+ЛКМ по героям, затем Ctrl+${squadId} • или клавиша ${squadId}, чтобы открыть Отряд ${squadId}`,
      );
    }
    return;
  }
  assignHeroesToSquadCmd(squadId, fieldUids, mode, true);
}

function clearSquadCmd(squadId: SquadId): void {
  if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING' || !currentSnapshot.self.alive) return;
  const hadMembers = getFieldSquadUids(currentSnapshot, squadId).length > 0;
  if (activeSquadId === squadId) {
    activeSquadId = null;
    selectedHeroUids.clear();
  }
  sound.click();
  net.sendPlanning({ type: 'clear_squad', squadId });
  if (hadMembers) {
    showToast(`Отряд ${squadId} расформирован`, 'info', 'Текущие маршруты героев сохранены');
  }
  scene.applySnapshot(currentSnapshot, selectedHeroUids);
  syncHud();
}

function pickClientAutoSquadId(
  snapshot: ClientSnapshot,
  fieldUids: string[],
): { squadId: SquadId | null; reusedExact: boolean } {
  const uidSet = new Set(fieldUids);
  const fieldHeroes = snapshot.self.heroes.filter((h) => h.slotIndex !== null && uidSet.has(h.uid));
  if (fieldHeroes.length < 2) {
    return { squadId: null, reusedExact: false };
  }
  const fieldUidSet = new Set(fieldHeroes.map((h) => h.uid));
  const firstSq = fieldHeroes[0].squadId ?? null;
  if (firstSq !== null && fieldHeroes.every((h) => h.squadId === firstSq)) {
    const hasOutsider = snapshot.self.heroes.some(
      (h) => h.slotIndex !== null && h.squadId === firstSq && !fieldUidSet.has(h.uid),
    );
    if (!hasOutsider) {
      return { squadId: firstSq, reusedExact: true };
    }
  }
  const ids: SquadId[] = [1, 2, 3, 4];
  for (const id of ids) {
    const members = snapshot.self.heroes.filter((h) => h.slotIndex !== null && h.squadId === id);
    if (members.length === 0) {
      return { squadId: id, reusedExact: false };
    }
  }
  for (const id of ids) {
    const members = snapshot.self.heroes.filter((h) => h.slotIndex !== null && h.squadId === id);
    if (members.length > 0 && members.every((m) => fieldUidSet.has(m.uid))) {
      return { squadId: id, reusedExact: false };
    }
  }
  return { squadId: null, reusedExact: false };
}

function applyWaypointOrder(target: WaypointTarget, appendNext: boolean): void {
  if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING' || selectedHeroUids.size === 0) return;
  const uids = [...selectedHeroUids].filter((uid) => currentSnapshot!.self.heroes.some((h) => h.uid === uid));
  if (uids.length === 0) return;

  let nextWps: WaypointTarget[];
  if (appendNext) {
    const firstHero = currentSnapshot.self.heroes.find((h) => h.uid === uids[0]);
    const cur: WaypointTarget[] =
      firstHero?.waypoints && firstHero.waypoints.length > 0
        ? [...firstHero.waypoints]
        : [{ kind: 'obelisk' }];
    appendWaypointMode = false;
    scene.setAppendWaypointMode(false);
    if (sameWp(cur[cur.length - 1], target)) {
      syncHud();
      return;
    }
    nextWps =
      cur.length < BALANCE.maxWaypoints
        ? [...cur, target]
        : [...cur.slice(0, BALANCE.maxWaypoints - 1), target];
  } else {
    appendWaypointMode = false;
    scene.setAppendWaypointMode(false);
    nextWps = [target];
  }

  const fieldUids = uids.filter((uid) =>
    currentSnapshot!.self.heroes.some((h) => h.uid === uid && h.slotIndex !== null),
  );

  if (activeSquadId === null && fieldUids.length >= 2) {
    const auto = pickClientAutoSquadId(currentSnapshot, fieldUids);
    sound.click();
    net.sendPlanning({
      type: 'set_waypoints',
      heroUids: uids,
      waypoints: nextWps,
      detachFromSquad: true,
      autoFormSquad: true,
    });
    if (auto.squadId !== null) {
      activeSquadId = auto.squadId;
      selectedHeroUids = new Set(fieldUids);
      if (!auto.reusedExact) {
        showToast(
          `Создан Отряд ${auto.squadId} (${fieldUids.length} ${pluralHero(fieldUids.length)})`,
          'success',
          `Общий маршрут: ${formatRouteSummary(nextWps, currentSnapshot)} • Клавиша ${auto.squadId} — выбрать`,
        );
      }
      scene.applySnapshot(currentSnapshot, selectedHeroUids);
    } else {
      showToast(
        'Все 4 отряда заняты — маршрут задан без отряда',
        'warn',
        'Освободите слот (ПКМ по чипу 1–4) или нажмите Ctrl+1–4 для перезаписи',
      );
    }
    syncHud();
    return;
  }

  const detachFromSquad = activeSquadId === null;
  const detached = detachFromSquad
    ? uids
        .map((uid) => currentSnapshot!.self.heroes.find((h) => h.uid === uid))
        .filter((h): h is NonNullable<typeof h> => Boolean(h && h.squadId !== null))
    : [];

  sound.click();
  net.sendPlanning({ type: 'set_waypoints', heroUids: uids, waypoints: nextWps, detachFromSquad });

  if (detached.length === 1) {
    const h = detached[0];
    const name = HERO_MAP[h.defId]?.name ?? 'Герой';
    showToast(
      `${name} откреплён от Отряда ${h.squadId}`,
      'info',
      `Задан личный маршрут. Для общего пути откройте Отряд ${h.squadId} (клавиша ${h.squadId})`,
    );
  } else if (detached.length > 1) {
    showToast(
      `Откреплены от отрядов: ${detached.length} ${pluralHero(detached.length)}`,
      'info',
      'Для общего приказа выберите отряд (1–4) или сохраните выделение (Ctrl+1–4)',
    );
  }
  syncHud();
}

function isBlockedBenchPlacement(heroUid: string, slotIndex: number): boolean {
  if (!currentSnapshot) return false;
  const hero = currentSnapshot.self.heroes.find((h) => h.uid === heroUid);
  if (!hero || hero.slotIndex !== null) return false;
  const occupied = currentSnapshot.self.heroes.some((h) => h.slotIndex === slotIndex);
  if (occupied) return false;
  const hardCap = BALANCE.townHall.maxUnits[currentSnapshot.self.townHallLevel] ?? 4;
  const fieldCount = currentSnapshot.self.heroes.filter((h) => h.slotIndex !== null).length;
  return fieldCount >= hardCap;
}

function showToast(text: string, level: 'info' | 'success' | 'warn' | 'error' = 'info', sub?: string): void {
  while (toastContainer.children.length >= 3) {
    toastContainer.firstElementChild?.remove();
  }
  const el = document.createElement('div');
  el.className = `toast ${level}`;
  const titleEl = document.createElement('div');
  titleEl.className = 'toast-title';
  titleEl.textContent = text;
  el.appendChild(titleEl);
  if (sub) {
    const subEl = document.createElement('div');
    subEl.className = 'toast-sub';
    subEl.textContent = sub;
    el.appendChild(subEl);
  }
  toastContainer.appendChild(el);
  setTimeout(() => el.remove(), sub ? 4200 : 3200);
}

function buildPlanningHint(snapshot: ClientSnapshot): string {
  if (activeSquadId !== null) {
    const sqCount = getFieldSquadUids(snapshot, activeSquadId).length;
    if (sqCount > 0) {
      return `Отряд ${activeSquadId} (${sqCount}): ПКМ по карте — общий маршрут • Shift/Ctrl+ЛКМ по герою — добавить/убрать • Esc — выйти`;
    }
    return `Отряд ${activeSquadId} пуст: нажмите «+» справа или Shift/Ctrl+ЛКМ по героям на поле • 1–4 — другой отряд • Esc — выйти`;
  }
  const fieldSelected = [...selectedHeroUids].filter((uid) =>
    snapshot.self.heroes.some((h) => h.uid === uid && h.slotIndex !== null),
  );
  if (fieldSelected.length >= 2) {
    return `Выделено ${fieldSelected.length} ${pluralHero(fieldSelected.length)}: ПКМ по карте — сразу соберёт в отряд и задаст маршрут • Ctrl+1–4 — выбрать слот • Esc — снять`;
  }
  const singleSel = getSingleSelectedUid();
  if (singleSel) {
    const h = snapshot.self.heroes.find((it) => it.uid === singleSel);
    if (h) {
      const name = HERO_MAP[h.defId]?.name ?? 'Герой';
      if (h.slotIndex === null) {
        return `${name} в резерве: кликните по гексу 5×3, чтобы выставить на поле (в отряд — с поля) • X — продать • Esc — снять`;
      }
      if (h.squadId) {
        return `${name} (Отряд ${h.squadId}): Клавиша ${h.squadId} — весь отряд • ПКМ — личный путь (открепит) • Shift/Ctrl+ЛКМ — выбрать ещё • B — резерв`;
      }
      return `${name} (без отряда): Ctrl+1–4 — в отряд • Shift/Ctrl+ЛКМ — выбрать нескольких • ПКМ — маршрут • B — резерв • X — продать`;
    }
  }
  return 'ЛКМ: герой • Рамка или Shift/Ctrl+ЛКМ: несколько • 1–4: отряды • R: Реролл • F: Ратуша • G: Готов • H: Правила';
}

function syncHud(): void {
  if (!currentSnapshot) return;
  hintBar.textContent =
    !currentSnapshot.self.alive && currentSnapshot.phase !== 'GAME_OVER'
      ? HINT_SPECTATOR
      : currentSnapshot.phase === 'BATTLE'
        ? HINT_BATTLE
        : buildPlanningHint(currentSnapshot);
  battleHud.setMeterSuppressed(Boolean(inspectedUnit) && currentSnapshot.phase === 'BATTLE');
  planningHud.update(
    currentSnapshot,
    selectedHeroUids,
    inspectedUnit,
    appendWaypointMode,
    spectatePlayerId,
    activeSquadId,
  );
}

const scene = new SceneManager(canvasRoot, {
  onSelectHero(uid) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    activeSquadId = null;
    selectedHeroUids = uid ? new Set([uid]) : new Set();
    appendWaypointMode = false;
    scene.setAppendWaypointMode(false);
    if (uid) inspectedUnit = null;
    sound.click();
    scene.applySnapshot(currentSnapshot, selectedHeroUids);
    syncHud();
  },
  onSelectHeroes(uids, additive) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    if (additive && activeSquadId !== null) {
      if (uids.length === 1) {
        const hero = currentSnapshot.self.heroes.find((h) => h.uid === uids[0] && h.slotIndex !== null);
        if (!hero) return;
        assignHeroesToSquadCmd(
          activeSquadId,
          [hero.uid],
          hero.squadId === activeSquadId ? 'remove' : 'add',
          false,
        );
      } else {
        assignHeroesToSquadCmd(activeSquadId, uids, 'add', true);
      }
      return;
    }
    activeSquadId = null;
    if (additive) {
      const next = new Set(
        [...selectedHeroUids].filter((id) =>
          currentSnapshot!.self.heroes.some((h) => h.uid === id && h.slotIndex !== null),
        ),
      );
      for (const id of uids) {
        if (next.has(id) && uids.length === 1) next.delete(id);
        else next.add(id);
      }
      selectedHeroUids = next;
    } else {
      selectedHeroUids = new Set(uids);
    }
    appendWaypointMode = false;
    scene.setAppendWaypointMode(false);
    if (selectedHeroUids.size > 0) inspectedUnit = null;
    sound.click();
    scene.applySnapshot(currentSnapshot, selectedHeroUids);
    syncHud();
  },
  onHoverUnit(info, sx, sy) {
    if (info && currentSnapshot && (currentSnapshot.phase === 'PLANNING' || currentSnapshot.phase === 'BATTLE')) {
      heroHoverTag.show(info, currentSnapshot, sx, sy);
    } else {
      heroHoverTag.hide();
    }
  },
  onHoverMapObject(info, sx, sy) {
    if (
      !info ||
      !currentSnapshot ||
      (currentSnapshot.phase !== 'PLANNING' && currentSnapshot.phase !== 'BATTLE') ||
      (currentSnapshot.phase === 'BATTLE' && activeBattleTargetMode !== null)
    ) {
      mapObjTipEl.style.display = 'none';
      return;
    }
    const isStructure = info.objectId.startsWith('castle_') || info.objectId.startsWith('tower_');
    const isRawStatus =
      Boolean(info.ownerName) &&
      (isStructure ||
        info.ownerName!.startsWith('⚔') ||
        info.ownerName!.startsWith('Захват:') ||
        info.ownerName!.startsWith('❤') ||
        info.ownerName!.startsWith('☠'));
    const ownerLine = info.ownerName
      ? `<div class="mot-owner" style="color:${info.ownerColor ?? '#fbbf24'}">${isRawStatus ? info.ownerName : `Владелец: ${info.ownerName}`}</div>`
      : `<div class="mot-owner" style="color:#94a3b8">Нейтральный объект</div>`;

    let actionHint = '';
    if (currentSnapshot.phase === 'BATTLE') {
      if (currentSnapshot.self.alive) {
        if (isStructure) {
          const ownPrefix = `castle_${currentSnapshot.self.playerIndex}`;
          const ownTowerPrefix = `tower_${currentSnapshot.self.playerIndex}_`;
          const isOwn = info.objectId === ownPrefix || info.objectId.startsWith(ownTowerPrefix);
          if (!isOwn) actionHint = '<div class="mot-hint">[1] Рог: прорыв на строение</div>';
        } else {
          actionHint = '<div class="mot-hint">[1] Рог: переключить отряд на захват</div>';
        }
      }
    } else if (currentSnapshot.self.alive && selectedHeroUids.size > 0) {
      if (info.objectId === `castle_${currentSnapshot.self.playerIndex}`) {
        actionHint = '<div class="mot-hint">ПКМ: 🛡 Охрана замка</div>';
      } else if (!info.objectId.startsWith('tower_')) {
        actionHint = `<div class="mot-hint">ПКМ: Точка ① • Shift+ПКМ: +Точка (до ${BALANCE.maxWaypoints})</div>`;
      }
    }
    mapObjTipEl.innerHTML = `<div class="mot-title">${info.name}</div>${ownerLine}<div class="mot-desc">${info.description}</div>${actionHint}`;
    mapObjTipEl.style.display = 'flex';
    mapObjTipEl.style.left = `${Math.round(Math.min(window.innerWidth - 260, sx + 16))}px`;
    mapObjTipEl.style.top = `${Math.round(Math.max(12, sy - 18))}px`;
  },
  onInspectUnit(info) {
    inspectedUnit = info;
    if (info && !info.isEnemy && currentSnapshot?.phase === 'PLANNING') {
      selectedHeroUids = new Set([info.heroUid]);
      inspectedUnit = null;
    } else if (info) {
      selectedHeroUids.clear();
    }
    if (currentSnapshot) {
      scene.applySnapshot(currentSnapshot, selectedHeroUids);
      syncHud();
    }
  },
  onPlaceHero(heroUid, slotIndex) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    selectedHeroUids = new Set([heroUid]);
    inspectedUnit = null;
    sound.click();
    net.sendPlanning({ type: 'place_hero', heroUid, slotIndex });
  },
  onClickSlot(slotIndex) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    const single = getSingleSelectedUid();
    if (single) {
      if (isBlockedBenchPlacement(single, slotIndex)) {
        sound.click();
        planningHud.triggerFieldFullWarning();
        return;
      }
      sound.click();
      net.sendPlanning({ type: 'place_hero', heroUid: single, slotIndex });
    }
  },
  onClickGround(x, z, target) {
    if (!currentSnapshot || currentSnapshot.phase !== 'BATTLE' || !activeBattleTargetMode) return;
    if (activeBattleTargetMode === 'horn') {
      sound.horn();
      net.sendBattle({
        type: 'cast_horn',
        x,
        z,
        ...(target ? { targetId: target.targetId, targetKind: target.targetKind } : {}),
      });
    } else {
      sound.spell();
      net.sendBattle({ type: 'cast_spell', x, z });
    }
    setTargeting(null);
  },
  onTargetingPreview(preview) {
    if (!preview || !activeBattleTargetMode) {
      targetPreviewEl.style.display = 'none';
      return;
    }
    targetPreviewEl.className = `horn-cursor-tip mode-${preview.mode}`;
    targetPreviewEl.innerHTML = `<div class="hct-label">${preview.label}</div><div class="hct-sub">${preview.sub}</div>`;
    targetPreviewEl.style.display = 'flex';
    const left = Math.min(window.innerWidth - 250, Math.max(12, preview.x + 18));
    const top = Math.min(window.innerHeight - 64, Math.max(12, preview.y - 54));
    targetPreviewEl.style.left = `${Math.round(left)}px`;
    targetPreviewEl.style.top = `${Math.round(top)}px`;
  },
  onRightClickWaypoint(target, appendSecond) {
    applyWaypointOrder(target, appendSecond);
  },
  onRightClickHero(heroUid) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    notifyMoveToBenchIfInSquad(heroUid);
    sound.click();
    net.sendPlanning({ type: 'move_to_bench', heroUid });
    selectedHeroUids.delete(heroUid);
  },
  onFieldDragState(heroUid, overBench) {
    planningHud.setBenchDropState(Boolean(heroUid), overBench);
  },
  onDropHeroToBench(heroUid) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    notifyMoveToBenchIfInSquad(heroUid);
    sound.click();
    net.sendPlanning({ type: 'move_to_bench', heroUid });
    selectedHeroUids.delete(heroUid);
  },
});

(window as unknown as { __CROWN_STATS__?: () => ReturnType<SceneManager['getMemoryStats']> }).__CROWN_STATS__ = () =>
  scene.getMemoryStats();

function resetMatchViewState(): void {
  viewingGameOver = false;
  currentSnapshot = null;
  selectedHeroUids.clear();
  activeSquadId = null;
  appendWaypointMode = false;
  scene.setAppendWaypointMode(false);
  inspectedUnit = null;
  activeBattleTargetMode = null;
  cameraCenteredForPlayer = false;
  prevPhase = 'LOBBY';
  spectatePlayerId = null;
  prevSelfAlive = true;
  pendingQuickPlayCount = null;
  lastSeenMergeSeq = 0;
  onboardingOfferedForMatch = false;
  lastCountdownKey = '';

  popover.hide();
  heroHoverTag.hide();
  mapObjTipEl.style.display = 'none';
  targetPreviewEl.style.display = 'none';
  onboarding.close();
  planningHud.hideAll();
  battleHud.hideAll();
  artifactModal.update(null, false);
  scene.enterLobbyMode();
}

function enterRoomLobby(lobby: LobbyState): void {
  currentLobby = lobby;
  resetMatchViewState();
  net.saveRoom(lobby.roomCode);
  lobbyUi.show();
  lobbyUi.renderRoom(lobby, net.playerId);
}

function leaveToMainMenu(skipConfirm = false): void {
  const hasOtherHumans = Boolean(
    currentSnapshot &&
      currentSnapshot.self.alive &&
      currentSnapshot.phase !== 'GAME_OVER' &&
      currentSnapshot.players.some((p) => !p.isBot && p.id !== currentSnapshot!.self.id && p.alive),
  );
  if (!skipConfirm && hasOtherHumans) {
    if (!window.confirm('Покинуть матч с друзьями? Вашим замком продолжит управлять бот.')) return;
  }

  sound.click();
  net.leaveRoom();
  currentLobby = null;
  resetMatchViewState();

  if (window.location.search.includes('room=')) {
    window.history.replaceState({}, '', window.location.pathname);
  }
  lobbyUi.renderJoin();
  lobbyUi.show();
}

const lobbyUi = new LobbyUI({
  onCreateRoom: (name, count, faction) => {
    pendingQuickPlayCount = null;
    sound.click();
    net.createRoom(name, count, faction);
  },
  onQuickPlay: (name, count, faction) => {
    pendingQuickPlayCount = count;
    sound.horn();
    net.createRoom(name, count, faction);
  },
  onJoinRoom: (code, name, faction) => {
    pendingQuickPlayCount = null;
    sound.click();
    net.joinRoom(code, name, faction);
  },
  onSelectFaction: (faction) => {
    sound.click();
    net.setFaction(faction);
  },
  onToggleReady: (ready) => {
    sound.click();
    net.setLobbyReady(ready);
  },
  onSetPlayerCount: (count) => {
    sound.click();
    net.setPlayerCount(count);
  },
  onAddBot: () => {
    sound.click();
    net.addBot();
  },
  onSetSlotFaction: (slotIndex, faction) => {
    sound.click();
    net.setSlotFaction(slotIndex, faction);
  },
  onToggleBot: (slotIndex) => {
    sound.click();
    net.toggleBot(slotIndex);
  },
  onStartMatch: () => {
    sound.horn();
    net.startMatch();
  },
  onLeaveRoom: () => leaveToMainMenu(true),
  onOpenRules: () => onboarding.showGuide('map'),
});

const planningHud = new PlanningHUD(
  {
    onCommand(cmd) {
      if (
        cmd.type === 'buy_hero' ||
        cmd.type === 'upgrade_town_hall' ||
        cmd.type === 'upgrade_fortifications' ||
        cmd.type === 'upgrade_guild' ||
        cmd.type === 'choose_evolution'
      ) {
        sound.buy();
      } else if (cmd.type === 'sell_hero') {
        sound.coin();
      } else {
        sound.click();
      }
      if (cmd.type === 'move_to_bench') {
        notifyMoveToBenchIfInSquad(cmd.heroUid);
      }
      net.sendPlanning(cmd);
    },
    onSelectHero(uid) {
      activeSquadId = null;
      selectedHeroUids = uid ? new Set([uid]) : new Set();
      appendWaypointMode = false;
      scene.setAppendWaypointMode(false);
      if (uid) inspectedUnit = null;
      if (currentSnapshot) {
        scene.applySnapshot(currentSnapshot, selectedHeroUids);
        syncHud();
      }
    },
    onSelectHeroes(uids) {
      activeSquadId = null;
      selectedHeroUids = new Set(uids);
      appendWaypointMode = false;
      scene.setAppendWaypointMode(false);
      if (currentSnapshot) {
        scene.applySnapshot(currentSnapshot, selectedHeroUids);
        syncHud();
      }
    },
    onSelectSquad(squadId) {
      selectSquad(squadId);
    },
    onAssignSquad(squadId, heroUids, mode, focusSquad) {
      assignHeroesToSquadCmd(squadId, heroUids, mode, focusSquad ?? false);
    },
    onClearSquad(squadId) {
      clearSquadCmd(squadId);
    },
    onToggleSelectHero(uid) {
      if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
      const targetHero = currentSnapshot.self.heroes.find((h) => h.uid === uid && h.slotIndex !== null);
      if (!targetHero) return;
      if (activeSquadId !== null) {
        assignHeroesToSquadCmd(
          activeSquadId,
          [uid],
          targetHero.squadId === activeSquadId ? 'remove' : 'add',
          false,
        );
        return;
      }
      const next = new Set(
        [...selectedHeroUids].filter((id) =>
          currentSnapshot!.self.heroes.some((h) => h.uid === id && h.slotIndex !== null),
        ),
      );
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      selectedHeroUids = next;
      appendWaypointMode = false;
      scene.setAppendWaypointMode(false);
      if (selectedHeroUids.size > 0) inspectedUnit = null;
      sound.click();
      scene.applySnapshot(currentSnapshot, selectedHeroUids);
      syncHud();
    },
    onToggleAppendWaypoint(active) {
      appendWaypointMode = active;
      scene.setAppendWaypointMode(active);
      syncHud();
    },
    onAssignWaypoint(target, appendSecond) {
      applyWaypointOrder(target, appendSecond);
    },
    onRemoveWaypointAt(index) {
      if (!currentSnapshot || selectedHeroUids.size === 0) return;
      const uids = [...selectedHeroUids];
      const firstHero = currentSnapshot.self.heroes.find((h) => h.uid === uids[0]);
      const cur: WaypointTarget[] =
        firstHero?.waypoints && firstHero.waypoints.length > 0
          ? [...firstHero.waypoints]
          : [{ kind: 'obelisk' }];
      const nextWps = cur.filter((_, i) => i !== index);
      appendWaypointMode = false;
      scene.setAppendWaypointMode(false);
      sound.click();
      net.sendPlanning({
        type: 'set_waypoints',
        heroUids: uids,
        waypoints: nextWps.length > 0 ? nextWps : [{ kind: 'obelisk' }],
        detachFromSquad: activeSquadId === null,
      });
    },
    onClearInspect() {
      inspectedUnit = null;
      syncHud();
    },
    onToggleMute() {
      sound.muted = !sound.muted;
      syncHud();
    },
    onFocusCastle() {
      if (!currentSnapshot) return;
      if (!currentSnapshot.self.alive) {
        const watched = currentSnapshot.players.find((p) => p.id === spectatePlayerId && p.alive);
        if (watched) scene.focusCastle(watched.playerIndex, currentSnapshot);
        else scene.focusObelisk();
        return;
      }
      scene.focusCastle(currentSnapshot.self.playerIndex, currentSnapshot);
    },
    onFocusObelisk() {
      sound.click();
      scene.focusObelisk();
    },
    onClickPlayerPill(playerId, playerIndex) {
      if (!currentSnapshot) return;
      sound.click();
      scene.focusCastle(playerIndex, currentSnapshot);
      if (!currentSnapshot.self.alive) {
        const target = currentSnapshot.players.find((p) => p.id === playerId && p.alive);
        if (target) {
          spectatePlayerId = target.id;
          syncHud();
        }
      }
    },
    onEmoteDance() {
      sound.click();
      net.sendEmoteDance();
    },
    onOpenOnboarding() {
      onboarding.showGuide('map');
    },
    onLeaveMatch() {
      leaveToMainMenu(false);
    },
    onBenchDragMove(heroUid, clientX, clientY) {
      const res = scene.previewBenchDrag(clientX, clientY, Boolean(heroUid));
      if (!heroUid && currentSnapshot) {
        scene.applySnapshot(currentSnapshot, selectedHeroUids);
      }
      return res;
    },
    onBenchDragDrop(heroUid, slotIndex) {
      if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
      if (isBlockedBenchPlacement(heroUid, slotIndex)) {
        sound.click();
        planningHud.triggerFieldFullWarning();
        return;
      }
      selectedHeroUids = new Set([heroUid]);
      inspectedUnit = null;
      sound.click();
      net.sendPlanning({ type: 'place_hero', heroUid, slotIndex });
    },
    isMuted: () => sound.muted,
  },
  heroPortraits,
  popover,
);

const artifactModal = new ArtifactModal((artifactId) => {
  sound.coin();
  net.sendPlanning({ type: 'pick_draft_artifact', artifactId });
});

const onboarding = new OnboardingModal(() => {
  syncArtifactModal();
});

function syncArtifactModal(): void {
  artifactModal.update(
    currentSnapshot?.self.pendingDraft ?? null,
    Boolean(
      currentSnapshot &&
        currentSnapshot.phase === 'PLANNING' &&
        currentSnapshot.self.alive &&
        !onboarding.isOpen(),
    ),
  );
}

const battleHud = new BattleHUD(
  {
    onSelectTargeting(mode) {
      setTargeting(mode);
    },
    onRestart() {
      sound.click();
      viewingGameOver = false;
      net.returnToLobby();
    },
    onLeaveMatch() {
      leaveToMainMenu(true);
    },
  },
  heroPortraits,
);

function setTargeting(mode: 'horn' | 'spell' | null): void {
  activeBattleTargetMode = mode;
  battleHud.setActiveMode(mode);
  if (!mode || !currentSnapshot) {
    targetPreviewEl.style.display = 'none';
    scene.setTargetingMode(null);
    return;
  }
  if (mode === 'horn') {
    scene.setTargetingMode({ kind: 'horn', radius: 6.0, color: 0xfbbf24 });
  } else {
    const sp = SPELL_BY_FACTION[currentSnapshot.self.citadelFaction ?? currentSnapshot.self.synergies.spellFaction ?? 'light'];
    scene.setTargetingMode({
      kind: 'spell',
      radius: sp.radius,
      color: parseInt(sp.color.slice(1), 16),
    });
  }
}

// Mount UI layers
uiRoot.appendChild(scene.floatingText.getElement());
uiRoot.appendChild(heroHoverTag.getElement());
uiRoot.appendChild(lobbyUi.getElement());
for (const el of planningHud.getElements()) {
  el.style.display = 'none';
  uiRoot.appendChild(el);
}
for (const el of battleHud.getElements()) uiRoot.appendChild(el);
uiRoot.appendChild(artifactModal.getElement());
uiRoot.appendChild(onboarding.getElement());
uiRoot.appendChild(popover.getElement());
uiRoot.appendChild(targetPreviewEl);
uiRoot.appendChild(mapObjTipEl);
uiRoot.appendChild(toastContainer);
uiRoot.appendChild(hintBar);

// Global hotkeys using physical e.code so Russian keyboard layout works cleanly
window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.code === 'KeyH') {
    e.preventDefault();
    onboarding.toggleGuide();
    return;
  }
  if (!currentSnapshot) return;

  if (e.code === 'KeyC') {
    if (!currentSnapshot.self.alive) {
      const watched = currentSnapshot.players.find((p) => p.id === spectatePlayerId && p.alive);
      if (watched) scene.focusCastle(watched.playerIndex, currentSnapshot);
      else scene.focusObelisk();
    } else {
      scene.focusCastle(currentSnapshot.self.playerIndex, currentSnapshot);
    }
    return;
  }
  if (e.code === 'KeyT') {
    sound.click();
    net.sendEmoteDance();
    return;
  }
  if (e.code === 'Escape') {
    if (activeBattleTargetMode) {
      setTargeting(null);
      return;
    }
    if (appendWaypointMode) {
      appendWaypointMode = false;
      scene.setAppendWaypointMode(false);
      syncHud();
      return;
    }
    if (selectedHeroUids.size > 0 || inspectedUnit || activeSquadId !== null) {
      activeSquadId = null;
      selectedHeroUids.clear();
      inspectedUnit = null;
      scene.applySnapshot(currentSnapshot, selectedHeroUids);
      syncHud();
    }
    return;
  }

  if (currentSnapshot.phase === 'PLANNING' && currentSnapshot.self.alive) {
    if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3' || e.code === 'Digit4') {
      const squadId = Number(e.code.slice(5)) as SquadId;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        saveSelectionAsSquad(squadId, 'set');
      } else if (e.shiftKey) {
        saveSelectionAsSquad(squadId, 'add');
      } else {
        selectSquad(squadId);
      }
      return;
    }
    if (e.code === 'KeyR') {
      sound.click();
      net.sendPlanning({ type: 'reroll_shop' });
      return;
    }
    if (e.code === 'KeyF') {
      sound.buy();
      net.sendPlanning({ type: 'upgrade_town_hall' });
      return;
    }
    if (e.code === 'KeyG') {
      sound.click();
      net.sendPlanning({ type: 'set_ready', ready: !currentSnapshot.self.ready });
      return;
    }
    const singleSel = getSingleSelectedUid();
    if (e.code === 'KeyB' && singleSel) {
      const h = currentSnapshot.self.heroes.find((it) => it.uid === singleSel);
      if (h && h.slotIndex !== null) {
        notifyMoveToBenchIfInSquad(h.uid);
        sound.click();
        net.sendPlanning({ type: 'move_to_bench', heroUid: h.uid });
      }
      return;
    }
    if ((e.code === 'KeyX' || e.code === 'Delete' || e.code === 'Backspace') && singleSel) {
      e.preventDefault();
      sound.coin();
      net.sendPlanning({ type: 'sell_hero', heroUid: singleSel });
      selectedHeroUids.delete(singleSel);
      syncHud();
      return;
    }
    if (e.code === 'Tab') {
      e.preventDefault();
      const evos = currentSnapshot.self.heroes.filter(
        (h) => (h.star >= 2 && !h.tier2Branch) || (h.star >= 3 && !h.tier3Branch),
      );
      if (evos.length > 0) {
        const curIdx = singleSel ? evos.findIndex((h) => h.uid === singleSel) : -1;
        const next = evos[(curIdx + 1) % evos.length];
        activeSquadId = null;
        selectedHeroUids = new Set([next.uid]);
        inspectedUnit = null;
        sound.click();
        scene.applySnapshot(currentSnapshot, selectedHeroUids);
        syncHud();
      }
      return;
    }
  }

  if (currentSnapshot.phase === 'BATTLE') {
    if (e.code === 'Digit1') {
      setTargeting(activeBattleTargetMode === 'horn' ? null : 'horn');
    } else if (e.code === 'Digit2') {
      setTargeting(activeBattleTargetMode === 'spell' ? null : 'spell');
    }
  }
});

// Wire WebSocket events
net.onStatus((ok) => {
  if (!ok) showToast('Соединение потеряно, переподключение...', 'warn');
});

net.onMessage((msg) => {
  if (msg.type === 'toast') {
    if (msg.text.includes('Лимит героев:')) {
      planningHud.triggerFieldFullWarning();
      return;
    }
    showToast(msg.text, msg.level);
    return;
  }

  if (msg.type === 'joined') {
    currentLobby = msg.lobby;
    if (pendingQuickPlayCount !== null && currentLobby.hostPlayerId === msg.playerId && !currentLobby.started) {
      const count = pendingQuickPlayCount;
      pendingQuickPlayCount = null;
      for (let i = 1; i < count; i++) {
        net.toggleBot(i);
      }
      setTimeout(() => net.startMatch(), 80);
      return;
    }
    if (!currentLobby.started) {
      lobbyUi.show();
      lobbyUi.renderRoom(currentLobby, net.playerId);
    } else {
      lobbyUi.hide();
    }
    return;
  }

  if (msg.type === 'lobby_update') {
    currentLobby = msg.lobby;
    if (!currentLobby.started) {
      if (viewingGameOver) {
        battleHud.updateGameOverLobbyHint(currentLobby, net.playerId);
      } else if (currentSnapshot !== null) {
        enterRoomLobby(currentLobby);
      } else {
        net.saveRoom(currentLobby.roomCode);
        lobbyUi.show();
        lobbyUi.renderRoom(currentLobby, net.playerId);
      }
    } else {
      lobbyUi.hide();
    }
    return;
  }

  if (msg.type === 'emote_dance') {
    sound.click();
    scene.triggerEmoteDance(msg.playerIndex, msg.danceIndex, msg.phrase);
    return;
  }

  if (msg.type === 'snapshot') {
    currentSnapshot = msg.snapshot;
    lobbyUi.hide();

    const [topEl, leftEl] = planningHud.getElements();
    topEl.style.display = 'flex';
    leftEl.style.display = 'flex';

    if (!cameraCenteredForPlayer) {
      cameraCenteredForPlayer = true;
      scene.focusCastle(currentSnapshot.self.playerIndex, currentSnapshot);
    }

    if (prevPhase !== currentSnapshot.phase) {
      popover.hide();
      heroHoverTag.hide();
      mapObjTipEl.style.display = 'none';
      inspectedUnit = null;
      if (currentSnapshot.phase === 'BATTLE') {
        activeSquadId = null;
        selectedHeroUids.clear();
        appendWaypointMode = false;
        scene.setAppendWaypointMode(false);
        onboarding.close();
        battleHud.clearLogs();
        sound.horn();
      } else if (currentSnapshot.phase === 'GAME_OVER') {
        activeSquadId = null;
        viewingGameOver = true;
        sound.victory();
        onboardingOfferedForMatch = false;
        spectatePlayerId = null;
        prevSelfAlive = true;
        net.clearSavedRoom();
      }
      prevPhase = currentSnapshot.phase;
    }
    if (currentSnapshot.phase !== 'GAME_OVER') {
      viewingGameOver = false;
    }
    if (currentSnapshot.phase !== 'PLANNING') {
      lastCountdownKey = '';
    } else if (currentSnapshot.phaseTimerSec <= 10 && currentSnapshot.phaseTimerSec >= 1) {
      const sec = Math.ceil(currentSnapshot.phaseTimerSec);
      const cKey = `${currentSnapshot.round}:${sec}`;
      if (cKey !== lastCountdownKey) {
        lastCountdownKey = cKey;
        sound.countdownTick(sec);
      }
    }

    if (!currentSnapshot.self.alive && currentSnapshot.phase !== 'GAME_OVER') {
      const pickBestAlive = () =>
        [...currentSnapshot!.players]
          .filter((p) => p.alive)
          .sort((a, b) => b.hp - a.hp || a.playerIndex - b.playerIndex)[0] ?? null;
      if (prevSelfAlive) {
        activeSquadId = null;
        selectedHeroUids.clear();
        inspectedUnit = null;
        setTargeting(null);
        const best = pickBestAlive();
        spectatePlayerId = best?.id ?? null;
        if (best) scene.focusCastle(best.playerIndex, currentSnapshot);
        else scene.focusObelisk();
        showToast('Ваш замок пал — включён режим наблюдения', 'info');
      } else if (!spectatePlayerId || !currentSnapshot.players.some((p) => p.id === spectatePlayerId && p.alive)) {
        const best = pickBestAlive();
        spectatePlayerId = best?.id ?? null;
      }
    }
    prevSelfAlive = currentSnapshot.self.alive;

    if (currentSnapshot.self.mergeSeq < lastSeenMergeSeq) {
      lastSeenMergeSeq = 0;
    }
    if (currentSnapshot.self.mergeSeq > lastSeenMergeSeq) {
      lastSeenMergeSeq = currentSnapshot.self.mergeSeq;
      const mergedUid = currentSnapshot.self.lastMergedUid;
      const mergedHero = mergedUid
        ? currentSnapshot.self.heroes.find((h) => h.uid === mergedUid)
        : undefined;
      if (mergedHero) {
        sound.victory();
        const mergeMsg =
          mergedHero.star === 3 && !mergedHero.tier2Branch
            ? '★ Слияние ★★★! Выберите заново 2★ и 3★ эволюции'
            : `★ Слияние! Герой улучшен до ${'★'.repeat(mergedHero.star)}`;
        showToast(mergeMsg, 'info');
        if (
          currentSnapshot.phase === 'PLANNING' &&
          ((mergedHero.star >= 2 && !mergedHero.tier2Branch) ||
            (mergedHero.star >= 3 && !mergedHero.tier3Branch))
        ) {
          if (activeSquadId !== null && mergedHero.squadId === activeSquadId) {
            selectedHeroUids = new Set(getFieldSquadUids(currentSnapshot, activeSquadId));
          } else {
            activeSquadId = null;
            selectedHeroUids = new Set([mergedHero.uid]);
          }
          inspectedUnit = null;
        }
      }
    }

    if (activeSquadId !== null && currentSnapshot.phase === 'PLANNING') {
      selectedHeroUids = new Set(getFieldSquadUids(currentSnapshot, activeSquadId));
    }

    for (const uid of [...selectedHeroUids]) {
      if (!currentSnapshot.self.heroes.some((h) => h.uid === uid)) {
        selectedHeroUids.delete(uid);
      }
    }

    if (
      !onboardingOfferedForMatch &&
      currentSnapshot.phase === 'PLANNING' &&
      currentSnapshot.round === 1 &&
      currentSnapshot.self.alive &&
      currentSnapshot.self.doctrines.length === 0 &&
      currentSnapshot.self.heroes.length === 0
    ) {
      onboardingOfferedForMatch = true;
      onboarding.showOffer();
    }

    scene.applySnapshot(currentSnapshot, selectedHeroUids);
    syncHud();
    battleHud.updateFromSnapshot(currentSnapshot);
    if (currentSnapshot.phase === 'GAME_OVER') {
      battleHud.updateGameOverLobbyHint(currentLobby, net.playerId);
    }
    syncArtifactModal();
    return;
  }

  if (msg.type === 'battle_frame' && currentSnapshot) {
    scene.applyBattleFrame(msg.frame);
    planningHud.updateLiveBattleStats(msg.frame);
    battleHud.updateFromBattleFrame(currentSnapshot, msg.frame);

    // Keep live HP synced if inspecting a battle unit
    if (inspectedUnit && inspectedUnit.unitId) {
      const liveU = msg.frame.units.find((u) => u.id === inspectedUnit!.unitId);
      if (liveU) {
        inspectedUnit = {
          ...inspectedUnit,
          hp: Math.max(0, Math.round(liveU.hp)),
          maxHp: Math.max(1, Math.round(liveU.maxHp)),
        };
        syncHud();
      } else {
        inspectedUnit = null;
        syncHud();
      }
    }

    for (const ev of msg.frame.events) {
      if (ev.type === 'obelisk_lightning') {
        sound.lightning();
        battleHud.pushLog(`⚡ Обелиск ударил (-${Math.round(ev.amount ?? 0)} HP)`);
      } else if (ev.type === 'hero_died') {
        sound.deathBell();
        battleHud.pushLog(`☠ Герой пал!`);
      } else if (ev.type === 'revive') {
        sound.heal();
        battleHud.pushLog(`✨ Герой воскрешён!`);
      } else if (ev.type === 'castle_shield') {
        battleHud.pushLog(`🛡 ${ev.text ?? 'Щит замка'}`);
      } else if (ev.type === 'player_eliminated') {
        sound.boom();
        battleHud.pushLog(`🔥 Замок разрушен!`);
      } else if (ev.type === 'object_captured' && ev.text) {
        sound.coin();
        battleHud.pushLog(ev.text);
      } else if (ev.type === 'gold_gain' && ev.playerId === currentSnapshot.self.id) {
        sound.coin();
        battleHud.pushLog(`🪙 Обелиск принёс ${ev.text}`);
      } else if (ev.type === 'horn' && ev.playerId === currentSnapshot.self.id && ev.text) {
        battleHud.pushLog(ev.text);
        scene.floatingText.spawn(ev.text, ev.x, 3.8, ev.z, {
          color: ev.color ?? '#fbbf24',
          size: 'lg',
          duration: 1.5,
        });
      } else if (ev.type === 'spell_cast') {
        sound.spell();
        battleHud.pushLog(ev.text ?? '✨ Применена глобальная магия!');
        scene.floatingText.spawn(ev.text ?? '✨ МАГИЯ!', ev.x, 7.2, ev.z, {
          color: ev.color ?? '#fde047',
          size: 'lg',
          duration: 1.9,
        });
      } else if (ev.type === 'explosion' && ev.text) {
        battleHud.pushLog(ev.text);
        scene.floatingText.spawn(ev.text, ev.x, 4.8, ev.z, {
          color: ev.color ?? '#ef5350',
          size: 'lg',
          duration: 2.0,
        });
        if (ev.playerId === currentSnapshot.self.id) sound.horn();
      } else if (ev.type === 'heal_pulse' && ev.playerId === currentSnapshot.self.id) {
        sound.heal();
      }
    }
  }
});

net.connect();

initVisualAssets({
  heroPortraits,
  scene,
  getSelectedHeroUids: () => selectedHeroUids,
  onPortraitsUpdated: () => {
    planningHud.invalidate();
    syncHud();
  },
});

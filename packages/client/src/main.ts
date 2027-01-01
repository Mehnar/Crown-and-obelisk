import './ui/styles.css';
import './scene/theme.css';
import { BALANCE, HERO_MAP, MAP_OBJECT_MAP, SPELL_BY_FACTION } from '@crown/data';
import type { WaypointTarget } from '@crown/data';
import { SoundEngine } from './audio.js';
import type { BattleFrame, ClientSnapshot, InspectedUnitInfo, LobbyState, PauseState, SquadId } from './clientTypes.js';
import { NetClient } from './net.js';
import { SceneManager } from './scene/SceneManager.js';
import { createHeroPortraits, initVisualAssets } from './scene/visualBootstrap.js';
import { ArtifactModal } from './ui/ArtifactModal.js';
import { BattleHUD } from './ui/BattleHUD.js';
import { HeroHoverTag } from './ui/HeroHoverTag.js';
import { LobbyUI } from './ui/LobbyUI.js';
import { Minimap } from './ui/Minimap.js';
import type { MinimapCameraState } from './ui/Minimap.js';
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
let lastBattleFrame: BattleFrame | null = null;
let selectedHeroUids = new Set<string>();
let activeSquadId: SquadId | null = null;
let battleSelectedSquadId: SquadId | null = null;
let lastBattleSquadTapId: SquadId | null = null;
let lastBattleSquadTapMs = 0;
let inspectedUnit: InspectedUnitInfo | null = null;
let activeBattleSpellMode = false;
let currentPauseState: PauseState | null = null;
let edgePanEnabled = localStorage.getItem('co_edge_pan') === '1';
let phaseBannerTimer: number | null = null;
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

const pauseOverlayEl = document.createElement('div');
pauseOverlayEl.id = 'co-pause-overlay';
pauseOverlayEl.style.display = 'none';

const phaseBannerEl = document.createElement('div');
phaseBannerEl.id = 'co-phase-banner';
phaseBannerEl.className = 'phase-banner-overlay';
phaseBannerEl.style.display = 'none';

function showPhaseBanner(title: string, sub?: string): void {
  phaseBannerEl.innerHTML = `<div class="panel phase-banner-card"><div class="phase-banner-title">${title}</div>${sub ? `<div class="phase-banner-sub">${sub}</div>` : ''}</div>`;
  phaseBannerEl.style.display = 'flex';
  phaseBannerEl.classList.remove('is-playing');
  void phaseBannerEl.offsetWidth;
  phaseBannerEl.classList.add('is-playing');
  if (phaseBannerTimer !== null) window.clearTimeout(phaseBannerTimer);
  phaseBannerTimer = window.setTimeout(() => {
    phaseBannerTimer = null;
    phaseBannerEl.style.display = 'none';
    phaseBannerEl.classList.remove('is-playing');
  }, 1650);
}

type SceneExtras = {
  setPlanningActiveSquad?: (sq: SquadId | null) => void;
  setEdgePanEnabled?: (enabled: boolean) => void;
  focusBattleOpening?: (playerIndex: number, snapshot: ClientSnapshot) => void;
  getCameraMinimapState?: () => MinimapCameraState;
  triggerCameraShake?: (intensity: number) => void;
  triggerCritFlash?: (x: number, z: number) => void;
};

function getSceneExtras(): SceneExtras {
  return scene as unknown as SceneExtras;
}

function getBattleChargesLeft(): number {
  if (!currentSnapshot) return 0;
  const ctrl = lastBattleFrame?.controls[currentSnapshot.self.id] ?? currentSnapshot.battleControls?.[currentSnapshot.self.id];
  return ctrl?.commandCharges ?? 0;
}

function playOrderSound(targetKind?: string): void {
  switch (targetKind) {
    case 'unit':
      sound.orderAttack();
      break;
    case 'tower':
    case 'castle':
      sound.orderSiege();
      break;
    case 'ally_squad':
      sound.orderAssist();
      break;
    case 'own_castle':
      sound.orderRetreat();
      break;
    default:
      sound.orderMove();
      break;
  }
}

function formatPauseClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function renderPauseOverlay(): void {
  const p = currentPauseState;
  if (!p || p.status === 'running' || !currentSnapshot || currentSnapshot.phase === 'GAME_OVER') {
    pauseOverlayEl.style.display = 'none';
    pauseOverlayEl.innerHTML = '';
    return;
  }

  pauseOverlayEl.style.display = 'flex';
  if (p.status === 'counting_down' || p.status === 'resuming') {
    pauseOverlayEl.className = 'pause-overlay is-banner';
    const text =
      p.status === 'counting_down'
        ? `⏸ ${p.pausedByName ?? 'Игрок'} ставит паузу через ${p.countdownSec}...`
        : `▶ Возобновление через ${p.countdownSec}...`;
    pauseOverlayEl.innerHTML = `<div class="panel pause-banner">${text}</div>`;
    return;
  }

  const isSolo = p.mode === 'solo';
  const isPauser = currentSnapshot.self.id === p.pausedByPlayerId;
  const canUnpause = isSolo || isPauser || p.unpauseLockedSec <= 0;
  const detailLine = isSolo
    ? 'Соло-матч • Таймеры и бой остановлены'
    : `Поставил: <strong>${p.pausedByName ?? 'Игрок'}</strong> • ${formatPauseClock(p.pausedElapsedSec)}${
        p.maxPauseRemainingSec > 0 ? ` • авто-пуск через ${formatPauseClock(p.maxPauseRemainingSec)}` : ''
      }`;
  const dcLine =
    !isSolo && p.hasDisconnectedHuman
      ? `<div class="pause-dc-warn">⚠ Ожидание отключившегося игрока</div>`
      : '';
  const actionHtml = canUnpause
    ? `<button id="co-resume-btn" class="btn btn-gold pause-resume-btn">▶ Продолжить <span class="kbd kbd-light">F9</span></button>`
    : `<div class="pause-lock-badge">🔒 Снять паузу можно через ${p.unpauseLockedSec}с</div>`;

  pauseOverlayEl.className = 'pause-overlay is-paused';
  pauseOverlayEl.innerHTML = `
    <div class="panel pause-card">
      <div class="pause-title">⏸ ПАУЗА</div>
      <div class="pause-sub">${detailLine}</div>
      ${dcLine}
      <div class="pause-hint">Камеру и карту можно спокойно осматривать</div>
      ${actionHtml}
    </div>
  `;
  pauseOverlayEl.querySelector('#co-resume-btn')?.addEventListener('click', () => {
    sound.click();
    net.togglePause();
  });
}

const HINT_PLANNING =
  'Перетащите героев в зоны Отрядов 1–3 • ПКМ по карте: цель отряда • R: Реролл • F: Ратуша • G: Готов • F9: Пауза • H: Правила';
const HINT_BATTLE =
  '1–3: Выбор отряда (×2 фокус) • ПКМ по карте: Приказ • R: Магия Цитадели • WASD/ЛКМ/ПКМ: Камера • F9: Пауза • H: Правила';
const HINT_SPECTATOR =
  '👁 Режим наблюдения • Наведите на игрока сверху: синергии • Клик: камера и состав • WASD/ПКМ-драг: камера • H: правила';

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
  inspectedUnit = null;
  sound.click();
  (scene as { setPlanningActiveSquad?: (sq: SquadId | null) => void }).setPlanningActiveSquad?.(activeSquadId);
  scene.applySnapshot(currentSnapshot, selectedHeroUids);
  syncHud();
}

function selectBattleSquad(squadId: SquadId, focusIfSame = false): void {
  if (!currentSnapshot || currentSnapshot.phase !== 'BATTLE' || !currentSnapshot.self.alive) return;
  const liveSq = lastBattleFrame?.squads?.find(
    (s) => s.playerId === currentSnapshot!.self.id && s.squadId === squadId && s.aliveUnitCount > 0,
  );
  if (lastBattleFrame && !liveSq) return;
  battleSelectedSquadId = squadId;
  battleHud.setSelectedSquad(squadId);
  scene.setBattleSelectedSquad?.(squadId);
  if (focusIfSame && liveSq) {
    scene.focusWorldPoint?.(liveSq.x, liveSq.z);
  }
  sound.click();
  if (lastBattleFrame) {
    battleHud.updateFromBattleFrame(currentSnapshot, lastBattleFrame);
  }
}

function resolveCurrentPlanningSquadId(): SquadId | null {
  if (activeSquadId !== null) return activeSquadId;
  if (!currentSnapshot) return null;
  const single = getSingleSelectedUid();
  if (!single) return null;
  const h = currentSnapshot.self.heroes.find((it) => it.uid === single && it.slotIndex !== null);
  return h?.squadId ?? null;
}

function setSquadOrderCmd(squadId: SquadId, target: WaypointTarget): void {
  if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING' || !currentSnapshot.self.alive) return;
  sound.click();
  net.sendPlanning({ type: 'set_squad_order', squadId, target });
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
  if (wp.kind === 'position') return '📍 Позиция';
  if (wp.kind === 'map_object') {
    const obj = snapshot.map.mapObjects.find((o) => o.id === wp.objectId);
    const def = obj ? MAP_OBJECT_MAP[obj.kind] : null;
    return `${def?.icon ?? '⚑'} ${def?.shortName ?? 'Объект'}`;
  }
  const p = snapshot.players.find((pl) => pl.playerIndex === wp.playerIndex);
  return `🏰 ${p?.name.slice(0, 8) ?? `Замок ${wp.playerIndex + 1}`}`;
}
void formatWpShortText;

function applyWaypointOrder(target: WaypointTarget, _appendNext = false): void {
  const sqId = resolveCurrentPlanningSquadId();
  if (sqId !== null) {
    setSquadOrderCmd(sqId, target);
  }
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
    return `Отряд ${activeSquadId} (${sqCount}/${BALANCE.maxSquadSize}): ПКМ по карте — стартовая цель • Перетащите героев на зоны 1–3 • Esc — выйти`;
  }
  const singleSel = getSingleSelectedUid();
  if (singleSel) {
    const h = snapshot.self.heroes.find((it) => it.uid === singleSel);
    if (h) {
      const name = HERO_MAP[h.defId]?.name ?? 'Герой';
      if (h.slotIndex === null) {
        return `${name} в резерве: перетащите на гексы Отрядов 1–3 • X — продать • Esc — снять`;
      }
      return `${name} (Отряд ${h.squadId ?? '?'}): перетащите на другую зону для смены отряда • ПКМ по карте — цель отряда • B — резерв • X — продать`;
    }
  }
  return HINT_PLANNING;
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
    false,
    spectatePlayerId,
    activeSquadId,
  );
}

const scene = new SceneManager(canvasRoot, {
  onSelectHero(uid) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    activeSquadId = null;
    (scene as { setPlanningActiveSquad?: (sq: SquadId | null) => void }).setPlanningActiveSquad?.(null);
    selectedHeroUids = uid ? new Set([uid]) : new Set();
    if (uid) inspectedUnit = null;
    sound.click();
    scene.applySnapshot(currentSnapshot, selectedHeroUids);
    syncHud();
  },
  onSelectHeroes() {},
  onSelectBattleSquad(squadId) {
    selectBattleSquad(squadId, false);
  },
  onRightClickBattleOrder(x, z, target) {
    if (!currentSnapshot || currentSnapshot.phase !== 'BATTLE' || !currentSnapshot.self.alive) return;
    if (currentPauseState && (currentPauseState.status === 'paused' || currentPauseState.status === 'resuming')) return;
    if (activeBattleSpellMode) return;
    if (!battleSelectedSquadId) return;
    playOrderSound(target?.targetKind);
    net.sendBattle({
      type: 'order_squad',
      squadId: battleSelectedSquadId,
      x,
      z,
      ...(target?.targetId ? { targetId: target.targetId } : {}),
      ...(target?.targetKind ? { targetKind: target.targetKind } : {}),
      ...(target?.targetSquadId ? { targetSquadId: target.targetSquadId } : {}),
    });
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
      (currentSnapshot.phase === 'BATTLE' && activeBattleSpellMode)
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
        info.ownerName!.startsWith('Перезахват:') ||
        info.ownerName!.startsWith('❤') ||
        info.ownerName!.startsWith('☠'));
    const ownerLine = info.ownerName
      ? `<div class="mot-owner" style="color:${info.ownerColor ?? '#fbbf24'}">${isRawStatus ? info.ownerName : `Владелец: ${info.ownerName}`}</div>`
      : `<div class="mot-owner" style="color:#94a3b8">Нейтральный объект</div>`;

    let actionHint = '';
    if (currentSnapshot.phase === 'BATTLE') {
      if (currentSnapshot.self.alive && battleSelectedSquadId) {
        if (isStructure) {
          const ownPrefix = `castle_${currentSnapshot.self.playerIndex}`;
          const ownTowerPrefix = `tower_${currentSnapshot.self.playerIndex}_`;
          const isOwn = info.objectId === ownPrefix || info.objectId.startsWith(ownTowerPrefix);
          actionHint = isOwn
            ? `<div class="mot-hint">ПКМ: ↩ Отряд ${battleSelectedSquadId} домой</div>`
            : `<div class="mot-hint">ПКМ: 🏰 Штурм Отрядом ${battleSelectedSquadId}</div>`;
        } else {
          actionHint = `<div class="mot-hint">ПКМ: 🚩 Захват и охрана Отрядом ${battleSelectedSquadId}</div>`;
        }
      }
    } else if (currentSnapshot.self.alive && resolveCurrentPlanningSquadId() !== null) {
      if (info.objectId === `castle_${currentSnapshot.self.playerIndex}`) {
        actionHint = '<div class="mot-hint">ПКМ: 🛡 Охрана базы</div>';
      } else if (!info.objectId.startsWith('tower_')) {
        actionHint = '<div class="mot-hint">ПКМ: Стартовая цель отряда</div>';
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
  onClickGround(x, z) {
    if (!currentSnapshot || currentSnapshot.phase !== 'BATTLE' || !activeBattleSpellMode) return;
    if (currentPauseState && (currentPauseState.status === 'paused' || currentPauseState.status === 'resuming')) return;
    sound.spell();
    net.sendBattle({ type: 'cast_spell', x, z });
    setTargeting(false);
  },
  onTargetingPreview(preview) {
    if (!preview) {
      targetPreviewEl.style.display = 'none';
      return;
    }
    const noCharges =
      currentSnapshot?.phase === 'BATTLE' &&
      !activeBattleSpellMode &&
      preview.mode !== 'spell' &&
      getBattleChargesLeft() <= 0;
    targetPreviewEl.className = `horn-cursor-tip mode-${preview.mode}${noCharges ? ' is-no-charge' : ''}`;
    const subText = noCharges ? '⚡ Нет зарядов приказов!' : preview.sub;
    targetPreviewEl.innerHTML = `<div class="hct-label">${preview.label}</div><div class="hct-sub">${subText}</div>`;
    targetPreviewEl.style.display = 'flex';
    const left = Math.min(window.innerWidth - 250, Math.max(12, preview.x + 18));
    const top = Math.min(window.innerHeight - 64, Math.max(12, preview.y - 54));
    targetPreviewEl.style.left = `${Math.round(left)}px`;
    targetPreviewEl.style.top = `${Math.round(top)}px`;
  },
  onRightClickWaypoint(target) {
    applyWaypointOrder(target, false);
  },
  onRightClickHero(heroUid) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    sound.click();
    net.sendPlanning({ type: 'move_to_bench', heroUid });
    selectedHeroUids.delete(heroUid);
  },
  onFieldDragState(heroUid, overBench) {
    planningHud.setBenchDropState(Boolean(heroUid), overBench);
  },
  onDropHeroToBench(heroUid) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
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
  lastBattleFrame = null;
  selectedHeroUids.clear();
  activeSquadId = null;
  (scene as { setPlanningActiveSquad?: (sq: SquadId | null) => void }).setPlanningActiveSquad?.(null);
  battleSelectedSquadId = null;
  inspectedUnit = null;
  activeBattleSpellMode = false;
  currentPauseState = null;
  planningHud.setPauseState(null);
  renderPauseOverlay();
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
  phaseBannerEl.style.display = 'none';
  if (phaseBannerTimer !== null) {
    window.clearTimeout(phaseBannerTimer);
    phaseBannerTimer = null;
  }
  minimap.hide();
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
        sound.click();
      }
      net.sendPlanning(cmd);
    },
    onSelectHero(uid) {
      activeSquadId = null;
      (scene as { setPlanningActiveSquad?: (sq: SquadId | null) => void }).setPlanningActiveSquad?.(null);
      selectedHeroUids = uid ? new Set([uid]) : new Set();
      if (uid) inspectedUnit = null;
      if (currentSnapshot) {
        scene.applySnapshot(currentSnapshot, selectedHeroUids);
        syncHud();
      }
    },
    onSelectHeroes() {},
    onSelectSquad(squadId) {
      selectSquad(squadId);
    },
    onSetSquadOrder(squadId, target) {
      setSquadOrderCmd(squadId, target);
    },
    onAssignSquad() {},
    onClearSquad() {},
    onToggleSelectHero() {},
    onToggleAppendWaypoint() {},
    onAssignWaypoint(target) {
      applyWaypointOrder(target, false);
    },
    onRemoveWaypointAt() {},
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
    onTogglePause() {
      sound.click();
      net.togglePause();
    },
    onToggleEdgePan() {
      edgePanEnabled = !edgePanEnabled;
      localStorage.setItem('co_edge_pan', edgePanEnabled ? '1' : '0');
      getSceneExtras().setEdgePanEnabled?.(edgePanEnabled);
      sound.click();
    },
    isEdgePanEnabled: () => edgePanEnabled,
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
    onSelectSquad(squadId) {
      selectBattleSquad(squadId, false);
    },
    onFocusSquad(squadId) {
      selectBattleSquad(squadId, true);
    },
    onToggleSpell() {
      setTargeting(!activeBattleSpellMode);
    },
    onEndBattleEarly() {
      sound.click();
      net.sendBattle({ type: 'end_battle_early' });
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

function setTargeting(active: boolean): void {
  activeBattleSpellMode = active;
  battleHud.setActiveMode(active ? 'spell' : null);
  if (!active || !currentSnapshot) {
    targetPreviewEl.style.display = 'none';
    scene.setTargetingMode(null);
    return;
  }
  const sp = SPELL_BY_FACTION[currentSnapshot.self.citadelFaction ?? currentSnapshot.self.synergies.spellFaction ?? 'light'];
  scene.setTargetingMode({
    kind: 'spell',
    radius: sp.radius,
    color: parseInt(sp.color.slice(1), 16),
  });
}

const minimap = new Minimap({
  onPanToWorld(x, z) {
    scene.focusWorldPoint?.(x, z);
  },
  onOrderAtWorld(x, z) {
    if (!currentSnapshot || currentSnapshot.phase !== 'BATTLE' || !currentSnapshot.self.alive) return;
    if (currentPauseState && (currentPauseState.status === 'paused' || currentPauseState.status === 'resuming')) return;
    if (!battleSelectedSquadId) return;
    sound.orderMove();
    net.sendBattle({ type: 'order_squad', squadId: battleSelectedSquadId, x, z });
  },
});

getSceneExtras().setEdgePanEnabled?.(edgePanEnabled);

window.setInterval(() => {
  if (currentSnapshot && currentSnapshot.phase === 'BATTLE') {
    minimap.update(currentSnapshot, lastBattleFrame, battleSelectedSquadId, getSceneExtras().getCameraMinimapState?.() ?? null);
  }
}, 120);

// Mount UI layers
uiRoot.appendChild(scene.floatingText.getElement());
uiRoot.appendChild(heroHoverTag.getElement());
uiRoot.appendChild(lobbyUi.getElement());
for (const el of planningHud.getElements()) {
  el.style.display = 'none';
  uiRoot.appendChild(el);
}
for (const el of battleHud.getElements()) uiRoot.appendChild(el);
uiRoot.appendChild(minimap.getElement());
uiRoot.appendChild(artifactModal.getElement());
uiRoot.appendChild(onboarding.getElement());
uiRoot.appendChild(popover.getElement());
uiRoot.appendChild(targetPreviewEl);
uiRoot.appendChild(mapObjTipEl);
uiRoot.appendChild(phaseBannerEl);
uiRoot.appendChild(pauseOverlayEl);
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

  if (
    (e.code === 'F9' || e.code === 'Pause' || e.code === 'KeyP') &&
    currentSnapshot.phase !== 'GAME_OVER' &&
    currentSnapshot.self.alive
  ) {
    e.preventDefault();
    sound.click();
    net.togglePause();
    return;
  }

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
    if (activeBattleSpellMode) {
      setTargeting(false);
      return;
    }
    if (selectedHeroUids.size > 0 || inspectedUnit || activeSquadId !== null) {
      activeSquadId = null;
      (scene as { setPlanningActiveSquad?: (sq: SquadId | null) => void }).setPlanningActiveSquad?.(null);
      selectedHeroUids.clear();
      inspectedUnit = null;
      scene.applySnapshot(currentSnapshot, selectedHeroUids);
      syncHud();
    }
    return;
  }

  if (currentSnapshot.phase === 'PLANNING' && currentSnapshot.self.alive) {
    if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') {
      const squadId = Number(e.code.slice(5)) as SquadId;
      e.preventDefault();
      selectSquad(squadId);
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
    if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') {
      const squadId = Number(e.code.slice(5)) as SquadId;
      const now = performance.now();
      const focus = lastBattleSquadTapId === squadId && now - lastBattleSquadTapMs < 350;
      lastBattleSquadTapId = squadId;
      lastBattleSquadTapMs = now;
      selectBattleSquad(squadId, focus);
    } else if (e.code === 'KeyR') {
      setTargeting(!activeBattleSpellMode);
    }
  }
});

// Wire WebSocket events
net.onStatus((ok) => {
  if (!ok) showToast('Соединение потеряно, переподключение...', 'warn');
});

net.onMessage((msg) => {
  if (msg.type === 'pause_state') {
    const prevStatus = currentPauseState?.status ?? 'running';
    currentPauseState = msg.pause;
    if (prevStatus !== msg.pause.status) {
      if (msg.pause.status === 'paused' || msg.pause.status === 'counting_down') sound.pauseCue(true);
      else if (msg.pause.status === 'running') sound.pauseCue(false);
    }
    planningHud.setPauseState(currentPauseState);
    renderPauseOverlay();
    if (currentSnapshot) syncHud();
    return;
  }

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
        lastBattleFrame = null;
        activeSquadId = null;
        (scene as { setPlanningActiveSquad?: (sq: SquadId | null) => void }).setPlanningActiveSquad?.(null);
        selectedHeroUids.clear();
        activeBattleSpellMode = false;
        battleSelectedSquadId = null;
        const aliveSqIds: SquadId[] = ([2, 1, 3] as SquadId[]).filter((id) =>
          currentSnapshot!.self.heroes.some((h) => h.slotIndex !== null && h.squadId === id),
        );
        if (aliveSqIds.length > 0 && currentSnapshot.self.alive) {
          battleSelectedSquadId = aliveSqIds[0];
        }
        battleHud.setSelectedSquad(battleSelectedSquadId);
        scene.setBattleSelectedSquad?.(battleSelectedSquadId);
        minimap.show();
        onboarding.close();
        battleHud.clearLogs();
        sound.roundBanner();
        showPhaseBanner(`⚔ РАУНД ${currentSnapshot.round} — В БОЙ!`, '1–3: отряд • ПКМ: приказ • R: магия');
        if (currentSnapshot.self.alive) {
          getSceneExtras().focusBattleOpening?.(currentSnapshot.self.playerIndex, currentSnapshot);
        }
      } else if (currentSnapshot.phase === 'GAME_OVER') {
        lastBattleFrame = null;
        activeSquadId = null;
        (scene as { setPlanningActiveSquad?: (sq: SquadId | null) => void }).setPlanningActiveSquad?.(null);
        battleSelectedSquadId = null;
        minimap.hide();
        currentPauseState = null;
        planningHud.setPauseState(null);
        renderPauseOverlay();
        viewingGameOver = true;
        sound.victory();
        onboardingOfferedForMatch = false;
        spectatePlayerId = null;
        prevSelfAlive = true;
        net.clearSavedRoom();
      } else {
        minimap.hide();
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
        setTargeting(false);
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
    renderPauseOverlay();
    battleHud.updateFromSnapshot(currentSnapshot);
    if (currentSnapshot.phase === 'GAME_OVER') {
      battleHud.updateGameOverLobbyHint(currentLobby, net.playerId);
    }
    syncArtifactModal();
    return;
  }

  if (msg.type === 'battle_frame' && currentSnapshot) {
    lastBattleFrame = msg.frame;
    if (currentSnapshot.self.alive) {
      const curLive = battleSelectedSquadId
        ? msg.frame.squads?.find(
            (s) => s.playerId === currentSnapshot!.self.id && s.squadId === battleSelectedSquadId && s.aliveUnitCount > 0,
          )
        : undefined;
      if (!curLive) {
        const nextLive = msg.frame.squads?.find(
          (s) => s.playerId === currentSnapshot!.self.id && s.aliveUnitCount > 0,
        );
        battleSelectedSquadId = nextLive?.squadId ?? null;
        battleHud.setSelectedSquad(battleSelectedSquadId);
        scene.setBattleSelectedSquad?.(battleSelectedSquadId);
      }
    }
    scene.applyBattleFrame(msg.frame, battleSelectedSquadId);
    planningHud.updateLiveBattleStats(msg.frame);
    battleHud.updateFromBattleFrame(currentSnapshot, msg.frame);
    minimap.update(currentSnapshot, msg.frame, battleSelectedSquadId, getSceneExtras().getCameraMinimapState?.() ?? null);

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
        getSceneExtras().triggerCameraShake?.(0.35);
        battleHud.pushLog(`⚡ Обелиск ударил (-${Math.round(ev.amount ?? 0)} HP)`);
      } else if (ev.type === 'damage_num' && ev.isCrit) {
        getSceneExtras().triggerCritFlash?.(ev.x, ev.z);
      } else if (ev.type === 'charge_gain' && ev.playerId === currentSnapshot.self.id) {
        sound.chargeGain();
        battleHud.flashChargeGain();
        battleHud.pushLog('⚡ +1 заряд приказа за захват!');
        scene.floatingText.spawn(ev.text ?? '+1⚡ Приказ', ev.x, 4.4, ev.z, {
          color: '#fde047',
          size: 'lg',
          duration: 1.6,
        });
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
        getSceneExtras().triggerCameraShake?.(1.2);
        battleHud.pushLog(`🔥 Замок разрушен!`);
      } else if (ev.type === 'object_captured' && ev.text) {
        sound.coin();
        battleHud.pushLog(ev.text);
      } else if (ev.type === 'gold_gain' && ev.playerId === currentSnapshot.self.id) {
        sound.coin();
        battleHud.pushLog(`🪙 Обелиск принёс ${ev.text}`);
      } else if (ev.type === 'squad_order' && ev.playerId === currentSnapshot.self.id && ev.text) {
        battleHud.pushLog(ev.text);
        scene.floatingText.spawn(ev.text, ev.x, 3.8, ev.z, {
          color: ev.color ?? '#38bdf8',
          size: 'lg',
          duration: 1.5,
        });
      } else if (ev.type === 'spell_cast') {
        sound.spell();
        getSceneExtras().triggerCameraShake?.(0.55);
        battleHud.pushLog(ev.text ?? '✨ Применена глобальная магия!');
        scene.floatingText.spawn(ev.text ?? '✨ МАГИЯ!', ev.x, 7.2, ev.z, {
          color: ev.color ?? '#fde047',
          size: 'lg',
          duration: 1.9,
        });
      } else if (ev.type === 'explosion' && ev.text) {
        battleHud.pushLog(ev.text);
        getSceneExtras().triggerCameraShake?.(0.7);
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

import './ui/styles.css';
import { BALANCE, SPELL_BY_FACTION } from '@crown/data';
import { SoundEngine } from './audio.js';
import type { ClientSnapshot, InspectedUnitInfo, LobbyState } from './clientTypes.js';
import { NetClient } from './net.js';
import { preloadManifestModels } from './scene/ModelLoader.js';
import { generateHeroPortraits, refreshHeroPortraits } from './scene/PortraitRenderer.js';
import { SceneManager } from './scene/SceneManager.js';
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
const heroPortraits = generateHeroPortraits();
const popover = new HoverPopover();
const heroHoverTag = new HeroHoverTag(heroPortraits);

let currentLobby: LobbyState | null = null;
let currentSnapshot: ClientSnapshot | null = null;
let selectedHeroUid: string | null = null;
let inspectedUnit: InspectedUnitInfo | null = null;
let activeBattleTargetMode: 'horn' | 'spell' | null = null;
let cameraCenteredForPlayer = false;
let prevPhase: string = 'LOBBY';
// Disable browser right-click context menu globally across the entire game window
window.addEventListener('contextmenu', (e) => e.preventDefault());

let pendingQuickPlayCount: (2 | 3 | 4) | null = null;
let lastSeenMergeSeq = 0;
let onboardingOfferedForMatch = false;

const toastContainer = document.createElement('div');
toastContainer.className = 'toast-container';

const targetPreviewEl = document.createElement('div');
targetPreviewEl.className = 'horn-cursor-tip';
targetPreviewEl.style.display = 'none';

const hintBar = document.createElement('div');
hintBar.className = 'hint-bar';
hintBar.textContent =
  'WASD: Камера / Маршрут героя • ПКМ по герою: В резерв • ПКМ по карте: Маршрут • Q/E: Поворот • C: Замок • T: Танец • Space: Обелиск • R: Реролл • F: Ратуша • B: Резерв • X: Продать • G: Готов • Tab: Эволюция';

function isBlockedBenchPlacement(heroUid: string, slotIndex: number): boolean {
  if (!currentSnapshot) return false;
  const hero = currentSnapshot.self.heroes.find((h) => h.uid === heroUid);
  if (!hero || hero.slotIndex !== null) return false;
  const occupied = currentSnapshot.self.heroes.some((h) => h.slotIndex === slotIndex);
  if (occupied) return false;
  const hardCap = BALANCE.townHall.maxUnits[currentSnapshot.self.townHallLevel] ?? 3;
  const fieldCount = currentSnapshot.self.heroes.filter((h) => h.slotIndex !== null).length;
  return fieldCount >= hardCap;
}

function showToast(text: string, level: 'info' | 'warn' | 'error' = 'info'): void {
  const el = document.createElement('div');
  el.className = `toast ${level}`;
  el.textContent = text;
  toastContainer.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function syncHud(): void {
  if (!currentSnapshot) return;
  battleHud.setMeterSuppressed(Boolean(inspectedUnit) && currentSnapshot.phase === 'BATTLE');
  planningHud.update(currentSnapshot, selectedHeroUid, inspectedUnit);
}

const scene = new SceneManager(canvasRoot, {
  onSelectHero(uid) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    selectedHeroUid = uid;
    if (uid) inspectedUnit = null;
    sound.click();
    scene.applySnapshot(currentSnapshot, selectedHeroUid);
    syncHud();
  },
  onHoverUnit(info, sx, sy) {
    if (info && currentSnapshot && (currentSnapshot.phase === 'PLANNING' || currentSnapshot.phase === 'BATTLE')) {
      heroHoverTag.show(info, currentSnapshot, sx, sy);
    } else {
      heroHoverTag.hide();
    }
  },
  onInspectUnit(info) {
    inspectedUnit = info;
    if (info && !info.isEnemy && currentSnapshot?.phase === 'PLANNING') {
      selectedHeroUid = info.heroUid;
      inspectedUnit = null;
    } else if (info) {
      selectedHeroUid = null;
    }
    if (currentSnapshot) {
      scene.applySnapshot(currentSnapshot, selectedHeroUid);
      syncHud();
    }
  },
  onPlaceHero(heroUid, slotIndex) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    selectedHeroUid = heroUid;
    inspectedUnit = null;
    sound.click();
    net.sendPlanning({ type: 'place_hero', heroUid, slotIndex });
  },
  onClickSlot(slotIndex) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    if (selectedHeroUid) {
      if (isBlockedBenchPlacement(selectedHeroUid, slotIndex)) {
        sound.click();
        planningHud.triggerFieldFullWarning();
        return;
      }
      sound.click();
      net.sendPlanning({ type: 'place_hero', heroUid: selectedHeroUid, slotIndex });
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
  onRightClickGround(x, z) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING' || !selectedHeroUid) return;
    const corner = currentSnapshot.map.corners[currentSnapshot.self.playerIndex];
    if (!corner) return;
    const n = currentSnapshot.map.playerCount;
    const leftIdx = (currentSnapshot.self.playerIndex + 1) % n;
    const rightIdx = n === 2 ? leftIdx : (currentSnapshot.self.playerIndex - 1 + n) % n;
    const distObelisk = Math.hypot(x, z);
    const candidates: Array<{ route: 'center' | 'left' | 'right' | 'guard'; d: number }> = [
      { route: 'center', d: distObelisk <= 11 ? distObelisk * 0.55 : distObelisk },
      { route: 'guard', d: Math.hypot(x - corner.castlePos.x, z - corner.castlePos.z) },
      {
        route: 'left',
        d: Math.hypot(x - currentSnapshot.map.corners[leftIdx].castlePos.x, z - currentSnapshot.map.corners[leftIdx].castlePos.z),
      },
    ];
    if (n >= 3) {
      candidates.push({
        route: 'right',
        d: Math.hypot(x - currentSnapshot.map.corners[rightIdx].castlePos.x, z - currentSnapshot.map.corners[rightIdx].castlePos.z),
      });
    }
    candidates.sort((a, b) => a.d - b.d);
    const chosen = candidates[0].route;
    sound.click();
    net.sendPlanning({ type: 'set_route', heroUid: selectedHeroUid, route: chosen });
  },
  onRightClickHero(heroUid) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    sound.click();
    net.sendPlanning({ type: 'move_to_bench', heroUid });
    if (selectedHeroUid === heroUid) selectedHeroUid = null;
  },
  onFieldDragState(heroUid, overBench) {
    planningHud.setBenchDropState(Boolean(heroUid), overBench);
  },
  onDropHeroToBench(heroUid) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    sound.click();
    net.sendPlanning({ type: 'move_to_bench', heroUid });
    if (selectedHeroUid === heroUid) selectedHeroUid = null;
  },
});

(window as unknown as { __CROWN_STATS__?: () => ReturnType<SceneManager['getMemoryStats']> }).__CROWN_STATS__ = () =>
  scene.getMemoryStats();

function leaveToMainMenu(skipConfirm = false): void {
  const hasOtherHumans = Boolean(
    currentSnapshot &&
      currentSnapshot.phase !== 'GAME_OVER' &&
      currentSnapshot.players.some((p) => !p.isBot && p.id !== currentSnapshot!.self.id && p.alive),
  );
  if (!skipConfirm && hasOtherHumans) {
    if (!window.confirm('Покинуть матч с друзьями? Вашим замком продолжит управлять бот.')) return;
  }

  sound.click();
  net.leaveRoom();
  currentLobby = null;
  currentSnapshot = null;
  selectedHeroUid = null;
  inspectedUnit = null;
  activeBattleTargetMode = null;
  cameraCenteredForPlayer = false;
  prevPhase = 'LOBBY';
  pendingQuickPlayCount = null;
  lastSeenMergeSeq = 0;
  onboardingOfferedForMatch = false;

  popover.hide();
  heroHoverTag.hide();
  onboarding.close();
  planningHud.hideAll();
  battleHud.hideAll();
  artifactModal.update(null, false);
  scene.enterLobbyMode();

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
  onToggleBot: (slotIndex) => {
    sound.click();
    net.toggleBot(slotIndex);
  },
  onStartMatch: () => {
    sound.horn();
    net.startMatch();
  },
  onLeaveRoom: () => leaveToMainMenu(true),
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
      net.sendPlanning(cmd);
    },
    onSelectHero(uid) {
      selectedHeroUid = uid;
      if (uid) inspectedUnit = null;
      if (currentSnapshot) {
        scene.applySnapshot(currentSnapshot, selectedHeroUid);
        syncHud();
      }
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
      if (currentSnapshot) scene.focusCastle(currentSnapshot.self.playerIndex, currentSnapshot);
    },
    onEmoteDance() {
      sound.click();
      net.sendEmoteDance();
    },
    onOpenOnboarding() {
      onboarding.showTour(0);
    },
    onLeaveMatch() {
      leaveToMainMenu(false);
    },
    onBenchDragMove(heroUid, clientX, clientY) {
      const res = scene.previewBenchDrag(clientX, clientY, Boolean(heroUid));
      if (!heroUid && currentSnapshot) {
        scene.applySnapshot(currentSnapshot, selectedHeroUid);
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
      selectedHeroUid = heroUid;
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
      sound.horn();
      net.restartMatch();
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
    const sp = SPELL_BY_FACTION[currentSnapshot.self.synergies.dominantFaction];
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
uiRoot.appendChild(toastContainer);
uiRoot.appendChild(hintBar);

// Global hotkeys using physical e.code so Russian keyboard layout works cleanly
window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (!currentSnapshot) return;

  if (e.code === 'KeyC') {
    scene.focusCastle(currentSnapshot.self.playerIndex, currentSnapshot);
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
    if (selectedHeroUid || inspectedUnit) {
      selectedHeroUid = null;
      inspectedUnit = null;
      scene.applySnapshot(currentSnapshot, null);
      syncHud();
    }
    return;
  }

  if (currentSnapshot.phase === 'PLANNING' && currentSnapshot.self.alive) {
    if (selectedHeroUid && (e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyD' || e.code === 'KeyS')) {
      const routeByKey: Record<string, 'center' | 'left' | 'right' | 'guard'> = {
        KeyW: 'center',
        KeyA: 'left',
        KeyD: 'right',
        KeyS: 'guard',
      };
      const route = routeByKey[e.code];
      if (route) {
        sound.click();
        net.sendPlanning({ type: 'set_route', heroUid: selectedHeroUid, route });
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
    if (e.code === 'KeyB' && selectedHeroUid) {
      const h = currentSnapshot.self.heroes.find((it) => it.uid === selectedHeroUid);
      if (h && h.slotIndex !== null) {
        sound.click();
        net.sendPlanning({ type: 'move_to_bench', heroUid: h.uid });
      }
      return;
    }
    if ((e.code === 'KeyX' || e.code === 'Delete' || e.code === 'Backspace') && selectedHeroUid) {
      e.preventDefault();
      sound.coin();
      net.sendPlanning({ type: 'sell_hero', heroUid: selectedHeroUid });
      selectedHeroUid = null;
      syncHud();
      return;
    }
    if (e.code === 'Tab') {
      e.preventDefault();
      const evos = currentSnapshot.self.heroes.filter(
        (h) => (h.star >= 2 && !h.tier2Branch) || (h.star >= 3 && !h.tier3Branch),
      );
      if (evos.length > 0) {
        const curIdx = evos.findIndex((h) => h.uid === selectedHeroUid);
        const next = evos[(curIdx + 1) % evos.length];
        selectedHeroUid = next.uid;
        inspectedUnit = null;
        sound.click();
        scene.applySnapshot(currentSnapshot, selectedHeroUid);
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
      lobbyUi.show();
      lobbyUi.renderRoom(currentLobby, net.playerId);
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
      inspectedUnit = null;
      if (currentSnapshot.phase === 'BATTLE') {
        selectedHeroUid = null;
        onboarding.close();
        battleHud.clearLogs();
        sound.horn();
      } else if (currentSnapshot.phase === 'GAME_OVER') {
        sound.victory();
        onboardingOfferedForMatch = false;
        net.clearSavedRoom();
      }
      prevPhase = currentSnapshot.phase;
    }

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
        showToast(`★ Слияние! Герой улучшен до ${'★'.repeat(mergedHero.star)}`, 'info');
        if (
          currentSnapshot.phase === 'PLANNING' &&
          ((mergedHero.star >= 2 && !mergedHero.tier2Branch) ||
            (mergedHero.star >= 3 && !mergedHero.tier3Branch))
        ) {
          selectedHeroUid = mergedHero.uid;
          inspectedUnit = null;
        }
      }
    }

    if (selectedHeroUid && !currentSnapshot.self.heroes.some((h) => h.uid === selectedHeroUid)) {
      selectedHeroUid = null;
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

    scene.applySnapshot(currentSnapshot, selectedHeroUid);
    syncHud();
    battleHud.updateFromSnapshot(currentSnapshot);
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
      } else if (ev.type === 'heal_pulse' && ev.playerId === currentSnapshot.self.id) {
        sound.heal();
      }
    }
  }
});

net.connect();

preloadManifestModels().then((loadedIds) => {
  if (loadedIds.length === 0) return;
  refreshHeroPortraits(heroPortraits, loadedIds);
  scene.refreshCustomModels(selectedHeroUid);
  planningHud.invalidate();
  syncHud();
});

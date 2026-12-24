import './ui/styles.css';
import { SPELL_BY_FACTION } from '@crown/data';
import { SoundEngine } from './audio.js';
import type { ClientSnapshot, LobbyState } from './clientTypes.js';
import { NetClient } from './net.js';
import { generateHeroPortraits } from './scene/PortraitRenderer.js';
import { SceneManager } from './scene/SceneManager.js';
import { ArtifactModal } from './ui/ArtifactModal.js';
import { BattleHUD } from './ui/BattleHUD.js';
import { LobbyUI } from './ui/LobbyUI.js';
import { PlanningHUD } from './ui/PlanningHUD.js';

const canvasRoot = document.getElementById('canvas-root')!;
const uiRoot = document.getElementById('ui-root')!;

const sound = new SoundEngine();
const net = new NetClient();
const heroPortraits = generateHeroPortraits();

let currentLobby: LobbyState | null = null;
let currentSnapshot: ClientSnapshot | null = null;
let selectedHeroUid: string | null = null;
let activeBattleTargetMode: 'horn' | 'spell' | null = null;
let cameraCenteredForPlayer = false;
let prevPhase: string = 'LOBBY';
let pendingQuickPlay = false;
let lastSeenMergeSeq = 0;

const toastContainer = document.createElement('div');
toastContainer.className = 'toast-container';

const hintBar = document.createElement('div');
hintBar.className = 'hint-bar';
hintBar.textContent = 'Камера: WASD / ЛКМ по земле / ПКМ • Поворот: Q/E • Зум: колесо • Замок: C • Обелиск: Space • Бой: [1] Рог / [2] Магия';

function showToast(text: string, level: 'info' | 'warn' | 'error' = 'info'): void {
  const el = document.createElement('div');
  el.className = `toast ${level}`;
  el.textContent = text;
  toastContainer.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

const scene = new SceneManager(canvasRoot, {
  onSelectHero(uid) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    selectedHeroUid = uid;
    sound.click();
    scene.applySnapshot(currentSnapshot, selectedHeroUid);
    planningHud.update(currentSnapshot, selectedHeroUid);
  },
  onPlaceHero(heroUid, slotIndex) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    selectedHeroUid = heroUid;
    sound.click();
    net.sendPlanning({ type: 'place_hero', heroUid, slotIndex });
  },
  onClickSlot(slotIndex) {
    if (!currentSnapshot || currentSnapshot.phase !== 'PLANNING') return;
    if (selectedHeroUid) {
      sound.click();
      net.sendPlanning({ type: 'place_hero', heroUid: selectedHeroUid, slotIndex });
    }
  },
  onClickGround(x, z) {
    if (!currentSnapshot || currentSnapshot.phase !== 'BATTLE' || !activeBattleTargetMode) return;
    if (activeBattleTargetMode === 'horn') {
      sound.horn();
      net.sendBattle({ type: 'cast_horn', x, z });
    } else {
      sound.spell();
      net.sendBattle({ type: 'cast_spell', x, z });
    }
    setTargeting(null);
  },
});

(window as unknown as { __CROWN_STATS__?: () => ReturnType<SceneManager['getMemoryStats']> }).__CROWN_STATS__ = () =>
  scene.getMemoryStats();

const lobbyUi = new LobbyUI({
  onCreateRoom: (name, count) => {
    pendingQuickPlay = false;
    sound.click();
    net.createRoom(name, count);
  },
  onQuickPlay: (name) => {
    pendingQuickPlay = true;
    sound.horn();
    net.createRoom(name, 3);
  },
  onJoinRoom: (code, name) => {
    pendingQuickPlay = false;
    sound.click();
    net.joinRoom(code, name);
  },
  onToggleBot: (slotIndex) => {
    sound.click();
    net.toggleBot(slotIndex);
  },
  onStartMatch: () => {
    sound.horn();
    net.startMatch();
  },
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
      if (currentSnapshot) {
        scene.applySnapshot(currentSnapshot, selectedHeroUid);
        planningHud.update(currentSnapshot, selectedHeroUid);
      }
    },
    onToggleMute() {
      sound.muted = !sound.muted;
      if (currentSnapshot) planningHud.update(currentSnapshot, selectedHeroUid);
    },
    onFocusCastle() {
      if (currentSnapshot) scene.focusCastle(currentSnapshot.self.playerIndex, currentSnapshot);
    },
    isMuted: () => sound.muted,
  },
  heroPortraits,
);

const artifactModal = new ArtifactModal((artifactId) => {
  sound.coin();
  net.sendPlanning({ type: 'pick_draft_artifact', artifactId });
});

const battleHud = new BattleHUD(
  {
    onSelectTargeting(mode) {
      setTargeting(mode);
    },
    onRestart() {
      sound.horn();
      net.restartMatch();
    },
  },
  heroPortraits,
);

function setTargeting(mode: 'horn' | 'spell' | null): void {
  activeBattleTargetMode = mode;
  battleHud.setActiveMode(mode);
  if (!mode || !currentSnapshot) {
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

// Mount UI layers (floating damage numbers below modals/HUD panels)
uiRoot.appendChild(scene.floatingText.getElement());
uiRoot.appendChild(lobbyUi.getElement());
for (const el of planningHud.getElements()) {
  el.style.display = 'none';
  uiRoot.appendChild(el);
}
for (const el of battleHud.getElements()) uiRoot.appendChild(el);
uiRoot.appendChild(artifactModal.getElement());
uiRoot.appendChild(toastContainer);
uiRoot.appendChild(hintBar);

// Global hotkeys using physical e.code so Russian keyboard layout works cleanly
window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.code === 'KeyC' && currentSnapshot) {
    scene.focusCastle(currentSnapshot.self.playerIndex, currentSnapshot);
    return;
  }
  if (!currentSnapshot || currentSnapshot.phase !== 'BATTLE') return;
  if (e.code === 'Digit1') {
    setTargeting(activeBattleTargetMode === 'horn' ? null : 'horn');
  } else if (e.code === 'Digit2') {
    setTargeting(activeBattleTargetMode === 'spell' ? null : 'spell');
  }
});

// Wire WebSocket events
net.onStatus((ok) => {
  if (!ok) showToast('Соединение потеряно, переподключение...', 'warn');
});

net.onMessage((msg) => {
  if (msg.type === 'toast') {
    showToast(msg.text, msg.level);
    return;
  }

  if (msg.type === 'joined') {
    currentLobby = msg.lobby;
    if (pendingQuickPlay && currentLobby.hostPlayerId === msg.playerId && !currentLobby.started) {
      pendingQuickPlay = false;
      net.toggleBot(1);
      net.toggleBot(2);
      setTimeout(() => net.startMatch(), 60);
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
      if (currentSnapshot.phase === 'BATTLE') {
        selectedHeroUid = null;
        battleHud.clearLogs();
        sound.horn();
      } else if (currentSnapshot.phase === 'GAME_OVER') {
        sound.victory();
      }
      prevPhase = currentSnapshot.phase;
    }

    // Auto-select newly merged hero so the player immediately sees its free A/B evolution branch!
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
        }
      }
    }

    if (selectedHeroUid && !currentSnapshot.self.heroes.some((h) => h.uid === selectedHeroUid)) {
      selectedHeroUid = null;
    }

    scene.applySnapshot(currentSnapshot, selectedHeroUid);
    planningHud.update(currentSnapshot, selectedHeroUid);
    battleHud.updateFromSnapshot(currentSnapshot);
    artifactModal.update(
      currentSnapshot.self.pendingDraft,
      currentSnapshot.phase === 'PLANNING' && currentSnapshot.self.alive,
    );
    return;
  }

  if (msg.type === 'battle_frame' && currentSnapshot) {
    scene.applyBattleFrame(msg.frame);
    planningHud.updateLiveBattleStats(msg.frame);
    battleHud.updateFromBattleFrame(currentSnapshot, msg.frame);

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
        battleHud.pushLog(`🛡 Щит замка (лимит -25 HP)`);
      } else if (ev.type === 'player_eliminated') {
        sound.boom();
        battleHud.pushLog(`🔥 Замок разрушен!`);
      } else if (ev.type === 'gold_gain' && ev.playerId === currentSnapshot.self.id) {
        sound.coin();
        battleHud.pushLog(`🪙 Обелиск принёс ${ev.text}`);
      } else if (ev.type === 'heal_pulse' && ev.playerId === currentSnapshot.self.id) {
        sound.heal();
      }
    }
  }
});

net.connect();

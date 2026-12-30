import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { BALANCE, HERO_MAP, MAP_OBJECT_MAP, PLAYER_COLORS } from '@crown/data';
import type { WaypointTarget } from '@crown/data';
import type { BattleFrame, ClientSnapshot, InspectedUnitInfo, MapObjectRuntimeState } from '../clientTypes.js';
import { CastleManager } from './CastleMesh.js';
import { EffectsManager } from './EffectsManager.js';
import { FloatingTextManager } from './FloatingTextManager.js';
import { MapMesh } from './MapMesh.js';
import { UnitManager } from './UnitMesh.js';
import {
  CURSOR_ENEMY_INSPECT,
  CURSOR_HELP_INFO,
  CURSOR_ORDER_TARGET,
  CURSOR_SQUAD_ADD,
  CURSOR_SQUAD_SELECT,
  CURSOR_UNIT_SELECT,
} from '../ui/cursors.js';

export interface SceneCallbacks {
  onSelectHero: (heroUid: string | null) => void;
  onSelectHeroes: (heroUids: string[], additive: boolean) => void;
  onInspectUnit: (info: InspectedUnitInfo | null) => void;
  onPlaceHero: (heroUid: string, slotIndex: number) => void;
  onClickSlot: (slotIndex: number) => void;
  onClickGround: (
    x: number,
    z: number,
    target?: { targetId: string; targetKind: 'unit' | 'tower' | 'castle' | 'map_object' },
  ) => void;
  onTargetingPreview?: (
    preview: { mode: 'rally' | 'siege' | 'focus' | 'spell'; label: string; sub: string; x: number; y: number } | null,
  ) => void;
  onRightClickWaypoint?: (target: WaypointTarget, appendSecond: boolean) => void;
  onRightClickHero?: (heroUid: string) => void;
  onFieldDragState?: (heroUid: string | null, overBench: boolean) => void;
  onDropHeroToBench?: (heroUid: string) => void;
  onHoverUnit?: (info: InspectedUnitInfo | null, screenX: number, screenY: number) => void;
  onHoverMapObject?: (
    info: { objectId: string; name: string; ownerName: string | null; ownerColor: string | null; description: string } | null,
    screenX: number,
    screenY: number,
  ) => void;
}

export class SceneManager {
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private obeliskLight: THREE.PointLight;
  private mapMesh: MapMesh;
  private castles: CastleManager;
  private units: UnitManager;
  private effects: EffectsManager;
  public readonly floatingText: FloatingTextManager;
  private callbacks: SceneCallbacks;

  private desiredTarget = new THREE.Vector3(0, 0, 12);
  private currentTarget = new THREE.Vector3(0, 0, 12);
  private desiredYaw = 0;
  private currentYaw = 0;
  private desiredDist = 98;
  private currentDist = 98;
  private camPitch = 0.80;
  private shakeIntensity = 0;

  private codes = new Set<string>();
  private isPanDragging = false;
  private isBoxSelecting = false;
  private boxSelectEl: HTMLDivElement;
  private dragHeroUid: string | null = null;
  private dragMoved = false;
  private downMouse = { x: 0, y: 0 };
  private lastMouse = { x: 0, y: 0 };
  private lastPointerClient = { x: 0, y: 0 };
  private pointerOnCanvas = false;
  private lastHoverRefreshMs = 0;
  private downButton = -1;
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private mouseNdc = new THREE.Vector2();
  private targetingMode: { kind: 'horn' | 'spell'; radius: number; color: number } | null = null;
  private appendWaypointMode = false;
  private lastSnapshot: ClientSnapshot | null = null;
  private lastBattleFrame: BattleFrame | null = null;
  private timeSec = 0;
  private lastFrameTime = performance.now();
  private rafId = 0;
  private currentPhase: ClientSnapshot['phase'] = 'LOBBY';
  private selectedHeroUids = new Set<string>();
  private lastMergeSeq = 0;
  private obeliskState = {
    ownerPlayerIndex: null as number | null,
    capturingPlayerIndex: null as number | null,
    progress: 0,
    contested: false,
  };
  private mapObjectStatesLive: MapObjectRuntimeState[] = [];
  private playerIndexById = new Map<string, number>();

  constructor(container: HTMLElement, callbacks: SceneCallbacks) {
    this.callbacks = callbacks;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x09131c);
    this.scene.fog = new THREE.FogExp2(0x0e202e, 0.0036);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.34;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.5, 560);

    // === Cinematic Twilight Dark-Fantasy 3-Point Lighting ===
    const hemi = new THREE.HemisphereLight(0x7cb2da, 0x16222a, 0.56);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xd6ebff, 1.5);
    sun.position.set(46, 68, 32);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 12;
    sun.shadow.camera.far = 260;
    const d = 80;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.045;
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0xffae66, 0.72);
    rim.position.set(-48, 34, -40);
    this.scene.add(rim);

    this.obeliskLight = new THREE.PointLight(0x38bdf8, 5.0, 28, 1.6);
    this.obeliskLight.position.set(0, 6.2, 0);
    this.scene.add(this.obeliskLight);

    // === Selective UnrealBloomPass (half-resolution) for runes, crystals, flames & spells ONLY ===
    this.composer = new EffectComposer(this.renderer);
    this.composer.setSize(window.innerWidth, window.innerHeight);
    this.composer.setPixelRatio(dpr);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.floor(window.innerWidth * 0.5)), Math.max(1, Math.floor(window.innerHeight * 0.5))),
      0.28,
      0.46,
      1.15,
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.mapMesh = new MapMesh();
    this.castles = new CastleManager();
    this.units = new UnitManager();
    this.effects = new EffectsManager();
    this.floatingText = new FloatingTextManager();

    this.effects.onScreenShake = (intensity) => {
      this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    };
    this.units.onUnitHit = (x, z, color) => {
      this.effects.spawnBurst(x, 1.1, z, color, 3, 3.2, 8, 0.3);
    };
    this.units.onUnitDied = (x, z, color, isBig) => {
      this.effects.spawnBurst(x, 1.0, z, color, isBig ? 14 : 7, isBig ? 6.5 : 4, 7, isBig ? 0.8 : 0.5);
    };
    this.castles.onLowHpSmoke = (x, z) => {
      this.effects.spawnBurst(x, 4.5, z, 0x334155, 1, 1.6, -2.8, 1.4);
    };

    this.scene.add(this.mapMesh.group);
    this.scene.add(this.castles.group);
    this.scene.add(this.units.group);
    this.scene.add(this.effects.group);

    this.boxSelectEl = document.createElement('div');
    this.boxSelectEl.className = 'rts-selection-box';
    this.boxSelectEl.style.display = 'none';
    container.appendChild(this.boxSelectEl);

    this.bindEvents();
    this.updateCameraTransform();
    this.loop();
  }

  public setAppendWaypointMode(active: boolean): void {
    this.appendWaypointMode = active;
  }

  public setTargetingMode(mode: { kind: 'horn' | 'spell'; radius: number; color: number } | null): void {
    this.targetingMode = mode;
    if (!mode) {
      this.effects.setReticle(false);
      this.callbacks.onTargetingPreview?.(null);
    }
  }

  private resolveHornHover(clientX: number, clientY: number): {
    mode: 'rally' | 'siege' | 'focus';
    color: number;
    radius: number;
    x: number;
    z: number;
    targetId?: string;
    targetKind?: 'unit' | 'tower' | 'castle' | 'map_object';
    label: string;
    sub: string;
  } | null {
    this.updateMouseNdc(clientX, clientY);
    this.raycaster.setFromCamera(this.mouseNdc, this.camera);
    const selfIdx = this.lastSnapshot?.self.playerIndex ?? -1;

    const bHits = this.raycaster.intersectObjects(this.units.getPickableUnits('BATTLE'), false);
    if (bHits.length > 0) {
      const info = bHits[0].object.userData.inspectInfo as InspectedUnitInfo | undefined;
      if (info && info.isEnemy && info.unitId) {
        const liveU = this.lastBattleFrame?.units.find((u) => u.id === info.unitId && u.alive);
        if (liveU) {
          const heroName = HERO_MAP[liveU.heroDefId]?.name ?? 'враг';
          return {
            mode: 'focus',
            color: 0xef4444,
            radius: 2.4,
            x: liveU.x,
            z: liveU.z,
            targetId: liveU.id,
            targetKind: 'unit',
            label: `🎯 ФОКУС: ${heroName}`,
            sub: '+30% скор., +10% урон, игнор др. врагов',
          };
        }
      }
    }

    const pt = this.raycastGround();
    if (!pt) return null;

    if (this.lastBattleFrame && this.lastSnapshot) {
      const nearTower = this.lastBattleFrame.towers
        .filter((t) => t.alive && t.playerIndex !== selfIdx && Math.hypot(t.x - pt.x, t.z - pt.z) <= 4.5)
        .sort((a, b) => Math.hypot(a.x - pt.x, a.z - pt.z) - Math.hypot(b.x - pt.x, b.z - pt.z))[0];
      if (nearTower) {
        return {
          mode: 'siege',
          color: 0xf97316,
          radius: 3.6,
          x: nearTower.x,
          z: nearTower.z,
          targetId: nearTower.id,
          targetKind: 'tower',
          label: '🏰 ПРОРЫВ: Осада башни',
          sub: '+30% скор., +15% урон, игнор боя',
        };
      }

      const nearCastle = this.lastBattleFrame.castles
        .filter((c) => c.alive && c.playerIndex !== selfIdx && Math.hypot(c.x - pt.x, c.z - pt.z) <= 7.5)
        .sort((a, b) => Math.hypot(a.x - pt.x, a.z - pt.z) - Math.hypot(b.x - pt.x, b.z - pt.z))[0];
      if (nearCastle) {
        if (!nearCastle.shieldActive) {
          const guardTower = this.lastBattleFrame.towers
            .filter((t) => t.alive && t.playerIndex === nearCastle.playerIndex)
            .sort((a, b) => Math.hypot(a.x - pt.x, a.z - pt.z) - Math.hypot(b.x - pt.x, b.z - pt.z))[0];
          if (guardTower) {
            return {
              mode: 'siege',
              color: 0xf97316,
              radius: 3.6,
              x: guardTower.x,
              z: guardTower.z,
              targetId: guardTower.id,
              targetKind: 'tower',
              label: '🗼 Сначала башня: Прорыв',
              sub: 'Замок защищён башней • +30% скор., +15% урон',
            };
          }
          return {
            mode: 'siege',
            color: 0xf97316,
            radius: 6.2,
            x: nearCastle.x,
            z: nearCastle.z,
            targetId: nearCastle.id,
            targetKind: 'castle',
            label: '🏰 ПРОРЫВ: Осада замка',
            sub: '+30% скор., +15% урон, игнор боя',
          };
        }
        return {
          mode: 'rally',
          color: 0xfbbf24,
          radius: 6.0,
          x: pt.x,
          z: pt.z,
          label: '🛡 Замок под щитом → 🚩 СБОР',
          sub: 'Атака-марш (+25% скор., бой по пути)',
        };
      }

      const nearHero = this.lastBattleFrame.units
        .filter(
          (u) =>
            u.alive &&
            u.playerIndex !== selfIdx &&
            u.role === 'hero' &&
            Math.hypot(u.x - pt.x, u.z - pt.z) <= 3.0,
        )
        .sort((a, b) => Math.hypot(a.x - pt.x, a.z - pt.z) - Math.hypot(b.x - pt.x, b.z - pt.z))[0];
      if (nearHero) {
        const heroName = HERO_MAP[nearHero.heroDefId]?.name ?? 'враг';
        return {
          mode: 'focus',
          color: 0xef4444,
          radius: 2.4,
          x: nearHero.x,
          z: nearHero.z,
          targetId: nearHero.id,
          targetKind: 'unit',
          label: `🎯 ФОКУС: ${heroName}`,
          sub: '+30% скор., +10% урон, игнор др. врагов',
        };
      }

      const nearObj = this.lastSnapshot.map.mapObjects
        .filter((o) => Math.hypot(o.x - pt.x, o.z - pt.z) <= o.captureRadius + 2.0)
        .sort((a, b) => Math.hypot(a.x - pt.x, a.z - pt.z) - Math.hypot(b.x - pt.x, b.z - pt.z))[0];
      if (nearObj) {
        const def = MAP_OBJECT_MAP[nearObj.kind];
        return {
          mode: 'rally',
          color: 0xfbbf24,
          radius: nearObj.captureRadius,
          x: nearObj.x,
          z: nearObj.z,
          targetId: nearObj.id,
          targetKind: 'map_object',
          label: `🚩 СБОР: ${def?.shortName ?? 'Объект'}`,
          sub: '+25% скор., захват до 100% → возврат к маршруту',
        };
      }

      // 6) Central Obelisk capture snap
      const ob = this.lastSnapshot.map.obeliskPos;
      const obR = this.lastSnapshot.map.obeliskCaptureRadius;
      if (Math.hypot(pt.x - ob.x, pt.z - ob.z) <= obR) {
        return {
          mode: 'rally',
          color: 0x38bdf8,
          radius: obR,
          x: ob.x,
          z: ob.z,
          label: '🚩 СБОР: Обелиск',
          sub: '+25% скор., захват до 100% → возврат к маршруту',
        };
      }
    }

    return {
      mode: 'rally',
      color: 0xfbbf24,
      radius: 6.0,
      x: pt.x,
      z: pt.z,
      label: '🚩 СБОР: Атака-марш',
      sub: '+25% скор., дерутся с врагами по пути',
    };
  }

  public refreshEnvironmentModels(): void {
    this.mapMesh.refreshEnvironmentModels(this.lastSnapshot?.map ?? null);
    if (this.lastSnapshot) {
      this.castles.rebuildIfModelsLoaded(this.lastSnapshot.map);
      this.applySnapshot(this.lastSnapshot, this.selectedHeroUids);
    }
  }

  public refreshCustomModels(selectedHeroUids: Set<string>): void {
    this.units.invalidatePlanningCache();
    this.mapMesh.refreshEnvironmentModels(this.lastSnapshot?.map ?? null);
    if (this.lastSnapshot) {
      this.castles.rebuildIfModelsLoaded(this.lastSnapshot.map);
      this.applySnapshot(this.lastSnapshot, selectedHeroUids);
    }
  }

  public triggerEmoteDance(playerIndex: number, danceIndex: number, phrase: string): void {
    this.units.triggerDanceForPlayer(playerIndex, danceIndex, 3.8);
    if (!this.lastSnapshot) return;
    const corner = this.lastSnapshot.map.corners[playerIndex];
    if (!corner) return;
    const pos = corner.slots[2] ?? corner.castlePos;
    this.floatingText.spawn(`🕺 ${phrase}`, pos.x, 4.4, pos.z, {
      color: '#fde047',
      size: 'lg',
      duration: 2.2,
    });
  }

  public applySnapshot(snapshot: ClientSnapshot, selectedHeroUids: Set<string>): void {
    const prevPhase = this.currentPhase;
    this.lastSnapshot = snapshot;
    this.currentPhase = snapshot.phase;
    this.selectedHeroUids = new Set(selectedHeroUids);
    this.playerIndexById.clear();
    for (const p of snapshot.players) this.playerIndexById.set(p.id, p.playerIndex);
    this.mapObjectStatesLive = (snapshot.mapObjectStates ?? []).map((o) => ({ ...o }));

    this.mapMesh.syncMap(snapshot.map, snapshot.self.playerIndex);
    this.castles.syncFromSnapshot(snapshot);

    if (snapshot.phase === 'PLANNING') {
      if (prevPhase !== 'PLANNING') {
        this.effects.clearAll();
        this.floatingText.clear();
        this.mapMesh.updateSuddenDeath(false, 52);
      }
      this.syncSlotHighlights(snapshot, this.selectedHeroUids, false);
      this.mapMesh.setHoveredSlot(null, this.selectedHeroUids.size === 1);
      this.mapMesh.updateRouteArrows(snapshot, this.selectedHeroUids);
      this.units.showPlanningPreview(snapshot, this.selectedHeroUids);
      this.obeliskState = { ownerPlayerIndex: null, capturingPlayerIndex: null, progress: 0, contested: false };

      if (snapshot.self.mergeSeq > this.lastMergeSeq) {
        this.lastMergeSeq = snapshot.self.mergeSeq;
        const merged = snapshot.self.heroes.find((h) => h.uid === snapshot.self.lastMergedUid);
        const slot =
          merged && merged.slotIndex !== null
            ? snapshot.map.corners[snapshot.self.playerIndex]?.slots[merged.slotIndex]
            : null;
        if (slot && merged) {
          this.effects.spawnBurst(slot.x, 1.4, slot.z, 0xfbbf24, 22, 7.5, 9, 0.85);
          this.floatingText.spawn(`СЛИЯНИЕ ${'★'.repeat(merged.star)}!`, slot.x, 3.2, slot.z, {
            color: '#fde047',
            size: 'lg',
            duration: 1.5,
          });
          this.units.triggerDanceForHero(merged.uid, Math.floor(Math.random() * 8), 3.6);
        }
      }
    } else if (snapshot.phase === 'ROUND_SUMMARY' || snapshot.phase === 'GAME_OVER') {
      this.lastBattleFrame = null;
      this.mapMesh.setSlotsVisible(false, null);
      if (prevPhase !== snapshot.phase) {
        this.effects.clearAll();
        this.setTargetingMode(null);
        const winnerId = snapshot.lastSummary?.survivorPlayerId ?? snapshot.winnerId ?? null;
        const winnerIdx = winnerId ? (this.playerIndexById.get(winnerId) ?? null) : null;
        this.units.triggerVictoryDance(winnerIdx);
      }
    } else {
      if (snapshot.phase !== 'BATTLE') this.lastBattleFrame = null;
      this.mapMesh.setSlotsVisible(false, null);
    }
  }

  public applyBattleFrame(frame: BattleFrame): void {
    this.lastBattleFrame = frame;
    this.castles.syncFromBattleFrame(frame);
    this.units.syncBattleFrame(frame);
    this.effects.syncBattleFrame(frame);
    this.mapMesh.updateSuddenDeath(frame.suddenDeathActive, frame.suddenDeathRadius);

    this.obeliskState = {
      ownerPlayerIndex: frame.obelisk.ownerPlayerId
        ? (this.playerIndexById.get(frame.obelisk.ownerPlayerId) ?? null)
        : null,
      capturingPlayerIndex: frame.obelisk.capturingPlayerId
        ? (this.playerIndexById.get(frame.obelisk.capturingPlayerId) ?? null)
        : null,
      progress: frame.obelisk.progress,
      contested: frame.obelisk.contested,
    };

    if (frame.mapObjects && this.lastSnapshot) {
      const posById = new Map(this.lastSnapshot.map.mapObjects.map((o) => [o.id, o]));
      this.mapObjectStatesLive = frame.mapObjects.map((fo) => {
        const p = posById.get(fo.id);
        return {
          ...fo,
          x: p?.x ?? 0,
          z: p?.z ?? 0,
          captureRadius: p?.captureRadius ?? BALANCE.mapObjectCaptureRadius,
        };
      });
    }

    for (const ev of frame.events) {
      this.effects.spawnEvent(ev);
      if (ev.type === 'object_captured' && ev.text) {
        this.floatingText.spawn(ev.text, ev.x, 6.4, ev.z, { color: ev.color ?? '#fbbf24', size: 'lg', duration: 1.8 });
      } else if (ev.type === 'castle_hit' && ev.playerIndex !== undefined) {
        this.castles.triggerCastleShake(ev.playerIndex);
        if ((ev.amount ?? 0) >= 1) {
          this.floatingText.spawn(`-${Math.round(ev.amount!)}`, ev.x, 8.5, ev.z, { color: '#fca5a5', size: 'md' });
        }
      } else if (ev.type === 'damage_num' && ev.amount) {
        this.floatingText.spawn(ev.isCrit ? `${ev.amount}!` : `${ev.amount}`, ev.x, 2.2, ev.z, {
          color: ev.color ?? '#f8fafc',
          size: ev.isCrit ? 'lg' : 'sm',
          duration: ev.isCrit ? 1.1 : 0.72,
        });
      } else if (ev.type === 'heal_pulse' && ev.amount) {
        this.floatingText.spawn(`+${ev.amount}`, ev.x, 2.0, ev.z, { color: '#4ade80', size: 'sm', duration: 0.8 });
      } else if (ev.type === 'gold_gain' && ev.text) {
        this.floatingText.spawn(ev.text, ev.x, 6.2, ev.z, { color: '#fbbf24', size: 'lg', duration: 1.3 });
      } else if (ev.type === 'revive' && ev.text) {
        this.floatingText.spawn(ev.text, ev.x, 3.2, ev.z, { color: '#fde047', size: 'lg', duration: 1.4 });
      } else if (ev.type === 'castle_shield' && ev.text) {
        this.floatingText.spawn(ev.text, ev.x, 9.5, ev.z, { color: '#60a5fa', size: 'lg', duration: 1.5 });
      }
    }

    const nowMs = performance.now();
    if (this.pointerOnCanvas && !this.targetingMode && !this.isPanDragging && nowMs - this.lastHoverRefreshMs >= 150) {
      this.lastHoverRefreshMs = nowMs;
      this.refreshBattleHover(this.lastPointerClient.x, this.lastPointerClient.y);
    }
  }

  private tryHoverMapObjectOrCastle(clientX: number, clientY: number): boolean {
    if (!this.lastSnapshot) return false;
    this.raycaster.setFromCamera(this.mouseNdc, this.camera);

    const objHits = this.raycaster.intersectObjects(this.mapMesh.getMapObjectPickables(), false);
    if (objHits.length > 0) {
      const ud = objHits[0].object.userData as { isMapObject?: boolean; isObelisk?: boolean; objectId?: string };
      if (ud.isMapObject && ud.objectId) {
        const placement = this.lastSnapshot.map.mapObjects.find((o) => o.id === ud.objectId);
        const def = placement ? MAP_OBJECT_MAP[placement.kind] : undefined;
        if (def) {
          const st = this.mapObjectStatesLive.find((s) => s.id === ud.objectId);
          let ownerName: string | null = null;
          let ownerColor: string | null = null;
          if (st?.contested) {
            ownerName = '⚔ Спорный';
            ownerColor = '#f59e0b';
          } else if (st?.capturingPlayerId && st.capturingPlayerId !== st.ownerPlayerId && st.progress > 0) {
            const cap = this.lastSnapshot.players.find((pl) => pl.id === st.capturingPlayerId);
            ownerName = `Захват: ${cap?.name ?? ''} (${Math.round(st.progress * 100)}%)`;
            ownerColor = cap?.color ?? '#38bdf8';
          } else if (st?.ownerPlayerId) {
            const owner = this.lastSnapshot.players.find((pl) => pl.id === st.ownerPlayerId);
            ownerName = owner?.name ?? null;
            ownerColor = owner?.color ?? null;
          }
          this.callbacks.onHoverMapObject?.(
            {
              objectId: ud.objectId,
              name: `${def.icon} ${def.name}`,
              ownerName,
              ownerColor,
              description: def.description,
            },
            clientX,
            clientY,
          );
          return true;
        }
      } else if (ud.isObelisk) {
        let ownerName: string | null = null;
        let ownerColor: string | null = null;
        if (this.obeliskState.contested) {
          ownerName = '⚔ Спорный';
          ownerColor = '#f59e0b';
        } else if (this.obeliskState.ownerPlayerIndex !== null) {
          const owner = this.lastSnapshot.players.find((pl) => pl.playerIndex === this.obeliskState.ownerPlayerIndex);
          ownerName = owner?.name ?? null;
          ownerColor = owner?.color ?? null;
        } else if (this.obeliskState.capturingPlayerIndex !== null && this.obeliskState.progress > 0) {
          const cap = this.lastSnapshot.players.find((pl) => pl.playerIndex === this.obeliskState.capturingPlayerIndex);
          ownerName = `Захват: ${cap?.name ?? ''} (${Math.round(this.obeliskState.progress * 100)}%)`;
          ownerColor = cap?.color ?? '#38bdf8';
        }
        this.callbacks.onHoverMapObject?.(
          {
            objectId: 'obelisk',
            name: '✦ Обелиск Власти',
            ownerName,
            ownerColor,
            description: '+15% урон, +15% скорость, +20% осадный урон, +2g каждые 10с (до 4g/раунд) и молния -2 HP врагу.',
          },
          clientX,
          clientY,
        );
        return true;
      }
    }

    const pt = this.raycastGround();
    if (pt) {
      for (const c of this.lastSnapshot.map.corners) {
        if (Math.hypot(pt.x - c.castlePos.x, pt.z - c.castlePos.z) <= 6.8) {
          const p = this.lastSnapshot.players.find((pl) => pl.playerIndex === c.playerIndex);
          if (!p) continue;
          const liveCastle =
            this.currentPhase === 'BATTLE'
              ? this.lastBattleFrame?.castles.find((bc) => bc.playerIndex === p.playerIndex)
              : null;
          const alive = liveCastle ? liveCastle.alive : p.alive;
          const hp = liveCastle ? Math.max(0, Math.round(liveCastle.hp)) : p.hp;
          const shieldTxt = liveCastle?.shieldActive ? ' • 🛡 Щит' : '';
          this.callbacks.onHoverMapObject?.(
            {
              objectId: `castle_${p.playerIndex}`,
              name: `🏰 Замок: ${p.name}${p.isBot ? ' (ИИ)' : ''}`,
              ownerName: alive ? `❤ ${hp}/100 HP${shieldTxt}` : '☠ Разрушен',
              ownerColor: p.color,
              description: `Ратуша ур. ${p.townHallLevel} • Укрепления ур. ${p.fortificationsLevel} • Гильдия ур. ${p.guildLevel}`,
            },
            clientX,
            clientY,
          );
          return true;
        }
      }

      if (this.currentPhase === 'BATTLE' && this.lastBattleFrame) {
        for (const t of this.lastBattleFrame.towers) {
          if (!t.alive) continue;
          if (Math.hypot(pt.x - t.x, pt.z - t.z) <= 3.6) {
            const p = this.lastSnapshot.players.find((pl) => pl.playerIndex === t.playerIndex);
            this.callbacks.onHoverMapObject?.(
              {
                objectId: t.id,
                name: `🗼 Башня: ${p?.name ?? ''}`,
                ownerName: `❤ ${Math.max(0, Math.round(t.hp))}/${Math.round(t.maxHp)} HP`,
                ownerColor: p?.color ?? '#94a3b8',
                description: 'Защитная башня (×2.5 урона по призывам)',
              },
              clientX,
              clientY,
            );
            return true;
          }
        }
      }
    }

    return false;
  }

  private refreshBattleHover(clientX: number, clientY: number): void {
    this.updateMouseNdc(clientX, clientY);
    this.raycaster.setFromCamera(this.mouseNdc, this.camera);
    const bHits = this.raycaster.intersectObjects(this.units.getPickableUnits('BATTLE'), false);
    if (bHits.length > 0) {
      this.callbacks.onHoverMapObject?.(null, 0, 0);
      const info = bHits[0].object.userData.inspectInfo as InspectedUnitInfo | undefined;
      if (info?.isEnemy) {
        this.renderer.domElement.style.cursor = CURSOR_ENEMY_INSPECT;
      } else {
        const ownHero =
          info && this.lastSnapshot
            ? this.lastSnapshot.self.heroes.find((h) => h.uid === info.heroUid)
            : undefined;
        this.renderer.domElement.style.cursor = ownHero?.squadId ? CURSOR_SQUAD_SELECT : CURSOR_UNIT_SELECT;
      }
      if (info) {
        const p = this.projectObjectTop(bHits[0].object);
        this.callbacks.onHoverUnit?.(info, p.x, p.y);
      } else {
        this.callbacks.onHoverUnit?.(null, 0, 0);
      }
      return;
    }
    this.callbacks.onHoverUnit?.(null, 0, 0);
    if (this.tryHoverMapObjectOrCastle(clientX, clientY)) {
      this.renderer.domElement.style.cursor = CURSOR_HELP_INFO;
      return;
    }
    this.callbacks.onHoverMapObject?.(null, 0, 0);
    this.renderer.domElement.style.cursor = 'default';
  }

  public focusCastle(playerIndex: number, snapshot: ClientSnapshot): void {
    const c = snapshot.map.corners[playerIndex];
    if (!c) return;
    // Frames player's own castle + 5x3 slots + river + central Obelisk above bottom dock
    this.desiredTarget.set(c.castlePos.x * 0.34, 0, c.castlePos.z * 0.34);
    this.desiredYaw = c.angle - Math.PI / 2;
    this.desiredDist = 98;
  }

  public focusObelisk(): void {
    this.desiredTarget.set(0, 0, 0);
    this.desiredDist = 70;
  }

  public previewBenchDrag(
    clientX: number,
    clientY: number,
    active: boolean,
  ): { slotIndex: number | null; occupied: boolean; blocked: boolean } {
    if (!active || !this.lastSnapshot || this.currentPhase !== 'PLANNING') {
      if (this.lastSnapshot && this.currentPhase === 'PLANNING') {
        this.syncSlotHighlights(this.lastSnapshot, new Set(), false);
      }
      this.mapMesh.setHoveredSlot(null, this.selectedHeroUids.size === 1);
      return { slotIndex: null, occupied: false, blocked: false };
    }

    this.updateMouseNdc(clientX, clientY);
    this.syncSlotHighlights(this.lastSnapshot, new Set(), true);
    this.raycaster.setFromCamera(this.mouseNdc, this.camera);
    const slotHits = this.raycaster.intersectObjects(this.mapMesh.getSlotPickables(), false);
    if (slotHits.length > 0) {
      const slotIndex = (slotHits[0].object.userData as { slotIndex: number }).slotIndex;
      const occupied = this.lastSnapshot.self.heroes.some((h) => h.slotIndex === slotIndex);
      const fieldCount = this.lastSnapshot.self.heroes.filter((h) => h.slotIndex !== null).length;
      const hardCap = BALANCE.townHall.maxUnits[this.lastSnapshot.self.townHallLevel] ?? 4;
      const blocked = fieldCount >= hardCap && !occupied;
      this.mapMesh.setHoveredSlot(slotIndex, true);
      return { slotIndex, occupied, blocked };
    }
    this.mapMesh.setHoveredSlot(null, true);
    return { slotIndex: null, occupied: false, blocked: false };
  }

  private syncSlotHighlights(
    snapshot: ClientSnapshot,
    selectedHeroUids: Set<string>,
    externalBenchDrag: boolean,
  ): void {
    const hardCap = BALANCE.townHall.maxUnits[snapshot.self.townHallLevel] ?? 4;
    const occupied = new Set<number>();
    for (const h of snapshot.self.heroes) {
      if (h.slotIndex !== null) occupied.add(h.slotIndex);
    }
    const fieldIsFull = occupied.size >= hardCap;
    const benchPlacementActive =
      externalBenchDrag ||
      [...selectedHeroUids].some((uid) => {
        const h = snapshot.self.heroes.find((it) => it.uid === uid);
        return h && h.slotIndex === null;
      });
    this.mapMesh.setSlotsVisible(
      true,
      findSelectedSlots(snapshot, selectedHeroUids),
      fieldIsFull,
      occupied,
      benchPlacementActive,
    );
  }

  private isPointOverBench(clientX: number, clientY: number): boolean {
    const el = document.querySelector('.bench-strip-panel');
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    return clientX >= r.left - 8 && clientX <= r.right + 8 && clientY >= r.top - 14 && clientY <= r.bottom + 8;
  }

  public enterLobbyMode(): void {
    this.currentPhase = 'LOBBY';
    this.lastSnapshot = null;
    this.lastBattleFrame = null;
    this.selectedHeroUids.clear();
    this.dragHeroUid = null;
    this.isBoxSelecting = false;
    this.boxSelectEl.style.display = 'none';
    this.setTargetingMode(null);
    this.effects.clearAll();
    this.floatingText.clear();
    this.mapMesh.setSlotsVisible(false, null);
    this.mapMesh.updateSuddenDeath(false, 52);
    this.callbacks.onHoverUnit?.(null, 0, 0);
    this.callbacks.onHoverMapObject?.(null, 0, 0);
  }

  public getMemoryStats(): { geometries: number; textures: number; programs: number } {
    return {
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      programs: this.renderer.info.programs?.length ?? 0,
    };
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;

    window.addEventListener('resize', () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const nextDpr = Math.min(window.devicePixelRatio || 1, 1.5);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setPixelRatio(nextDpr);
      this.renderer.setSize(w, h);
      this.composer.setPixelRatio(nextDpr);
      this.composer.setSize(w, h);
      this.bloomPass.setSize(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
    });

    window.addEventListener('blur', () => {
      this.codes.clear();
      this.isPanDragging = false;
      this.isBoxSelecting = false;
      this.boxSelectEl.style.display = 'none';
      this.callbacks.onHoverUnit?.(null, 0, 0);
      this.callbacks.onHoverMapObject?.(null, 0, 0);
      this.callbacks.onFieldDragState?.(null, false);
      if (this.dragHeroUid && this.lastSnapshot) {
        this.units.resetDraggedHeroPosition(this.dragHeroUid, this.lastSnapshot);
        this.dragHeroUid = null;
      }
    });

    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.codes.add(e.code);
      if (e.code === 'Space') {
        e.preventDefault();
        this.focusObelisk();
      } else if (e.code.startsWith('Arrow')) {
        e.preventDefault();
      }
      if (e.code === 'Escape' && this.targetingMode) {
        this.setTargetingMode(null);
      }
    });

    window.addEventListener('keyup', (e) => {
      this.codes.delete(e.code);
    });

    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.addEventListener('mouseleave', () => {
      this.pointerOnCanvas = false;
      this.callbacks.onHoverUnit?.(null, 0, 0);
      this.callbacks.onHoverMapObject?.(null, 0, 0);
      this.callbacks.onTargetingPreview?.(null);
    });

    dom.addEventListener('mousedown', (e) => {
      this.callbacks.onHoverUnit?.(null, 0, 0);
      this.callbacks.onHoverMapObject?.(null, 0, 0);
      this.downMouse = { x: e.clientX, y: e.clientY };
      this.lastMouse = { x: e.clientX, y: e.clientY };
      const isMacCtrlPrimary = e.button === 2 && e.ctrlKey && !e.shiftKey;
      const isPrimaryClick = e.button === 0 || isMacCtrlPrimary;
      this.downButton = isMacCtrlPrimary ? 0 : e.button;
      this.dragMoved = false;
      this.updateMouseNdc(e.clientX, e.clientY);

      if (!isPrimaryClick && (e.button === 2 || e.button === 1)) {
        this.isPanDragging = true;
        return;
      }

      if (isPrimaryClick) {
        if (this.targetingMode) {
          if (this.targetingMode.kind === 'horn') {
            const res = this.resolveHornHover(e.clientX, e.clientY);
            if (res) {
              this.callbacks.onClickGround(
                res.x,
                res.z,
                res.targetId && res.targetKind
                  ? { targetId: res.targetId, targetKind: res.targetKind }
                  : undefined,
              );
            }
            return;
          }
          const pt = this.raycastGround();
          if (pt) this.callbacks.onClickGround(pt.x, pt.z);
          return;
        }

        if (this.currentPhase === 'PLANNING') {
          this.raycaster.setFromCamera(this.mouseNdc, this.camera);
          const heroHits = this.raycaster.intersectObjects(this.units.getPickableHeroes(), false);
          const isMultiMod = e.ctrlKey || e.metaKey || e.shiftKey;
          if (heroHits.length > 0) {
            const data = heroHits[0].object.userData as { heroUid: string };
            if (isMultiMod) {
              this.callbacks.onSelectHeroes([data.heroUid], true);
              return;
            }
            this.dragHeroUid = data.heroUid;
            return;
          }
          if (isMultiMod && this.lastSnapshot) {
            const slotHits = this.raycaster.intersectObjects(this.mapMesh.getSlotPickables(), false);
            if (slotHits.length > 0) {
              const slotIdx = (slotHits[0].object.userData as { slotIndex: number }).slotIndex;
              const slotHero = this.lastSnapshot.self.heroes.find((h) => h.slotIndex === slotIdx);
              if (slotHero) {
                this.callbacks.onSelectHeroes([slotHero.uid], true);
                return;
              }
            }
          }
          this.isBoxSelecting = true;
        } else {
          this.isPanDragging = true;
        }
      }
    });

    window.addEventListener('mouseup', (e) => {
      this.updateMouseNdc(e.clientX, e.clientY);

      if (this.dragHeroUid && this.lastSnapshot) {
        const uid = this.dragHeroUid;
        this.dragHeroUid = null;
        this.callbacks.onFieldDragState?.(null, false);
        if (this.dragMoved) {
          if (this.isPointOverBench(e.clientX, e.clientY)) {
            this.callbacks.onDropHeroToBench?.(uid);
          } else {
            this.raycaster.setFromCamera(this.mouseNdc, this.camera);
            const slotHits = this.raycaster.intersectObjects(this.mapMesh.getSlotPickables(), false);
            if (slotHits.length > 0) {
              const slotIdx = (slotHits[0].object.userData as { slotIndex: number }).slotIndex;
              this.callbacks.onPlaceHero(uid, slotIdx);
            } else {
              this.units.resetDraggedHeroPosition(uid, this.lastSnapshot);
            }
          }
        } else if (e.ctrlKey || e.metaKey || e.shiftKey) {
          this.callbacks.onSelectHeroes([uid], true);
        } else {
          this.callbacks.onSelectHero(uid);
        }
        this.isPanDragging = false;
        this.isBoxSelecting = false;
        this.boxSelectEl.style.display = 'none';
        return;
      }

      if (this.isBoxSelecting) {
        this.isBoxSelecting = false;
        this.boxSelectEl.style.display = 'none';
        if (this.dragMoved && this.lastSnapshot) {
          const minX = Math.min(this.downMouse.x, e.clientX);
          const maxX = Math.max(this.downMouse.x, e.clientX);
          const minY = Math.min(this.downMouse.y, e.clientY);
          const maxY = Math.max(this.downMouse.y, e.clientY);
          const captured: string[] = [];
          const corner = this.lastSnapshot.map.corners[this.lastSnapshot.self.playerIndex];
          if (corner) {
            for (const h of this.lastSnapshot.self.heroes) {
              if (h.slotIndex === null) continue;
              const sl = corner.slots[h.slotIndex];
              if (!sl) continue;
              const v = new THREE.Vector3(sl.x, 1.35, sl.z).project(this.camera);
              const sx = (v.x * 0.5 + 0.5) * window.innerWidth;
              const sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
              if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) captured.push(h.uid);
            }
          }
          this.callbacks.onSelectHeroes(captured, e.ctrlKey || e.metaKey || e.shiftKey);
        } else if (!this.dragMoved && (e.button === 0 || (e.button === 2 && this.downButton === 0)) && !this.targetingMode && !(e.ctrlKey || e.metaKey || e.shiftKey)) {
          this.handleLeftClickEmptyPlanning();
        }
        return;
      }

      if (
        this.isPanDragging &&
        !this.dragMoved &&
        this.downButton === 2 &&
        !this.targetingMode &&
        this.currentPhase === 'PLANNING'
      ) {
        this.raycaster.setFromCamera(this.mouseNdc, this.camera);
        const ownHits = this.raycaster.intersectObjects(this.units.getPickableHeroes(), false);
        if (ownHits.length > 0) {
          const data = ownHits[0].object.userData as { heroUid?: string };
          if (data.heroUid) {
            this.callbacks.onRightClickHero?.(data.heroUid);
            this.isPanDragging = false;
            return;
          }
        }
        if (this.selectedHeroUids.size > 0 && this.lastSnapshot) {
          const wp = this.resolveWaypointTargetAtCursor();
          if (wp) {
            this.callbacks.onRightClickWaypoint?.(wp, e.shiftKey || this.appendWaypointMode);
          }
        }
        this.isPanDragging = false;
        return;
      }

      if (this.isPanDragging && !this.dragMoved && e.button === 0 && !this.targetingMode) {
        this.raycaster.setFromCamera(this.mouseNdc, this.camera);
        if (this.currentPhase === 'BATTLE') {
          const bHits = this.raycaster.intersectObjects(this.units.getPickableUnits('BATTLE'), false);
          if (bHits.length > 0) {
            const info = bHits[0].object.userData.inspectInfo as InspectedUnitInfo | undefined;
            this.callbacks.onInspectUnit(info ?? null);
          } else {
            this.callbacks.onInspectUnit(null);
          }
        }
      }

      this.isPanDragging = false;
    });

    window.addEventListener('mousemove', (e) => {
      this.updateMouseNdc(e.clientX, e.clientY);
      const distMoved = Math.hypot(e.clientX - this.downMouse.x, e.clientY - this.downMouse.y);
      if (distMoved > 5) this.dragMoved = true;

      if (this.dragHeroUid && this.dragMoved) {
        this.callbacks.onHoverUnit?.(null, 0, 0);
        this.callbacks.onHoverMapObject?.(null, 0, 0);
        const overBench = this.isPointOverBench(e.clientX, e.clientY);
        this.callbacks.onFieldDragState?.(this.dragHeroUid, overBench);
        const pt = this.raycastGround();
        if (pt) this.units.setDraggedHeroPosition(this.dragHeroUid, pt.x, pt.z);
        if (overBench) {
          this.mapMesh.setHoveredSlot(null, false);
        } else {
          this.raycaster.setFromCamera(this.mouseNdc, this.camera);
          const slotHits = this.raycaster.intersectObjects(this.mapMesh.getSlotPickables(), false);
          const hov = slotHits.length > 0 ? (slotHits[0].object.userData as { slotIndex: number }).slotIndex : null;
          this.mapMesh.setHoveredSlot(hov, true);
        }
        dom.style.cursor = 'grabbing';
        return;
      }

      if (this.isBoxSelecting && this.dragMoved) {
        this.callbacks.onHoverUnit?.(null, 0, 0);
        this.callbacks.onHoverMapObject?.(null, 0, 0);
        const left = Math.min(this.downMouse.x, e.clientX);
        const top = Math.min(this.downMouse.y, e.clientY);
        const width = Math.abs(e.clientX - this.downMouse.x);
        const height = Math.abs(e.clientY - this.downMouse.y);
        this.boxSelectEl.style.display = 'block';
        this.boxSelectEl.style.left = `${left}px`;
        this.boxSelectEl.style.top = `${top}px`;
        this.boxSelectEl.style.width = `${width}px`;
        this.boxSelectEl.style.height = `${height}px`;
        dom.style.cursor = 'crosshair';
        return;
      }

      if (this.isPanDragging) {
        this.callbacks.onHoverUnit?.(null, 0, 0);
        this.callbacks.onHoverMapObject?.(null, 0, 0);
        const dx = e.clientX - this.lastMouse.x;
        const dy = e.clientY - this.lastMouse.y;
        this.lastMouse = { x: e.clientX, y: e.clientY };
        dom.style.cursor = 'grabbing';
        if (e.shiftKey) {
          this.desiredYaw -= dx * 0.008;
        } else {
          const panSpeed = this.desiredDist * 0.0016;
          const forward = new THREE.Vector3(-Math.sin(this.desiredYaw), 0, -Math.cos(this.desiredYaw));
          const right = new THREE.Vector3(Math.cos(this.desiredYaw), 0, -Math.sin(this.desiredYaw));
          this.desiredTarget.addScaledVector(right, -dx * panSpeed);
          this.desiredTarget.addScaledVector(forward, dy * panSpeed);
          this.clampTarget();
        }
        return;
      }

      if (this.targetingMode) {
        this.callbacks.onHoverUnit?.(null, 0, 0);
        this.callbacks.onHoverMapObject?.(null, 0, 0);
        dom.style.cursor = 'crosshair';
        if (this.targetingMode.kind === 'horn') {
          const res = this.resolveHornHover(e.clientX, e.clientY);
          if (res) {
            this.effects.setReticle(true, res.x, res.z, res.radius, res.color);
            this.callbacks.onTargetingPreview?.({
              mode: res.mode,
              label: res.label,
              sub: res.sub,
              x: e.clientX,
              y: e.clientY,
            });
          } else {
            this.effects.setReticle(false);
            this.callbacks.onTargetingPreview?.(null);
          }
          return;
        }
        this.callbacks.onTargetingPreview?.(null);
        const pt = this.raycastGround();
        if (pt) this.effects.setReticle(true, pt.x, pt.z, this.targetingMode.radius, this.targetingMode.color);
        return;
      }

      if (e.target !== dom) {
        this.pointerOnCanvas = false;
        this.callbacks.onHoverUnit?.(null, 0, 0);
        this.callbacks.onHoverMapObject?.(null, 0, 0);
        return;
      }
      this.pointerOnCanvas = true;
      this.lastPointerClient = { x: e.clientX, y: e.clientY };

      this.raycaster.setFromCamera(this.mouseNdc, this.camera);
      if (this.currentPhase === 'PLANNING') {
        const ownHits = this.raycaster.intersectObjects(this.units.getPickableHeroes(), false);
        if (ownHits.length > 0) {
          this.mapMesh.setHoveredSlot(null, this.selectedHeroUids.size === 1);
          this.callbacks.onHoverMapObject?.(null, 0, 0);
          const info = ownHits[0].object.userData.inspectInfo as InspectedUnitInfo | undefined;
          const ownHero =
            info && this.lastSnapshot
              ? this.lastSnapshot.self.heroes.find((h) => h.uid === info.heroUid)
              : undefined;
          dom.style.cursor =
            e.shiftKey || e.ctrlKey || e.metaKey
              ? CURSOR_SQUAD_ADD
              : ownHero?.squadId
                ? CURSOR_SQUAD_SELECT
                : CURSOR_UNIT_SELECT;
          if (info) {
            const p = this.projectObjectTop(ownHits[0].object);
            this.callbacks.onHoverUnit?.(info, p.x, p.y);
          } else {
            this.callbacks.onHoverUnit?.(null, 0, 0);
          }
          return;
        }
        const allHits = this.raycaster.intersectObjects(this.units.getPickableUnits('PLANNING'), false);
        if (allHits.length > 0) {
          dom.style.cursor = CURSOR_ENEMY_INSPECT;
          this.mapMesh.setHoveredSlot(null, this.selectedHeroUids.size === 1);
          this.callbacks.onHoverMapObject?.(null, 0, 0);
          const info = allHits[0].object.userData.inspectInfo as InspectedUnitInfo | undefined;
          if (info) {
            const p = this.projectObjectTop(allHits[0].object);
            this.callbacks.onHoverUnit?.(info, p.x, p.y);
          } else {
            this.callbacks.onHoverUnit?.(null, 0, 0);
          }
          return;
        }
        this.callbacks.onHoverUnit?.(null, 0, 0);

        if (this.tryHoverMapObjectOrCastle(e.clientX, e.clientY)) {
          dom.style.cursor = this.selectedHeroUids.size > 0 ? CURSOR_ORDER_TARGET : CURSOR_HELP_INFO;
          return;
        }
        this.callbacks.onHoverMapObject?.(null, 0, 0);

        const slotHits = this.raycaster.intersectObjects(this.mapMesh.getSlotPickables(), false);
        if (slotHits.length > 0) {
          const idx = (slotHits[0].object.userData as { slotIndex: number }).slotIndex;
          this.mapMesh.setHoveredSlot(idx, this.selectedHeroUids.size === 1);
          dom.style.cursor = this.selectedHeroUids.size === 1 ? 'pointer' : 'default';
          return;
        }
        this.mapMesh.setHoveredSlot(null, this.selectedHeroUids.size === 1);
        dom.style.cursor = 'default';
      } else if (this.currentPhase === 'BATTLE') {
        this.refreshBattleHover(e.clientX, e.clientY);
      } else {
        dom.style.cursor = 'default';
        this.callbacks.onHoverUnit?.(null, 0, 0);
        this.callbacks.onHoverMapObject?.(null, 0, 0);
      }
    });

    dom.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.desiredDist = Math.max(22, Math.min(165, this.desiredDist + e.deltaY * 0.048));
      },
      { passive: false },
    );
  }

  private handleLeftClickEmptyPlanning(): void {
    this.raycaster.setFromCamera(this.mouseNdc, this.camera);
    const allHits = this.raycaster.intersectObjects(this.units.getPickableUnits('PLANNING'), false);
    if (allHits.length > 0) {
      const info = allHits[0].object.userData.inspectInfo as InspectedUnitInfo | undefined;
      if (info && info.isEnemy) {
        this.callbacks.onInspectUnit(info);
        return;
      }
    }
    const slotHits = this.raycaster.intersectObjects(this.mapMesh.getSlotPickables(), false);
    if (slotHits.length > 0) {
      this.callbacks.onClickSlot((slotHits[0].object.userData as { slotIndex: number }).slotIndex);
    } else {
      this.callbacks.onSelectHero(null);
      this.callbacks.onInspectUnit(null);
    }
  }

  private resolveWaypointTargetAtCursor(): WaypointTarget | null {
    if (!this.lastSnapshot) return null;
    this.raycaster.setFromCamera(this.mouseNdc, this.camera);

    const objHits = this.raycaster.intersectObjects(this.mapMesh.getMapObjectPickables(), false);
    if (objHits.length > 0) {
      const ud = objHits[0].object.userData as { isMapObject?: boolean; isObelisk?: boolean; objectId?: string };
      if (ud.isObelisk) return { kind: 'obelisk' };
      if (ud.isMapObject && ud.objectId) return { kind: 'map_object', objectId: ud.objectId };
    }

    const pt = this.raycastGround();
    if (!pt) return null;

    let best: { target: WaypointTarget; d: number } | null = null;
    const consider = (target: WaypointTarget, d: number) => {
      if (!best || d < best.d) best = { target, d };
    };

    const obDist = Math.hypot(pt.x, pt.z);
    if (obDist <= 10.5) consider({ kind: 'obelisk' }, obDist);

    for (const o of this.lastSnapshot.map.mapObjects) {
      const d = Math.hypot(pt.x - o.x, pt.z - o.z);
      if (d <= o.captureRadius + 4.5) consider({ kind: 'map_object', objectId: o.id }, d);
    }

    const selfIdx = this.lastSnapshot.self.playerIndex;
    for (const c of this.lastSnapshot.map.corners) {
      const pl = this.lastSnapshot.players.find((p) => p.playerIndex === c.playerIndex);
      if (pl && !pl.alive) continue;
      const d = Math.hypot(pt.x - c.castlePos.x, pt.z - c.castlePos.z);
      if (d <= 12.0) {
        if (c.playerIndex === selfIdx) consider({ kind: 'guard' }, d);
        else consider({ kind: 'castle', playerIndex: c.playerIndex }, d);
      }
    }

    if (best) return (best as { target: WaypointTarget }).target;

    consider({ kind: 'obelisk' }, obDist * 0.9);
    for (const o of this.lastSnapshot.map.mapObjects) {
      consider({ kind: 'map_object', objectId: o.id }, Math.hypot(pt.x - o.x, pt.z - o.z));
    }
    for (const c of this.lastSnapshot.map.corners) {
      const pl = this.lastSnapshot.players.find((p) => p.playerIndex === c.playerIndex);
      if (pl && !pl.alive) continue;
      const d = Math.hypot(pt.x - c.castlePos.x, pt.z - c.castlePos.z);
      consider(
        c.playerIndex === selfIdx ? { kind: 'guard' } : { kind: 'castle', playerIndex: c.playerIndex },
        d,
      );
    }
    return best ? (best as { target: WaypointTarget }).target : { kind: 'obelisk' };
  }

  private updateMouseNdc(clientX: number, clientY: number): void {
    this.mouseNdc.x = (clientX / window.innerWidth) * 2 - 1;
    this.mouseNdc.y = -(clientY / window.innerHeight) * 2 + 1;
  }

  private clampTarget(): void {
    const limit = Math.max(48, (this.lastSnapshot?.map.arenaRadius ?? BALANCE.arenaRadius) - 4);
    this.desiredTarget.x = Math.max(-limit, Math.min(limit, this.desiredTarget.x));
    this.desiredTarget.z = Math.max(-limit, Math.min(limit, this.desiredTarget.z));
  }

  private projectObjectTop(obj: THREE.Object3D): { x: number; y: number } {
    const v = new THREE.Vector3();
    obj.getWorldPosition(v);
    v.y += 2.2;
    v.project(this.camera);
    return {
      x: (v.x * 0.5 + 0.5) * window.innerWidth,
      y: (-v.y * 0.5 + 0.5) * window.innerHeight,
    };
  }

  private raycastGround(): THREE.Vector3 | null {
    this.raycaster.setFromCamera(this.mouseNdc, this.camera);
    const out = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.groundPlane, out);
  }

  private updateCameraTransform(): void {
    const horiz = Math.cos(this.camPitch) * this.currentDist;
    const vert = Math.sin(this.camPitch) * this.currentDist;
    const sx = this.shakeIntensity > 0 ? (Math.random() - 0.5) * this.shakeIntensity * 1.6 : 0;
    const sy = this.shakeIntensity > 0 ? (Math.random() - 0.5) * this.shakeIntensity * 1.2 : 0;
    this.camera.position.set(
      this.currentTarget.x + Math.sin(this.currentYaw) * horiz + sx,
      vert + sy,
      this.currentTarget.z + Math.cos(this.currentYaw) * horiz,
    );
    this.camera.lookAt(this.currentTarget.x + sx * 0.5, sy * 0.4, this.currentTarget.z);
  }

  private loop = (): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;
    this.timeSec += dt;

    if (this.currentPhase === 'LOBBY') {
      this.desiredYaw += 0.08 * dt;
      this.desiredTarget.set(0, 0, 0);
      this.desiredDist = 108;
    } else {
      const pan = 48 * dt;
      const forward = new THREE.Vector3(-Math.sin(this.desiredYaw), 0, -Math.cos(this.desiredYaw));
      const right = new THREE.Vector3(Math.cos(this.desiredYaw), 0, -Math.sin(this.desiredYaw));
      if (this.codes.has('KeyW') || this.codes.has('ArrowUp')) this.desiredTarget.addScaledVector(forward, pan);
      if (this.codes.has('KeyS') || this.codes.has('ArrowDown')) this.desiredTarget.addScaledVector(forward, -pan);
      if (this.codes.has('KeyA') || this.codes.has('ArrowLeft')) this.desiredTarget.addScaledVector(right, -pan);
      if (this.codes.has('KeyD') || this.codes.has('ArrowRight')) this.desiredTarget.addScaledVector(right, pan);
      if (this.codes.has('KeyQ')) this.desiredYaw += 1.5 * dt;
      if (this.codes.has('KeyE')) this.desiredYaw -= 1.5 * dt;
      this.clampTarget();
    }

    const damp = Math.min(1, dt * 8.5);
    this.currentTarget.lerp(this.desiredTarget, damp);
    this.currentYaw += (this.desiredYaw - this.currentYaw) * damp;
    this.currentDist += (this.desiredDist - this.currentDist) * damp;
    if (this.shakeIntensity > 0) this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.2);

    this.updateCameraTransform();

    // Keep Obelisk point light color synced with owner / contested state
    if (this.obeliskState.contested) {
      this.obeliskLight.color.setHex(0xf59e0b);
    } else if (this.obeliskState.ownerPlayerIndex !== null) {
      this.obeliskLight.color.set(PLAYER_COLORS[this.obeliskState.ownerPlayerIndex] ?? '#38bdf8');
    } else if (this.obeliskState.capturingPlayerIndex !== null) {
      this.obeliskLight.color.set(PLAYER_COLORS[this.obeliskState.capturingPlayerIndex] ?? '#38bdf8');
    } else {
      this.obeliskLight.color.setHex(0x38bdf8);
    }

    this.mapMesh.updateObeliskVisual(
      this.obeliskState.ownerPlayerIndex,
      this.obeliskState.capturingPlayerIndex,
      this.obeliskState.progress,
      this.obeliskState.contested,
      this.timeSec,
      this.mapObjectStatesLive,
      this.playerIndexById,
    );
    this.units.interpolate(dt, this.timeSec, this.camera.quaternion);
    this.castles.update(dt, this.timeSec, this.camera.quaternion);
    this.effects.update(dt);
    this.floatingText.update(dt, this.camera);

    this.composer.render();
  };

  public destroy(): void {
    cancelAnimationFrame(this.rafId);
    this.composer.dispose();
    this.renderer.dispose();
  }
}

function findSelectedSlots(snapshot: ClientSnapshot, uids: Set<string>): Set<number> {
  const out = new Set<number>();
  for (const h of snapshot.self.heroes) {
    if (uids.has(h.uid) && h.slotIndex !== null) out.add(h.slotIndex);
  }
  return out;
}

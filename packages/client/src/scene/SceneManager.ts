import * as THREE from 'three';
import { BALANCE, HERO_MAP, MAP_OBJECT_MAP } from '@crown/data';
import type { WaypointTarget } from '@crown/data';
import type { BattleFrame, ClientSnapshot, InspectedUnitInfo, MapObjectRuntimeState, SquadId } from '../clientTypes.js';
import { CastleManager } from './CastleMesh.js';
import { EffectsManager } from './EffectsManager.js';
import { FloatingTextManager } from './FloatingTextManager.js';
import { MapMesh } from './MapMesh.js';
import { NEW_YEAR_EVENT_ENABLED } from './newYear/config.js';
import { NewYearOverlay } from './newYear/NewYearOverlay.js';
import { LAYER_OVERLAY, LAYER_UNITS, LAYER_WORLD } from './SpriteRig.js';
import { UnitManager } from './UnitMesh.js';
import {
  CURSOR_ENEMY_INSPECT,
  CURSOR_ORDER_ASSIST,
  CURSOR_ORDER_ATTACK,
  CURSOR_ORDER_CAPTURE,
  CURSOR_ORDER_PATROL,
  CURSOR_ORDER_RETREAT,
  CURSOR_ORDER_SIEGE,
  CURSOR_SQUAD_SELECT,
  CURSOR_UNIT_SELECT,
} from '../ui/cursors.js';

export interface SceneCallbacks {
  onSelectHero: (heroUid: string | null) => void;
  onSelectHeroes: (heroUids: string[], additive: boolean) => void;
  onSelectBattleSquad?: (squadId: SquadId) => void;
  onRightClickBattleOrder?: (
    x: number,
    z: number,
    target?: {
      targetId?: string;
      targetKind?: 'unit' | 'ally_squad' | 'tower' | 'castle' | 'map_object' | 'obelisk' | 'own_castle' | 'ground';
      targetSquadId?: SquadId;
    },
  ) => void;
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
  onHoverMapObject?: (info: { objectId: string; name: string; ownerName: string | null; ownerColor: string | null; description: string } | null, screenX: number, screenY: number) => void;
}

export class SceneManager {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sunLight: THREE.DirectionalLight;
  private mapMesh: MapMesh;
  private castles: CastleManager;
  private units: UnitManager;
  private effects: EffectsManager;
  private newYear: NewYearOverlay | null = null;
  public readonly floatingText: FloatingTextManager;
  private callbacks: SceneCallbacks;

  private desiredTarget = new THREE.Vector3(0, 0, 12);
  private currentTarget = new THREE.Vector3(0, 0, 12);
  private desiredYaw = 0;
  private currentYaw = 0;
  private baseYaw = 0;
  private readonly maxYawOffset = 0.21; // ~±12° subtle HD-2D parallax, prevents spinning-cardboard feel
  private cameraBaseKey = '';
  private desiredDist = 158;
  private currentDist = 158;
  private camPitch = 0.80;
  private shakeIntensity = 0;

  // Uses physical KeyboardEvent.code (KeyW, KeyA, KeyS, KeyD, KeyQ, KeyE...) so Russian layout works!
  private codes = new Set<string>();
  private isPanDragging = false;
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
  private targetingMode: { kind: 'spell'; radius: number; color: number } | null = null;
  private planningActiveSquadId: SquadId | null = null;
  private battleSelectedSquadId: SquadId | null = null;
  private edgePanEnabled = false;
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
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.autoClear = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x2b3e50);
    this.scene.fog = new THREE.Fog(0x34495c, 200, 440);

    this.camera = new THREE.PerspectiveCamera(25, window.innerWidth / window.innerHeight, 2.0, 680);

    const hemi = new THREE.HemisphereLight(0xdcebff, 0x4b5740, 1.18);
    hemi.layers.enable(LAYER_UNITS);
    hemi.layers.enable(LAYER_OVERLAY);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.55);
    sun.position.set(50, 52, 34);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 240;
    const d = 78;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    sun.layers.enable(LAYER_UNITS);
    sun.layers.enable(LAYER_OVERLAY);
    this.sunLight = sun;
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight(0xa3c8eb, 0.95);
    rim.position.set(-44, 26, -38);
    rim.layers.enable(LAYER_UNITS);
    rim.layers.enable(LAYER_OVERLAY);
    this.scene.add(rim);

    this.mapMesh = new MapMesh();
    this.castles = new CastleManager();
    this.units = new UnitManager();
    this.effects = new EffectsManager();
    this.floatingText = new FloatingTextManager();

    this.effects.onScreenShake = (intensity) => {
      this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    };
    this.units.onUnitHit = (x, z, faction) => {
      this.effects.spawnHitFeedback(x, z, faction);
    };
    this.units.onUnitDied = (x, z, faction, isBig) => {
      this.effects.spawnDeathFeedback(x, z, faction, isBig);
    };
    this.units.onBattleDecal = (x, z, kind) => {
      this.effects.spawnGroundDecal(x, z, kind);
    };
    this.castles.onLowHpSmoke = (x, z) => {
      this.effects.spawnBurst(x, 4.5, z, 0x334155, 1, 1.6, -2.8, 1.4);
    };

    this.scene.add(this.mapMesh.group);
    this.scene.add(this.castles.group);
    this.scene.add(this.units.group);
    this.scene.add(this.effects.group);

    if (NEW_YEAR_EVENT_ENABLED) {
      this.newYear = new NewYearOverlay();
      this.newYear.applyWinterAtmosphere(this.scene);
      this.scene.add(this.newYear.group);
    }

    this.bindEvents();
    this.updateCameraTransform();
    this.rafId = requestAnimationFrame(this.loop);
  }

  public setPlanningActiveSquad(squadId: SquadId | null): void {
    this.planningActiveSquadId = squadId;
  }

  public setEdgePanEnabled(enabled: boolean): void {
    this.edgePanEnabled = enabled;
  }

  public triggerCameraShake(intensity: number): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
  }

  public triggerCritFlash(x: number, z: number): void {
    this.units.triggerCritFlash(x, z);
  }

  public getCameraMinimapState(): { targetX: number; targetZ: number; dist: number; yaw: number; baseYaw: number } {
    return {
      targetX: this.currentTarget.x,
      targetZ: this.currentTarget.z,
      dist: this.currentDist,
      yaw: this.currentYaw,
      baseYaw: this.baseYaw,
    };
  }

  public focusBattleOpening(playerIndex: number, snapshot: ClientSnapshot): void {
    const c = snapshot.map.corners[playerIndex];
    if (!c) return;
    this.baseYaw = this.computeCastleYaw(c.castlePos);
    this.desiredYaw = this.baseYaw;
    this.desiredTarget.set(c.castlePos.x * 0.42, 0, c.castlePos.z * 0.42);
    this.desiredDist = 166;
    this.clampTarget();
  }

  public setBattleSelectedSquad(squadId: SquadId | null): void {
    this.battleSelectedSquadId = squadId;
    this.units.setBattleSelectedSquad(squadId);
    this.mapMesh.updateBattleSquadVisuals(this.lastSnapshot, this.lastBattleFrame, squadId, this.timeSec);
  }

  public focusWorldPoint(x: number, z: number): void {
    this.desiredTarget.set(x, 0, z);
    this.clampTarget();
  }

  public setTargetingMode(mode: { kind: 'spell'; radius: number; color: number } | null): void {
    this.targetingMode = mode;
    if (!mode) {
      this.effects.setReticle(false);
      this.callbacks.onTargetingPreview?.(null);
    }
  }

  private resolveBattleRightClickOrder(clientX: number, clientY: number): {
    x: number;
    z: number;
    targetId?: string;
    targetKind?: 'unit' | 'ally_squad' | 'tower' | 'castle' | 'map_object' | 'obelisk' | 'own_castle' | 'ground';
    targetSquadId?: SquadId;
  } | null {
    if (!this.lastSnapshot || !this.lastBattleFrame) return null;
    this.updateMouseNdc(clientX, clientY);
    this.raycaster.setFromCamera(this.mouseNdc, this.camera);
    const selfIdx = this.lastSnapshot.self.playerIndex;
    const selfSq = this.battleSelectedSquadId;

    // 1) Raycast alive battle units first (enemy -> attack_unit, friendly other squad -> assist_squad)
    const bHits = this.raycaster.intersectObjects(this.units.getPickableUnits('BATTLE'), false);
    if (bHits.length > 0) {
      const info = bHits[0].object.userData.inspectInfo as InspectedUnitInfo | undefined;
      const hitSqId = bHits[0].object.userData.squadId as SquadId | null | undefined;
      if (info && info.unitId) {
        const liveU = this.lastBattleFrame.units.find((u) => u.id === info.unitId && u.alive);
        if (liveU) {
          if (info.isEnemy) {
            return { x: liveU.x, z: liveU.z, targetId: liveU.id, targetKind: 'unit' };
          }
          if (hitSqId && hitSqId !== selfSq) {
            return { x: liveU.x, z: liveU.z, targetKind: 'ally_squad', targetSquadId: hitSqId };
          }
        }
      }
    }

    // 2) Raycast map objects & Obelisk
    const objHits = this.raycaster.intersectObjects(this.mapMesh.getMapObjectPickables(), false);
    if (objHits.length > 0) {
      const ud = objHits[0].object.userData as { isMapObject?: boolean; isObelisk?: boolean; objectId?: string };
      if (ud.isMapObject && ud.objectId) {
        const mo = this.lastSnapshot.map.mapObjects.find((o) => o.id === ud.objectId);
        if (mo) return { x: mo.x, z: mo.z, targetId: mo.id, targetKind: 'map_object' };
      }
      if (ud.isObelisk) {
        return {
          x: this.lastSnapshot.map.obeliskPos.x,
          z: this.lastSnapshot.map.obeliskPos.z,
          targetKind: 'obelisk',
        };
      }
    }

    const pt = this.raycastGround();
    if (!pt) return null;

    // 3) Own castle -> retreat & guard
    const ownCastle = this.lastBattleFrame.castles.find((c) => c.alive && c.playerIndex === selfIdx);
    if (ownCastle && Math.hypot(ownCastle.x - pt.x, ownCastle.z - pt.z) <= 9.0) {
      return { x: ownCastle.x, z: ownCastle.z, targetId: ownCastle.id, targetKind: 'own_castle' };
    }

    // 4) Enemy tower -> siege
    const nearTower = this.lastBattleFrame.towers
      .filter((t) => t.alive && t.playerIndex !== selfIdx && Math.hypot(t.x - pt.x, t.z - pt.z) <= 4.8)
      .sort((a, b) => Math.hypot(a.x - pt.x, a.z - pt.z) - Math.hypot(b.x - pt.x, b.z - pt.z))[0];
    if (nearTower) {
      return { x: nearTower.x, z: nearTower.z, targetId: nearTower.id, targetKind: 'tower' };
    }

    // 5) Enemy castle -> siege (auto-redirects to tower if still alive)
    const nearCastle = this.lastBattleFrame.castles
      .filter((c) => c.alive && c.playerIndex !== selfIdx && Math.hypot(c.x - pt.x, c.z - pt.z) <= 8.0)
      .sort((a, b) => Math.hypot(a.x - pt.x, a.z - pt.z) - Math.hypot(b.x - pt.x, b.z - pt.z))[0];
    if (nearCastle) {
      return { x: nearCastle.x, z: nearCastle.z, targetId: nearCastle.id, targetKind: 'castle' };
    }

    // 6) Neutral map object proximity snap
    const nearObj = this.lastSnapshot.map.mapObjects
      .filter((o) => Math.hypot(o.x - pt.x, o.z - pt.z) <= o.captureRadius + 1.5)
      .sort((a, b) => Math.hypot(a.x - pt.x, a.z - pt.z) - Math.hypot(b.x - pt.x, b.z - pt.z))[0];
    if (nearObj) {
      return { x: nearObj.x, z: nearObj.z, targetId: nearObj.id, targetKind: 'map_object' };
    }

    // 7) Obelisk proximity snap
    const ob = this.lastSnapshot.map.obeliskPos;
    if (Math.hypot(ob.x - pt.x, ob.z - pt.z) <= this.lastSnapshot.map.obeliskCaptureRadius + 1.5) {
      return { x: ob.x, z: ob.z, targetKind: 'obelisk' };
    }

    // 8) Empty ground -> patrol
    return { x: pt.x, z: pt.z, targetKind: 'ground' };
  }

  public triggerEmoteDance(playerIndex: number, danceIndex: number, phrase: string): void {
    this.units.triggerDanceForPlayer(playerIndex, danceIndex, 3.8);
    if (!this.lastSnapshot) return;
    const corner = this.lastSnapshot.map.corners[playerIndex];
    if (!corner) return;
    const pos = corner.slots[1] ?? corner.castlePos;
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
    this.floatingText.setBattleMode(snapshot.phase === 'BATTLE');
    this.selectedHeroUids = new Set(selectedHeroUids);
    this.playerIndexById.clear();
    for (const p of snapshot.players) this.playerIndexById.set(p.id, p.playerIndex);
    this.mapObjectStatesLive = (snapshot.mapObjectStates ?? []).map((o) => ({ ...o }));

    this.mapMesh.syncMap(snapshot.map, snapshot.self.playerIndex);
    this.castles.syncFromSnapshot(snapshot);
    this.newYear?.syncFromSnapshot(snapshot);

    if (snapshot.phase === 'LOBBY') {
      this.cameraBaseKey = '';
    } else {
      const baseKey = `${snapshot.map.seed}:${snapshot.map.playerCount}:${snapshot.self.playerIndex}`;
      if (baseKey !== this.cameraBaseKey) {
        this.cameraBaseKey = baseKey;
        const selfCorner = snapshot.map.corners[snapshot.self.playerIndex];
        if (selfCorner) {
          this.baseYaw = this.computeCastleYaw(selfCorner.castlePos);
          this.desiredYaw = this.baseYaw;
          this.currentYaw = this.baseYaw;
          this.desiredTarget.set(selfCorner.castlePos.x * 0.88, 0, selfCorner.castlePos.z * 0.88);
          this.currentTarget.copy(this.desiredTarget);
          this.desiredDist = 178;
          this.currentDist = 178;
        }
      }
    }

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

      // Trigger golden merge burst when a 3-in-1 merge just happened!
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

  public applyBattleFrame(frame: BattleFrame, selectedSquadId?: SquadId | null): void {
    if (selectedSquadId !== undefined) this.battleSelectedSquadId = selectedSquadId;
    this.lastBattleFrame = frame;
    this.castles.syncFromBattleFrame(frame);
    this.newYear?.syncFromBattleFrame(frame);
    this.units.syncBattleFrame(frame, this.battleSelectedSquadId);
    this.effects.syncBattleFrame(frame);
    this.mapMesh.updateBattleSquadVisuals(this.lastSnapshot, frame, this.battleSelectedSquadId, this.timeSec);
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

  private tryHoverMapObjectOrCastle(
    clientX: number,
    clientY: number,
  ): 'obelisk' | 'map_object' | 'own_castle' | 'enemy_castle' | 'own_tower' | 'enemy_tower' | null {
    if (!this.lastSnapshot) return null;
    const selfIdx = this.lastSnapshot.self.playerIndex;
    this.raycaster.setFromCamera(this.mouseNdc, this.camera);

    const objHits = this.raycaster.intersectObjects(this.mapMesh.getMapObjectPickables(), false);
    if (objHits.length > 0) {
      const ud = objHits[0].object.userData as { isMapObject?: boolean; isObelisk?: boolean; objectId?: string; objectKind?: string };
      if (ud.isMapObject && ud.objectId) {
        const def = MAP_OBJECT_MAP[ud.objectKind as keyof typeof MAP_OBJECT_MAP];
        const st = this.mapObjectStatesLive.find((o) => o.id === ud.objectId);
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
        if (def) {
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
          return 'map_object';
        }
      } else if (ud.isObelisk) {
        let ownerName: string | null = null;
        let ownerColor: string | null = null;
        if (this.obeliskState.contested) {
          ownerName = '⚔ Спорный';
          ownerColor = '#f59e0b';
        } else if (
          this.obeliskState.ownerPlayerIndex !== null &&
          this.obeliskState.capturingPlayerIndex !== null &&
          this.obeliskState.capturingPlayerIndex !== this.obeliskState.ownerPlayerIndex
        ) {
          const owner = this.lastSnapshot.players.find((pl) => pl.playerIndex === this.obeliskState.ownerPlayerIndex);
          const cap = this.lastSnapshot.players.find((pl) => pl.playerIndex === this.obeliskState.capturingPlayerIndex);
          ownerName = `Перезахват: ${cap?.name ?? ''} ${Math.round(this.obeliskState.progress * 100)}% (влад. ${owner?.name ?? ''})`;
          ownerColor = cap?.color ?? '#38bdf8';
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
            name: '🔷 Главный Обелиск',
            ownerName,
            ownerColor,
            description: '+2g при захвате и каждые 10с (до 4g), -2 HP молнии по врагам, +15% урон/скор., +20% осада.',
          },
          clientX,
          clientY,
        );
        return 'obelisk';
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
          return p.playerIndex === selfIdx ? 'own_castle' : 'enemy_castle';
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
            return t.playerIndex === selfIdx ? 'own_tower' : 'enemy_tower';
          }
        }
      }
    }

    return null;
  }

  private resolveOrderCursorForStructure(
    hoverKind: 'obelisk' | 'map_object' | 'own_castle' | 'enemy_castle' | 'own_tower' | 'enemy_tower',
    hasSquad: boolean,
  ): string {
    if (!hasSquad) return 'pointer';
    if (hoverKind === 'obelisk' || hoverKind === 'map_object') return CURSOR_ORDER_CAPTURE;
    if (hoverKind === 'enemy_castle' || hoverKind === 'enemy_tower') return CURSOR_ORDER_SIEGE;
    return CURSOR_ORDER_RETREAT;
  }

  private emitStructurePreview(
    hoverKind: 'obelisk' | 'map_object' | 'own_castle' | 'enemy_castle' | 'own_tower' | 'enemy_tower',
    clientX: number,
    clientY: number,
    isPlanning: boolean,
  ): void {
    if (hoverKind === 'obelisk') {
      this.callbacks.onTargetingPreview?.({
        mode: 'rally',
        label: isPlanning ? '🔷 Цель: Обелиск' : '🔷 Захват: Обелиск',
        sub: isPlanning ? 'ПКМ • Стартовая цель отряда' : 'ПКМ • Захват и охрана',
        x: clientX,
        y: clientY,
      });
    } else if (hoverKind === 'map_object') {
      this.callbacks.onTargetingPreview?.({
        mode: 'rally',
        label: isPlanning ? '🚩 Цель: Объект' : '🚩 Захват: Объект',
        sub: isPlanning ? 'ПКМ • Стартовая цель отряда' : 'ПКМ • Захват (+1⚡ при взятии)',
        x: clientX,
        y: clientY,
      });
    } else if (hoverKind === 'enemy_tower' || hoverKind === 'enemy_castle') {
      this.callbacks.onTargetingPreview?.({
        mode: 'siege',
        label: hoverKind === 'enemy_tower' ? '🏰 Штурм башни' : '🏰 Штурм замка',
        sub: isPlanning ? 'ПКМ • Стартовая цель отряда' : 'ПКМ • Сначала бойцы, затем стены',
        x: clientX,
        y: clientY,
      });
    } else {
      this.callbacks.onTargetingPreview?.({
        mode: 'rally',
        label: isPlanning ? '🛡 Цель: Охрана базы' : '↩ Отход домой',
        sub: isPlanning ? 'ПКМ • Держать оборону' : 'ПКМ • Мгновенный выход из боя',
        x: clientX,
        y: clientY,
      });
    }
  }

  private refreshBattleHover(clientX: number, clientY: number): void {
    this.updateMouseNdc(clientX, clientY);
    this.raycaster.setFromCamera(this.mouseNdc, this.camera);
    const hasSquad = Boolean(this.lastSnapshot?.self.alive && this.battleSelectedSquadId);
    const bHits = this.raycaster.intersectObjects(this.units.getPickableUnits('BATTLE'), false);
    if (bHits.length > 0) {
      this.callbacks.onHoverMapObject?.(null, 0, 0);
      const info = bHits[0].object.userData.inspectInfo as InspectedUnitInfo | undefined;
      const hitSqId = bHits[0].object.userData.squadId as SquadId | null | undefined;
      const liveU =
        info?.unitId && this.lastBattleFrame
          ? this.lastBattleFrame.units.find((u) => u.id === info.unitId && u.alive)
          : undefined;
      if (info?.isEnemy) {
        this.renderer.domElement.style.cursor = hasSquad ? CURSOR_ORDER_ATTACK : CURSOR_ENEMY_INSPECT;
        if (hasSquad && liveU) {
          this.units.setBattleHoveredSquad(liveU.playerId, hitSqId ?? null, 'attack');
          const sqCount = hitSqId
            ? (this.lastBattleFrame?.units.filter(
                (u) => u.alive && u.playerId === liveU.playerId && u.squadId === hitSqId && u.role === 'hero',
              ).length ?? 1)
            : 1;
          this.callbacks.onTargetingPreview?.({
            mode: 'focus',
            label: hitSqId ? `⚔ Атака Отр. ${hitSqId}` : '⚔ Атака врага',
            sub: `ПКМ • ${sqCount} гер. в отряде`,
            x: clientX,
            y: clientY,
          });
        } else {
          this.units.setBattleHoveredSquad(null, null, null);
          this.callbacks.onTargetingPreview?.(null);
        }
      } else if (hasSquad && hitSqId && hitSqId !== this.battleSelectedSquadId) {
        this.renderer.domElement.style.cursor = CURSOR_ORDER_ASSIST;
        this.units.setBattleHoveredSquad(this.lastSnapshot!.self.id, hitSqId, 'assist');
        this.callbacks.onTargetingPreview?.({
          mode: 'rally',
          label: `🤝 Помощь Отр. ${hitSqId}`,
          sub: 'ПКМ • Подкрепление союзнику',
          x: clientX,
          y: clientY,
        });
      } else {
        this.renderer.domElement.style.cursor = hitSqId ? CURSOR_SQUAD_SELECT : CURSOR_UNIT_SELECT;
        this.units.setBattleHoveredSquad(null, null, null);
        this.callbacks.onTargetingPreview?.(null);
      }
      if (info) {
        const p = this.projectObjectTop(bHits[0].object);
        this.callbacks.onHoverUnit?.(info, p.x, p.y);
      } else {
        this.callbacks.onHoverUnit?.(null, 0, 0);
      }
      return;
    }
    this.units.setBattleHoveredSquad(null, null, null);
    this.callbacks.onHoverUnit?.(null, 0, 0);
    const hoverKind = this.tryHoverMapObjectOrCastle(clientX, clientY);
    if (hoverKind) {
      this.renderer.domElement.style.cursor = this.resolveOrderCursorForStructure(hoverKind, hasSquad);
      if (hasSquad) this.emitStructurePreview(hoverKind, clientX, clientY, false);
      else this.callbacks.onTargetingPreview?.(null);
      return;
    }
    this.callbacks.onHoverMapObject?.(null, 0, 0);
    this.callbacks.onTargetingPreview?.(null);
    if (hasSquad) {
      const pt = this.raycastGround();
      this.renderer.domElement.style.cursor =
        pt && Math.hypot(pt.x, pt.z) <= BALANCE.arenaRadius ? CURSOR_ORDER_PATROL : 'default';
    } else {
      this.renderer.domElement.style.cursor = 'default';
    }
  }

  private computeCastleYaw(castlePos: { x: number; z: number }): number {
    // Camera sits at target + (sin(yaw), cos(yaw)) * horiz, so placing this castle in the foreground
    // (between camera and Obelisk) requires sin(yaw) ∝ castlePos.x and cos(yaw) ∝ castlePos.z.
    return Math.atan2(castlePos.x, castlePos.z);
  }

  private clampYaw(): void {
    this.desiredYaw = Math.max(
      this.baseYaw - this.maxYawOffset,
      Math.min(this.baseYaw + this.maxYawOffset, this.desiredYaw),
    );
  }

  public focusCastle(playerIndex: number, snapshot: ClientSnapshot): void {
    const c = snapshot.map.corners[playerIndex];
    if (!c) return;
    const isSelf = playerIndex === snapshot.self.playerIndex;
    if (isSelf) {
      this.baseYaw = this.computeCastleYaw(c.castlePos);
      this.desiredYaw = this.baseYaw;
      if (this.currentPhase === 'LOBBY') {
        this.currentYaw = this.baseYaw;
      }
      this.desiredTarget.set(c.castlePos.x * 0.88, 0, c.castlePos.z * 0.88);
      this.desiredDist = 178;
    } else {
      // Inspecting an enemy castle pans smoothly without spinning the map 180°
      this.desiredTarget.set(c.castlePos.x * 0.72, 0, c.castlePos.z * 0.72);
      this.desiredDist = 152;
      this.clampYaw();
    }
    this.clampTarget();
  }

  public focusObelisk(): void {
    this.desiredTarget.set(0, 0, 0);
    this.desiredDist = 122;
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
    const selSlots = findSelectedSlots(snapshot, selectedHeroUids);
    const selHero =
      selectedHeroUids.size === 1
        ? snapshot.self.heroes.find((h) => selectedHeroUids.has(h.uid))
        : undefined;
    const benchPlacementActive = externalBenchDrag || Boolean(selHero && selHero.slotIndex === null);
    this.mapMesh.setSlotsVisible(true, selSlots, fieldIsFull, occupied, benchPlacementActive);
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
    this.planningActiveSquadId = null;
    this.battleSelectedSquadId = null;
    this.dragHeroUid = null;
    this.setTargetingMode(null);
    this.effects.clearAll();
    this.floatingText.clear();
    this.mapMesh.setSlotsVisible(false, null);
    this.mapMesh.updateBattleSquadVisuals(null, null, null, 0);
    this.mapMesh.updateSuddenDeath(false, 52);
    this.callbacks.onHoverUnit?.(null, 0, 0);
    this.callbacks.onHoverMapObject?.(null, 0, 0);
    this.callbacks.onTargetingPreview?.(null);
    this.units.setBattleHoveredSquad(null, null, null);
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
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });

    window.addEventListener('blur', () => {
      this.codes.clear();
      this.isPanDragging = false;
      this.callbacks.onHoverUnit?.(null, 0, 0);
      this.callbacks.onHoverMapObject?.(null, 0, 0);
      this.callbacks.onTargetingPreview?.(null);
      this.units.setBattleHoveredSquad(null, null, null);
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
      this.units.setBattleHoveredSquad(null, null, null);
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
          const pt = this.raycastGround();
          if (pt) this.callbacks.onClickGround(pt.x, pt.z);
          return;
        }

        if (this.currentPhase === 'PLANNING') {
          this.raycaster.setFromCamera(this.mouseNdc, this.camera);
          const heroHits = this.raycaster.intersectObjects(this.units.getPickableHeroes(), false);
          if (heroHits.length > 0) {
            const data = heroHits[0].object.userData as { heroUid: string };
            this.dragHeroUid = data.heroUid;
            return;
          }
          // Fixed 3-zone squads: LKM-drag on empty terrain pans camera smoothly (no box select)
          this.isPanDragging = true;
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
        } else {
          this.callbacks.onSelectHero(uid);
        }
        this.isPanDragging = false;
        return;
      }

      // Short RMB in Planning: set starting order for selected squad OR right-click own hero to bench
      if (this.isPanDragging && !this.dragMoved && e.button === 2 && !this.targetingMode && this.currentPhase === 'PLANNING' && this.lastSnapshot) {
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
        if (this.planningActiveSquadId !== null || this.selectedHeroUids.size > 0) {
          const target = this.resolveWaypointUnderCursor();
          if (target) {
            this.callbacks.onRightClickWaypoint?.(target, false);
          }
        }
        this.isPanDragging = false;
        return;
      }

      // Short RMB in Battle: contextual order for selected squad
      if (this.isPanDragging && !this.dragMoved && e.button === 2 && !this.targetingMode && this.currentPhase === 'BATTLE' && this.lastSnapshot && this.battleSelectedSquadId) {
        const order = this.resolveBattleRightClickOrder(e.clientX, e.clientY);
        if (order) {
          this.callbacks.onRightClickBattleOrder?.(order.x, order.z, {
            targetId: order.targetId,
            targetKind: order.targetKind,
            targetSquadId: order.targetSquadId,
          });
        }
        this.isPanDragging = false;
        return;
      }

      if (this.isPanDragging && !this.dragMoved && e.button === 0 && !this.targetingMode) {
        this.raycaster.setFromCamera(this.mouseNdc, this.camera);
        if (this.currentPhase === 'PLANNING' && this.lastSnapshot) {
          const allHits = this.raycaster.intersectObjects(this.units.getPickableUnits('PLANNING'), false);
          if (allHits.length > 0) {
            const info = allHits[0].object.userData.inspectInfo as InspectedUnitInfo | undefined;
            if (info && info.isEnemy) {
              this.callbacks.onInspectUnit(info);
              this.isPanDragging = false;
              this.downButton = -1;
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
        } else if (this.currentPhase === 'BATTLE') {
          const bHits = this.raycaster.intersectObjects(this.units.getPickableUnits('BATTLE'), false);
          if (bHits.length > 0) {
            const info = bHits[0].object.userData.inspectInfo as InspectedUnitInfo | undefined;
            const hitSqId = bHits[0].object.userData.squadId as SquadId | null | undefined;
            if (info && !info.isEnemy && hitSqId) {
              this.callbacks.onSelectBattleSquad?.(hitSqId);
            }
            this.callbacks.onInspectUnit(info ?? null);
          } else {
            this.callbacks.onInspectUnit(null);
          }
        }
      }

      this.isPanDragging = false;
      this.downButton = -1;
    });

    window.addEventListener('mousemove', (e) => {
      this.updateMouseNdc(e.clientX, e.clientY);
      const distMoved = Math.hypot(e.clientX - this.downMouse.x, e.clientY - this.downMouse.y);
      const threshold = this.downButton === 2 ? 8 : 5;
      if (distMoved > threshold) this.dragMoved = true;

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

      if (this.isPanDragging) {
        if (!this.dragMoved) return;
        this.callbacks.onHoverUnit?.(null, 0, 0);
        this.callbacks.onHoverMapObject?.(null, 0, 0);
        const dx = e.clientX - this.lastMouse.x;
        const dy = e.clientY - this.lastMouse.y;
        this.lastMouse = { x: e.clientX, y: e.clientY };
        dom.style.cursor = 'grabbing';
        if (e.shiftKey) {
          this.desiredYaw -= dx * 0.0045;
          this.clampYaw();
        } else {
          const panSpeed = this.desiredDist * 0.00095;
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

      // Dynamic hover cursors, hex slot glow, neutral object tooltip & floating unit nameplate!
      const singleSelected = this.selectedHeroUids.size === 1;
      this.raycaster.setFromCamera(this.mouseNdc, this.camera);
      if (this.currentPhase === 'PLANNING') {
        const hasOrderSquad = Boolean(
          this.lastSnapshot?.self.alive && (this.planningActiveSquadId !== null || this.selectedHeroUids.size > 0),
        );
        const ownHits = this.raycaster.intersectObjects(this.units.getPickableHeroes(), false);
        if (ownHits.length > 0) {
          this.callbacks.onHoverMapObject?.(null, 0, 0);
          this.mapMesh.setHoveredSlot(null, singleSelected);
          const info = ownHits[0].object.userData.inspectInfo as InspectedUnitInfo | undefined;
          const ownHero =
            info && this.lastSnapshot
              ? this.lastSnapshot.self.heroes.find((h) => h.uid === info.heroUid)
              : undefined;
          dom.style.cursor = ownHero?.squadId ? CURSOR_SQUAD_SELECT : CURSOR_UNIT_SELECT;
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
          this.callbacks.onHoverMapObject?.(null, 0, 0);
          dom.style.cursor = CURSOR_ENEMY_INSPECT;
          this.mapMesh.setHoveredSlot(null, singleSelected);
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

        const hoverKind = this.tryHoverMapObjectOrCastle(e.clientX, e.clientY);
        if (hoverKind) {
          dom.style.cursor = this.resolveOrderCursorForStructure(hoverKind, hasOrderSquad);
          if (hasOrderSquad) this.emitStructurePreview(hoverKind, e.clientX, e.clientY, true);
          else this.callbacks.onTargetingPreview?.(null);
          return;
        }
        this.callbacks.onHoverMapObject?.(null, 0, 0);
        this.callbacks.onTargetingPreview?.(null);

        const slotHits = this.raycaster.intersectObjects(this.mapMesh.getSlotPickables(), false);
        if (slotHits.length > 0) {
          const idx = (slotHits[0].object.userData as { slotIndex: number }).slotIndex;
          this.mapMesh.setHoveredSlot(idx, singleSelected);
          dom.style.cursor = singleSelected ? 'pointer' : 'default';
          return;
        }
        this.mapMesh.setHoveredSlot(null, singleSelected);
        if (hasOrderSquad) {
          const pt = this.raycastGround();
          dom.style.cursor =
            pt && Math.hypot(pt.x, pt.z) <= BALANCE.arenaRadius ? CURSOR_ORDER_PATROL : 'default';
        } else {
          dom.style.cursor = 'default';
        }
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
        this.desiredDist = Math.max(46, Math.min(290, this.desiredDist + e.deltaY * 0.09));
      },
      { passive: false },
    );
  }

  private resolveWaypointUnderCursor(): WaypointTarget | null {
    if (!this.lastSnapshot) return null;
    this.raycaster.setFromCamera(this.mouseNdc, this.camera);
    const objHits = this.raycaster.intersectObjects(this.mapMesh.getMapObjectPickables(), false);
    if (objHits.length > 0) {
      const ud = objHits[0].object.userData as { isMapObject?: boolean; isObelisk?: boolean; objectId?: string };
      if (ud.isMapObject && ud.objectId) return { kind: 'map_object', objectId: ud.objectId };
      if (ud.isObelisk) return { kind: 'obelisk' };
    }

    const pt = this.raycastGround();
    if (!pt) return null;

    // Proximity snap to neutral object, Obelisk, own castle (guard), or enemy castle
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

    // Empty ground -> patrol position for the squad
    return {
      kind: 'position',
      x: Math.round(pt.x * 100) / 100,
      z: Math.round(pt.z * 100) / 100,
    };
  }

  private updateMouseNdc(clientX: number, clientY: number): void {
    this.mouseNdc.x = (clientX / window.innerWidth) * 2 - 1;
    this.mouseNdc.y = -(clientY / window.innerHeight) * 2 + 1;
  }

  private clampTarget(): void {
    const limit = Math.max(46, (this.lastSnapshot?.map.arenaRadius ?? BALANCE.arenaRadius) - 4);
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
      this.desiredYaw = Math.sin(this.timeSec * 0.22) * 0.16;
      this.desiredTarget.set(0, 0, 0);
      this.desiredDist = 185;
    } else {
      const pan = 48 * dt;
      const forward = new THREE.Vector3(-Math.sin(this.desiredYaw), 0, -Math.cos(this.desiredYaw));
      const right = new THREE.Vector3(Math.cos(this.desiredYaw), 0, -Math.sin(this.desiredYaw));
      if (this.codes.has('KeyW') || this.codes.has('ArrowUp')) this.desiredTarget.addScaledVector(forward, pan);
      if (this.codes.has('KeyS') || this.codes.has('ArrowDown')) this.desiredTarget.addScaledVector(forward, -pan);
      if (this.codes.has('KeyA') || this.codes.has('ArrowLeft')) this.desiredTarget.addScaledVector(right, -pan);
      if (this.codes.has('KeyD') || this.codes.has('ArrowRight')) this.desiredTarget.addScaledVector(right, pan);
      if (this.edgePanEnabled && this.pointerOnCanvas && !this.isPanDragging && !this.dragHeroUid) {
        const margin = 16;
        if (this.lastPointerClient.x < margin) this.desiredTarget.addScaledVector(right, -pan * 0.85);
        else if (this.lastPointerClient.x > window.innerWidth - margin) this.desiredTarget.addScaledVector(right, pan * 0.85);
        if (this.lastPointerClient.y < margin) this.desiredTarget.addScaledVector(forward, pan * 0.85);
        else if (this.lastPointerClient.y > window.innerHeight - margin) this.desiredTarget.addScaledVector(forward, -pan * 0.85);
      }
      if (this.codes.has('KeyQ')) this.desiredYaw += 0.85 * dt;
      if (this.codes.has('KeyE')) this.desiredYaw -= 0.85 * dt;
      this.clampYaw();
      this.clampTarget();
    }

    const damp = Math.min(1, dt * 8.5);
    this.currentTarget.lerp(this.desiredTarget, damp);
    this.currentYaw += (this.desiredYaw - this.currentYaw) * damp;
    this.currentDist += (this.desiredDist - this.currentDist) * damp;
    if (this.shakeIntensity > 0) this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.2);

    const fog = this.scene.fog as THREE.Fog;
    fog.near = this.currentDist + 24;
    fog.far = this.currentDist + 148;

    this.updateCameraTransform();

    this.mapMesh.updateObeliskVisual(
      this.obeliskState.ownerPlayerIndex,
      this.obeliskState.capturingPlayerIndex,
      this.obeliskState.progress,
      this.obeliskState.contested,
      this.timeSec,
      this.currentYaw,
      this.mapObjectStatesLive,
      this.playerIndexById,
    );
    this.mapMesh.updateBattleSquadVisuals(
      this.lastSnapshot,
      this.lastBattleFrame,
      this.battleSelectedSquadId,
      this.timeSec,
    );
    this.units.interpolate(dt, this.timeSec, this.camera.quaternion, this.currentYaw);
    this.castles.update(dt, this.timeSec, this.camera.quaternion, this.currentYaw);
    this.newYear?.update(dt, this.timeSec, this.currentYaw);
    this.effects.update(dt);
    this.floatingText.update(dt, this.camera);

    this.scene.updateMatrixWorld();
    this.camera.updateMatrixWorld();

    // Shadow pass includes both world objects and unit sprites via public renderer.render()
    this.camera.layers.set(LAYER_WORLD);
    this.camera.layers.enable(LAYER_UNITS);
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
    this.renderer.shadowMap.needsUpdate = false;

    // Pass 1: Terrain, bridges, shadows, ground rings, map objects, obelisk, castles, towers, obstacles
    this.camera.layers.set(LAYER_WORLD);
    this.renderer.clear(true, true, true);
    this.renderer.render(this.scene, this.camera);

    // Pass 2: Unit sprites always above environment/object sprites, depth-sorted against each other
    const savedBg = this.scene.background;
    this.scene.background = null;
    this.renderer.clearDepth();
    this.camera.layers.set(LAYER_UNITS);
    this.renderer.render(this.scene, this.camera);

    // Pass 3: World-space HUD overlays (HP bars, nameplates, object labels, waypoint badges) & air VFX
    this.camera.layers.set(LAYER_OVERLAY);
    this.renderer.render(this.scene, this.camera);

    this.scene.background = savedBg;
    this.camera.layers.set(LAYER_WORLD);
  };

  public destroy(): void {
    cancelAnimationFrame(this.rafId);
    this.newYear?.dispose();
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

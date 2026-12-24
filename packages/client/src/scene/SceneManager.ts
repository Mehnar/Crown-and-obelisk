import * as THREE from 'three';
import type { BattleFrame, ClientSnapshot } from '../clientTypes.js';
import { CastleManager } from './CastleMesh.js';
import { EffectsManager } from './EffectsManager.js';
import { FloatingTextManager } from './FloatingTextManager.js';
import { MapMesh } from './MapMesh.js';
import { UnitManager } from './UnitMesh.js';

export interface SceneCallbacks {
  onSelectSquad: (squadUid: string | null) => void;
  onClickSlot: (slotIndex: number) => void;
  onClickGround: (x: number, z: number) => void;
}

export class SceneManager {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private mapMesh: MapMesh;
  private castles: CastleManager;
  private units: UnitManager;
  private effects: EffectsManager;
  public readonly floatingText: FloatingTextManager;
  private callbacks: SceneCallbacks;

  private desiredTarget = new THREE.Vector3(0, 0, 10);
  private currentTarget = new THREE.Vector3(0, 0, 10);
  private desiredYaw = 0;
  private currentYaw = 0;
  private desiredDist = 54;
  private currentDist = 54;
  private camPitch = 0.84;
  private shakeIntensity = 0;

  private keys = new Set<string>();
  private isRightDragging = false;
  private lastMouse = { x: 0, y: 0 };
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private mouseNdc = new THREE.Vector2();
  private targetingMode: { kind: 'horn' | 'spell'; radius: number; color: number } | null = null;
  private timeSec = 0;
  private lastFrameTime = performance.now();
  private rafId = 0;
  private currentPhase: ClientSnapshot['phase'] = 'LOBBY';
  private obeliskState = {
    ownerPlayerIndex: null as number | null,
    capturingPlayerIndex: null as number | null,
    progress: 0,
    contested: false,
  };
  private playerIndexById = new Map<string, number>();

  constructor(container: HTMLElement, callbacks: SceneCallbacks) {
    this.callbacks = callbacks;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x162235);
    this.scene.fog = new THREE.FogExp2(0x1e2c45, 0.0042);

    this.camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.5, 280);

    // Rich sunlit fantasy 3-point lighting
    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x3b3326, 0.95);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff3cc, 1.65);
    sun.position.set(38, 62, 30);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 170;
    const d = 52;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0x93c5fd, 0.55);
    rim.position.set(-40, 28, -36);
    this.scene.add(rim);

    this.mapMesh = new MapMesh();
    this.castles = new CastleManager();
    this.units = new UnitManager();
    this.effects = new EffectsManager();
    this.floatingText = new FloatingTextManager();

    // Wire juicy visual callbacks
    this.effects.onScreenShake = (intensity) => {
      this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    };
    this.units.onUnitHit = (x, z, color) => {
      this.effects.spawnBurst(x, 1.1, z, color, 3, 3.2, 8, 0.3);
    };
    this.units.onUnitDied = (x, z, color, isCmd) => {
      this.effects.spawnBurst(x, 1.0, z, color, isCmd ? 14 : 6, isCmd ? 6.5 : 4, 7, isCmd ? 0.8 : 0.5);
    };
    this.castles.onLowHpSmoke = (x, z) => {
      this.effects.spawnBurst(x, 4.5, z, 0x334155, 1, 1.6, -2.8, 1.4);
    };

    this.scene.add(this.mapMesh.group);
    this.scene.add(this.castles.group);
    this.scene.add(this.units.group);
    this.scene.add(this.effects.group);

    this.bindEvents();
    this.updateCameraTransform();
    this.loop();
  }

  public setTargetingMode(mode: { kind: 'horn' | 'spell'; radius: number; color: number } | null): void {
    this.targetingMode = mode;
    if (!mode) this.effects.setReticle(false);
  }

  public applySnapshot(snapshot: ClientSnapshot, selectedSquadUid: string | null): void {
    const prevPhase = this.currentPhase;
    this.currentPhase = snapshot.phase;
    this.playerIndexById.clear();
    for (const p of snapshot.players) {
      this.playerIndexById.set(p.id, p.playerIndex);
    }

    this.mapMesh.syncMap(snapshot.map, snapshot.self.playerIndex);
    this.castles.syncFromSnapshot(snapshot);

    if (snapshot.phase === 'PLANNING') {
      if (prevPhase !== 'PLANNING') {
        this.effects.clearAll();
        this.floatingText.clear();
        this.mapMesh.updateSuddenDeath(false, 44);
      }
      this.mapMesh.setSlotsVisible(true, findSelectedSlot(snapshot, selectedSquadUid));
      this.mapMesh.updateRouteArrows(snapshot);
      this.units.showPlanningPreview(snapshot, selectedSquadUid);
      this.obeliskState = { ownerPlayerIndex: null, capturingPlayerIndex: null, progress: 0, contested: false };
    } else if (snapshot.phase === 'ROUND_SUMMARY' || snapshot.phase === 'GAME_OVER') {
      this.mapMesh.setSlotsVisible(false, null);
      if (prevPhase !== snapshot.phase) {
        this.effects.clearAll();
        this.setTargetingMode(null);
      }
    } else {
      this.mapMesh.setSlotsVisible(false, null);
    }
  }

  public getMemoryStats(): { geometries: number; textures: number; programs: number } {
    return {
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      programs: this.renderer.info.programs?.length ?? 0,
    };
  }

  public applyBattleFrame(frame: BattleFrame): void {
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

    for (const ev of frame.events) {
      this.effects.spawnEvent(ev);
      if (ev.type === 'castle_hit' && ev.playerIndex !== undefined) {
        this.castles.triggerCastleShake(ev.playerIndex);
        if ((ev.amount ?? 0) >= 1) {
          this.floatingText.spawn(`-${Math.round(ev.amount!)}`, ev.x, 8.5, ev.z, { color: '#fca5a5', size: 'md' });
        }
      } else if (ev.type === 'damage_num' && ev.amount) {
        this.floatingText.spawn(
          ev.isCrit ? `${ev.amount}!` : `${ev.amount}`,
          ev.x,
          2.2,
          ev.z,
          { color: ev.color ?? '#f8fafc', size: ev.isCrit ? 'lg' : 'sm', duration: ev.isCrit ? 1.1 : 0.72 },
        );
      } else if (ev.type === 'heal_pulse' && ev.amount) {
        this.floatingText.spawn(`+${ev.amount}`, ev.x, 2.0, ev.z, { color: '#4ade80', size: 'sm', duration: 0.8 });
      } else if (ev.type === 'gold_gain' && ev.text) {
        this.floatingText.spawn(ev.text, ev.x, 6.2, ev.z, { color: '#fbbf24', size: 'lg', duration: 1.3 });
      } else if (ev.type === 'commander_died' && ev.text) {
        this.floatingText.spawn(ev.text, ev.x, 3.2, ev.z, { color: '#f87171', size: 'lg', duration: 1.4 });
      } else if (ev.type === 'castle_shield' && ev.text) {
        this.floatingText.spawn(ev.text, ev.x, 9.5, ev.z, { color: '#60a5fa', size: 'lg', duration: 1.5 });
      }
    }
  }

  public focusCastle(playerIndex: number, snapshot: ClientSnapshot): void {
    const c = snapshot.map.corners[playerIndex];
    if (!c) return;
    this.desiredTarget.set(c.castlePos.x * 0.45, 0, c.castlePos.z * 0.45);
    this.desiredYaw = c.angle - Math.PI / 2;
    this.desiredDist = 52;
  }

  public focusObelisk(): void {
    this.desiredTarget.set(0, 0, 0);
    this.desiredDist = 44;
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });

    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keys.add(e.key.toLowerCase());
      if (e.key === ' ') {
        this.focusObelisk();
      }
      if (e.key === 'Escape' && this.targetingMode) {
        this.setTargetingMode(null);
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.key.toLowerCase());
    });

    dom.addEventListener('contextmenu', (e) => e.preventDefault());

    dom.addEventListener('mousedown', (e) => {
      if (e.button === 2 || e.button === 1) {
        this.isRightDragging = true;
        this.lastMouse = { x: e.clientX, y: e.clientY };
        return;
      }
      if (e.button === 0) {
        this.handleLeftClick(e);
      }
    });

    window.addEventListener('mouseup', () => {
      this.isRightDragging = false;
    });

    window.addEventListener('mousemove', (e) => {
      this.mouseNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.mouseNdc.y = -(e.clientY / window.innerHeight) * 2 + 1;

      if (this.isRightDragging) {
        const dx = e.clientX - this.lastMouse.x;
        const dy = e.clientY - this.lastMouse.y;
        this.lastMouse = { x: e.clientX, y: e.clientY };
        if (e.shiftKey) {
          this.desiredYaw -= dx * 0.008;
        } else {
          const panSpeed = this.desiredDist * 0.0014;
          const forward = new THREE.Vector3(-Math.sin(this.desiredYaw), 0, -Math.cos(this.desiredYaw));
          const right = new THREE.Vector3(Math.cos(this.desiredYaw), 0, -Math.sin(this.desiredYaw));
          this.desiredTarget.addScaledVector(right, -dx * panSpeed);
          this.desiredTarget.addScaledVector(forward, dy * panSpeed);
          this.desiredTarget.x = Math.max(-36, Math.min(36, this.desiredTarget.x));
          this.desiredTarget.z = Math.max(-36, Math.min(36, this.desiredTarget.z));
        }
      }

      if (this.targetingMode) {
        const pt = this.raycastGround();
        if (pt) {
          this.effects.setReticle(true, pt.x, pt.z, this.targetingMode.radius, this.targetingMode.color);
        }
      }
    });

    dom.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.desiredDist = Math.max(22, Math.min(92, this.desiredDist + e.deltaY * 0.04));
      },
      { passive: false },
    );
  }

  private handleLeftClick(e: MouseEvent): void {
    this.mouseNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
    this.mouseNdc.y = -(e.clientY / window.innerHeight) * 2 + 1;
    this.raycaster.setFromCamera(this.mouseNdc, this.camera);

    if (this.targetingMode) {
      const pt = this.raycastGround();
      if (pt) this.callbacks.onClickGround(pt.x, pt.z);
      return;
    }

    if (this.currentPhase === 'PLANNING') {
      const squadHits = this.raycaster.intersectObjects(this.units.getPickableSquads(), false);
      if (squadHits.length > 0) {
        const data = squadHits[0].object.userData as { squadUid: string };
        this.callbacks.onSelectSquad(data.squadUid);
        return;
      }

      const slotHits = this.raycaster.intersectObjects(this.mapMesh.getSlotPickables(), false);
      if (slotHits.length > 0) {
        const data = slotHits[0].object.userData as { slotIndex: number };
        this.callbacks.onClickSlot(data.slotIndex);
        return;
      }

      this.callbacks.onSelectSquad(null);
    }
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

    // Gentle orbital drift on Lobby title screen!
    if (this.currentPhase === 'LOBBY') {
      this.desiredYaw += 0.08 * dt;
      this.desiredTarget.set(0, 0, 0);
      this.desiredDist = 60;
    } else {
      const pan = 30 * dt;
      const forward = new THREE.Vector3(-Math.sin(this.desiredYaw), 0, -Math.cos(this.desiredYaw));
      const right = new THREE.Vector3(Math.cos(this.desiredYaw), 0, -Math.sin(this.desiredYaw));
      if (this.keys.has('w') || this.keys.has('arrowup')) this.desiredTarget.addScaledVector(forward, pan);
      if (this.keys.has('s') || this.keys.has('arrowdown')) this.desiredTarget.addScaledVector(forward, -pan);
      if (this.keys.has('a') || this.keys.has('arrowleft')) this.desiredTarget.addScaledVector(right, -pan);
      if (this.keys.has('d') || this.keys.has('arrowright')) this.desiredTarget.addScaledVector(right, pan);
      if (this.keys.has('q')) this.desiredYaw += 1.45 * dt;
      if (this.keys.has('e')) this.desiredYaw -= 1.45 * dt;

      this.desiredTarget.x = Math.max(-36, Math.min(36, this.desiredTarget.x));
      this.desiredTarget.z = Math.max(-36, Math.min(36, this.desiredTarget.z));
    }

    // Smooth camera damping
    const damp = Math.min(1, dt * 8.5);
    this.currentTarget.lerp(this.desiredTarget, damp);
    this.currentYaw += (this.desiredYaw - this.currentYaw) * damp;
    this.currentDist += (this.desiredDist - this.currentDist) * damp;
    if (this.shakeIntensity > 0) this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.2);

    this.updateCameraTransform();

    this.mapMesh.updateObeliskVisual(
      this.obeliskState.ownerPlayerIndex,
      this.obeliskState.capturingPlayerIndex,
      this.obeliskState.progress,
      this.obeliskState.contested,
      this.timeSec,
    );
    this.units.interpolate(dt, this.timeSec, this.camera.quaternion);
    this.castles.update(dt, this.timeSec, this.camera.quaternion);
    this.effects.update(dt);
    this.floatingText.update(dt, this.camera);

    this.renderer.render(this.scene, this.camera);
  };

  public destroy(): void {
    cancelAnimationFrame(this.rafId);
    this.renderer.dispose();
  }
}

function findSelectedSlot(snapshot: ClientSnapshot, uid: string | null): number | null {
  if (!uid) return null;
  const sq = snapshot.self.squads.find((s) => s.uid === uid);
  return sq?.slotIndex ?? null;
}

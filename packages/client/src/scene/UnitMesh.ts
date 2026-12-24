import * as THREE from 'three';
import { BALANCE, HERO_MAP, PLAYER_COLORS } from '@crown/data';
import type { FactionId } from '@crown/data';
import type { BattleFrame, ClientSnapshot, InspectedUnitInfo, MatchPhase } from '../clientTypes.js';
import { clearAndDisposeGroup, disposeObject3D } from './dispose.js';
import { HpBarSprite } from './HpBarSprite.js';
import { buildSpriteRig, SHARED_SPRITE_GEOS } from './SpriteRig.js';
import type { SpriteRig } from './SpriteRig.js';

interface UnitVisual {
  rig: SpriteRig;
  hpBar: HpBarSprite;
  collider: THREE.Mesh | null;
  auraRing: THREE.Mesh | null;
  targetPos: THREE.Vector3;
  prevX: number;
  prevZ: number;
  star: 1 | 2 | 3;
  lastHp: number;
  lastMaxHp: number;
  colorHex: string;
  hasItem: boolean;
  isSummon: boolean;
  lastAttackSeq: number;
  attackTimer: number;
  attackDur: number;
  hitFlashTimer: number;
  animSeed: number;
  stunned: boolean;
  moveAmount: number;
}

interface DyingUnit {
  rig: SpriteRig;
  age: number;
  duration: number;
  fallDir: number;
}

interface SlashArcFx {
  mesh: THREE.Mesh;
  age: number;
  duration: number;
}

const FACTION_ACCENT: Record<FactionId, number> = {
  light: 0xfde047,
  dark: 0xf43f5e,
  undead: 0x34d399,
};

const sharedSlashGeo = new THREE.TorusGeometry(1.15, 0.09, 4, 14, Math.PI * 0.85);
const SHARED_GEOS: ReadonlySet<THREE.BufferGeometry> = new Set([
  sharedSlashGeo,
  ...SHARED_SPRITE_GEOS,
]);

export class UnitManager {
  public readonly group = new THREE.Group();
  private planningGroup = new THREE.Group();
  private planningRigs: SpriteRig[] = [];
  private planningHeroGroups = new Map<string, THREE.Group>();
  private battleUnits = new Map<string, UnitVisual>();
  private dyingUnits: DyingUnit[] = [];
  private slashArcs: SlashArcFx[] = [];
  private pickableHeroes: THREE.Object3D[] = [];
  private pickablePlanningAll: THREE.Object3D[] = [];
  private pickableBattleAll: THREE.Object3D[] = [];
  private selfPlayerId = '';
  private lastPlanningKey = '';
  public onUnitHit?: (x: number, z: number, color: string) => void;
  public onUnitDied?: (x: number, z: number, color: string, isBig: boolean) => void;

  constructor() {
    this.group.add(this.planningGroup);
  }

  public getPickableHeroes(): THREE.Object3D[] {
    return this.pickableHeroes;
  }

  public getPickableUnits(phase: MatchPhase): THREE.Object3D[] {
    if (phase === 'PLANNING') return this.pickablePlanningAll;
    if (phase === 'BATTLE') return this.pickableBattleAll;
    return [];
  }

  public setDraggedHeroPosition(heroUid: string | null, x: number, z: number): void {
    if (!heroUid) return;
    const g = this.planningHeroGroups.get(heroUid);
    if (g) g.position.set(x, 0.75, z);
  }

  public resetDraggedHeroPosition(heroUid: string, snapshot: ClientSnapshot): void {
    const g = this.planningHeroGroups.get(heroUid);
    if (!g) return;
    const h = snapshot.self.heroes.find((it) => it.uid === heroUid);
    const slot =
      h?.slotIndex !== null && h?.slotIndex !== undefined
        ? snapshot.map.corners[snapshot.self.playerIndex]?.slots[h.slotIndex]
        : null;
    if (slot) g.position.set(slot.x, 0, slot.z);
  }

  public showPlanningPreview(snapshot: ClientSnapshot, selectedHeroUid: string | null): void {
    const selfPart = snapshot.self.heroes
      .filter((h) => h.slotIndex !== null)
      .map((h) => `${h.uid}:${h.defId}:${h.star}:${h.slotIndex}:${h.tier2Branch ?? ''}:${h.tier3Branch ?? ''}:${h.artifactId ?? ''}`)
      .join(',');
    const enemyPart = snapshot.players
      .filter((p) => p.id !== snapshot.self.id && p.alive)
      .map((p) => `${p.id}=[${p.lastRoundDeployment.map((g) => `${g.uid}:${g.defId}:${g.star}:${g.slotIndex}:${g.tier2Branch ?? ''}:${g.tier3Branch ?? ''}:${g.artifactId ?? ''}`).join(',')}]`)
      .join(';');
    this.selfPlayerId = snapshot.self.id;
    const key = `${snapshot.round}|${selectedHeroUid ?? ''}|${selfPart}|${enemyPart}`;
    if (key === this.lastPlanningKey) {
      this.planningGroup.visible = true;
      return;
    }
    this.lastPlanningKey = key;

    this.clearBattleUnits();
    clearAndDisposeGroup(this.planningGroup, SHARED_GEOS);
    this.planningRigs = [];
    this.planningHeroGroups.clear();
    this.pickableHeroes = [];
    this.pickablePlanningAll = [];

    const selfCorner = snapshot.map.corners[snapshot.self.playerIndex];
    if (selfCorner) {
      for (const h of snapshot.self.heroes) {
        if (h.slotIndex === null) continue;
        const slot = selfCorner.slots[h.slotIndex];
        const def = HERO_MAP[h.defId];
        if (!slot || !def) continue;

        const hg = new THREE.Group();
        hg.position.set(slot.x, 0, slot.z);

        const isSelected = h.uid === selectedHeroUid;
        const rig = buildSpriteRig({
          heroDefId: def.id,
          classId: def.classes[0],
          faction: def.faction,
          playerColorHex: snapshot.self.color,
          star: h.star,
          isSummon: false,
          isGhost: false,
          tier2Branch: h.tier2Branch,
          tier3Branch: h.tier3Branch,
        });
        hg.add(rig.root);
        this.planningRigs.push(rig);

        const hpBar = new HpBarSprite(false);
        const estMaxHp = Math.round(def.stats.hp * BALANCE.starHpMult[h.star]);
        hpBar.sprite.position.y = rig.baseHeight + 0.35;
        hpBar.update(estMaxHp, estMaxHp, snapshot.self.color, h.star, Boolean(h.artifactId), false, isSelected);
        hg.add(hpBar.sprite);

        if (isSelected) {
          const selRing = new THREE.Mesh(
            new THREE.RingGeometry(1.38, 1.62, 24),
            new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92, side: THREE.DoubleSide }),
          );
          selRing.rotation.x = -Math.PI / 2;
          selRing.position.y = 0.14;
          hg.add(selRing);
        }

        const needsEvo = (h.star >= 2 && !h.tier2Branch) || (h.star >= 3 && !h.tier3Branch);
        if (needsEvo) {
          const evoRing = new THREE.Mesh(
            new THREE.RingGeometry(1.62, 1.85, 24),
            new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.92, side: THREE.DoubleSide }),
          );
          evoRing.rotation.x = -Math.PI / 2;
          evoRing.position.y = 0.16;
          hg.add(evoRing);
        }

        const hit = new THREE.Mesh(
          new THREE.CylinderGeometry(1.5, 1.5, rig.baseHeight + 0.6, 8),
          new THREE.MeshBasicMaterial({ visible: false }),
        );
        hit.position.y = rig.baseHeight * 0.5;
        const info: InspectedUnitInfo = {
          kind: 'own_hero',
          heroUid: h.uid,
          defId: h.defId,
          playerId: snapshot.self.id,
          playerIndex: snapshot.self.playerIndex,
          isEnemy: false,
          star: h.star,
          tier2Branch: h.tier2Branch,
          tier3Branch: h.tier3Branch,
          artifactId: h.artifactId,
          hp: estMaxHp,
          maxHp: estMaxHp,
          route: h.route,
        };
        hit.userData = { isHero: true, heroUid: h.uid, slotIndex: h.slotIndex, inspectInfo: info };
        hg.add(hit);
        this.pickableHeroes.push(hit);
        this.pickablePlanningAll.push(hit);

        this.planningHeroGroups.set(h.uid, hg);
        this.planningGroup.add(hg);
      }
    }

    // Translucent enemy HD-2D ghosts from last round
    for (const enemy of snapshot.players) {
      if (enemy.id === snapshot.self.id || !enemy.alive) continue;
      const corner = snapshot.map.corners[enemy.playerIndex];
      if (!corner) continue;

      for (const gh of enemy.lastRoundDeployment) {
        const slot = corner.slots[gh.slotIndex];
        const def = HERO_MAP[gh.defId];
        if (!slot || !def) continue;

        const ghost = new THREE.Group();
        ghost.position.set(slot.x, 0, slot.z);

        const rig = buildSpriteRig({
          heroDefId: def.id,
          classId: def.classes[0],
          faction: def.faction,
          playerColorHex: enemy.color,
          star: gh.star,
          isSummon: false,
          isGhost: true,
        });
        ghost.add(rig.root);
        this.planningRigs.push(rig);

        const hpBar = new HpBarSprite(false);
        const estMaxHp = Math.round(def.stats.hp * BALANCE.starHpMult[gh.star]);
        hpBar.sprite.position.y = rig.baseHeight + 0.35;
        hpBar.update(estMaxHp, estMaxHp, enemy.color, gh.star, Boolean(gh.artifactId), false, false);
        ghost.add(hpBar.sprite);

        const hit = new THREE.Mesh(
          new THREE.CylinderGeometry(1.5, 1.5, rig.baseHeight + 0.5, 8),
          new THREE.MeshBasicMaterial({ visible: false }),
        );
        hit.position.y = rig.baseHeight * 0.5;
        const info: InspectedUnitInfo = {
          kind: 'enemy_ghost',
          heroUid: gh.uid,
          defId: gh.defId,
          playerId: enemy.id,
          playerIndex: enemy.playerIndex,
          isEnemy: true,
          star: gh.star,
          tier2Branch: gh.tier2Branch,
          tier3Branch: gh.tier3Branch,
          artifactId: gh.artifactId,
          hp: estMaxHp,
          maxHp: estMaxHp,
          route: gh.route,
        };
        hit.userData = { isGhost: true, inspectInfo: info };
        ghost.add(hit);
        this.pickablePlanningAll.push(hit);

        this.planningGroup.add(ghost);
      }
    }
  }

  public syncBattleFrame(frame: BattleFrame): void {
    this.planningGroup.visible = false;
    this.lastPlanningKey = '';
    const seen = new Set<string>();

    for (const u of frame.units) {
      if (!u.alive) continue;
      seen.add(u.id);
      let vis = this.battleUnits.get(u.id);

      if (!vis) {
        const isSum = u.role === 'summon';
        const colorHex = PLAYER_COLORS[u.playerIndex] ?? '#3b82f6';
        const rig = buildSpriteRig({
          heroDefId: u.heroDefId,
          classId: u.classId,
          faction: u.faction,
          playerColorHex: colorHex,
          star: u.star,
          isSummon: isSum,
          summonKind: u.summonKind,
          isGhost: false,
          tier2Branch: u.tier2Branch,
          tier3Branch: u.tier3Branch,
        });

        let auraRing: THREE.Mesh | null = null;
        if (!isSum && u.auraRadius > 0) {
          auraRing = new THREE.Mesh(
            new THREE.RingGeometry(u.auraRadius - 0.14, u.auraRadius, 32),
            new THREE.MeshBasicMaterial({
              color: u.star === 3 ? 0xfbbf24 : FACTION_ACCENT[u.faction],
              transparent: true,
              opacity: 0.24,
              side: THREE.DoubleSide,
            }),
          );
          auraRing.rotation.x = -Math.PI / 2;
          auraRing.position.y = 0.09;
          rig.root.add(auraRing);
        }

        const hasItem = Boolean(u.artifactId);
        const hpBar = new HpBarSprite(isSum);
        hpBar.sprite.position.y = rig.baseHeight + 0.35;
        hpBar.update(u.hp, u.maxHp, colorHex, u.star, hasItem, isSum);
        rig.root.add(hpBar.sprite);

        let collider: THREE.Mesh | null = null;
        if (!isSum) {
          collider = new THREE.Mesh(
            new THREE.CylinderGeometry(1.4, 1.4, rig.baseHeight + 0.4, 8),
            new THREE.MeshBasicMaterial({ visible: false }),
          );
          collider.position.y = rig.baseHeight * 0.5;
          rig.root.add(collider);
        }

        rig.root.position.set(u.x, 0, u.z);
        this.group.add(rig.root);

        vis = {
          rig,
          hpBar,
          collider,
          auraRing,
          targetPos: new THREE.Vector3(u.x, 0, u.z),
          prevX: u.x,
          prevZ: u.z,
          star: u.star,
          lastHp: u.hp,
          lastMaxHp: u.maxHp,
          colorHex,
          hasItem,
          isSummon: isSum,
          lastAttackSeq: u.attackSeq,
          attackTimer: 0,
          attackDur: 0.3,
          hitFlashTimer: 0,
          animSeed: (u.x * 1.3 + u.z * 0.7) % 6.28,
          stunned: u.stunned,
          moveAmount: 0,
        };
        this.battleUnits.set(u.id, vis);
      }

      if (u.hp < vis.lastHp - 1) {
        vis.hitFlashTimer = 0.14;
        this.onUnitHit?.(u.x, u.z, '#fde68a');
      }
      vis.lastHp = u.hp;
      vis.lastMaxHp = u.maxHp;
      vis.prevX = vis.targetPos.x;
      vis.prevZ = vis.targetPos.z;
      vis.targetPos.set(u.x, 0, u.z);
      vis.stunned = u.stunned;

      if (vis.collider) {
        const info: InspectedUnitInfo = {
          kind: 'battle_unit',
          heroUid: u.heroUid,
          unitId: u.id,
          defId: u.heroDefId,
          playerId: u.playerId,
          playerIndex: u.playerIndex,
          isEnemy: u.playerId !== this.selfPlayerId,
          star: u.star,
          tier2Branch: u.tier2Branch,
          tier3Branch: u.tier3Branch,
          artifactId: u.artifactId,
          hp: Math.max(0, Math.round(u.hp)),
          maxHp: Math.max(1, Math.round(u.maxHp)),
        };
        vis.collider.userData = { inspectInfo: info };
      }

      if (u.attackSeq > vis.lastAttackSeq) {
        vis.lastAttackSeq = u.attackSeq;
        vis.attackTimer = vis.attackDur;
        if (vis.rig.classId === 'tank' || vis.rig.classId === 'assassin') {
          this.spawnSlashArc(vis.rig.root.position.x, vis.rig.root.position.z, u.facing, vis.rig.faction);
        }
      }

      vis.hpBar.update(u.hp, u.maxHp, vis.colorHex, vis.star, vis.hasItem, vis.isSummon);
    }

    this.pickableBattleAll = [];
    for (const vis of this.battleUnits.values()) {
      if (vis.collider) this.pickableBattleAll.push(vis.collider);
    }

    for (const [id, vis] of this.battleUnits.entries()) {
      if (!seen.has(id)) {
        this.triggerDeath(vis, '#94a3b8');
        this.battleUnits.delete(id);
      }
    }
  }

  private triggerDeath(vis: UnitVisual, color: string): void {
    vis.hpBar.sprite.visible = false;
    if (vis.auraRing) vis.auraRing.visible = false;
    vis.rig.stunStars.visible = false;
    vis.rig.material.transparent = true;
    this.onUnitDied?.(vis.rig.root.position.x, vis.rig.root.position.z, color, vis.star >= 2);
    this.dyingUnits.push({
      rig: vis.rig,
      age: 0,
      duration: 0.75,
      fallDir: Math.random() > 0.5 ? 1 : -1,
    });
  }

  private spawnSlashArc(x: number, z: number, facing: number, faction: FactionId): void {
    const mat = new THREE.MeshBasicMaterial({
      color: FACTION_ACCENT[faction],
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(sharedSlashGeo, mat);
    mesh.position.set(x + Math.sin(facing) * 0.8, 1.35, z + Math.cos(facing) * 0.8);
    mesh.rotation.x = Math.PI / 2;
    mesh.rotation.z = -facing + Math.PI * 0.5;
    this.group.add(mesh);
    this.slashArcs.push({ mesh, age: 0, duration: 0.24 });
  }

  public interpolate(dt: number, timeSec: number, _cameraQuat: THREE.Quaternion, cameraYaw: number): void {
    // Billboard planning sprites cleanly to face camera yaw
    if (this.planningGroup.visible) {
      for (let i = 0; i < this.planningRigs.length; i++) {
        const rig = this.planningRigs[i];
        rig.billboard.rotation.y = cameraYaw;
        const bob = Math.sin(timeSec * 2.4 + i * 0.8);
        rig.spriteMesh.position.y = rig.baseHeight * 0.48 + (rig.isFloating ? 0.22 + bob * 0.12 : bob * 0.04);
        rig.spriteMesh.scale.set(rig.baseHeight * (1 - bob * 0.015), rig.baseHeight * (1 + bob * 0.018), 1);
      }
    }

    const camRightX = Math.cos(cameraYaw);
    const camRightZ = -Math.sin(cameraYaw);

    for (const vis of this.battleUnits.values()) {
      const rig = vis.rig;
      const dist = rig.root.position.distanceTo(vis.targetPos);
      const dx = vis.targetPos.x - rig.root.position.x;
      const dz = vis.targetPos.z - rig.root.position.z;
      rig.root.position.lerp(vis.targetPos, Math.min(1, dt * 15));
      rig.billboard.rotation.y = cameraYaw;

      const movingTarget = dist > 0.04 ? 1 : 0;
      vis.moveAmount += (movingTarget - vis.moveAmount) * Math.min(1, dt * 10);

      // Flip sprite left/right based on horizontal motion relative to camera
      if (dist > 0.06) {
        const dotRight = dx * camRightX + dz * camRightZ;
        if (Math.abs(dotRight) > 0.03) rig.facingLeft = dotRight < 0;
      }
      const targetFlip = rig.facingLeft ? -1 : 1;
      rig.flipGroup.scale.x += (targetFlip - rig.flipGroup.scale.x) * Math.min(1, dt * 18);

      // Lively walk hop + idle breathing + attack lunge
      const breath = Math.sin(timeSec * 2.8 + vis.animSeed);
      const hop = Math.abs(Math.sin(timeSec * 11 + vis.animSeed)) * 0.28 * vis.moveAmount;
      const floatOff = rig.isFloating ? 0.25 + Math.sin(timeSec * 3.1 + vis.animSeed) * 0.12 : 0;
      rig.spriteMesh.position.y = rig.baseHeight * 0.48 + hop + floatOff;

      let tiltZ = Math.sin(timeSec * 11 + vis.animSeed) * 0.06 * vis.moveAmount;
      let lungeScale = 1 + breath * 0.015;
      if (vis.attackTimer > 0) {
        vis.attackTimer = Math.max(0, vis.attackTimer - dt);
        const p = Math.sin((1 - vis.attackTimer / vis.attackDur) * Math.PI);
        tiltZ += (rig.facingLeft ? 1 : -1) * 0.18 * p;
        lungeScale = 1 + 0.12 * p;
      }
      rig.spriteMesh.rotation.z = tiltZ;
      rig.spriteMesh.scale.set(rig.baseHeight * lungeScale, rig.baseHeight * (1 + breath * 0.018), 1);

      // Hit flash
      if (vis.hitFlashTimer > 0) {
        vis.hitFlashTimer = Math.max(0, vis.hitFlashTimer - dt);
        if (vis.hitFlashTimer > 0) {
          rig.material.emissive.setHex(0xffe4b5);
          rig.material.emissiveIntensity = 0.72;
        } else {
          rig.material.emissive.setHex(0x000000);
          rig.material.emissiveIntensity = 0;
        }
      }

      rig.stunStars.visible = vis.stunned;
      if (vis.stunned) rig.stunStars.rotation.y = timeSec * 5.0;
      if (vis.auraRing && vis.auraRing.visible) vis.auraRing.rotation.z = timeSec * 0.5;
    }

    for (let i = this.dyingUnits.length - 1; i >= 0; i--) {
      const du = this.dyingUnits[i];
      du.age += dt;
      const t = Math.min(1, du.age / du.duration);
      du.rig.billboard.rotation.y = cameraYaw;
      du.rig.spriteMesh.rotation.z = du.fallDir * t * (Math.PI * 0.45);
      du.rig.spriteMesh.position.y = du.rig.baseHeight * 0.48 * (1 - t * 0.65);
      du.rig.material.opacity = 1 - t;
      (du.rig.shadowDisc.material as THREE.MeshBasicMaterial).opacity = 0.36 * (1 - t);
      if (t >= 1) {
        this.group.remove(du.rig.root);
        disposeObject3D(du.rig.root, SHARED_GEOS);
        this.dyingUnits.splice(i, 1);
      }
    }

    for (let i = this.slashArcs.length - 1; i >= 0; i--) {
      const arc = this.slashArcs[i];
      arc.age += dt;
      const t = Math.min(1, arc.age / arc.duration);
      arc.mesh.scale.setScalar(0.85 + t * 0.7);
      (arc.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.92;
      if (t >= 1) {
        this.group.remove(arc.mesh);
        (arc.mesh.material as THREE.Material).dispose();
        this.slashArcs.splice(i, 1);
      }
    }
  }

  public clearBattleUnits(): void {
    for (const vis of this.battleUnits.values()) {
      this.group.remove(vis.rig.root);
      disposeObject3D(vis.rig.root, SHARED_GEOS);
    }
    this.battleUnits.clear();
    this.pickableBattleAll = [];
    for (const du of this.dyingUnits) {
      this.group.remove(du.rig.root);
      disposeObject3D(du.rig.root, SHARED_GEOS);
    }
    this.dyingUnits = [];
    for (const arc of this.slashArcs) {
      this.group.remove(arc.mesh);
      (arc.mesh.material as THREE.Material).dispose();
    }
    this.slashArcs = [];
    this.planningGroup.visible = true;
  }
}

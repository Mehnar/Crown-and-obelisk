import * as THREE from 'three';
import { BALANCE, HERO_MAP, PLAYER_COLORS } from '@crown/data';
import type { FactionId } from '@crown/data';
import type { BattleFrame, ClientSnapshot, InspectedUnitInfo, MatchPhase } from '../clientTypes.js';
import { buildCharacterRig } from './CharacterBuilder.js';
import type { CharacterRig } from './CharacterBuilder.js';
import { clearAndDisposeGroup, disposeObject3D } from './dispose.js';
import { HpBarSprite } from './HpBarSprite.js';

interface UnitVisual {
  rig: CharacterRig;
  hpBar: HpBarSprite;
  collider: THREE.Mesh | null;
  auraRing: THREE.Mesh | null;
  targetPos: THREE.Vector3;
  targetFacing: number;
  currentFacing: number;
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
  rig: CharacterRig;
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

const sharedSlashGeo = new THREE.TorusGeometry(0.95, 0.08, 4, 12, Math.PI * 0.85);
const SHARED_GEOS: ReadonlySet<THREE.BufferGeometry> = new Set([sharedSlashGeo]);

export class UnitManager {
  public readonly group = new THREE.Group();
  private planningGroup = new THREE.Group();
  private planningRigs: CharacterRig[] = [];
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
    if (g) {
      g.position.set(x, 0.65, z);
    }
  }

  public resetDraggedHeroPosition(heroUid: string, snapshot: ClientSnapshot): void {
    const g = this.planningHeroGroups.get(heroUid);
    if (!g) return;
    const h = snapshot.self.heroes.find((it) => it.uid === heroUid);
    const slot = h?.slotIndex !== null && h?.slotIndex !== undefined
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
        hg.rotation.y = Math.atan2(-slot.x, -slot.z);

        const isSelected = h.uid === selectedHeroUid;
        const rig = buildCharacterRig({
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
        hpBar.sprite.position.y = def.id.includes('dragon') ? 3.2 : h.star === 3 ? 2.9 : 2.55;
        hpBar.update(estMaxHp, estMaxHp, snapshot.self.color, h.star, Boolean(h.artifactId), false, isSelected);
        hg.add(hpBar.sprite);

        // Hex pedestal ring (silver 2★ / gold 3★ / subtle faction ring 1★)
        const pedColor = isSelected ? 0xffffff : h.star === 3 ? 0xfbbf24 : h.star === 2 ? 0xe2e8f0 : FACTION_ACCENT[def.faction];
        const pedRing = new THREE.Mesh(
          new THREE.RingGeometry(1.22, 1.46, 6),
          new THREE.MeshBasicMaterial({
            color: pedColor,
            transparent: true,
            opacity: isSelected ? 0.95 : h.star >= 2 ? 0.78 : 0.42,
            side: THREE.DoubleSide,
          }),
        );
        pedRing.rotation.x = -Math.PI / 2;
        pedRing.position.y = 0.13;
        hg.add(pedRing);

        // Pulsing alert ring if hero has an unchosen 2★ or 3★ evolution!
        const needsEvo = (h.star >= 2 && !h.tier2Branch) || (h.star >= 3 && !h.tier3Branch);
        if (needsEvo) {
          const evoRing = new THREE.Mesh(
            new THREE.RingGeometry(1.52, 1.76, 6),
            new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.92, side: THREE.DoubleSide }),
          );
          evoRing.rotation.x = -Math.PI / 2;
          evoRing.position.y = 0.16;
          hg.add(evoRing);
        }

        const hit = new THREE.Mesh(
          new THREE.CylinderGeometry(1.45, 1.45, 3.4, 8),
          new THREE.MeshBasicMaterial({ visible: false }),
        );
        hit.position.y = 1.7;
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

    // Translucent enemy ghosts from last round (clickable for inspection!)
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
        ghost.rotation.y = Math.atan2(-slot.x, -slot.z);

        const rig = buildCharacterRig({
          heroDefId: def.id,
          classId: def.classes[0],
          faction: def.faction,
          playerColorHex: enemy.color,
          star: gh.star,
          isSummon: false,
          isGhost: true,
        });
        ghost.add(rig.root);

        const hpBar = new HpBarSprite(false);
        const estMaxHp = Math.round(def.stats.hp * BALANCE.starHpMult[gh.star]);
        hpBar.sprite.position.y = def.id.includes('dragon') ? 3.2 : gh.star === 3 ? 2.9 : 2.55;
        hpBar.update(estMaxHp, estMaxHp, enemy.color, gh.star, Boolean(gh.artifactId), false, false);
        ghost.add(hpBar.sprite);

        const hit = new THREE.Mesh(
          new THREE.CylinderGeometry(1.45, 1.45, 3.4, 8),
          new THREE.MeshBasicMaterial({ visible: false }),
        );
        hit.position.y = 1.7;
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
        const rig = buildCharacterRig({
          heroDefId: u.heroDefId,
          classId: u.classId,
          faction: u.faction,
          playerColorHex: PLAYER_COLORS[u.playerIndex] ?? '#3b82f6',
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
              opacity: 0.22,
              side: THREE.DoubleSide,
            }),
          );
          auraRing.rotation.x = -Math.PI / 2;
          auraRing.position.y = 0.09;
          rig.root.add(auraRing);
        }

        const colorHex = PLAYER_COLORS[u.playerIndex] ?? '#3b82f6';
        const hasItem = Boolean(u.artifactId);
        const barY = isSum ? 1.75 : u.heroDefId.includes('dragon') ? 3.25 : u.star === 3 ? 2.95 : 2.6;
        const hpBar = new HpBarSprite(isSum);
        hpBar.sprite.position.y = barY;
        hpBar.update(u.hp, u.maxHp, colorHex, u.star, hasItem, isSum);
        rig.root.add(hpBar.sprite);

        let collider: THREE.Mesh | null = null;
        if (!isSum) {
          collider = new THREE.Mesh(
            new THREE.CylinderGeometry(1.35, 1.35, 3.2, 8),
            new THREE.MeshBasicMaterial({ visible: false }),
          );
          collider.position.y = 1.6;
          rig.root.add(collider);
        }

        rig.root.position.set(u.x, 0, u.z);
        rig.root.rotation.y = u.facing;
        this.group.add(rig.root);

        vis = {
          rig,
          hpBar,
          collider,
          auraRing,
          targetPos: new THREE.Vector3(u.x, 0, u.z),
          targetFacing: u.facing,
          currentFacing: u.facing,
          star: u.star,
          lastHp: u.hp,
          lastMaxHp: u.maxHp,
          colorHex,
          hasItem,
          isSummon: isSum,
          lastAttackSeq: u.attackSeq,
          attackTimer: 0,
          attackDur: 0.34,
          hitFlashTimer: 0,
          animSeed: (u.x * 1.3 + u.z * 0.7) % 6.28,
          stunned: u.stunned,
          moveAmount: 0,
        };
        this.battleUnits.set(u.id, vis);
      }

      if (u.hp < vis.lastHp - 1) {
        vis.hitFlashTimer = 0.13;
        this.onUnitHit?.(u.x, u.z, '#fde68a');
      }
      vis.lastHp = u.hp;
      vis.lastMaxHp = u.maxHp;
      vis.targetPos.set(u.x, 0, u.z);
      vis.targetFacing = u.facing;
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
          this.spawnSlashArc(vis.rig.root.position.x, vis.rig.root.position.z, vis.currentFacing, vis.rig.faction);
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
    this.onUnitDied?.(vis.rig.root.position.x, vis.rig.root.position.z, color, vis.star >= 2);
    this.dyingUnits.push({
      rig: vis.rig,
      age: 0,
      duration: vis.star >= 2 ? 1.25 : 0.9,
      fallDir: Math.random() > 0.5 ? 1 : -1,
    });
  }

  private spawnSlashArc(x: number, z: number, facing: number, faction: FactionId): void {
    const mat = new THREE.MeshBasicMaterial({
      color: FACTION_ACCENT[faction],
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(sharedSlashGeo, mat);
    mesh.position.set(x + Math.sin(facing) * 0.7, 1.0, z + Math.cos(facing) * 0.7);
    mesh.rotation.x = Math.PI / 2;
    mesh.rotation.z = -facing + Math.PI * 0.5;
    this.group.add(mesh);
    this.slashArcs.push({ mesh, age: 0, duration: 0.22 });
  }

  public interpolate(dt: number, timeSec: number, _cameraQuat: THREE.Quaternion): void {
    if (this.planningGroup.visible) {
      for (let i = 0; i < this.planningRigs.length; i++) {
        animateRigIdle(this.planningRigs[i], timeSec, i * 0.7);
      }
    }

    for (const vis of this.battleUnits.values()) {
      const dist = vis.rig.root.position.distanceTo(vis.targetPos);
      vis.rig.root.position.lerp(vis.targetPos, Math.min(1, dt * 15));

      const diff = shortestAngleDiff(vis.currentFacing, vis.targetFacing);
      vis.currentFacing += diff * Math.min(1, dt * 14);
      vis.rig.root.rotation.y = vis.currentFacing;

      const movingTarget = dist > 0.04 ? 1 : 0;
      vis.moveAmount += (movingTarget - vis.moveAmount) * Math.min(1, dt * 10);
      animateRigLocomotion(vis.rig, timeSec, vis.animSeed, vis.moveAmount);

      if (vis.attackTimer > 0) {
        vis.attackTimer = Math.max(0, vis.attackTimer - dt);
        animateRigAttack(vis.rig, 1 - vis.attackTimer / vis.attackDur);
      }

      if (vis.hitFlashTimer > 0) {
        vis.hitFlashTimer = Math.max(0, vis.hitFlashTimer - dt);
        const on = vis.hitFlashTimer > 0;
        for (let i = 0; i < vis.rig.hitFlashMaterials.length; i++) {
          const m = vis.rig.hitFlashMaterials[i];
          if (on) {
            m.emissive.setHex(0xfff4d6);
            m.emissiveIntensity = 0.78;
          } else {
            m.emissive.setHex(vis.rig.baseEmissiveColors[i]);
            m.emissiveIntensity = vis.rig.baseEmissiveIntensities[i];
          }
        }
      }

      vis.rig.stunStars.visible = vis.stunned;
      if (vis.stunned) {
        vis.rig.stunStars.rotation.y = timeSec * 5.0;
        vis.rig.head.rotation.z = Math.sin(timeSec * 14) * 0.22;
      } else {
        vis.rig.head.rotation.z = 0;
      }

      if (vis.auraRing && vis.auraRing.visible) vis.auraRing.rotation.z = timeSec * 0.5;
    }

    for (let i = this.dyingUnits.length - 1; i >= 0; i--) {
      const du = this.dyingUnits[i];
      du.age += dt;
      const t = Math.min(1, du.age / du.duration);
      const eased = 1 - Math.pow(1 - Math.min(1, t * 2.1), 3);
      du.rig.hips.rotation.x = -eased * (Math.PI * 0.48);
      du.rig.hips.rotation.z = eased * 0.25 * du.fallDir;
      if (t > 0.5) du.rig.root.position.y = -((t - 0.5) / 0.5) * 1.1;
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
      arc.mesh.scale.setScalar(0.8 + t * 0.65);
      (arc.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.9;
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

function animateRigIdle(rig: CharacterRig, timeSec: number, seed: number): void {
  const breath = Math.sin(timeSec * 2.4 + seed);
  if (rig.isFloating) {
    rig.hips.position.y = (rig.heroDefId.includes('dragon') ? 0.95 : rig.heroDefId === 'undead_lich' ? 0.8 : 0.68) + breath * 0.12;
  } else {
    rig.torso.position.y = breath * 0.03;
  }
  if (rig.leftWing && rig.rightWing) {
    const flap = Math.sin(timeSec * 3.8 + seed) * 0.25;
    rig.leftWing.rotation.z = flap;
    rig.rightWing.rotation.z = -flap;
  }
  if (rig.hoverRings) rig.hoverRings.rotation.y = timeSec * 1.6;
  if (rig.staffOrb) {
    rig.staffOrb.rotation.y = timeSec * 2.2;
    rig.staffOrb.position.y = (rig.heroDefId === 'dark_bomber' ? -0.14 : 0.72) + Math.sin(timeSec * 4 + seed) * 0.04;
  }
  if (rig.cape) rig.cape.rotation.x = 0.2 + Math.sin(timeSec * 2.2 + seed) * 0.08;
}

function animateRigLocomotion(rig: CharacterRig, timeSec: number, seed: number, move: number): void {
  const strideFreq = rig.isMounted ? 15 : 12;
  const phase = timeSec * strideFreq + seed;

  if (rig.isFloating) {
    const baseY = rig.heroDefId.includes('dragon') ? 0.98 : rig.heroDefId === 'undead_lich' ? 0.82 : 0.68;
    rig.hips.position.y = baseY + Math.sin(timeSec * 3.2 + seed) * 0.14;
    rig.torso.rotation.x = move * 0.16;
  } else if (rig.heroDefId !== 'light_catapult') {
    const bob = Math.abs(Math.sin(phase)) * 0.1 * move + Math.sin(timeSec * 2.4 + seed) * 0.025 * (1 - move);
    rig.torso.position.y = bob;
    rig.torso.rotation.x = move * 0.12;
  }

  if (!rig.isMounted && !rig.isFloating && rig.heroDefId !== 'light_catapult') {
    const swing = Math.sin(phase) * 0.58 * move;
    rig.leftLeg.rotation.x = swing;
    rig.rightLeg.rotation.x = -swing;
    rig.leftArm.rotation.x = -swing * 0.6;
    rig.rightArm.rotation.x = swing * 0.45;
  } else if (rig.mountLegs) {
    rig.mountLegs[0].rotation.x = Math.sin(phase) * 0.62 * move;
    rig.mountLegs[1].rotation.x = Math.sin(phase + 0.6) * 0.62 * move;
    rig.mountLegs[2].rotation.x = -Math.sin(phase) * 0.62 * move;
    rig.mountLegs[3].rotation.x = -Math.sin(phase + 0.6) * 0.62 * move;
    rig.hips.position.y = 0.85 + Math.abs(Math.sin(phase)) * 0.1 * move;
  }

  if (rig.leftWing && rig.rightWing) {
    const flapSpeed = move > 0.2 ? 9.5 : 4.2;
    const flapAmp = move > 0.2 ? 0.55 : 0.24;
    const flap = Math.sin(timeSec * flapSpeed + seed) * flapAmp;
    rig.leftWing.rotation.z = flap;
    rig.rightWing.rotation.z = -flap;
  }
  if (rig.cape) rig.cape.rotation.x = 0.18 + move * 0.38 + Math.sin(timeSec * 7 + seed) * 0.08;
  if (rig.hoverRings) rig.hoverRings.rotation.y = timeSec * 1.9;
  if (rig.staffOrb) rig.staffOrb.rotation.y = timeSec * 2.8;
}

function animateRigAttack(rig: CharacterRig, t: number): void {
  if (rig.heroDefId === 'light_catapult') {
    // Catapult arm snap forward!
    rig.rightArm.rotation.x = t < 0.4 ? (t / 0.4) * 1.3 : 1.3 * (1 - (t - 0.4) / 0.6);
    return;
  }
  if (rig.classId === 'tank' || rig.classId === 'assassin') {
    if (t < 0.3) {
      const p = t / 0.3;
      rig.rightArm.rotation.x = -p * 1.5;
      rig.torso.rotation.y = -p * 0.45;
    } else if (t < 0.62) {
      const p = (t - 0.3) / 0.32;
      rig.rightArm.rotation.x = -1.5 + p * 2.4;
      rig.torso.rotation.y = -0.45 + p * 0.9;
    } else {
      const p = (t - 0.62) / 0.38;
      rig.rightArm.rotation.x = 0.9 * (1 - p);
      rig.torso.rotation.y = 0.45 * (1 - p);
    }
  } else if (rig.classId === 'ranged') {
    const recoil = Math.sin(t * Math.PI);
    rig.rightArm.rotation.x = -0.7 * recoil;
    rig.leftArm.rotation.x = -0.45 * recoil;
    rig.torso.rotation.x -= 0.14 * recoil;
  } else {
    const raise = Math.sin(t * Math.PI);
    rig.rightArm.rotation.x = -1.65 * raise;
    if (rig.staffOrb) rig.staffOrb.scale.setScalar(1 + raise * 0.65);
  }
}

function shortestAngleDiff(from: number, to: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

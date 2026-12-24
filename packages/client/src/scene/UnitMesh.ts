import * as THREE from 'three';
import { PLAYER_COLORS, SQUAD_MAP } from '@crown/data';
import type { FactionId } from '@crown/data';
import type { BattleFrame, ClientSnapshot } from '../clientTypes.js';
import { buildCharacterRig } from './CharacterBuilder.js';
import type { CharacterRig } from './CharacterBuilder.js';
import { clearAndDisposeGroup, disposeObject3D } from './dispose.js';

interface UnitVisual {
  rig: CharacterRig;
  hpFill: THREE.Mesh;
  hpBg: THREE.Mesh;
  auraRing: THREE.Mesh | null;
  targetPos: THREE.Vector3;
  targetFacing: number;
  currentFacing: number;
  isCommander: boolean;
  lastHp: number;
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
  private battleUnits = new Map<string, UnitVisual>();
  private dyingUnits: DyingUnit[] = [];
  private slashArcs: SlashArcFx[] = [];
  private pickableSquads: THREE.Object3D[] = [];
  private lastPlanningKey = '';
  public onUnitHit?: (x: number, z: number, color: string) => void;
  public onUnitDied?: (x: number, z: number, color: string, isCommander: boolean) => void;

  constructor() {
    this.group.add(this.planningGroup);
  }

  public getPickableSquads(): THREE.Object3D[] {
    return this.pickableSquads;
  }

  public showPlanningPreview(snapshot: ClientSnapshot, selectedSquadUid: string | null): void {
    const selfPart = snapshot.self.squads
      .filter((s) => s.slotIndex !== null)
      .map((s) => `${s.uid}:${s.defId}:${s.slotIndex}:${s.branch ?? ''}:${s.mastery ? 1 : 0}`)
      .join(',');
    const enemyPart = snapshot.players
      .filter((p) => p.id !== snapshot.self.id && p.alive)
      .map((p) => `${p.id}=[${p.lastRoundDeployment.map((g) => `${g.uid}:${g.defId}:${g.slotIndex}`).join(',')}]`)
      .join(';');
    const key = `${snapshot.round}|${selectedSquadUid ?? ''}|${selfPart}|${enemyPart}`;
    if (key === this.lastPlanningKey) {
      this.planningGroup.visible = true;
      return;
    }
    this.lastPlanningKey = key;

    this.clearBattleUnits();
    clearAndDisposeGroup(this.planningGroup, SHARED_GEOS);
    this.planningRigs = [];
    this.pickableSquads = [];

    const selfCorner = snapshot.map.corners[snapshot.self.playerIndex];
    if (selfCorner) {
      for (const sq of snapshot.self.squads) {
        if (sq.slotIndex === null) continue;
        const slot = selfCorner.slots[sq.slotIndex];
        const def = SQUAD_MAP[sq.defId];
        if (!slot || !def) continue;

        const squadGroup = new THREE.Group();
        squadGroup.position.set(slot.x, 0, slot.z);
        squadGroup.rotation.y = Math.atan2(-slot.x, -slot.z);

        const isSelected = sq.uid === selectedSquadUid;
        const soldierCount =
          def.soldierCount +
          (sq.branch && def[sq.branch].modifiers.extraSoldiers ? def[sq.branch].modifiers.extraSoldiers! : 0);

        const cmdRig = buildCharacterRig({
          squadDefId: def.id,
          classId: def.classId,
          faction: def.faction,
          playerColorHex: snapshot.self.color,
          isCommander: true,
          isSummon: false,
          isGhost: false,
          branch: sq.branch,
          mastery: sq.mastery,
        });
        cmdRig.root.position.set(0, 0, -0.9);
        squadGroup.add(cmdRig.root);
        this.planningRigs.push(cmdRig);

        // Aura ring
        const auraR = def.aura.radius + (sq.branch ? def[sq.branch].modifiers.auraRadiusAdd ?? 0 : 0);
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(auraR - 0.14, auraR, 36),
          new THREE.MeshBasicMaterial({
            color: isSelected ? 0xffffff : FACTION_ACCENT[def.faction],
            transparent: true,
            opacity: isSelected ? 0.62 : 0.2,
            side: THREE.DoubleSide,
          }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.12;
        squadGroup.add(ring);

        for (let i = 0; i < soldierCount; i++) {
          const row = Math.floor(i / 2);
          const col = i % 2 === 0 ? -1 : 1;
          const sRig = buildCharacterRig({
            squadDefId: def.id,
            classId: def.classId,
            faction: def.faction,
            playerColorHex: snapshot.self.color,
            isCommander: false,
            isSummon: false,
            isGhost: false,
            branch: sq.branch,
            mastery: sq.mastery,
          });
          sRig.root.position.set(col * (1.0 + row * 0.22), 0, 0.85 - row * 1.18);
          squadGroup.add(sRig.root);
          this.planningRigs.push(sRig);
        }

        // Invisible clickable hitbox cylinder for easy picking
        const hit = new THREE.Mesh(
          new THREE.CylinderGeometry(2.2, 2.2, 3.2, 10),
          new THREE.MeshBasicMaterial({ visible: false }),
        );
        hit.position.y = 1.6;
        hit.userData = { isSquad: true, squadUid: sq.uid, slotIndex: sq.slotIndex };
        squadGroup.add(hit);
        this.pickableSquads.push(hit);

        this.planningGroup.add(squadGroup);
      }
    }

    // Translucent enemy ghosts from last round
    for (const enemy of snapshot.players) {
      if (enemy.id === snapshot.self.id || !enemy.alive) continue;
      const corner = snapshot.map.corners[enemy.playerIndex];
      if (!corner) continue;

      for (const gs of enemy.lastRoundDeployment) {
        const slot = corner.slots[gs.slotIndex];
        const def = SQUAD_MAP[gs.defId];
        if (!slot || !def) continue;

        const ghost = new THREE.Group();
        ghost.position.set(slot.x, 0, slot.z);
        ghost.rotation.y = Math.atan2(-slot.x, -slot.z);

        const cmdRig = buildCharacterRig({
          squadDefId: def.id,
          classId: def.classId,
          faction: def.faction,
          playerColorHex: enemy.color,
          isCommander: true,
          isSummon: false,
          isGhost: true,
        });
        cmdRig.root.position.set(0, 0, -0.9);
        ghost.add(cmdRig.root);

        for (let i = 0; i < def.soldierCount; i++) {
          const row = Math.floor(i / 2);
          const col = i % 2 === 0 ? -1 : 1;
          const sRig = buildCharacterRig({
            squadDefId: def.id,
            classId: def.classId,
            faction: def.faction,
            playerColorHex: enemy.color,
            isCommander: false,
            isSummon: false,
            isGhost: true,
          });
          sRig.root.position.set(col * 1.0, 0, 0.85 - row * 1.18);
          ghost.add(sRig.root);
        }
        this.planningGroup.add(ghost);
      }
    }
  }

  public syncBattleFrame(frame: BattleFrame): void {
    this.planningGroup.visible = false;
    this.lastPlanningKey = '';
    const seen = new Set<string>();

    for (const u of frame.units) {
      if (!u.alive) {
        const old = this.battleUnits.get(u.id);
        if (old) {
          this.triggerDeath(old, PLAYER_COLORS[u.playerIndex] ?? '#ffffff');
          this.battleUnits.delete(u.id);
        }
        continue;
      }

      seen.add(u.id);
      let vis = this.battleUnits.get(u.id);
      if (!vis) {
        const isCmd = u.role === 'commander';
        const isSum = u.role === 'summon';
        const rig = buildCharacterRig({
          squadDefId: u.squadDefId,
          classId: u.classId,
          faction: u.faction,
          playerColorHex: PLAYER_COLORS[u.playerIndex] ?? '#3b82f6',
          isCommander: isCmd,
          isSummon: isSum,
          summonKind: u.summonKind,
          isGhost: false,
          branch: u.branch,
          mastery: u.mastery,
        });

        let auraRing: THREE.Mesh | null = null;
        if (isCmd && u.auraRadius > 0) {
          auraRing = new THREE.Mesh(
            new THREE.RingGeometry(u.auraRadius - 0.16, u.auraRadius, 32),
            new THREE.MeshBasicMaterial({
              color: FACTION_ACCENT[u.faction],
              transparent: true,
              opacity: 0.25,
              side: THREE.DoubleSide,
            }),
          );
          auraRing.rotation.x = -Math.PI / 2;
          auraRing.position.y = 0.09;
          rig.root.add(auraRing);
        }

        const barW = isCmd ? 1.55 : 0.92;
        const barY = isCmd ? 2.45 : isSum ? 1.85 : 2.15;
        const hpBg = new THREE.Mesh(
          new THREE.PlaneGeometry(barW, 0.17),
          new THREE.MeshBasicMaterial({ color: 0x0b1120, side: THREE.DoubleSide }),
        );
        hpBg.position.y = barY;
        rig.root.add(hpBg);

        const hpFill = new THREE.Mesh(
          new THREE.PlaneGeometry(barW - 0.06, 0.11),
          new THREE.MeshBasicMaterial({
            color: PLAYER_COLORS[u.playerIndex] ?? '#3b82f6',
            side: THREE.DoubleSide,
          }),
        );
        hpFill.position.set(0, barY, 0.015);
        rig.root.add(hpFill);

        rig.root.position.set(u.x, 0, u.z);
        rig.root.rotation.y = u.facing;
        this.group.add(rig.root);

        vis = {
          rig,
          hpFill,
          hpBg,
          auraRing,
          targetPos: new THREE.Vector3(u.x, 0, u.z),
          targetFacing: u.facing,
          currentFacing: u.facing,
          isCommander: isCmd,
          lastHp: u.hp,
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

      // Hit flash when HP dropped
      if (u.hp < vis.lastHp - 1) {
        vis.hitFlashTimer = 0.13;
        this.onUnitHit?.(u.x, u.z, '#fde68a');
      }
      vis.lastHp = u.hp;

      vis.targetPos.set(u.x, 0, u.z);
      vis.targetFacing = u.facing;
      vis.stunned = u.stunned;

      if (u.attackSeq > vis.lastAttackSeq) {
        vis.lastAttackSeq = u.attackSeq;
        vis.attackTimer = vis.attackDur;
        if (vis.rig.classId === 'tank' || vis.rig.classId === 'assassin') {
          this.spawnSlashArc(vis.rig.root.position.x, vis.rig.root.position.z, vis.currentFacing, vis.rig.faction);
        }
      }

      const ratio = Math.max(0, Math.min(1, u.hp / Math.max(1, u.maxHp)));
      const barW = vis.isCommander ? 1.49 : 0.86;
      vis.hpFill.scale.x = Math.max(0.001, ratio);
      vis.hpFill.position.x = -(1 - ratio) * (barW * 0.5);

      if (vis.auraRing) {
        vis.auraRing.visible = u.alive && u.commanderAlive;
      }
    }

    for (const [id, vis] of this.battleUnits.entries()) {
      if (!seen.has(id)) {
        this.triggerDeath(vis, '#94a3b8');
        this.battleUnits.delete(id);
      }
    }
  }

  private triggerDeath(vis: UnitVisual, color: string): void {
    vis.hpBg.visible = false;
    vis.hpFill.visible = false;
    if (vis.auraRing) vis.auraRing.visible = false;
    vis.rig.stunStars.visible = false;
    this.onUnitDied?.(vis.rig.root.position.x, vis.rig.root.position.z, color, vis.isCommander);
    this.dyingUnits.push({
      rig: vis.rig,
      age: 0,
      duration: vis.isCommander ? 1.35 : 0.95,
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
    mesh.position.set(x + Math.sin(facing) * 0.65, 1.0, z + Math.cos(facing) * 0.65);
    mesh.rotation.x = Math.PI / 2;
    mesh.rotation.z = -facing + Math.PI * 0.5;
    this.group.add(mesh);
    this.slashArcs.push({ mesh, age: 0, duration: 0.22 });
  }

  public interpolate(dt: number, timeSec: number, cameraQuat: THREE.Quaternion): void {
    // 1. Animate Planning idle rigs
    if (this.planningGroup.visible) {
      for (let i = 0; i < this.planningRigs.length; i++) {
        animateRigIdle(this.planningRigs[i], timeSec, i * 0.7);
      }
    }

    // 2. Animate Battle units
    for (const vis of this.battleUnits.values()) {
      const dist = vis.rig.root.position.distanceTo(vis.targetPos);
      vis.rig.root.position.lerp(vis.targetPos, Math.min(1, dt * 15));

      // Smooth shortest-angle rotation
      const diff = shortestAngleDiff(vis.currentFacing, vis.targetFacing);
      vis.currentFacing += diff * Math.min(1, dt * 14);
      vis.rig.root.rotation.y = vis.currentFacing;

      // Smoothed movement amount
      const movingTarget = dist > 0.04 ? 1 : 0;
      vis.moveAmount += (movingTarget - vis.moveAmount) * Math.min(1, dt * 10);

      // Base idle / walk / gallop / wing animation
      animateRigLocomotion(vis.rig, timeSec, vis.animSeed, vis.moveAmount);

      // Attack procedural pose
      if (vis.attackTimer > 0) {
        vis.attackTimer = Math.max(0, vis.attackTimer - dt);
        const t = 1 - vis.attackTimer / vis.attackDur; // 0 -> 1
        animateRigAttack(vis.rig, t);
      }

      // Hit flash emissive pulse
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

      // Stun dizzy stars
      vis.rig.stunStars.visible = vis.stunned;
      if (vis.stunned) {
        vis.rig.stunStars.rotation.y = timeSec * 5.0;
        vis.rig.head.rotation.z = Math.sin(timeSec * 14) * 0.22;
      } else {
        vis.rig.head.rotation.z = 0;
      }

      // Rotate ground aura ring gently
      if (vis.auraRing && vis.auraRing.visible) {
        vis.auraRing.rotation.z = timeSec * 0.5;
      }

      // Billboard HP bars cleanly
      vis.hpBg.quaternion.copy(cameraQuat);
      vis.hpFill.quaternion.copy(cameraQuat);
      // Cancel parent root yaw on HP bar so it stays flat to camera
      const invParent = vis.rig.root.quaternion.clone().invert();
      vis.hpBg.quaternion.premultiply(invParent);
      vis.hpFill.quaternion.premultiply(invParent);
    }

    // 3. Animate dying units (topple + sink cleanly)
    for (let i = this.dyingUnits.length - 1; i >= 0; i--) {
      const du = this.dyingUnits[i];
      du.age += dt;
      const t = Math.min(1, du.age / du.duration);
      const topple = Math.min(1, t * 2.1);
      const eased = 1 - Math.pow(1 - topple, 3);
      du.rig.hips.rotation.x = -eased * (Math.PI * 0.48);
      du.rig.hips.rotation.z = eased * 0.25 * du.fallDir;
      if (t > 0.5) {
        const sink = (t - 0.5) / 0.5;
        du.rig.root.position.y = -sink * 1.1;
      }
      if (t >= 1) {
        this.group.remove(du.rig.root);
        disposeObject3D(du.rig.root, SHARED_GEOS);
        this.dyingUnits.splice(i, 1);
      }
    }

    // 4. Animate slash crescent arcs
    for (let i = this.slashArcs.length - 1; i >= 0; i--) {
      const arc = this.slashArcs[i];
      arc.age += dt;
      const t = Math.min(1, arc.age / arc.duration);
      arc.mesh.scale.setScalar(0.8 + t * 0.65);
      (arc.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.9;
      if (t >= 1) {
        this.group.remove(arc.mesh);
        arc.mesh.geometry = sharedSlashGeo; // keep shared geometry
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
    rig.hips.position.y = (rig.squadDefId === 'undead_lich' ? 0.8 : 0.62) + breath * 0.12;
  } else {
    rig.torso.position.y = breath * 0.03;
  }
  if (rig.leftWing && rig.rightWing) {
    const flap = Math.sin(timeSec * 3.8 + seed) * 0.25;
    rig.leftWing.rotation.z = flap;
    rig.rightWing.rotation.z = -flap;
  }
  if (rig.hoverRings) {
    rig.hoverRings.rotation.y = timeSec * 1.6;
  }
  if (rig.staffOrb) {
    rig.staffOrb.rotation.y = timeSec * 2.2;
    rig.staffOrb.position.y = (rig.squadDefId === 'dark_bomber' ? -0.14 : 0.72) + Math.sin(timeSec * 4 + seed) * 0.04;
  }
  if (rig.cape) {
    rig.cape.rotation.x = 0.2 + Math.sin(timeSec * 2.2 + seed) * 0.08;
  }
}

function animateRigLocomotion(rig: CharacterRig, timeSec: number, seed: number, move: number): void {
  const strideFreq = rig.isMounted ? 15 : 12;
  const phase = timeSec * strideFreq + seed;

  if (rig.isFloating) {
    const baseY = rig.squadDefId === 'undead_lich' ? 0.82 : 0.62;
    rig.hips.position.y = baseY + Math.sin(timeSec * 3.2 + seed) * 0.14;
    rig.torso.rotation.x = move * 0.18;
  } else {
    const bob = Math.abs(Math.sin(phase)) * 0.1 * move + Math.sin(timeSec * 2.4 + seed) * 0.025 * (1 - move);
    rig.torso.position.y = bob;
    rig.torso.rotation.x = move * 0.12;
  }

  // Alternating biped legs
  if (!rig.isMounted && !rig.isFloating) {
    const swing = Math.sin(phase) * 0.58 * move;
    rig.leftLeg.rotation.x = swing;
    rig.rightLeg.rotation.x = -swing;
    rig.leftArm.rotation.x = -swing * 0.6;
    rig.rightArm.rotation.x = swing * 0.45;
  } else if (rig.mountLegs) {
    // 4-leg horse gallop!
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

  if (rig.cape) {
    rig.cape.rotation.x = 0.18 + move * 0.38 + Math.sin(timeSec * 7 + seed) * 0.08;
  }
  if (rig.hoverRings) {
    rig.hoverRings.rotation.y = timeSec * 1.9;
  }
  if (rig.staffOrb) {
    rig.staffOrb.rotation.y = timeSec * 2.8;
  }
}

function animateRigAttack(rig: CharacterRig, t: number): void {
  // t goes 0 -> 1 over attackDur
  if (rig.classId === 'tank' || rig.classId === 'assassin') {
    // Crisp wind-up -> sweeping slash -> recover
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
    // Raise & recoil
    const recoil = Math.sin(t * Math.PI);
    rig.rightArm.rotation.x = -0.7 * recoil;
    rig.leftArm.rotation.x = -0.45 * recoil;
    rig.torso.rotation.x -= 0.14 * recoil;
  } else {
    // Mage staff cast flare overhead
    const raise = Math.sin(t * Math.PI);
    rig.rightArm.rotation.x = -1.65 * raise;
    if (rig.staffOrb) {
      rig.staffOrb.scale.setScalar(1 + raise * 0.65);
    }
  }
}

function shortestAngleDiff(from: number, to: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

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
  playerIndex: number;
  targetPos: THREE.Vector3;
  targetFacing: number;
  currentFacing: number;
  star: 1 | 2 | 3;
  lastHp: number;
  lastMaxHp: number;
  colorHex: string;
  hasItem: boolean;
  isSummon: boolean;
  isFlying: boolean;
  lastAttackSeq: number;
  attackTimer: number;
  attackDur: number;
  attackComboIdx: number;
  activeAttack: THREE.AnimationAction | null;
  danceTimer: number;
  activeDance: THREE.AnimationAction | null;
  hitFlashTimer: number;
  animSeed: number;
  stunned: boolean;
  moveAmount: number;
}

interface PlanningRigMeta {
  rig: CharacterRig;
  playerIndex: number;
  heroUid: string;
  isFlying: boolean;
  danceTimer: number;
  activeDance: THREE.AnimationAction | null;
  hpBar?: HpBarSprite;
  pedRing?: THREE.Mesh;
  newBaseDisc?: THREE.Mesh;
  newBaseRing?: THREE.Mesh;
  faction?: FactionId;
  star?: 1 | 2 | 3;
  hasItem?: boolean;
  estMaxHp?: number;
  colorHex?: string;
  isOwn?: boolean;
}

interface DyingUnit {
  rig: CharacterRig;
  age: number;
  duration: number;
  fallDir: number;
  baseScale: number;
  startRootY: number;
  startHipsY: number;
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
  private planningRigMeta: PlanningRigMeta[] = [];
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

  public invalidatePlanningCache(): void {
    this.lastPlanningKey = '';
  }

  public triggerDanceForPlayer(playerIndex: number, danceIndex: number, durationSec = 3.8): void {
    for (const meta of this.planningRigMeta) {
      if (meta.playerIndex !== playerIndex) continue;
      startDance(meta, danceIndex, durationSec);
    }
    for (const vis of this.battleUnits.values()) {
      if (vis.playerIndex !== playerIndex) continue;
      startDance(vis, danceIndex, durationSec);
    }
  }

  public triggerDanceForHero(heroUid: string, danceIndex: number, durationSec = 3.6): void {
    for (const meta of this.planningRigMeta) {
      if (meta.heroUid !== heroUid) continue;
      startDance(meta, danceIndex, durationSec);
    }
  }

  public triggerVictoryDance(winnerPlayerIndex: number | null): void {
    for (const vis of this.battleUnits.values()) {
      if (winnerPlayerIndex === null || vis.playerIndex === winnerPlayerIndex) {
        startDance(vis, Math.floor(Math.random() * 8), 8.0);
      }
    }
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

  public showPlanningPreview(snapshot: ClientSnapshot, selectedHeroUids: Set<string>): void {
    const carpetOwners = new Set<string>();
    for (const mo of snapshot.mapObjectStates ?? []) {
      if (mo.kind === 'magic_carpet' && mo.ownerPlayerId) carpetOwners.add(mo.ownerPlayerId);
    }
    const selfPart = snapshot.self.heroes
      .filter((h) => h.slotIndex !== null)
      .map((h) => `${h.uid}:${h.defId}:${h.star}:${h.slotIndex}:${h.purchasedThisRound ? 1 : 0}:${h.tier2Branch ?? ''}:${h.tier3Branch ?? ''}:${h.artifactId ?? ''}`)
      .join(',');
    const enemyPart = snapshot.players
      .filter((p) => p.id !== snapshot.self.id && p.alive)
      .map((p) => `${p.id}=[${p.lastRoundDeployment.map((g) => `${g.uid}:${g.defId}:${g.star}:${g.slotIndex}:${g.tier2Branch ?? ''}:${g.tier3Branch ?? ''}:${g.artifactId ?? ''}`).join(',')}]`)
      .join(';');
    this.selfPlayerId = snapshot.self.id;
    const key = `${snapshot.round}|${[...carpetOwners].sort().join(',')}|${selfPart}|${enemyPart}`;
    if (key === this.lastPlanningKey) {
      this.planningGroup.visible = true;
      this.updatePlanningSelectionVisuals(selectedHeroUids);
      return;
    }
    this.lastPlanningKey = key;

    this.clearBattleUnits();
    clearAndDisposeGroup(this.planningGroup, SHARED_GEOS);
    this.planningRigs = [];
    this.planningRigMeta = [];
    this.planningHeroGroups.clear();
    this.pickableHeroes = [];
    this.pickablePlanningAll = [];

    const selfCorner = snapshot.map.corners[snapshot.self.playerIndex];
    const selfHasCarpet = carpetOwners.has(snapshot.self.id);
    if (selfCorner) {
      for (const h of snapshot.self.heroes) {
        if (h.slotIndex === null) continue;
        const slot = selfCorner.slots[h.slotIndex];
        const def = HERO_MAP[h.defId];
        if (!slot || !def) continue;

        const hg = new THREE.Group();
        hg.position.set(slot.x, 0, slot.z);
        hg.rotation.y = Math.atan2(-slot.x, -slot.z);

        const isSelected = selectedHeroUids.has(h.uid);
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
        const customBump = rig.isCustomModel ? (def.id.includes('dragon') ? 1.55 : def.id === 'light_griffin' ? 1.2 : 1.05) : 0;
        hpBar.sprite.position.y = (def.id.includes('dragon') ? 3.2 : h.star === 3 ? 2.9 : 2.55) + customBump;
        hpBar.update(estMaxHp, estMaxHp, snapshot.self.color, h.star, Boolean(h.artifactId), false, isSelected);
        hg.add(hpBar.sprite);

        // Hex pedestal ring (silver 2★ / gold 3★ / subtle faction ring 1★) — pointy-top aligned!
        const pedColor = isSelected ? 0xffffff : h.star === 3 ? 0xfbbf24 : h.star === 2 ? 0xe2e8f0 : FACTION_ACCENT[def.faction];
        const pedRing = new THREE.Mesh(
          new THREE.RingGeometry(1.22, 1.46, 6),
          new THREE.MeshBasicMaterial({
            color: pedColor,
            transparent: true,
            opacity: isSelected ? 0.95 : h.star >= 2 ? 0.82 : 0.48,
            side: THREE.DoubleSide,
          }),
        );
        pedRing.rotation.x = -Math.PI / 2;
        pedRing.rotation.z = Math.PI / 6;
        pedRing.position.y = 0.09;
        hg.add(pedRing);

        let newBaseDisc: THREE.Mesh | undefined;
        let newBaseRing: THREE.Mesh | undefined;
        if (h.purchasedThisRound) {
          newBaseDisc = new THREE.Mesh(
            new THREE.CircleGeometry(1.38, 6),
            new THREE.MeshBasicMaterial({
              color: 0xff6b1a,
              transparent: true,
              opacity: 0.36,
              depthWrite: false,
              side: THREE.DoubleSide,
            }),
          );
          newBaseDisc.rotation.x = -Math.PI / 2;
          newBaseDisc.rotation.z = Math.PI / 6;
          newBaseDisc.position.y = 0.06;
          hg.add(newBaseDisc);

          newBaseRing = new THREE.Mesh(
            new THREE.RingGeometry(1.34, 1.72, 6),
            new THREE.MeshBasicMaterial({
              color: 0xff7a18,
              transparent: true,
              opacity: 0.96,
              side: THREE.DoubleSide,
            }),
          );
          newBaseRing.rotation.x = -Math.PI / 2;
          newBaseRing.rotation.z = Math.PI / 6;
          newBaseRing.position.y = 0.08;
          hg.add(newBaseRing);
        }

        this.planningRigMeta.push({
          rig,
          playerIndex: snapshot.self.playerIndex,
          heroUid: h.uid,
          isFlying: def.movementType === 'flying' || selfHasCarpet,
          danceTimer: 0,
          activeDance: null,
          hpBar,
          pedRing,
          newBaseDisc,
          newBaseRing,
          faction: def.faction,
          star: h.star,
          hasItem: Boolean(h.artifactId),
          estMaxHp,
          colorHex: snapshot.self.color,
          isOwn: true,
        });

        // Pulsing alert ring if hero has an unchosen 2★ or 3★ evolution!
        const needsEvo = (h.star >= 2 && !h.tier2Branch) || (h.star >= 3 && !h.tier3Branch);
        if (needsEvo) {
          const evoRing = new THREE.Mesh(
            new THREE.RingGeometry(1.52, 1.76, 6),
            new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.92, side: THREE.DoubleSide }),
          );
          evoRing.rotation.x = -Math.PI / 2;
          evoRing.rotation.z = Math.PI / 6;
          evoRing.position.y = 0.11;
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
        this.planningRigs.push(rig);
        this.planningRigMeta.push({
          rig,
          playerIndex: enemy.playerIndex,
          heroUid: gh.uid,
          isFlying: def.movementType === 'flying' || carpetOwners.has(enemy.id),
          danceTimer: 0,
          activeDance: null,
        });

        const hpBar = new HpBarSprite(false);
        const estMaxHp = Math.round(def.stats.hp * BALANCE.starHpMult[gh.star]);
        const customBump = rig.isCustomModel ? 1.15 : 0;
        hpBar.sprite.position.y = (def.id.includes('dragon') ? 3.2 : gh.star === 3 ? 2.9 : 2.55) + customBump;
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

  private updatePlanningSelectionVisuals(selectedHeroUids: Set<string>): void {
    for (const meta of this.planningRigMeta) {
      if (!meta.isOwn || !meta.star || !meta.faction) continue;
      const isSelected = selectedHeroUids.has(meta.heroUid);
      if (meta.pedRing) {
        const mat = meta.pedRing.material as THREE.MeshBasicMaterial;
        const pedColor = isSelected
          ? 0xffffff
          : meta.star === 3
            ? 0xfbbf24
            : meta.star === 2
              ? 0xe2e8f0
              : FACTION_ACCENT[meta.faction];
        mat.color.setHex(pedColor);
        mat.opacity = isSelected ? 0.95 : meta.star >= 2 ? 0.82 : 0.48;
      }
      if (meta.hpBar && meta.estMaxHp !== undefined && meta.colorHex) {
        meta.hpBar.update(meta.estMaxHp, meta.estMaxHp, meta.colorHex, meta.star, Boolean(meta.hasItem), false, isSelected);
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
        const customBump = rig.isCustomModel ? (u.heroDefId.includes('dragon') ? 1.55 : u.heroDefId === 'light_griffin' ? 1.2 : 1.05) : 0;
        const barY = (isSum ? 1.75 : u.heroDefId.includes('dragon') ? 3.25 : u.star === 3 ? 2.95 : 2.6) + customBump;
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
          playerIndex: u.playerIndex,
          targetPos: new THREE.Vector3(u.x, 0, u.z),
          targetFacing: u.facing,
          currentFacing: u.facing,
          star: u.star,
          lastHp: u.hp,
          lastMaxHp: u.maxHp,
          colorHex,
          hasItem,
          isSummon: isSum,
          isFlying: u.isFlying,
          lastAttackSeq: u.attackSeq,
          attackTimer: 0,
          attackDur: 0.34,
          attackComboIdx: 0,
          activeAttack: null,
          danceTimer: 0,
          activeDance: null,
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
      vis.isFlying = u.isFlying;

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
        if (vis.rig.isCustomModel && vis.rig.mixer && vis.rig.actions?.attacks && vis.rig.actions.attacks.length > 0) {
          const attacks = vis.rig.actions.attacks;
          const act = attacks[vis.attackComboIdx % attacks.length];
          vis.attackComboIdx = (vis.attackComboIdx + 1) % attacks.length;
          const clipDur = Math.max(0.4, act.getClip().duration);
          vis.attackDur = Math.max(0.52, Math.min(0.88, clipDur / 1.45));
          vis.attackTimer = vis.attackDur;
          playCustomAttackAction(vis, act, vis.attackDur);
        } else {
          vis.attackTimer = vis.attackDur;
        }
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
      baseScale: vis.rig.root.scale.x,
      startRootY: vis.rig.root.position.y,
      startHipsY: vis.rig.hips.position.y,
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
      for (let i = 0; i < this.planningRigMeta.length; i++) {
        const meta = this.planningRigMeta[i];
        const rig = meta.rig;
        if (meta.newBaseRing && meta.newBaseDisc) {
          const p = 0.5 + 0.5 * Math.sin(timeSec * 5.2 + i * 0.9);
          const sc = 1.0 + p * 0.08;
          meta.newBaseRing.scale.set(sc, sc, 1);
          (meta.newBaseRing.material as THREE.MeshBasicMaterial).opacity = 0.72 + p * 0.28;
          (meta.newBaseDisc.material as THREE.MeshBasicMaterial).opacity = 0.22 + p * 0.22;
        }
        if (meta.danceTimer > 0) {
          meta.danceTimer = Math.max(0, meta.danceTimer - dt);
          if (meta.danceTimer <= 0) stopDance(meta);
        }
        if (rig.isCustomModel && rig.mixer) {
          rig.mixer.update(dt);
          const flyHover = meta.isFlying && !rig.isFloating ? 0.82 + Math.sin(timeSec * 2.5 + i * 0.8) * 0.14 : 0;
          rig.root.position.y = flyHover;
          if (rig.leftWing && rig.rightWing) {
            const flap = Math.sin(timeSec * 3.4 + i * 0.7) * 0.15;
            rig.leftWing.rotation.z = flap;
            rig.rightWing.rotation.z = -flap;
          }
        } else {
          animateRigIdle(rig, timeSec, i * 0.7);
          rig.root.position.y = meta.isFlying && !rig.isFloating ? 0.78 + Math.sin(timeSec * 2.5 + i * 0.8) * 0.14 : 0;
        }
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

      if (vis.danceTimer > 0) {
        vis.danceTimer = Math.max(0, vis.danceTimer - dt);
        if (vis.danceTimer <= 0 || vis.attackTimer > 0 || vis.moveAmount > 0.35) {
          stopDance(vis);
        }
      }

      if (vis.rig.isCustomModel && vis.rig.mixer) {
        if (!vis.activeDance) {
          const nextClip: 'idle' | 'walk' | 'attack' =
            vis.attackTimer > 0 && vis.rig.actions?.attack
              ? 'attack'
              : vis.moveAmount > 0.15 && vis.rig.actions?.walk
                ? 'walk'
                : 'idle';
          switchCustomClip(vis.rig, nextClip);
        }
        vis.rig.mixer.update(dt);
        if (vis.isFlying && !vis.rig.isFloating) {
          vis.rig.root.position.y = 0.82 + Math.sin(timeSec * 3.4 + vis.animSeed) * 0.14;
        }
        if (vis.rig.leftWing && vis.rig.rightWing) {
          const flap = Math.sin(timeSec * (vis.moveAmount > 0.2 ? 8.5 : 3.8) + vis.animSeed) * (vis.moveAmount > 0.2 ? 0.35 : 0.16);
          vis.rig.leftWing.rotation.z = flap;
          vis.rig.rightWing.rotation.z = -flap;
        }
      } else {
        animateRigLocomotion(vis.rig, timeSec, vis.animSeed, vis.moveAmount);
      }

      if (vis.attackTimer > 0) {
        vis.attackTimer = Math.max(0, vis.attackTimer - dt);
        if (!(vis.rig.isCustomModel && vis.rig.mixer && vis.rig.actions?.attacks && vis.rig.actions.attacks.length > 0)) {
          animateRigAttack(vis.rig, 1 - vis.attackTimer / vis.attackDur);
        }
      } else if (vis.activeAttack) {
        vis.activeAttack.fadeOut(0.14);
        vis.activeAttack = null;
        if (vis.rig.activeClip === 'attack') {
          vis.rig.activeClip = undefined;
        }
      } else if (vis.rig.isCustomModel && !vis.rig.mixer) {
        vis.rig.hips.position.z = 0;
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
      if (du.rig.isCustomModel && du.rig.mixer && du.rig.actions?.death) {
        switchCustomClip(du.rig, 'death');
        du.rig.mixer.update(dt);
        const drop = 1 - Math.pow(1 - Math.min(1, t / 0.55), 2);
        du.rig.root.position.y = du.startRootY * (1 - drop);
        if (du.rig.isFloating) {
          du.rig.hips.position.y = du.startHipsY * (1 - drop);
        }
        if (t > 0.85) {
          const s = Math.max(0.01, (1 - (t - 0.85) / 0.15) * du.baseScale);
          du.rig.root.scale.setScalar(s);
        }
      } else {
        const eased = 1 - Math.pow(1 - Math.min(1, t * 2.1), 3);
        du.rig.hips.rotation.x = -eased * (Math.PI * 0.48);
        du.rig.hips.rotation.z = eased * 0.25 * du.fallDir;
        if (t > 0.5) du.rig.root.position.y = -((t - 0.5) / 0.5) * 1.1;
      }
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

function startDance(
  holder: { rig: CharacterRig; danceTimer: number; activeDance: THREE.AnimationAction | null },
  danceIndex: number,
  durationSec: number,
): void {
  if (!holder.rig.mixer) return;
  let dances = holder.rig.actions?.dances;
  if ((!dances || dances.length === 0) && holder.rig.actions?.ensureDances) {
    dances = holder.rig.actions.ensureDances();
  }
  if (!dances || dances.length === 0) return;
  const target = dances[Math.abs(danceIndex) % dances.length];
  if (holder.activeDance && holder.activeDance !== target) {
    holder.activeDance.fadeOut(0.15);
  }
  const idle = holder.rig.actions?.idle;
  if (idle && idle !== target) idle.fadeOut(0.15);
  const walk = holder.rig.actions?.walk;
  if (walk && walk !== target) walk.fadeOut(0.15);
  const atk = holder.rig.actions?.attack;
  if (atk && atk !== target) atk.fadeOut(0.15);
  target.reset().fadeIn(0.15).play();
  holder.activeDance = target;
  holder.danceTimer = durationSec;
}

function stopDance(holder: { rig: CharacterRig; danceTimer: number; activeDance: THREE.AnimationAction | null }): void {
  if (!holder.activeDance) return;
  holder.activeDance.fadeOut(0.18);
  holder.activeDance = null;
  holder.danceTimer = 0;
  const idle = holder.rig.actions?.idle;
  if (idle) {
    idle.reset().fadeIn(0.18).play();
    holder.rig.activeClip = 'idle';
  }
}

function playCustomAttackAction(vis: UnitVisual, act: THREE.AnimationAction, targetDur: number): void {
  const prev = vis.activeAttack;
  if (prev && prev !== act) prev.fadeOut(0.1);
  const idle = vis.rig.actions?.idle;
  if (idle && idle !== act) idle.fadeOut(0.1);
  const walk = vis.rig.actions?.walk;
  if (walk && walk !== act) walk.fadeOut(0.1);
  act.timeScale = Math.max(0.95, Math.min(2.2, act.getClip().duration / targetDur));
  act.reset().fadeIn(0.1).play();
  vis.activeAttack = act;
  vis.rig.activeClip = 'attack';
}

function switchCustomClip(rig: CharacterRig, next: 'idle' | 'walk' | 'attack' | 'death'): void {
  if (!rig.actions || rig.activeClip === next) return;
  const target = rig.actions[next];
  if (!target) return;
  const prev = rig.activeClip ? rig.actions[rig.activeClip] : undefined;
  if (next === 'attack' || next === 'death') {
    target.reset();
    target.fadeIn(0.08).play();
    if (prev && prev !== target) prev.fadeOut(0.08);
  } else {
    target.reset().fadeIn(0.15).play();
    if (prev && prev !== target) prev.fadeOut(0.15);
  }
  rig.activeClip = next;
}

function animateRigIdle(rig: CharacterRig, timeSec: number, seed: number): void {
  const breath = Math.sin(timeSec * 2.4 + seed);
  if (rig.isCustomModel) {
    if (rig.isFloating) {
      const hoverBase = rig.heroDefId.includes('dragon') ? 0.92 : 0.72;
      rig.hips.position.y = hoverBase + Math.sin(timeSec * 2.6 + seed) * 0.16;
      rig.hips.rotation.x = Math.sin(timeSec * 1.4 + seed) * 0.04;
      rig.hips.rotation.z = Math.sin(timeSec * 1.9 + seed) * 0.05;
    } else {
      rig.hips.position.y = breath * 0.03;
      rig.hips.rotation.x = 0;
      rig.hips.rotation.z = 0;
    }
    rig.hips.position.z = 0;
    return;
  }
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

  if (rig.isCustomModel) {
    if (rig.isFloating) {
      const hoverBase = rig.heroDefId.includes('dragon') ? 0.96 : 0.76;
      rig.hips.position.y = hoverBase + Math.sin(timeSec * 4.2 + seed) * 0.18;
      rig.hips.rotation.x = move * 0.18;
      rig.hips.rotation.z = Math.sin(timeSec * 3.1 + seed) * 0.09 * move;
    } else {
      const bob = Math.abs(Math.sin(phase)) * 0.11 * move + Math.sin(timeSec * 2.4 + seed) * 0.03 * (1 - move);
      rig.hips.position.y = bob;
      rig.hips.rotation.x = move * 0.14;
      rig.hips.rotation.z = Math.sin(phase) * 0.07 * move;
    }
    return;
  }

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
  if (rig.isCustomModel) {
    if (t < 0.28) {
      const p = t / 0.28;
      rig.hips.position.z = -p * 0.18;
      rig.hips.rotation.x = -p * 0.16;
    } else if (t < 0.58) {
      const p = (t - 0.28) / 0.3;
      rig.hips.position.z = -0.18 + p * 0.62;
      rig.hips.rotation.x = -0.16 + p * 0.38;
    } else {
      const p = (t - 0.58) / 0.42;
      rig.hips.position.z = 0.44 * (1 - p);
      rig.hips.rotation.x = 0.22 * (1 - p);
    }
    return;
  }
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

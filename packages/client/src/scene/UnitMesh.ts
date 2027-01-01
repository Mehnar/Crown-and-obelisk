import * as THREE from 'three';
import { BALANCE, HERO_MAP, PLAYER_COLORS } from '@crown/data';
import type { FactionId } from '@crown/data';
import type { BattleFrame, ClientSnapshot, InspectedUnitInfo, MatchPhase, SquadId } from '../clientTypes.js';
import { clearAndDisposeGroup, disposeObject3D } from './dispose.js';
import { HpBarSprite } from './HpBarSprite.js';
import {
  buildSpriteRig,
  LAYER_WORLD,
  setSpriteEmissive,
  setSpriteOpacity,
  setSpritePose,
  SHARED_SPRITE_GEOS,
} from './SpriteRig.js';
import type { SpriteRig } from './SpriteRig.js';

const SQUAD_COLOR_HEX: Record<SquadId, number> = {
  1: 0x38bdf8,
  2: 0xfbbf24,
  3: 0xc084fc,
};

interface UnitVisual {
  rig: SpriteRig;
  hpBar: HpBarSprite;
  collider: THREE.Mesh | null;
  auraRing: THREE.Mesh | null;
  squadSelectRing: THREE.Mesh | null;
  playerId: string;
  squadId: SquadId | null;
  playerIndex: number;
  targetPos: THREE.Vector3;
  attackFacing: number;
  pendingAttackFlip: boolean;
  star: 1 | 2 | 3;
  lastHp: number;
  lastMaxHp: number;
  colorHex: string;
  hasItem: boolean;
  isSummon: boolean;
  isFlying: boolean;
  flightHeight: number;
  lastAttackSeq: number;
  attackTimer: number;
  attackDur: number;
  hitStopTimer: number;
  hitPoseTimer: number;
  hitFlashTimer: number;
  critFlash?: boolean;
  recoilTimer: number;
  recoilDirX: number;
  recoilDirZ: number;
  flipCooldown: number;
  danceTimer: number;
  dancePhase: number;
  animSeed: number;
  stunned: boolean;
  moveAmount: number;
}

interface PlanningRigMeta {
  rig: SpriteRig;
  hpBar: HpBarSprite;
  playerIndex: number;
  heroUid: string;
  isFlying: boolean;
  dirX: number;
  dirZ: number;
  danceTimer: number;
  dancePhase: number;
  newBaseDisc?: THREE.Mesh;
  newBaseRing?: THREE.Mesh;
}

function computeHpBarY(baseHeight: number, elevationY = 0): number {
  return (baseHeight * 0.87 + elevationY) * 1.12 + 0.18;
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
  light: 0xd9b86c,
  dark: 0xc93545,
  undead: 0x3ba87a,
};

const sharedSlashGeo = new THREE.TorusGeometry(1.15, 0.085, 4, 14, Math.PI * 0.85);
const sharedSquadRingGeo = new THREE.RingGeometry(1.16, 1.48, 28);
sharedSquadRingGeo.rotateX(-Math.PI / 2);
const SHARED_GEOS: ReadonlySet<THREE.BufferGeometry> = new Set([
  sharedSlashGeo,
  sharedSquadRingGeo,
  ...SHARED_SPRITE_GEOS,
]);

export class UnitManager {
  public readonly group = new THREE.Group();
  private planningGroup = new THREE.Group();
  private planningRigs: PlanningRigMeta[] = [];
  private planningHeroGroups = new Map<string, THREE.Group>();
  private battleUnits = new Map<string, UnitVisual>();
  private dyingUnits: DyingUnit[] = [];
  private slashArcs: SlashArcFx[] = [];
  private pickableHeroes: THREE.Object3D[] = [];
  private pickablePlanningAll: THREE.Object3D[] = [];
  private pickableBattleAll: THREE.Object3D[] = [];
  private selfPlayerId = '';
  private battleSelectedSquadId: SquadId | null = null;
  private lastPlanningKey = '';
  public onUnitHit?: (x: number, z: number, faction: FactionId) => void;
  public onUnitDied?: (x: number, z: number, faction: FactionId, isBig: boolean) => void;
  public onBattleDecal?: (x: number, z: number, kind: 'blood' | 'ichor' | 'scorch') => void;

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

  public triggerDanceForPlayer(playerIndex: number, danceIndex: number, durationSec = 3.8): void {
    const phase = danceIndex * 0.9;
    for (const meta of this.planningRigs) {
      if (meta.playerIndex !== playerIndex) continue;
      meta.danceTimer = durationSec;
      meta.dancePhase = phase;
    }
    for (const vis of this.battleUnits.values()) {
      if (vis.playerIndex !== playerIndex) continue;
      vis.danceTimer = durationSec;
      vis.dancePhase = phase;
    }
  }

  public triggerDanceForHero(heroUid: string, danceIndex: number, durationSec = 3.6): void {
    for (const meta of this.planningRigs) {
      if (meta.heroUid !== heroUid) continue;
      meta.danceTimer = durationSec;
      meta.dancePhase = danceIndex * 0.9;
    }
  }

  public triggerVictoryDance(winnerPlayerIndex: number | null): void {
    for (const vis of this.battleUnits.values()) {
      if (winnerPlayerIndex === null || vis.playerIndex === winnerPlayerIndex) {
        vis.danceTimer = 8.0;
        vis.dancePhase = Math.random() * 6.28;
      }
    }
  }

  public setDraggedHeroPosition(heroUid: string | null, x: number, z: number): void {
    if (!heroUid) return;
    const g = this.planningHeroGroups.get(heroUid);
    if (g) g.position.set(x, 0.55, z);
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

  public showPlanningPreview(snapshot: ClientSnapshot, selectedHeroUids: Set<string>): void {
    const carpetOwners = new Set<string>();
    for (const mo of snapshot.mapObjectStates ?? []) {
      if (mo.kind === 'magic_carpet' && mo.ownerPlayerId) carpetOwners.add(mo.ownerPlayerId);
    }
    const selKey = [...selectedHeroUids].sort().join(',');
    const selfPart = snapshot.self.heroes
      .filter((h) => h.slotIndex !== null)
      .map((h) => `${h.uid}:${h.defId}:${h.star}:${h.slotIndex}:${h.purchasedThisRound ? 1 : 0}:${h.tier2Branch ?? ''}:${h.tier3Branch ?? ''}:${h.artifactId ?? ''}`)
      .join(',');
    const enemyPart = snapshot.players
      .filter((p) => p.id !== snapshot.self.id && p.alive)
      .map((p) => `${p.id}=[${p.lastRoundDeployment.map((g) => `${g.uid}:${g.defId}:${g.star}:${g.slotIndex}:${g.tier2Branch ?? ''}:${g.tier3Branch ?? ''}:${g.artifactId ?? ''}`).join(',')}]`)
      .join(';');
    this.selfPlayerId = snapshot.self.id;
    const key = `${snapshot.round}|${selKey}|${[...carpetOwners].sort().join(',')}|${selfPart}|${enemyPart}`;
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
    const selfHasCarpet = carpetOwners.has(snapshot.self.id);
    if (selfCorner) {
      for (const h of snapshot.self.heroes) {
        if (h.slotIndex === null) continue;
        const slot = selfCorner.slots[h.slotIndex];
        const def = HERO_MAP[h.defId];
        if (!slot || !def) continue;

        const hg = new THREE.Group();
        hg.position.set(slot.x, 0, slot.z);

        const isSelected = selectedHeroUids.has(h.uid);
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
        const plen = Math.hypot(slot.x, slot.z) || 1;
        const isFlying = def.movementType === 'flying' || selfHasCarpet;

        const hpBar = new HpBarSprite(false);
        const estMaxHp = Math.round(def.stats.hp * BALANCE.starHpMult[h.star]);
        hpBar.sprite.position.y = computeHpBarY(rig.baseHeight, isFlying ? 0.78 : 0);
        hpBar.update(estMaxHp, estMaxHp, snapshot.self.color, h.star, Boolean(h.artifactId), false, isSelected);
        hg.add(hpBar.sprite);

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
          newBaseDisc.rotation.z = selfCorner.angle;
          newBaseDisc.position.y = 0.08;
          hg.add(newBaseDisc);

          newBaseRing = new THREE.Mesh(
            new THREE.RingGeometry(1.30, 1.68, 6),
            new THREE.MeshBasicMaterial({
              color: 0xff7a18,
              transparent: true,
              opacity: 0.96,
              side: THREE.DoubleSide,
            }),
          );
          newBaseRing.rotation.x = -Math.PI / 2;
          newBaseRing.rotation.z = selfCorner.angle;
          newBaseRing.position.y = 0.11;
          hg.add(newBaseRing);
        }

        this.planningRigs.push({
          rig,
          hpBar,
          playerIndex: snapshot.self.playerIndex,
          heroUid: h.uid,
          isFlying,
          dirX: -slot.x / plen,
          dirZ: -slot.z / plen,
          danceTimer: 0,
          dancePhase: 0,
          newBaseDisc,
          newBaseRing,
        });

        // Crisp 6-sided HEX selection ring
        if (isSelected) {
          const selRing = new THREE.Mesh(
            new THREE.RingGeometry(1.38, 1.62, 6),
            new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.88, side: THREE.DoubleSide }),
          );
          selRing.rotation.x = -Math.PI / 2;
          selRing.rotation.z = selfCorner.angle;
          selRing.position.y = 0.14;
          hg.add(selRing);
        }

        // Crisp 6-sided HEX evolution alert ring
        const needsEvo = (h.star >= 2 && !h.tier2Branch) || (h.star >= 3 && !h.tier3Branch);
        if (needsEvo) {
          const evoRing = new THREE.Mesh(
            new THREE.RingGeometry(1.58, 1.80, 6),
            new THREE.MeshBasicMaterial({ color: 0xdcb04c, transparent: true, opacity: 0.86, side: THREE.DoubleSide }),
          );
          evoRing.rotation.x = -Math.PI / 2;
          evoRing.rotation.z = selfCorner.angle;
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

    // Translucent enemy ghosts from last round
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
        const glen = Math.hypot(slot.x, slot.z) || 1;
        const isEnemyFlying = def.movementType === 'flying' || carpetOwners.has(enemy.id);

        const hpBar = new HpBarSprite(false);
        const estMaxHp = Math.round(def.stats.hp * BALANCE.starHpMult[gh.star]);
        hpBar.sprite.position.y = computeHpBarY(rig.baseHeight, isEnemyFlying ? 0.78 : 0);
        hpBar.update(estMaxHp, estMaxHp, enemy.color, gh.star, Boolean(gh.artifactId), false, false);
        ghost.add(hpBar.sprite);

        this.planningRigs.push({
          rig,
          hpBar,
          playerIndex: enemy.playerIndex,
          heroUid: gh.uid,
          isFlying: isEnemyFlying,
          dirX: -slot.x / glen,
          dirZ: -slot.z / glen,
          danceTimer: 0,
          dancePhase: 0,
        });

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

  private hoveredSquadKey: string | null = null;
  private hoveredSquadMode: 'attack' | 'assist' | null = null;

  private applySquadRingVisual(vis: UnitVisual): void {
    if (!vis.squadSelectRing) return;
    const mat = vis.squadSelectRing.material as THREE.MeshBasicMaterial;
    const isSelected =
      this.battleSelectedSquadId !== null &&
      vis.playerId === this.selfPlayerId &&
      vis.squadId === this.battleSelectedSquadId;
    if (isSelected && vis.squadId) {
      vis.squadSelectRing.visible = true;
      mat.color.setHex(SQUAD_COLOR_HEX[vis.squadId]);
      mat.opacity = 0.9;
      return;
    }
    const isHovered =
      this.hoveredSquadKey !== null &&
      vis.squadId !== null &&
      `${vis.playerId}:${vis.squadId}` === this.hoveredSquadKey;
    if (isHovered) {
      vis.squadSelectRing.visible = true;
      mat.color.setHex(this.hoveredSquadMode === 'attack' ? 0xef4444 : 0x34d399);
      mat.opacity = 0.95;
      return;
    }
    vis.squadSelectRing.visible = false;
  }

  public setBattleSelectedSquad(squadId: SquadId | null): void {
    this.battleSelectedSquadId = squadId;
    for (const vis of this.battleUnits.values()) {
      this.applySquadRingVisual(vis);
    }
  }

  public setBattleHoveredSquad(
    playerId: string | null,
    squadId: SquadId | null,
    mode: 'attack' | 'assist' | null,
  ): void {
    const nextKey = playerId && squadId && mode ? `${playerId}:${squadId}` : null;
    if (nextKey === this.hoveredSquadKey && mode === this.hoveredSquadMode) return;
    this.hoveredSquadKey = nextKey;
    this.hoveredSquadMode = nextKey ? mode : null;
    for (const vis of this.battleUnits.values()) {
      this.applySquadRingVisual(vis);
    }
  }

  public triggerCritFlash(x: number, z: number): void {
    let best: UnitVisual | null = null;
    let bestD = 3.6;
    for (const vis of this.battleUnits.values()) {
      const d = Math.hypot(vis.targetPos.x - x, vis.targetPos.z - z);
      if (d < bestD) {
        bestD = d;
        best = vis;
      }
    }
    if (best) {
      best.hitFlashTimer = 0.16;
      best.critFlash = true;
    }
  }

  public syncBattleFrame(frame: BattleFrame, selectedSquadId?: SquadId | null): void {
    if (selectedSquadId !== undefined) this.battleSelectedSquadId = selectedSquadId;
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
            new THREE.RingGeometry(u.auraRadius - 0.12, u.auraRadius, 36),
            new THREE.MeshBasicMaterial({
              color: u.star === 3 ? 0xc89d4c : FACTION_ACCENT[u.faction],
              transparent: true,
              opacity: 0.16,
              side: THREE.DoubleSide,
              depthWrite: false,
            }),
          );
          auraRing.rotation.x = -Math.PI / 2;
          auraRing.position.y = 0.09;
          rig.root.add(auraRing);
        }

        const hasItem = Boolean(u.artifactId);
        const hpBar = new HpBarSprite(isSum);
        hpBar.sprite.position.y = computeHpBarY(rig.baseHeight, u.isFlying ? 0.92 : 0);
        hpBar.update(u.hp, u.maxHp, colorHex, u.star, hasItem, isSum);
        rig.root.add(hpBar.sprite);

        let squadSelectRing: THREE.Mesh | null = null;
        if (!isSum) {
          squadSelectRing = new THREE.Mesh(
            sharedSquadRingGeo,
            new THREE.MeshBasicMaterial({
              color: u.squadId ? SQUAD_COLOR_HEX[u.squadId] : 0xfbbf24,
              transparent: true,
              opacity: 0.9,
              side: THREE.DoubleSide,
              depthWrite: false,
            }),
          );
          squadSelectRing.position.y = 0.13;
          squadSelectRing.layers.set(LAYER_WORLD);
          squadSelectRing.visible =
            this.battleSelectedSquadId !== null &&
            u.playerId === this.selfPlayerId &&
            u.squadId === this.battleSelectedSquadId;
          rig.root.add(squadSelectRing);
        }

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
          squadSelectRing,
          playerId: u.playerId,
          squadId: u.squadId ?? null,
          playerIndex: u.playerIndex,
          targetPos: new THREE.Vector3(u.x, 0, u.z),
          attackFacing: u.facing,
          pendingAttackFlip: false,
          star: u.star,
          lastHp: u.hp,
          lastMaxHp: u.maxHp,
          colorHex,
          hasItem,
          isSummon: isSum,
          isFlying: u.isFlying,
          flightHeight: u.isFlying ? 0.9 : 0,
          lastAttackSeq: u.attackSeq,
          attackTimer: 0,
          attackDur: 0.34,
          hitStopTimer: 0,
          hitPoseTimer: 0,
          hitFlashTimer: 0,
          recoilTimer: 0,
          recoilDirX: 0,
          recoilDirZ: 0,
          flipCooldown: 0,
          danceTimer: 0,
          dancePhase: 0,
          animSeed: (u.x * 1.3 + u.z * 0.7) % 6.28,
          stunned: u.stunned,
          moveAmount: 0,
        };
        this.battleUnits.set(u.id, vis);
        this.applySquadRingVisual(vis);
      }

      if (u.hp < vis.lastHp - 1) {
        const dmg = vis.lastHp - u.hp;
        vis.hitFlashTimer = 0.13;
        vis.hitPoseTimer = 0.24;
        vis.recoilTimer = 0.18;
        vis.recoilDirX = -Math.sin(vis.attackFacing);
        vis.recoilDirZ = -Math.cos(vis.attackFacing);
        if (vis.attackTimer <= 0) {
          setSpritePose(vis.rig, 'hit');
        }
        this.onUnitHit?.(u.x, u.z, vis.rig.faction);
        if (dmg >= vis.lastMaxHp * 0.09) {
          this.onBattleDecal?.(u.x, u.z, vis.rig.faction === 'undead' ? 'ichor' : 'blood');
        }
      }
      vis.lastHp = u.hp;
      vis.lastMaxHp = u.maxHp;
      vis.targetPos.set(u.x, 0, u.z);
      vis.attackFacing = u.facing;
      vis.stunned = u.stunned;
      vis.isFlying = u.isFlying;
      vis.squadId = u.squadId ?? null;
      if (vis.squadSelectRing) {
        const isSel =
          this.battleSelectedSquadId !== null &&
          u.playerId === this.selfPlayerId &&
          u.squadId === this.battleSelectedSquadId;
        vis.squadSelectRing.visible = isSel;
        if (isSel && u.squadId) {
          (vis.squadSelectRing.material as THREE.MeshBasicMaterial).color.setHex(SQUAD_COLOR_HEX[u.squadId]);
        }
      }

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
        vis.collider.userData = { inspectInfo: info, squadId: u.squadId ?? null };
      }

      if (u.attackSeq > vis.lastAttackSeq) {
        vis.lastAttackSeq = u.attackSeq;
        vis.attackDur = 0.34;
        vis.attackTimer = vis.attackDur;
        vis.hitStopTimer = 0.045;
        vis.attackFacing = u.facing;
        vis.pendingAttackFlip = true;
        setSpritePose(vis.rig, 'attack');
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
        this.triggerDeath(vis);
        this.battleUnits.delete(id);
      }
    }
  }

  private triggerDeath(vis: UnitVisual): void {
    vis.hpBar.sprite.visible = false;
    if (vis.auraRing) vis.auraRing.visible = false;
    if (vis.squadSelectRing) vis.squadSelectRing.visible = false;
    vis.rig.baseMedallion.visible = false;
    vis.rig.stunStars.visible = false;
    setSpritePose(vis.rig, 'hit');
    vis.rig.material.transparent = true;
    vis.rig.material.depthWrite = false;
    vis.rig.material.needsUpdate = true;
    this.onUnitDied?.(vis.rig.root.position.x, vis.rig.root.position.z, vis.rig.faction, vis.star >= 2);
    this.onBattleDecal?.(
      vis.rig.root.position.x,
      vis.rig.root.position.z,
      vis.rig.faction === 'undead' ? 'ichor' : 'blood',
    );
    this.dyingUnits.push({
      rig: vis.rig,
      age: 0,
      duration: 0.72,
      fallDir: Math.random() > 0.5 ? 1 : -1,
    });
  }

  private spawnSlashArc(x: number, z: number, facing: number, faction: FactionId): void {
    const mat = new THREE.MeshBasicMaterial({
      color: FACTION_ACCENT[faction],
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(sharedSlashGeo, mat);
    mesh.position.set(x + Math.sin(facing) * 0.9, 1.4, z + Math.cos(facing) * 0.9);
    mesh.rotation.x = Math.PI / 2;
    mesh.rotation.z = -facing + Math.PI * 0.5;
    this.group.add(mesh);
    this.slashArcs.push({ mesh, age: 0, duration: 0.22 });
  }

  public interpolate(dt: number, timeSec: number, _cameraQuat: THREE.Quaternion, cameraYaw: number): void {
    const camRightX = Math.cos(cameraYaw);
    const camRightZ = -Math.sin(cameraYaw);

    if (this.planningGroup.visible) {
      for (let i = 0; i < this.planningRigs.length; i++) {
        const meta = this.planningRigs[i];
        const rig = meta.rig;
        rig.billboard.rotation.y = cameraYaw;
        const breath = Math.sin(timeSec * 2.1 + i * 0.8);

        if (meta.newBaseRing && meta.newBaseDisc) {
          const p = 0.5 + 0.5 * Math.sin(timeSec * 5.2 + i * 0.9);
          const sc = 1.0 + p * 0.08;
          meta.newBaseRing.scale.set(sc, sc, 1);
          (meta.newBaseRing.material as THREE.MeshBasicMaterial).opacity = 0.72 + p * 0.28;
          (meta.newBaseDisc.material as THREE.MeshBasicMaterial).opacity = 0.22 + p * 0.22;
        }

        if (meta.danceTimer > 0) {
          meta.danceTimer = Math.max(0, meta.danceTimer - dt);
          const hop = Math.abs(Math.sin(timeSec * 12 + meta.dancePhase)) * 0.55;
          const wiggle = Math.sin(timeSec * 12 + meta.dancePhase) * 0.16;
          const flipSign = Math.sin(timeSec * 6 + meta.dancePhase) >= 0 ? 1 : -1;
          rig.flipGroup.scale.x = flipSign * rig.nativeFlipSign;
          rig.spriteMesh.position.y = rig.baseHeight * 0.48 + hop;
          rig.spriteMesh.rotation.z = wiggle;
          rig.spriteMesh.scale.set(rig.baseHeight * (1 + hop * 0.1), rig.baseHeight * (1 - hop * 0.06), 1);
          meta.hpBar.sprite.position.y = computeHpBarY(rig.baseHeight, hop);
        } else {
          applyRawSpriteFacing(rig, meta.dirX, meta.dirZ, camRightX, camRightZ, 0.08);
          rig.spriteMesh.rotation.z = 0;
          const hoverY = meta.isFlying ? 0.78 + breath * 0.14 : 0;
          rig.spriteMesh.position.y = rig.baseHeight * 0.48 + hoverY;
          rig.spriteMesh.scale.set(rig.baseHeight, rig.baseHeight * (1 + breath * 0.012), 1);
          meta.hpBar.sprite.position.y = computeHpBarY(rig.baseHeight, hoverY);
          (rig.shadowDisc.material as THREE.MeshBasicMaterial).opacity = rig.isGhost
            ? 0.22
            : meta.isFlying
              ? 0.55
              : 0.88;
        }
      }
    }

    for (const vis of this.battleUnits.values()) {
      const rig = vis.rig;
      const dist = rig.root.position.distanceTo(vis.targetPos);
      const dx = vis.targetPos.x - rig.root.position.x;
      const dz = vis.targetPos.z - rig.root.position.z;
      rig.root.position.lerp(vis.targetPos, Math.min(1, dt * 16));
      rig.billboard.rotation.y = cameraYaw;

      const movingTarget = dist > 0.06 ? 1 : 0;
      vis.moveAmount += (movingTarget - vis.moveAmount) * Math.min(1, dt * 10);

      // Update facing: ALWAYS face exact attack target on attacks and standing still
      vis.flipCooldown = Math.max(0, vis.flipCooldown - dt);
      const isAttackingOrIdle = vis.pendingAttackFlip || vis.attackTimer > 0 || dist <= 0.08;
      if (vis.danceTimer > 0) {
        vis.danceTimer = Math.max(0, vis.danceTimer - dt);
        if (vis.attackTimer > 0 || vis.moveAmount > 0.35) vis.danceTimer = 0;
      }

      if (vis.danceTimer > 0) {
        const flipSign = Math.sin(timeSec * 6.5 + vis.dancePhase) >= 0 ? 1 : -1;
        rig.flipGroup.scale.x = flipSign * rig.nativeFlipSign;
      } else if (isAttackingOrIdle) {
        const atkX = Math.sin(vis.attackFacing);
        const atkZ = Math.cos(vis.attackFacing);
        applySpriteFacing(vis, atkX, atkZ, camRightX, camRightZ, vis.pendingAttackFlip, 0.1);
        vis.pendingAttackFlip = false;
      } else if (vis.flipCooldown <= 0 && dist > 0.08) {
        const dirLen = Math.hypot(dx, dz) || 1;
        applySpriteFacing(vis, dx / dirLen, dz / dirLen, camRightX, camRightZ, false, 0.22);
      }

      // Grounded weighty stride + smooth altitude lerp for flying / Magic Carpet units
      const targetFlyH = vis.isFlying ? 0.92 : 0;
      vis.flightHeight += (targetFlyH - vis.flightHeight) * Math.min(1, dt * 6);
      const breath = Math.sin(timeSec * 2.4 + vis.animSeed);
      const danceHop = vis.danceTimer > 0 ? Math.abs(Math.sin(timeSec * 12 + vis.dancePhase)) * 0.55 : 0;
      const strideBob =
        vis.isFlying
          ? vis.flightHeight + Math.sin(timeSec * 2.9 + vis.animSeed) * 0.14 + danceHop
          : vis.flightHeight + Math.abs(Math.sin(timeSec * 6.8 + vis.animSeed)) * 0.08 * vis.moveAmount + danceHop;
      (rig.shadowDisc.material as THREE.MeshBasicMaterial).opacity = vis.isFlying ? 0.55 : 0.88;
      vis.hpBar.sprite.position.y = computeHpBarY(rig.baseHeight, vis.flightHeight);

      // Weighty Battle Brothers attack curve: windup -> hit-stop impact lunge -> settle
      let offsetX = 0;
      let offsetZ = 0;
      let scalePunch = 1;
      let attackLean = 0;
      if (vis.attackTimer > 0) {
        const progress = 1 - vis.attackTimer / vis.attackDur;
        if (vis.hitStopTimer > 0 && progress >= 0.26 && progress <= 0.45) {
          vis.hitStopTimer = Math.max(0, vis.hitStopTimer - dt);
        } else {
          vis.attackTimer = Math.max(0, vis.attackTimer - dt);
        }
        const pNow = 1 - vis.attackTimer / vis.attackDur;
        let lunge = 0;
        if (pNow < 0.22) {
          const w = pNow / 0.22;
          lunge = -0.14 * Math.sin(w * Math.PI * 0.5);
          attackLean = -0.04 * w;
        } else if (pNow < 0.52) {
          const s = (pNow - 0.22) / 0.30;
          const eased = 1 - (1 - s) * (1 - s);
          lunge = -0.14 + 0.70 * eased;
          scalePunch = 1 + 0.085 * Math.sin(s * Math.PI);
          attackLean = -0.04 + 0.09 * eased;
        } else {
          const r = (pNow - 0.52) / 0.48;
          const easeOut = 1 - r;
          lunge = 0.56 * easeOut * easeOut;
          attackLean = 0.05 * easeOut;
        }
        offsetX += Math.sin(vis.attackFacing) * lunge;
        offsetZ += Math.cos(vis.attackFacing) * lunge;
      }

      // Impact recoil + crisp micro-shudder
      if (vis.recoilTimer > 0) {
        vis.recoilTimer = Math.max(0, vis.recoilTimer - dt);
        const rt = 1 - vis.recoilTimer / 0.18;
        const knock = 0.30 * Math.sin(rt * Math.PI);
        const shudder = Math.sin(timeSec * 65 + vis.animSeed) * 0.045 * (1 - rt);
        offsetX += vis.recoilDirX * knock + shudder;
        offsetZ += vis.recoilDirZ * knock;
      }

      // Pose state machine: attack -> hit -> idle
      vis.hitPoseTimer = Math.max(0, vis.hitPoseTimer - dt);
      const desiredPose = vis.attackTimer > 0 ? 'attack' : vis.hitPoseTimer > 0 ? 'hit' : 'idle';
      setSpritePose(rig, desiredPose);

      rig.billboard.position.set(offsetX, 0, offsetZ);
      rig.spriteMesh.position.y = rig.baseHeight * 0.48 + strideBob;
      const walkTilt = rig.isFloating ? 0 : Math.sin(timeSec * 6.8 + vis.animSeed) * 0.032 * vis.moveAmount;
      rig.spriteMesh.rotation.z =
        vis.danceTimer > 0
          ? Math.sin(timeSec * 12 + vis.dancePhase) * 0.16
          : walkTilt - attackLean;
      const critPunch = vis.critFlash && vis.hitFlashTimer > 0 ? 1.12 : 1;
      rig.spriteMesh.scale.set(
        rig.baseHeight * scalePunch * critPunch,
        rig.baseHeight * scalePunch * critPunch * (1 + breath * 0.012),
        1,
      );

      if (vis.hitFlashTimer > 0) {
        vis.hitFlashTimer = Math.max(0, vis.hitFlashTimer - dt);
        if (vis.hitFlashTimer > 0) {
          if (vis.critFlash) {
            setSpriteEmissive(rig, 0xffffff, 0.9);
          } else {
            setSpriteEmissive(rig, 0xffdfb5, 0.55);
          }
        } else {
          vis.critFlash = false;
          setSpriteEmissive(rig, 0x000000, 0);
        }
      }

      rig.stunStars.visible = vis.stunned;
      if (vis.stunned) rig.stunStars.rotation.y = timeSec * 5.0;
      if (vis.auraRing && vis.auraRing.visible) vis.auraRing.rotation.z = timeSec * 0.4;
      if (vis.squadSelectRing && vis.squadSelectRing.visible) {
        const pulse = 0.96 + 0.08 * (0.5 + 0.5 * Math.sin(timeSec * 5.0 + vis.animSeed));
        vis.squadSelectRing.scale.set(pulse, pulse, 1);
      }
    }

    for (let i = this.dyingUnits.length - 1; i >= 0; i--) {
      const du = this.dyingUnits[i];
      du.age += dt;
      const t = Math.min(1, du.age / du.duration);
      du.rig.billboard.rotation.y = cameraYaw;
      du.rig.spriteMesh.rotation.z = du.fallDir * t * (Math.PI * 0.44);
      du.rig.spriteMesh.position.y = du.rig.baseHeight * 0.48 * (1 - t * 0.68);
      setSpriteOpacity(du.rig, 1 - t);
      (du.rig.shadowDisc.material as THREE.MeshBasicMaterial).opacity = 0.72 * (1 - t);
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
      (arc.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.85;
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
    this.hoveredSquadKey = null;
    this.hoveredSquadMode = null;
    this.planningGroup.visible = true;
  }
}

function applyRawSpriteFacing(
  rig: SpriteRig,
  dirX: number,
  dirZ: number,
  camRightX: number,
  camRightZ: number,
  deadzone: number,
): void {
  const dotRight = dirX * camRightX + dirZ * camRightZ;
  if (Math.abs(dotRight) <= deadzone) return;
  const wantLeft = dotRight < 0;
  rig.facingLeft = wantLeft;
  rig.flipGroup.scale.x = (wantLeft ? -1 : 1) * rig.nativeFlipSign;
}

function applySpriteFacing(
  vis: UnitVisual,
  dirX: number,
  dirZ: number,
  camRightX: number,
  camRightZ: number,
  forceImmediate: boolean,
  deadzone: number,
): void {
  const dotRight = dirX * camRightX + dirZ * camRightZ;
  if (Math.abs(dotRight) <= deadzone) return;
  const wantLeft = dotRight < 0;
  if (wantLeft !== vis.rig.facingLeft && (forceImmediate || vis.flipCooldown <= 0)) {
    vis.rig.facingLeft = wantLeft;
    vis.rig.flipGroup.scale.x = (wantLeft ? -1 : 1) * vis.rig.nativeFlipSign;
    vis.flipCooldown = forceImmediate ? 0.08 : 0.14;
  }
}

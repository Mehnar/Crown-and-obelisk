import * as THREE from 'three';
import { PLAYER_COLORS } from '@crown/data';
import type { FactionId } from '@crown/data';
import type { ArenaMap, BattleFrame, ClientSnapshot } from '../clientTypes.js';
import { clearAndDisposeGroup } from './dispose.js';
import { hasLoadedModel, instantiateModel } from './ModelLoader.js';
import { applyDarkFantasyStyle } from './ProceduralTextures.js';

const CASTLE_MODEL_BY_FACTION: Record<FactionId, string> = {
  light: 'castle_light',
  dark: 'castle_dark',
  undead: 'castle_undead',
};
const DEFAULT_FACTION_BY_INDEX: FactionId[] = ['light', 'dark', 'undead', 'light'];

interface CastleVisual {
  group: THREE.Group;
  keepGroup: THREE.Group;
  castleFaction: FactionId;
  spireMesh: THREE.Mesh;
  spireRoof: THREE.Mesh;
  guildSpire: THREE.Group;
  guildOrb: THREE.Mesh;
  hpBarBg: THREE.Mesh;
  hpBarFill: THREE.Mesh;
  shieldDome: THREE.Mesh;
  hasCustomKeep: boolean;
  towers: Array<{
    group: THREE.Group;
    hpBg: THREE.Mesh;
    hpFill: THREE.Mesh;
    crystal: THREE.Mesh;
    flame: THREE.Mesh;
  }>;
  shakeTimer: number;
  baseX: number;
  baseZ: number;
  lowHp: boolean;
}

export class CastleManager {
  public readonly group = new THREE.Group();
  private castles = new Map<number, CastleVisual>();
  private builtFactions = new Map<number, FactionId>();
  public onLowHpSmoke?: (x: number, z: number) => void;
  private smokeAccum = 0;

  public rebuildIfModelsLoaded(map: ArenaMap): void {
    clearAndDisposeGroup(this.group);
    this.castles.clear();
    this.ensureBuilt(map, this.builtFactions);
  }

  public triggerCastleShake(playerIndex: number): void {
    const vis = this.castles.get(playerIndex);
    if (vis) vis.shakeTimer = 0.25;
  }

  public syncFromSnapshot(snapshot: ClientSnapshot): void {
    const desiredFactions = new Map<number, FactionId>();
    for (const p of snapshot.players) {
      desiredFactions.set(
        p.playerIndex,
        p.cosmeticFaction ?? DEFAULT_FACTION_BY_INDEX[p.playerIndex % DEFAULT_FACTION_BY_INDEX.length],
      );
    }
    this.ensureBuilt(snapshot.map, desiredFactions);
    for (const p of snapshot.players) {
      const vis = this.castles.get(p.playerIndex);
      if (!vis) continue;
      vis.group.visible = true;
      const ratio = Math.max(0, Math.min(1, p.hp / 100));
      vis.hpBarFill.scale.x = Math.max(0.001, ratio);
      vis.hpBarFill.position.x = -(1 - ratio) * 2.5;
      vis.shieldDome.visible = false;
      vis.lowHp = p.alive && ratio < 0.5;

      // Evolving Town Hall central keep height (or subtle scale bump for custom GLB)
      const thScaleY = 1 + (p.townHallLevel - 1) * 0.16;
      if (!vis.hasCustomKeep) {
        vis.spireMesh.scale.y = p.alive ? thScaleY : 0.25;
        vis.spireMesh.position.y = p.alive ? 3.4 * thScaleY : 0.6;
        vis.spireRoof.position.y = p.alive ? 6.8 * thScaleY + 1.55 : 1.8;
      } else {
        const s = 1 + (p.townHallLevel - 1) * 0.06;
        vis.keepGroup.scale.set(s, p.alive ? s : 0.3, s);
      }

      // Evolving Guild mage spire with hovering orb
      vis.guildSpire.visible = p.alive && p.guildLevel >= 2;
      vis.guildOrb.scale.setScalar(p.guildLevel >= 3 ? 1.35 : 0.9);

      // Evolving Fortifications towers
      const count = p.fortificationsLevel >= 2 ? 2 : 1;
      for (let i = 0; i < vis.towers.length; i++) {
        vis.towers[i].group.visible = p.alive && i < count;
        vis.towers[i].hpFill.scale.x = 1;
        vis.towers[i].hpFill.position.x = 0;
        vis.towers[i].crystal.visible = p.fortificationsLevel >= 3;
      }

      vis.keepGroup.position.y = p.alive ? 0 : -2.6;
    }
  }

  public syncFromBattleFrame(frame: BattleFrame): void {
    for (const c of frame.castles) {
      const vis = this.castles.get(c.playerIndex);
      if (!vis) continue;
      const ratio = Math.max(0, Math.min(1, c.hp / Math.max(1, c.maxHp)));
      vis.hpBarFill.scale.x = Math.max(0.001, ratio);
      vis.hpBarFill.position.x = -(1 - ratio) * 2.5;
      vis.shieldDome.visible = c.shieldActive;
      vis.lowHp = c.alive && ratio < 0.5;
      if (!c.alive) vis.keepGroup.position.y = -2.6;
    }

    for (const vis of this.castles.values()) {
      for (const t of vis.towers) t.group.visible = false;
    }

    for (const t of frame.towers) {
      const vis = this.castles.get(t.playerIndex);
      if (!vis) continue;
      const slotIdx = t.id.endsWith('_1') ? 1 : 0;
      const tv = vis.towers[slotIdx];
      if (!tv) continue;
      tv.group.visible = t.alive;
      if (t.alive) {
        const ratio = Math.max(0, Math.min(1, t.hp / Math.max(1, t.maxHp)));
        tv.hpFill.scale.x = Math.max(0.001, ratio);
        tv.hpFill.position.x = -(1 - ratio) * 1.1;
      }
    }
  }

  private ensureBuilt(map: ArenaMap, desiredFactions?: Map<number, FactionId>): void {
    let factionChanged = false;
    if (desiredFactions) {
      for (const corner of map.corners) {
        const nextF =
          desiredFactions.get(corner.playerIndex) ??
          DEFAULT_FACTION_BY_INDEX[corner.playerIndex % DEFAULT_FACTION_BY_INDEX.length];
        if (this.builtFactions.get(corner.playerIndex) !== nextF) {
          factionChanged = true;
          break;
        }
      }
    }
    if (this.castles.size === map.playerCount && !factionChanged) return;
    clearAndDisposeGroup(this.group);
    this.castles.clear();
    this.builtFactions.clear();

    for (const corner of map.corners) {
      const faction: FactionId =
        desiredFactions?.get(corner.playerIndex) ??
        DEFAULT_FACTION_BY_INDEX[corner.playerIndex % DEFAULT_FACTION_BY_INDEX.length];
      this.builtFactions.set(corner.playerIndex, faction);
      const color = new THREE.Color(PLAYER_COLORS[corner.playerIndex] ?? '#3b82f6');
      const root = new THREE.Group();

      const keepGroup = new THREE.Group();
      keepGroup.position.set(corner.castlePos.x, 0, corner.castlePos.z);
      const facing = Math.atan2(-corner.castlePos.x, -corner.castlePos.z);

      const wallMat = new THREE.MeshStandardMaterial({ color: 0x5c6b82, roughness: 0.72, metalness: 0.16, flatShading: true });
      const darkStoneMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.82, metalness: 0.2, flatShading: true });
      const roofMat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.32, roughness: 0.38, flatShading: true });
      const goldMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.28, metalness: 0.65, flatShading: true });

      // Atmospheric faction-colored castle beacon light bathing ramparts & hexes
      const beaconColor = faction === 'light' ? 0x60a5fa : faction === 'dark' ? 0xff5722 : 0x10b981;
      const castleLight = new THREE.PointLight(beaconColor, faction === 'light' ? 6.8 : 9.0, 34, 1.35);
      castleLight.position.set(0, 6.8, 0);
      keepGroup.add(castleLight);
      if (faction === 'light') {
        const warmAccent = new THREE.PointLight(0xfbbf24, 3.8, 22, 1.5);
        warmAccent.position.set(Math.sin(facing) * 3.8, 3.8, Math.cos(facing) * 3.8);
        keepGroup.add(warmAccent);
      }

      // Carved stone bastion plinth grounding the gothic castle cleanly on elevated hexes
      const bastion = new THREE.Mesh(
        new THREE.CylinderGeometry(5.6, 6.4, 0.52, 8),
        darkStoneMat,
      );
      bastion.position.y = 0.08;
      bastion.receiveShadow = true;
      keepGroup.add(bastion);

      const castleModelId = CASTLE_MODEL_BY_FACTION[faction];
      const customKeep = hasLoadedModel(castleModelId)
        ? instantiateModel(castleModelId, { targetHeight: 9.2, playerColorHex: PLAYER_COLORS[corner.playerIndex] })
        : null;

      const spireMesh = new THREE.Mesh(new THREE.BoxGeometry(2.7, 6.8, 2.7), wallMat);
      spireMesh.position.y = 3.4;
      spireMesh.castShadow = true;

      const spireRoof = new THREE.Mesh(new THREE.ConeGeometry(2.15, 3.2, 4), roofMat);
      spireRoof.rotation.y = Math.PI / 4;
      spireRoof.position.y = 8.4;
      spireRoof.castShadow = true;

      if (customKeep) {
        const preset =
          castleModelId === 'castle_dark'
            ? 'dark_castle'
            : castleModelId === 'castle_undead'
              ? 'undead_castle'
              : 'light_castle';
        applyDarkFantasyStyle(customKeep.wrapper, preset);
        customKeep.wrapper.rotation.y = facing;
        customKeep.wrapper.updateMatrixWorld(true);
        const keepBox = new THREE.Box3().setFromObject(customKeep.wrapper);
        const keepSize = new THREE.Vector3();
        keepBox.getSize(keepSize);
        const maxKeepXZ = Math.max(keepSize.x, keepSize.z);
        if (maxKeepXZ > 9.4) {
          const clampScale = 9.4 / maxKeepXZ;
          customKeep.wrapper.scale.multiplyScalar(clampScale);
          customKeep.wrapper.updateMatrixWorld(true);
          keepBox.setFromObject(customKeep.wrapper);
        }
        customKeep.wrapper.position.y += 0.28 - keepBox.min.y;
        keepGroup.add(customKeep.wrapper);

        // Glowing Gothic arched windows & faction spire beacons matching reference screenshot
        const glowHex = faction === 'light' ? 0x60a5fa : faction === 'dark' ? 0xff6b2b : 0x34d399;
        const winGlowMat = new THREE.MeshBasicMaterial({ color: glowHex });
        for (const [wx, wy, wz] of [
          [-1.6, 5.2, 1.8],
          [1.6, 5.2, 1.8],
          [0, 6.6, 1.2],
          [-2.2, 3.2, 2.2],
          [2.2, 3.2, 2.2],
        ]) {
          const rx = wx * Math.cos(facing) + wz * Math.sin(facing);
          const rz = -wx * Math.sin(facing) + wz * Math.cos(facing);
          const w = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.15, 0.28), winGlowMat);
          w.position.set(rx, wy, rz);
          w.rotation.y = facing;
          keepGroup.add(w);
        }

        // Dramatic fiery gate arch (Dark), sapphire archway (Light), or emerald crypt gate (Undead)
        const gateGlow = new THREE.Mesh(
          new THREE.CircleGeometry(1.18, 12, 0, Math.PI),
          new THREE.MeshBasicMaterial({ color: glowHex, side: THREE.DoubleSide }),
        );
        gateGlow.position.set(Math.sin(facing) * 2.85, 0.45, Math.cos(facing) * 2.85);
        gateGlow.rotation.y = facing;
        keepGroup.add(gateGlow);

        // Extra blazing rampart fire braziers on Dark (6) & Undead (4) castles
        const brazierCount = faction === 'dark' ? 6 : faction === 'undead' ? 4 : 2;
        const bFlameMat = new THREE.MeshBasicMaterial({
          color: faction === 'dark' ? 0xff7b29 : faction === 'undead' ? 0x34d399 : 0xfde047,
        });
        for (let b = 0; b < brazierCount; b++) {
          const ba = facing + ((b / brazierCount) - 0.42) * Math.PI * 1.15;
          const br = b % 2 === 0 ? 4.2 : 3.2;
          const by = b % 2 === 0 ? 3.8 : 5.4;
          const bMesh = new THREE.Mesh(new THREE.ConeGeometry(0.38, 1.25, 6), bFlameMat);
          bMesh.position.set(Math.sin(ba) * br, by, Math.cos(ba) * br);
          keepGroup.add(bMesh);
        }
      } else {
        const base = new THREE.Mesh(new THREE.BoxGeometry(5.8, 3.8, 5.8), wallMat);
        base.position.y = 1.9;
        base.castShadow = true;
        base.receiveShadow = true;
        keepGroup.add(base);

        // Gothic battlements / merlons along castle walls
        for (let m = -2.2; m <= 2.21; m += 1.46) {
          for (const edge of [-2.75, 2.75]) {
            const mx = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.72, 0.45), darkStoneMat);
            mx.position.set(m, 4.16, edge);
            keepGroup.add(mx);
            const mz = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.72, 0.62), darkStoneMat);
            mz.position.set(edge, 4.16, m);
            keepGroup.add(mz);
          }
        }

        // Glowing faction arrow-slit windows on central spire
        const winMat = new THREE.MeshBasicMaterial({ color });
        for (const wy of [4.2, 5.6]) {
          const w1 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.72, 2.82), winMat);
          w1.position.y = wy;
          keepGroup.add(w1);
          const w2 = new THREE.Mesh(new THREE.BoxGeometry(2.82, 0.72, 0.28), winMat);
          w2.position.y = wy;
          keepGroup.add(w2);
        }

        // Gate arch facing center
        const gate = new THREE.Mesh(new THREE.BoxGeometry(1.8, 2.2, 0.5), darkStoneMat);
        gate.position.set(Math.sin(facing) * 2.85, 1.1, Math.cos(facing) * 2.85);
        gate.rotation.y = facing;
        keepGroup.add(gate);

        // 4 corner turrets with golden finials
        for (const ox of [-2.45, 2.45]) {
          for (const oz of [-2.45, 2.45]) {
            const tur = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.15, 5.3, 6), wallMat);
            tur.position.set(ox, 2.65, oz);
            tur.castShadow = true;
            keepGroup.add(tur);

            const roof = new THREE.Mesh(new THREE.ConeGeometry(1.32, 2.3, 6), roofMat);
            roof.position.set(ox, 6.3, oz);
            roof.castShadow = true;
            keepGroup.add(roof);
          }
        }

        keepGroup.add(spireMesh);
        keepGroup.add(spireRoof);
      }

      // Guild Arcane Spire (appears at Guild Lv 2+)
      const guildSpire = new THREE.Group();
      guildSpire.position.set(-1.8, 4.0, -1.8);
      guildSpire.visible = false;
      const gPole = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.58, 4.2, 6), darkStoneMat);
      gPole.position.y = 2.1;
      guildSpire.add(gPole);
      const guildOrb = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.65, 0),
        new THREE.MeshStandardMaterial({
          color,
          emissive: color,
          emissiveIntensity: 0.9,
          flatShading: true,
        }),
      );
      guildOrb.position.y = 5.1;
      guildSpire.add(guildOrb);
      keepGroup.add(guildSpire);

      // Banner poles & glowing torch braziers flanking gate
      const flameMat = new THREE.MeshStandardMaterial({
        color: faction === 'undead' ? 0x6ee7b7 : faction === 'light' ? 0x93c5fd : 0xfde047,
        emissive: faction === 'undead' ? 0x10b981 : faction === 'light' ? 0x3b82f6 : 0xf97316,
        emissiveIntensity: 2.8,
        roughness: 0.2,
        flatShading: true,
      });
      for (const sx of [-1.85, 1.85]) {
        const bPole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.2, 4), goldMat);
        const bx = Math.sin(facing) * 3.2 + Math.cos(facing) * sx;
        const bz = Math.cos(facing) * 3.2 - Math.sin(facing) * sx;
        bPole.position.set(bx, 1.6, bz);
        keepGroup.add(bPole);
        const flag = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.0, 0.08), roofMat);
        flag.position.set(bx, 2.7, bz);
        flag.rotation.y = facing;
        keepGroup.add(flag);

        const brazier = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.18, 0.9, 6), darkStoneMat);
        const fx = Math.sin(facing) * 3.9 + Math.cos(facing) * (sx * 1.45);
        const fz = Math.cos(facing) * 3.9 - Math.sin(facing) * (sx * 1.45);
        brazier.position.set(fx, 0.45, fz);
        keepGroup.add(brazier);
        const flame = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), flameMat);
        flame.position.set(fx, 1.15, fz);
        keepGroup.add(flame);
      }

      // Protective round-cap dome shield
      const shieldDome = new THREE.Mesh(
        new THREE.SphereGeometry(6.0, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2),
        new THREE.MeshBasicMaterial({
          color: 0x60a5fa,
          transparent: true,
          opacity: 0.28,
          side: THREE.DoubleSide,
        }),
      );
      shieldDome.visible = false;
      keepGroup.add(shieldDome);

      // Floating HP bar
      const hpBg = new THREE.Mesh(
        new THREE.PlaneGeometry(5.2, 0.58),
        new THREE.MeshBasicMaterial({ color: 0x0b1120, side: THREE.DoubleSide }),
      );
      hpBg.position.set(0, 12.6, 0);
      keepGroup.add(hpBg);

      const hpFill = new THREE.Mesh(
        new THREE.PlaneGeometry(5.0, 0.38),
        new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
      );
      hpFill.position.set(0, 12.6, 0.03);
      keepGroup.add(hpFill);

      root.add(keepGroup);

      // Defensive Towers with glowing braziers & Lv3 turret crystal (or custom GLB)
      const towers: Array<{
        group: THREE.Group;
        hpBg: THREE.Mesh;
        hpFill: THREE.Mesh;
        crystal: THREE.Mesh;
        flame: THREE.Mesh;
      }> = [];
      for (const tp of corner.towerPositions) {
        const tg = new THREE.Group();
        tg.position.set(tp.x, 0, tp.z);

        const customTower = hasLoadedModel('tower')
          ? instantiateModel('tower', { targetHeight: 4.8, playerColorHex: PLAYER_COLORS[corner.playerIndex] })
          : null;

        if (customTower) {
          applyDarkFantasyStyle(customTower.wrapper, 'tower');
          customTower.wrapper.rotation.y = facing;
          customTower.wrapper.updateMatrixWorld(true);
          const tBox = new THREE.Box3().setFromObject(customTower.wrapper);
          const tSize = new THREE.Vector3();
          tBox.getSize(tSize);
          const maxTowerXZ = Math.max(tSize.x, tSize.z);
          if (maxTowerXZ > 3.6) {
            const clampScale = 3.6 / maxTowerXZ;
            customTower.wrapper.scale.multiplyScalar(clampScale);
            customTower.wrapper.updateMatrixWorld(true);
            tBox.setFromObject(customTower.wrapper);
          }
          customTower.wrapper.position.y += 0.2 - tBox.min.y;
          tg.add(customTower.wrapper);

          // Warm carved stone bastion base plinth so towers don't look like black pipes
          const plinth = new THREE.Mesh(
            new THREE.CylinderGeometry(1.65, 1.85, 0.35, 8),
            wallMat,
          );
          plinth.position.y = 0.175;
          plinth.receiveShadow = true;
          plinth.castShadow = true;
          tg.add(plinth);
        } else {
          const body = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.38, 4.4, 6), wallMat);
          body.position.y = 2.2;
          body.castShadow = true;
          body.receiveShadow = true;
          tg.add(body);

          const top = new THREE.Mesh(new THREE.ConeGeometry(1.48, 2.0, 6), roofMat);
          top.position.y = 5.3;
          top.castShadow = true;
          tg.add(top);
        }

        const flame = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.32, 0),
          new THREE.MeshBasicMaterial({ color: 0xfb923c }),
        );
        flame.position.y = customTower ? 5.25 : 6.55;
        tg.add(flame);

        const crystal = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.55, 0),
          new THREE.MeshStandardMaterial({ color: 0xfde047, emissive: 0xf59e0b, emissiveIntensity: 0.9, flatShading: true }),
        );
        crystal.position.y = customTower ? 5.55 : 6.8;
        crystal.visible = false;
        tg.add(crystal);

        const tHpBg = new THREE.Mesh(
          new THREE.PlaneGeometry(2.4, 0.32),
          new THREE.MeshBasicMaterial({ color: 0x0b1120, side: THREE.DoubleSide }),
        );
        tHpBg.position.set(0, customTower ? 6.5 : 7.6, 0);
        tg.add(tHpBg);

        const tHpFill = new THREE.Mesh(
          new THREE.PlaneGeometry(2.2, 0.2),
          new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
        );
        tHpFill.position.set(0, customTower ? 6.5 : 7.6, 0.02);
        tg.add(tHpFill);

        root.add(tg);
        towers.push({ group: tg, hpBg: tHpBg, hpFill: tHpFill, crystal, flame });
      }

      this.group.add(root);
      this.castles.set(corner.playerIndex, {
        group: root,
        keepGroup,
        castleFaction: faction,
        spireMesh,
        spireRoof,
        guildSpire,
        guildOrb,
        hpBarBg: hpBg,
        hpBarFill: hpFill,
        shieldDome,
        hasCustomKeep: Boolean(customKeep),
        towers,
        shakeTimer: 0,
        baseX: corner.castlePos.x,
        baseZ: corner.castlePos.z,
        lowHp: false,
      });
    }
  }

  public update(dt: number, timeSec: number, cameraQuat: THREE.Quaternion): void {
    this.smokeAccum += dt;
    const emitSmoke = this.smokeAccum >= 0.45;
    if (emitSmoke) this.smokeAccum = 0;

    for (const vis of this.castles.values()) {
      vis.hpBarBg.quaternion.copy(cameraQuat);
      vis.hpBarFill.quaternion.copy(cameraQuat);
      vis.guildOrb.rotation.y = timeSec * 1.8;
      vis.guildOrb.position.y = 5.1 + Math.sin(timeSec * 3.2) * 0.22;

      if (vis.shakeTimer > 0) {
        vis.shakeTimer = Math.max(0, vis.shakeTimer - dt);
        const amp = vis.shakeTimer * 1.4;
        vis.keepGroup.position.x = vis.baseX + (Math.random() - 0.5) * amp;
        vis.keepGroup.position.z = vis.baseZ + (Math.random() - 0.5) * amp;
      } else {
        vis.keepGroup.position.x = vis.baseX;
        vis.keepGroup.position.z = vis.baseZ;
      }

      if (emitSmoke && vis.lowHp) {
        this.onLowHpSmoke?.(vis.baseX + (Math.random() - 0.5) * 2.5, vis.baseZ + (Math.random() - 0.5) * 2.5);
      }

      for (const t of vis.towers) {
        if (!t.group.visible) continue;
        t.flame.scale.setScalar(0.85 + Math.sin(timeSec * 9 + t.group.position.x) * 0.2);
        t.crystal.rotation.y = timeSec * 2.4;
        t.hpBg.quaternion.copy(cameraQuat);
        t.hpFill.quaternion.copy(cameraQuat);
      }
    }
  }
}

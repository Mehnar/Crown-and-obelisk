import * as THREE from 'three';
import { PLAYER_COLORS } from '@crown/data';
import type { FactionId } from '@crown/data';
import type { ArenaMap, BattleFrame, ClientSnapshot } from '../clientTypes.js';
import { clearAndDisposeGroup } from './dispose.js';
import { hasEnvModel, instantiateEnvModel } from './EnvModelLoader.js';
import { hasLoadedModel, instantiateModel } from './ModelLoader.js';
import { applyDarkFantasyStyle, getFlameTexture, getMistTexture, getWeatheredStoneTextures } from './ProceduralTextures.js';

const CASTLE_MODEL_BY_FACTION: Record<FactionId, string> = {
  light: 'castle_light',
  dark: 'castle_dark',
  undead: 'castle_undead',
};
const DEFAULT_FACTION_BY_INDEX: FactionId[] = ['light', 'dark', 'undead', 'light'];

function drawCastleNameCanvas(canvas: HTMLCanvasElement, label: string, colorHex: string): void {
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
  const tw = Math.min(W - 28, ctx.measureText(label).width);
  const pillW = Math.max(88, tw + 28);
  const pillH = 38;
  const px = (W - pillW) / 2;
  const py = (H - pillH) / 2;

  ctx.fillStyle = 'rgba(8, 12, 20, 0.86)';
  ctx.beginPath();
  ctx.roundRect(px, py, pillW, pillH, 10);
  ctx.fill();

  ctx.strokeStyle = colorHex;
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, W / 2, H / 2 + 1, pillW - 18);
}

function createCastleNameSprite(): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 52;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  mat.userData.ownedTexture = tex;
  mat.userData.nameCanvas = canvas;
  const sprite = new THREE.Sprite(mat);
  sprite.renderOrder = 22;
  sprite.scale.set(7.6, 1.54, 1);
  return sprite;
}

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
  nameSprite: THREE.Sprite;
  lastNameKey: string;
  colorHex: string;
  shieldDome: THREE.Mesh;
  hasCustomKeep: boolean;
  bannerMeshes: Array<{ mesh: THREE.Mesh; baseX: Float32Array; phase: number }>;
  flames: THREE.Sprite[];
  towers: Array<{
    group: THREE.Group;
    hpBg: THREE.Mesh;
    hpFill: THREE.Mesh;
    crystal: THREE.Mesh;
    flame: THREE.Sprite;
  }>;
  shakeTimer: number;
  baseX: number;
  baseZ: number;
  lowHp: boolean;
}

function createShieldDomeMaterial(colorHex: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uTime;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      void main() {
        float fres = pow(1.0 - abs(dot(normalize(vNormalW), normalize(vViewDir))), 2.3);
        float wave = 0.5 + 0.5 * sin(vLocalPos.y * 2.2 - uTime * 3.0);
        float hexBand = smoothstep(0.0, 0.25, fres) * (0.35 + 0.65 * fres);
        float alpha = clamp(hexBand * (0.58 + 0.22 * wave), 0.0, 0.85);
        gl_FragColor = vec4(uColor * (1.1 + 0.35 * wave), alpha);
      }
    `,
  });
}

function createFlameSprite(colorHex: number, scaleW: number, scaleH: number): THREE.Sprite {
  const mat = new THREE.SpriteMaterial({
    map: getFlameTexture(),
    color: colorHex,
    transparent: true,
    opacity: 0.94,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(scaleW, scaleH, 1);
  return sp;
}

export class CastleManager {
  public readonly group = new THREE.Group();
  private castles = new Map<number, CastleVisual>();
  private builtFactions = new Map<number, FactionId>();
  private builtEnvStamp = '';
  public onLowHpSmoke?: (x: number, z: number) => void;
  private smokeAccum = 0;

  public rebuildIfModelsLoaded(map: ArenaMap): void {
    this.builtEnvStamp = '';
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

      const thScaleY = 1 + (p.townHallLevel - 1) * 0.14;
      if (!vis.hasCustomKeep) {
        vis.spireMesh.scale.y = p.alive ? thScaleY : 0.25;
        vis.spireMesh.position.y = p.alive ? 3.4 * thScaleY : 0.6;
        vis.spireRoof.position.y = p.alive ? 6.8 * thScaleY + 1.55 : 1.8;
      } else {
        const s = 1 + (p.townHallLevel - 1) * 0.05;
        vis.keepGroup.scale.set(s, p.alive ? s : 0.3, s);
      }

      vis.guildSpire.visible = p.alive && p.guildLevel >= 2;
      vis.guildOrb.scale.setScalar(p.guildLevel >= 3 ? 1.35 : 0.9);

      const count = p.fortificationsLevel >= 2 ? 2 : 1;
      for (let i = 0; i < vis.towers.length; i++) {
        vis.towers[i].group.visible = p.alive && i < count;
        vis.towers[i].hpFill.scale.x = 1;
        vis.towers[i].hpFill.position.x = 0;
        vis.towers[i].crystal.visible = p.fortificationsLevel >= 3;
      }

      vis.keepGroup.position.y = p.alive ? 0 : -2.6;
      vis.nameSprite.visible = p.alive;
      const nameLabel = `${p.name}${p.isBot ? ' (ИИ)' : ''}`;
      const nameKey = `${nameLabel}|${vis.colorHex}`;
      if (vis.lastNameKey !== nameKey) {
        vis.lastNameKey = nameKey;
        const mat = vis.nameSprite.material as THREE.SpriteMaterial;
        drawCastleNameCanvas(mat.userData.nameCanvas as HTMLCanvasElement, nameLabel, vis.colorHex);
        (mat.userData.ownedTexture as THREE.CanvasTexture).needsUpdate = true;
      }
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
      vis.nameSprite.visible = c.alive;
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
    const envStamp = ['castle_light', 'castle_dark', 'castle_undead', 'tower']
      .map((id) => (hasEnvModel(id) ? '1' : '0'))
      .join('');
    let factionChanged = envStamp !== this.builtEnvStamp;
    if (!factionChanged && desiredFactions) {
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

    this.builtEnvStamp = envStamp;
    clearAndDisposeGroup(this.group);
    this.castles.clear();
    this.builtFactions.clear();

    const stone = getWeatheredStoneTextures();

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

      const wallTint = faction === 'light' ? 0xb8b2a6 : faction === 'dark' ? 0x56484b : 0x6b8278;
      const wallMat = new THREE.MeshStandardMaterial({
        color: wallTint,
        map: stone.map,
        normalMap: stone.normalMap,
        roughnessMap: stone.roughnessMap,
        roughness: 0.78,
        metalness: 0.1,
      });
      const darkStoneMat = new THREE.MeshStandardMaterial({
        color: faction === 'light' ? 0x6d6a63 : faction === 'dark' ? 0x352c2f : 0x3d4d46,
        map: stone.map,
        normalMap: stone.normalMap,
        roughness: 0.84,
        metalness: 0.14,
      });
      const ironMat = new THREE.MeshStandardMaterial({ color: 0x2c343d, roughness: 0.38, metalness: 0.78 });
      const goldMat = new THREE.MeshStandardMaterial({ color: 0xe6b84c, roughness: 0.28, metalness: 0.82 });
      const roofMat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.22,
        roughness: 0.45,
        metalness: 0.2,
      });

      // Zero-cost soft additive courtyard glow decal replacing per-castle PointLight
      const beaconColor = faction === 'light' ? 0xf6c96c : faction === 'dark' ? 0xff6229 : 0x2dd4bf;
      const glowGeo = new THREE.CircleGeometry(7.2, 24);
      glowGeo.rotateX(-Math.PI / 2);
      const glowDecal = new THREE.Mesh(
        glowGeo,
        new THREE.MeshBasicMaterial({
          map: getMistTexture(),
          color: beaconColor,
          transparent: true,
          opacity: 0.22,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      glowDecal.position.set(Math.sin(facing) * 1.4, 0.12, Math.cos(facing) * 1.4);
      keepGroup.add(glowDecal);

      // Subtle low octagonal stone bastion platform seamlessly recessed into castle hex pad
      const bastion = new THREE.Mesh(new THREE.CylinderGeometry(5.8, 6.5, 0.34, 8), darkStoneMat);
      bastion.position.y = 0.08;
      bastion.receiveShadow = true;
      bastion.castShadow = true;
      keepGroup.add(bastion);

      const castleModelId = CASTLE_MODEL_BY_FACTION[faction];
      const envKeep = hasEnvModel(castleModelId)
        ? instantiateEnvModel(castleModelId, {
            targetHeight: faction === 'light' ? 10.6 : 10.0,
            maxFootprintXZ: 9.8,
          })
        : null;
      const fallbackKeep =
        !envKeep && hasLoadedModel(castleModelId)
          ? instantiateModel(castleModelId, { targetHeight: 9.6, playerColorHex: PLAYER_COLORS[corner.playerIndex] })
          : null;

      const spireMesh = new THREE.Mesh(new THREE.BoxGeometry(2.7, 6.8, 2.7), wallMat);
      spireMesh.position.y = 3.4;
      spireMesh.castShadow = true;

      const spireRoof = new THREE.Mesh(new THREE.ConeGeometry(2.15, 3.2, 4), roofMat);
      spireRoof.rotation.y = Math.PI / 4;
      spireRoof.position.y = 8.4;
      spireRoof.castShadow = true;

      const hasCustomKeep = Boolean(envKeep || fallbackKeep);
      if (envKeep) {
        envKeep.rotation.y = facing;
        envKeep.position.y = 0.2;
        keepGroup.add(envKeep);
      } else if (fallbackKeep) {
        const preset =
          castleModelId === 'castle_dark'
            ? 'dark_castle'
            : castleModelId === 'castle_undead'
              ? 'undead_castle'
              : 'light_castle';
        applyDarkFantasyStyle(fallbackKeep.wrapper, preset);
        fallbackKeep.wrapper.rotation.y = facing;
        fallbackKeep.wrapper.updateMatrixWorld(true);
        const keepBox = new THREE.Box3().setFromObject(fallbackKeep.wrapper);
        const keepSize = new THREE.Vector3();
        keepBox.getSize(keepSize);
        const maxKeepXZ = Math.max(keepSize.x, keepSize.z);
        if (maxKeepXZ > 9.4) {
          fallbackKeep.wrapper.scale.multiplyScalar(9.4 / maxKeepXZ);
          fallbackKeep.wrapper.updateMatrixWorld(true);
          keepBox.setFromObject(fallbackKeep.wrapper);
        }
        fallbackKeep.wrapper.position.y += 0.22 - keepBox.min.y;
        keepGroup.add(fallbackKeep.wrapper);
      } else {
        const base = new THREE.Mesh(new THREE.BoxGeometry(5.8, 3.8, 5.8), wallMat);
        base.position.y = 1.9;
        base.castShadow = true;
        base.receiveShadow = true;
        keepGroup.add(base);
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
      guildSpire.position.set(-2.2, 4.2, -2.2);
      guildSpire.visible = false;
      const gPole = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.58, 4.2, 6), darkStoneMat);
      gPole.position.y = 2.1;
      guildSpire.add(gPole);
      const guildOrb = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.65, 0),
        new THREE.MeshStandardMaterial({
          color,
          emissive: color,
          emissiveIntensity: 1.8,
          roughness: 0.16,
        }),
      );
      guildOrb.position.y = 5.1;
      guildSpire.add(guildOrb);
      keepGroup.add(guildSpire);

      // Flanking sculpted cloth banners & forged-iron fire braziers with animated flame sprites
      const bannerMeshes: CastleVisual['bannerMeshes'] = [];
      const flames: THREE.Sprite[] = [];
      const flameColor = faction === 'undead' ? 0x34d399 : faction === 'light' ? 0xfbbf24 : 0xff6b2b;
      const bannerMat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.25,
        roughness: 0.72,
        side: THREE.DoubleSide,
      });

      for (const side of [-1, 1]) {
        // Banner slightly forward & wide of the castle keep
        const bx = Math.sin(facing) * 3.8 + Math.cos(facing) * (side * 4.5);
        const bz = Math.cos(facing) * 3.8 - Math.sin(facing) * (side * 4.5);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 4.6, 6), ironMat);
        pole.position.set(bx, 2.3, bz);
        keepGroup.add(pole);
        const finial = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), goldMat);
        finial.position.set(bx, 4.72, bz);
        keepGroup.add(finial);
        const cross = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.09, 0.09), ironMat);
        cross.position.set(bx, 4.25, bz);
        cross.rotation.y = facing;
        keepGroup.add(cross);

        const clothGeo = new THREE.PlaneGeometry(1.02, 2.05, 4, 6);
        const cloth = new THREE.Mesh(clothGeo, bannerMat);
        cloth.position.set(bx, 3.18, bz);
        cloth.rotation.y = facing;
        keepGroup.add(cloth);
        const posAttr = clothGeo.attributes.position as THREE.BufferAttribute;
        const baseX = new Float32Array(posAttr.count);
        for (let k = 0; k < posAttr.count; k++) baseX[k] = posAttr.getZ(k);
        bannerMeshes.push({ mesh: cloth, baseX, phase: side * 1.4 + corner.playerIndex * 2.1 });

        // Forged iron fire brazier flanking castle gate
        const fx = Math.sin(facing) * 5.2 + Math.cos(facing) * (side * 2.45);
        const fz = Math.cos(facing) * 5.2 - Math.sin(facing) * (side * 2.45);
        const bStand = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.38, 1.05, 6), darkStoneMat);
        bStand.position.set(fx, 0.52, fz);
        keepGroup.add(bStand);
        const bBowl = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.22, 0.26, 8), ironMat);
        bBowl.position.set(fx, 1.12, fz);
        keepGroup.add(bBowl);
        const fSprite = createFlameSprite(flameColor, 1.05, 1.55);
        fSprite.position.set(fx, 1.72, fz);
        keepGroup.add(fSprite);
        flames.push(fSprite);
      }

      // Fresnel protective energy dome shield
      const shieldDome = new THREE.Mesh(
        new THREE.SphereGeometry(6.3, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2),
        createShieldDomeMaterial(0x60a5fa),
      );
      shieldDome.visible = false;
      keepGroup.add(shieldDome);

      // Floating HP bar
      const hpBg = new THREE.Mesh(
        new THREE.PlaneGeometry(5.2, 0.58),
        new THREE.MeshBasicMaterial({ color: 0x09111d, side: THREE.DoubleSide }),
      );
      hpBg.position.set(0, 12.8, 0);
      keepGroup.add(hpBg);

      const hpFill = new THREE.Mesh(
        new THREE.PlaneGeometry(5.0, 0.38),
        new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
      );
      hpFill.position.set(0, 12.8, 0.03);
      keepGroup.add(hpFill);

      const nameSprite = createCastleNameSprite();
      nameSprite.position.set(0, 14.3, 0);
      keepGroup.add(nameSprite);

      root.add(keepGroup);

      // Defensive Watchtowers with animated brazier flame & Lv3 crystal
      const towers: CastleVisual['towers'] = [];
      for (const tp of corner.towerPositions) {
        const tg = new THREE.Group();
        tg.position.set(tp.x, 0, tp.z);

        const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 2.02, 0.34, 8), darkStoneMat);
        plinth.position.y = 0.08;
        plinth.receiveShadow = true;
        tg.add(plinth);

        const envTower = hasEnvModel('tower')
          ? instantiateEnvModel('tower', { targetHeight: 5.4, maxFootprintXZ: 3.4 })
          : null;
        const fallbackTower =
          !envTower && hasLoadedModel('tower')
            ? instantiateModel('tower', { targetHeight: 5.0, playerColorHex: PLAYER_COLORS[corner.playerIndex] })
            : null;

        if (envTower) {
          envTower.rotation.y = facing;
          envTower.position.y = 0.2;
          tg.add(envTower);
        } else if (fallbackTower) {
          applyDarkFantasyStyle(fallbackTower.wrapper, 'tower');
          fallbackTower.wrapper.rotation.y = facing;
          fallbackTower.wrapper.updateMatrixWorld(true);
          const tBox = new THREE.Box3().setFromObject(fallbackTower.wrapper);
          fallbackTower.wrapper.position.y += 0.2 - tBox.min.y;
          tg.add(fallbackTower.wrapper);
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

        // Animated brazier flame sitting cleanly in the tower's top iron basket
        const flame = createFlameSprite(flameColor, 1.0, 1.48);
        flame.position.y = 5.95;
        tg.add(flame);

        const crystal = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.5, 0),
          new THREE.MeshStandardMaterial({ color: 0xfde047, emissive: 0xf59e0b, emissiveIntensity: 2.0, roughness: 0.16 }),
        );
        crystal.position.y = 6.35;
        crystal.visible = false;
        tg.add(crystal);

        const tHpBg = new THREE.Mesh(
          new THREE.PlaneGeometry(2.4, 0.32),
          new THREE.MeshBasicMaterial({ color: 0x09111d, side: THREE.DoubleSide }),
        );
        tHpBg.position.set(0, 7.25, 0);
        tg.add(tHpBg);

        const tHpFill = new THREE.Mesh(
          new THREE.PlaneGeometry(2.2, 0.2),
          new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
        );
        tHpFill.position.set(0, 7.25, 0.02);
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
        nameSprite,
        lastNameKey: '',
        colorHex: PLAYER_COLORS[corner.playerIndex] ?? '#3b82f6',
        shieldDome,
        hasCustomKeep,
        bannerMeshes,
        flames,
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

      if (vis.shieldDome.visible) {
        const mat = vis.shieldDome.material as THREE.ShaderMaterial;
        mat.uniforms.uTime.value = timeSec;
      }

      // Gentle cloth wind wave on flanking faction banners
      for (const bm of vis.bannerMeshes) {
        const pos = bm.mesh.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          const ly = pos.getY(i);
          const lx = pos.getX(i);
          const hangFactor = Math.max(0, (1.02 - ly) / 2.05);
          const wave = Math.sin(timeSec * 3.8 + ly * 2.2 + lx * 1.3 + bm.phase) * 0.22 * hangFactor;
          pos.setZ(i, bm.baseX[i] + wave);
        }
        pos.needsUpdate = true;
      }

      for (let i = 0; i < vis.flames.length; i++) {
        const fl = vis.flames[i];
        const flick = 0.88 + Math.sin(timeSec * 12 + i * 3.1) * 0.14;
        fl.scale.set(1.02 * flick, 1.55 * (0.9 + Math.cos(timeSec * 14 + i * 2.2) * 0.16), 1);
      }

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

      for (let i = 0; i < vis.towers.length; i++) {
        const t = vis.towers[i];
        if (!t.group.visible) continue;
        const flick = 0.88 + Math.sin(timeSec * 11 + i * 2.7 + t.group.position.x) * 0.16;
        t.flame.scale.set(0.95 * flick, 1.48 * flick, 1);
        t.crystal.rotation.y = timeSec * 2.4;
        t.hpBg.quaternion.copy(cameraQuat);
        t.hpFill.quaternion.copy(cameraQuat);
      }
    }
  }
}

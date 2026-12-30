import * as THREE from 'three';
import { PLAYER_COLORS } from '@crown/data';
import type { FactionId } from '@crown/data';
import type { ArenaMap, BattleFrame, ClientSnapshot } from '../clientTypes.js';
import { HpBarSprite } from './HpBarSprite.js';

interface CastleVisual {
  group: THREE.Group;
  keepGroup: THREE.Group;
  billboard: THREE.Group;
  spriteMesh: THREE.Mesh;
  castleFaction: FactionId;
  hpBar: HpBarSprite;
  nameSprite: THREE.Sprite;
  lastNameKey: string;
  shieldDome: THREE.Mesh;
  baseRing: THREE.Mesh;
  towers: Array<{
    group: THREE.Group;
    billboard: THREE.Group;
    hpBar: HpBarSprite;
    crystal: THREE.Mesh;
  }>;
  shakeTimer: number;
  baseX: number;
  baseZ: number;
  colorHex: string;
  lowHp: boolean;
}

const texLoader = new THREE.TextureLoader();
const envTexCache = new Map<string, THREE.Texture>();
const envDepthMatCache = new Map<string, THREE.MeshDepthMaterial>();
let contactShadowTex: THREE.CanvasTexture | null = null;

function loadEnvTex(name: string): THREE.Texture {
  const existing = envTexCache.get(name);
  if (existing) return existing;
  const tex = texLoader.load(`/sprites/hd2d/${name}.png`);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  envTexCache.set(name, tex);
  return tex;
}

function loadEnvDepthMat(name: string, tex: THREE.Texture): THREE.MeshDepthMaterial {
  const existing = envDepthMatCache.get(name);
  if (existing) return existing;
  const mat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: tex,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
  });
  envDepthMatCache.set(name, mat);
  return mat;
}

function getContactShadowTex(): THREE.CanvasTexture {
  if (contactShadowTex) return contactShadowTex;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(S / 2, S / 2, 6, S / 2, S / 2, S / 2);
  grad.addColorStop(0.0, 'rgba(5, 7, 11, 0.72)');
  grad.addColorStop(0.5, 'rgba(5, 7, 11, 0.34)');
  grad.addColorStop(1.0, 'rgba(5, 7, 11, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  contactShadowTex = tex;
  return tex;
}

const CASTLE_BY_FACTION: Record<FactionId, string> = {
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
  sprite.scale.set(8.4, 1.7, 1);
  return sprite;
}

export class CastleManager {
  public readonly group = new THREE.Group();
  private castles = new Map<number, CastleVisual>();
  public onLowHpSmoke?: (x: number, z: number) => void;
  private smokeAccum = 0;

  public triggerCastleShake(playerIndex: number): void {
    const vis = this.castles.get(playerIndex);
    if (vis) vis.shakeTimer = 0.25;
  }

  public syncFromSnapshot(snapshot: ClientSnapshot): void {
    this.ensureBuilt(snapshot.map);
    for (const p of snapshot.players) {
      const vis = this.castles.get(p.playerIndex);
      if (!vis) continue;
      vis.group.visible = true;
      vis.hpBar.update(p.hp, 100, vis.colorHex, 1, false, true);
      vis.shieldDome.visible = false;
      vis.lowHp = p.alive && p.hp < 50;

      const thScale = 1 + (p.townHallLevel - 1) * 0.05;
      vis.spriteMesh.scale.set(15.4 * thScale, 15.4 * thScale, 1);
      vis.spriteMesh.position.y = 7.1 * thScale;
      vis.hpBar.sprite.position.y = 14.5 * thScale;
      vis.keepGroup.visible = p.alive;
      vis.nameSprite.visible = p.alive;
      vis.nameSprite.position.y = 16.6 * thScale;
      const nameLabel = `${p.name}${p.isBot ? ' (ИИ)' : ''}`;
      const nameKey = `${nameLabel}|${vis.colorHex}`;
      if (vis.lastNameKey !== nameKey) {
        vis.lastNameKey = nameKey;
        const mat = vis.nameSprite.material as THREE.SpriteMaterial;
        const canvas = mat.userData.nameCanvas as HTMLCanvasElement;
        drawCastleNameCanvas(canvas, nameLabel, vis.colorHex);
        (mat.userData.ownedTexture as THREE.CanvasTexture).needsUpdate = true;
      }

      const desiredFaction: FactionId =
        p.cosmeticFaction ?? DEFAULT_FACTION_BY_INDEX[p.playerIndex % DEFAULT_FACTION_BY_INDEX.length];
      if (vis.castleFaction !== desiredFaction) {
        const spriteName = CASTLE_BY_FACTION[desiredFaction];
        const tex = loadEnvTex(spriteName);
        const mat = vis.spriteMesh.material as THREE.MeshStandardMaterial;
        mat.map = tex;
        mat.needsUpdate = true;
        vis.spriteMesh.customDepthMaterial = loadEnvDepthMat(spriteName, tex);
        vis.castleFaction = desiredFaction;
      }

      const count = p.fortificationsLevel >= 2 ? 2 : 1;
      for (let i = 0; i < vis.towers.length; i++) {
        vis.towers[i].group.visible = p.alive && i < count;
        vis.towers[i].hpBar.update(100, 100, vis.colorHex, 1, false, true);
        vis.towers[i].crystal.visible = p.fortificationsLevel >= 3;
      }
    }
  }

  public syncFromBattleFrame(frame: BattleFrame): void {
    for (const c of frame.castles) {
      const vis = this.castles.get(c.playerIndex);
      if (!vis) continue;
      vis.hpBar.update(c.hp, c.maxHp, vis.colorHex, 1, false, true);
      vis.shieldDome.visible = c.shieldActive;
      vis.lowHp = c.alive && c.hp / Math.max(1, c.maxHp) < 0.5;
      vis.keepGroup.visible = c.alive;
      vis.nameSprite.visible = c.alive;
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
        tv.hpBar.update(t.hp, t.maxHp, vis.colorHex, 1, false, true);
      }
    }
  }

  private ensureBuilt(map: ArenaMap): void {
    if (this.castles.size === map.playerCount) return;
    this.group.clear();
    this.castles.clear();

    const towerTex = loadEnvTex('tower_hd2d');
    const towerDepthMat = loadEnvDepthMat('tower_hd2d', towerTex);
    const shadowTex = getContactShadowTex();

    for (const corner of map.corners) {
      const colorHex = PLAYER_COLORS[corner.playerIndex] ?? '#3b82f6';
      const mutedColor = new THREE.Color(colorHex).lerp(new THREE.Color(0x20262e), 0.35);
      const root = new THREE.Group();

      const keepGroup = new THREE.Group();
      keepGroup.position.set(corner.castlePos.x, 0, corner.castlePos.z);

      // Soft radial ground contact shadow
      const shadow = new THREE.Mesh(
        new THREE.CircleGeometry(8.4, 24),
        new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.56, depthWrite: false }),
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.05;
      keepGroup.add(shadow);

      // Muted team-colored hex ring aligned to pointy-top hex grid
      const baseRing = new THREE.Mesh(
        new THREE.RingGeometry(6.8, 7.35, 6),
        new THREE.MeshBasicMaterial({ color: mutedColor, transparent: true, opacity: 0.48, side: THREE.DoubleSide, depthWrite: false }),
      );
      baseRing.rotation.x = -Math.PI / 2;
      baseRing.rotation.z = Math.PI / 6;
      baseRing.position.y = 0.09;
      keepGroup.add(baseRing);

      // Upright faction castle billboard with silhouette shadow & overcast harmony tint
      const billboard = new THREE.Group();
      keepGroup.add(billboard);

      const defaultFaction: FactionId = DEFAULT_FACTION_BY_INDEX[corner.playerIndex % DEFAULT_FACTION_BY_INDEX.length];
      const castleSpriteName = CASTLE_BY_FACTION[defaultFaction];
      const cTex = loadEnvTex(castleSpriteName);
      const spriteMat = new THREE.MeshStandardMaterial({
        map: cTex,
        color: 0xedf2f7,
        alphaTest: 0.42,
        roughness: 0.85,
        side: THREE.DoubleSide,
      });
      const spriteMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), spriteMat);
      spriteMesh.scale.set(15.4, 15.4, 1);
      spriteMesh.position.y = 7.1;
      spriteMesh.castShadow = true;
      spriteMesh.customDepthMaterial = loadEnvDepthMat(castleSpriteName, cTex);
      billboard.add(spriteMesh);

      const shieldDome = new THREE.Mesh(
        new THREE.SphereGeometry(6.6, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2),
        new THREE.MeshBasicMaterial({
          color: 0x60a5fa,
          transparent: true,
          opacity: 0.24,
          side: THREE.DoubleSide,
        }),
      );
      shieldDome.visible = false;
      keepGroup.add(shieldDome);

      const hpBar = new HpBarSprite(true);
      hpBar.sprite.scale.set(5.8, 1.30, 1);
      hpBar.sprite.position.set(0, 14.5, 0);
      keepGroup.add(hpBar.sprite);

      const nameSprite = createCastleNameSprite();
      nameSprite.position.set(0, 16.6, 0);
      keepGroup.add(nameSprite);

      root.add(keepGroup);

      // Defensive watchtowers
      const towers: CastleVisual['towers'] = [];
      for (const tp of corner.towerPositions) {
        const tg = new THREE.Group();
        tg.position.set(tp.x, 0, tp.z);

        const tShadow = new THREE.Mesh(
          new THREE.CircleGeometry(3.0, 16),
          new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.56, depthWrite: false }),
        );
        tShadow.rotation.x = -Math.PI / 2;
        tShadow.position.y = 0.05;
        tg.add(tShadow);

        const tRing = new THREE.Mesh(
          new THREE.RingGeometry(2.0, 2.32, 6),
          new THREE.MeshBasicMaterial({ color: mutedColor, transparent: true, opacity: 0.56, side: THREE.DoubleSide, depthWrite: false }),
        );
        tRing.rotation.x = -Math.PI / 2;
        tRing.rotation.z = Math.PI / 6;
        tRing.position.y = 0.08;
        tg.add(tRing);

        const tBill = new THREE.Group();
        tg.add(tBill);

        const tMesh = new THREE.Mesh(
          new THREE.PlaneGeometry(6.8, 6.8),
          new THREE.MeshStandardMaterial({
            map: towerTex,
            color: 0xedf2f7,
            alphaTest: 0.42,
            roughness: 0.85,
            side: THREE.DoubleSide,
          }),
        );
        tMesh.position.y = 3.20;
        tMesh.castShadow = true;
        tMesh.customDepthMaterial = towerDepthMat;
        tBill.add(tMesh);

        const crystal = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.55, 0),
          new THREE.MeshStandardMaterial({ color: 0xe6c16c, emissive: 0xc27d1e, emissiveIntensity: 0.8, flatShading: true }),
        );
        crystal.position.y = 7.20;
        crystal.visible = false;
        tBill.add(crystal);

        const tHpBar = new HpBarSprite(true);
        tHpBar.sprite.scale.set(3.2, 0.72, 1);
        tHpBar.sprite.position.set(0, 7.65, 0);
        tg.add(tHpBar.sprite);

        root.add(tg);
        towers.push({ group: tg, billboard: tBill, hpBar: tHpBar, crystal });
      }

      this.group.add(root);
      this.castles.set(corner.playerIndex, {
        group: root,
        keepGroup,
        billboard,
        spriteMesh,
        castleFaction: defaultFaction,
        hpBar,
        nameSprite,
        lastNameKey: '',
        shieldDome,
        baseRing,
        towers,
        shakeTimer: 0,
        baseX: corner.castlePos.x,
        baseZ: corner.castlePos.z,
        colorHex,
        lowHp: false,
      });
    }
  }

  public update(dt: number, timeSec: number, _cameraQuat: THREE.Quaternion, cameraYaw: number): void {
    this.smokeAccum += dt;
    const emitSmoke = this.smokeAccum >= 0.45;
    if (emitSmoke) this.smokeAccum = 0;

    for (const vis of this.castles.values()) {
      vis.billboard.rotation.y = cameraYaw;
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
        t.billboard.rotation.y = cameraYaw;
        t.crystal.rotation.y = timeSec * 2.4;
      }
    }
  }
}

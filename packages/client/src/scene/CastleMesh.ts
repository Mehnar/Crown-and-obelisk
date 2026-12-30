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

const BUILDING_TEX_VERSION = 'hex2';

function loadEnvTex(name: string): THREE.Texture {
  const existing = envTexCache.get(name);
  if (existing) return existing;
  const tex = texLoader.load(`/sprites/hd2d/${name}.png?v=${BUILDING_TEX_VERSION}`);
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

// Exact projective alignment matching the Blender camera (camPitch = 0.80 rad, uncropped 512x512 PNGs).
// Every castle's 18-edge ground wall footprint locks 0.00px onto 7 hexes; every tower's 6-edge base locks onto 1 hex.
const CAM_PITCH = 0.80;
const COS_P = Math.cos(CAM_PITCH);
const SIN_P = Math.sin(CAM_PITCH);

export const CASTLE_Z_OFF = 5.20;
const CASTLE_PLANE_W = 14.4;
const CASTLE_PLANE_H = CASTLE_PLANE_W / COS_P;
const CASTLE_V_MID = 2.60;
const CASTLE_CENTER_Y = (CASTLE_V_MID + CASTLE_Z_OFF * SIN_P) / COS_P;

export const TOWER_Z_OFF = 2.00;
const TOWER_PLANE_W = 6.8;
const TOWER_PLANE_H = TOWER_PLANE_W / COS_P;
const TOWER_V_MID = 1.25;
const TOWER_CENTER_Y = (TOWER_V_MID + TOWER_Z_OFF * SIN_P) / COS_P;

// Calibrated from measured post-processed visTop/vTop of each uncropped sprite
const CASTLE_LABEL_HEIGHTS: Record<FactionId, { hpY: number; nameY: number }> = {
  light: { hpY: 19.3, nameY: 21.2 },
  dark: { hpY: 18.0, nameY: 19.9 },
  undead: { hpY: 18.3, nameY: 20.2 },
};
const TOWER_CRYSTAL_Y = 8.85;
const TOWER_HP_Y = 9.25;

const DEFAULT_FACTION_BY_INDEX: FactionId[] = ['light', 'dark', 'undead', 'light'];

function getSingleHexPerimeter(hexR: number): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let k = 0; k < 6; k++) {
    const ang = Math.PI / 6 + (Math.PI / 3) * k;
    pts.push([Math.cos(ang) * hexR, Math.sin(ang) * hexR]);
  }
  return pts;
}

function getSevenHexPerimeter(hexR: number): Array<[number, number]> {
  const SQRT3 = Math.sqrt(3);
  const all7: Array<[number, number]> = [
    [0, 0],
    [1, 0],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [0, -1],
    [1, -1],
  ];
  const roundKey = (x: number, z: number) => `${Math.round(x * 1000)},${Math.round(z * 1000)}`;
  const edgeKey = (ax: number, az: number, bx: number, bz: number) => {
    const ka = roundKey(ax, az);
    const kb = roundKey(bx, bz);
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
  };

  const edgeCounts = new Map<string, number>();
  const allEdges: Array<[[number, number], [number, number], string]> = [];
  for (const [q, r] of all7) {
    const cx = hexR * SQRT3 * (q + r / 2);
    const cz = hexR * 1.5 * r;
    const verts: Array<[number, number]> = [];
    for (let k = 0; k < 6; k++) {
      const ang = Math.PI / 6 + (Math.PI / 3) * k;
      verts.push([cx + Math.cos(ang) * hexR, cz + Math.sin(ang) * hexR]);
    }
    for (let k = 0; k < 6; k++) {
      const a = verts[k];
      const b = verts[(k + 1) % 6];
      const ek = edgeKey(a[0], a[1], b[0], b[1]);
      edgeCounts.set(ek, (edgeCounts.get(ek) ?? 0) + 1);
      allEdges.push([a, b, ek]);
    }
  }

  const adj = new Map<string, { nextKey: string; pt: [number, number] }>();
  for (const [a, b, ek] of allEdges) {
    if (edgeCounts.get(ek) === 1) {
      adj.set(roundKey(a[0], a[1]), { nextKey: roundKey(b[0], b[1]), pt: a });
    }
  }

  const loop: Array<[number, number]> = [];
  const startKey = adj.keys().next().value;
  if (!startKey) return loop;
  let curKey = startKey;
  for (let i = 0; i < 32; i++) {
    const entry = adj.get(curKey);
    if (!entry) break;
    loop.push(entry.pt);
    curKey = entry.nextKey;
    if (curKey === startKey) break;
  }
  return loop;
}

function createPerimeterOutlineGeometry(
  ptsXZ: Array<[number, number]>,
  outerScale: number,
  innerScale: number,
): THREE.ShapeGeometry {
  const outer = new THREE.Shape();
  for (let i = 0; i < ptsXZ.length; i++) {
    const [x, z] = ptsXZ[i];
    if (i === 0) outer.moveTo(x * outerScale, -z * outerScale);
    else outer.lineTo(x * outerScale, -z * outerScale);
  }
  outer.closePath();

  const inner = new THREE.Path();
  for (let i = ptsXZ.length - 1; i >= 0; i--) {
    const [x, z] = ptsXZ[i];
    if (i === ptsXZ.length - 1) inner.moveTo(x * innerScale, -z * innerScale);
    else inner.lineTo(x * innerScale, -z * innerScale);
  }
  inner.closePath();
  outer.holes.push(inner);

  const geo = new THREE.ShapeGeometry(outer);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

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

      // Gently scale height upward for Town Hall upgrades while keeping the 18-edge ground footprint 100% locked
      const thScale = 1 + (p.townHallLevel - 1) * 0.035;
      const heights = CASTLE_LABEL_HEIGHTS[desiredFaction];
      vis.spriteMesh.scale.set(1, thScale, 1);
      vis.spriteMesh.position.set(0, CASTLE_CENTER_Y + (thScale - 1) * (CASTLE_PLANE_H * 0.25), CASTLE_Z_OFF);
      vis.hpBar.sprite.position.set(0, heights.hpY + (thScale - 1) * 6.0, CASTLE_Z_OFF);
      vis.keepGroup.visible = p.alive;
      vis.nameSprite.visible = p.alive;
      vis.nameSprite.position.set(0, heights.nameY + (thScale - 1) * 6.0, CASTLE_Z_OFF);

      const nameLabel = `${p.name}${p.isBot ? ' (ИИ)' : ''}`;
      const nameKey = `${nameLabel}|${vis.colorHex}`;
      if (vis.lastNameKey !== nameKey) {
        vis.lastNameKey = nameKey;
        const mat = vis.nameSprite.material as THREE.SpriteMaterial;
        const canvas = mat.userData.nameCanvas as HTMLCanvasElement;
        drawCastleNameCanvas(canvas, nameLabel, vis.colorHex);
        (mat.userData.ownedTexture as THREE.CanvasTexture).needsUpdate = true;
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

    // Exact ground perimeter outlines (NO 3D pedestals — walls rise straight from the hex grid!)
    const castlePerimeter = getSevenHexPerimeter(map.hexRadius * 0.996);
    const castleOutlineGeo = createPerimeterOutlineGeometry(castlePerimeter, 1.028, 0.985);
    const towerPerimeter = getSingleHexPerimeter(map.hexRadius * 0.992);
    const towerOutlineGeo = createPerimeterOutlineGeometry(towerPerimeter, 1.045, 0.955);

    for (const corner of map.corners) {
      const colorHex = PLAYER_COLORS[corner.playerIndex] ?? '#3b82f6';
      const richTeamColor = new THREE.Color(colorHex).lerp(new THREE.Color(0x182230), 0.16);
      const root = new THREE.Group();

      const keepGroup = new THREE.Group();
      keepGroup.position.set(corner.castlePos.x, 0, corner.castlePos.z);

      const defaultFaction: FactionId = DEFAULT_FACTION_BY_INDEX[corner.playerIndex % DEFAULT_FACTION_BY_INDEX.length];
      const castleSpriteName = CASTLE_BY_FACTION[defaultFaction];
      const defaultHeights = CASTLE_LABEL_HEIGHTS[defaultFaction];

      // Soft radial contact shadow under the 7-hex castle footprint
      const shadow = new THREE.Mesh(
        new THREE.CircleGeometry(6.3, 24),
        new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.44, depthWrite: false }),
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.032;
      keepGroup.add(shadow);

      // Subtle exact 18-edge ground perimeter team outline
      const castleOutline = new THREE.Mesh(
        castleOutlineGeo,
        new THREE.MeshBasicMaterial({
          color: richTeamColor,
          transparent: true,
          opacity: 0.52,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      castleOutline.position.y = 0.04;
      keepGroup.add(castleOutline);

      // Upright painted 18-edge castle sprite rising straight out of its 7 hexes
      const billboard = new THREE.Group();
      keepGroup.add(billboard);

      const cTex = loadEnvTex(castleSpriteName);
      const spriteMat = new THREE.MeshStandardMaterial({
        map: cTex,
        color: 0xf4f6f8,
        alphaTest: 0.42,
        roughness: 0.85,
        side: THREE.DoubleSide,
      });
      const spriteMesh = new THREE.Mesh(new THREE.PlaneGeometry(CASTLE_PLANE_W, CASTLE_PLANE_H), spriteMat);
      spriteMesh.position.set(0, CASTLE_CENTER_Y, CASTLE_Z_OFF);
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
      hpBar.sprite.position.set(0, defaultHeights.hpY, CASTLE_Z_OFF);
      billboard.add(hpBar.sprite);

      const nameSprite = createCastleNameSprite();
      nameSprite.position.set(0, defaultHeights.nameY, CASTLE_Z_OFF);
      billboard.add(nameSprite);

      root.add(keepGroup);

      // Defensive watchtowers (painted 6-edge hexagonal tower rising straight out of 1 hex, ZERO pedestal)
      const towers: CastleVisual['towers'] = [];
      for (const tp of corner.towerPositions) {
        const tg = new THREE.Group();
        tg.position.set(tp.x, 0, tp.z);

        const tShadow = new THREE.Mesh(
          new THREE.CircleGeometry(2.25, 18),
          new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.44, depthWrite: false }),
        );
        tShadow.rotation.x = -Math.PI / 2;
        tShadow.position.y = 0.035;
        tg.add(tShadow);

        const towerOutline = new THREE.Mesh(
          towerOutlineGeo,
          new THREE.MeshBasicMaterial({
            color: richTeamColor,
            transparent: true,
            opacity: 0.52,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        towerOutline.position.y = 0.04;
        tg.add(towerOutline);

        const tBill = new THREE.Group();
        tg.add(tBill);

        const tMesh = new THREE.Mesh(
          new THREE.PlaneGeometry(TOWER_PLANE_W, TOWER_PLANE_H),
          new THREE.MeshStandardMaterial({
            map: towerTex,
            color: 0xf4f6f8,
            alphaTest: 0.42,
            roughness: 0.85,
            side: THREE.DoubleSide,
          }),
        );
        tMesh.position.set(0, TOWER_CENTER_Y, TOWER_Z_OFF);
        tMesh.castShadow = true;
        tMesh.customDepthMaterial = towerDepthMat;
        tBill.add(tMesh);

        const crystal = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.55, 0),
          new THREE.MeshStandardMaterial({ color: 0xe6c16c, emissive: 0xc27d1e, emissiveIntensity: 0.8, flatShading: true }),
        );
        crystal.position.set(0, TOWER_CRYSTAL_Y, TOWER_Z_OFF);
        crystal.visible = false;
        tBill.add(crystal);

        const tHpBar = new HpBarSprite(true);
        tHpBar.sprite.scale.set(3.2, 0.72, 1);
        tHpBar.sprite.position.set(0, TOWER_HP_Y, TOWER_Z_OFF);
        tBill.add(tHpBar.sprite);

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

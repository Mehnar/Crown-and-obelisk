import * as THREE from 'three';
import { HERO_MAP } from '@crown/data';
import type { BranchKey, ClassId, FactionId, StarLevel } from '@crown/data';

export interface SpriteRig {
  root: THREE.Group;
  billboard: THREE.Group;
  flipGroup: THREE.Group;
  spriteMesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  shadowDisc: THREE.Mesh;
  stunStars: THREE.Group;
  baseColorHex: number;
  baseHeight: number;
  isGhost: boolean;
  isSummon: boolean;
  isFloating: boolean;
  facingLeft: boolean;
  nativeFlipSign: 1 | -1;
  classId: ClassId;
  faction: FactionId;
  heroDefId: string;
}

export interface BuildSpriteOptions {
  heroDefId: string;
  classId: ClassId;
  faction: FactionId;
  playerColorHex: string;
  star?: StarLevel;
  isSummon: boolean;
  summonKind?: 'imp' | 'skeleton';
  isGhost: boolean;
  tier2Branch?: BranchKey | null;
  tier3Branch?: BranchKey | null;
}

// Audited visually from the 20 raw HD-2D sprite PNGs:
// these sprites naturally face LEFT and must be mirrored horizontally to face RIGHT.
const SPRITE_NATIVE_FACING_LEFT: ReadonlySet<string> = new Set([
  'light_cleric',
  'light_griffin',
  'light_catapult',
  'light_archangel',
  'dark_orc',
  'dark_imp_master',
  'dark_rider',
  'dark_dragon',
  'undead_crossbow',
  'undead_vampire',
  'undead_lich',
  'undead_dragon',
  'summon_skeleton',
]);

const textureLoader = new THREE.TextureLoader();
const textureCache = new Map<string, THREE.Texture>();
const sharedShadowGeo = new THREE.CircleGeometry(1.05, 18);
const sharedRingGeo = new THREE.RingGeometry(0.95, 1.18, 24);
const sharedPlaneGeo = new THREE.PlaneGeometry(1, 1);
const sharedStarGeo = new THREE.OctahedronGeometry(0.14, 0);

export const SHARED_SPRITE_GEOS: ReadonlySet<THREE.BufferGeometry> = new Set([
  sharedShadowGeo,
  sharedRingGeo,
  sharedPlaneGeo,
  sharedStarGeo,
]);

function getSpriteTexture(spriteId: string): THREE.Texture {
  const existing = textureCache.get(spriteId);
  if (existing) return existing;
  const tex = textureLoader.load(`/sprites/hd2d/${spriteId}.png`);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  textureCache.set(spriteId, tex);
  return tex;
}

export function getHeroSpriteUrl(heroDefId: string): string {
  return `/sprites/hd2d/${heroDefId}.png`;
}

export function buildSpriteRig(opts: BuildSpriteOptions): SpriteRig {
  const { heroDefId, classId, faction, playerColorHex, isSummon, summonKind, isGhost } = opts;
  const star: StarLevel = opts.star ?? 1;
  const spriteId = isSummon ? (summonKind === 'imp' ? 'summon_imp' : 'summon_skeleton') : heroDefId;

  const root = new THREE.Group();

  const isBig =
    heroDefId.includes('dragon') ||
    heroDefId === 'light_catapult' ||
    heroDefId === 'light_archangel' ||
    heroDefId === 'light_titan' ||
    heroDefId === 'undead_wraith';
  const isFloating = isSummon
    ? summonKind === 'imp'
    : HERO_MAP[heroDefId]?.movementType === 'flying' ||
      heroDefId.includes('dragon') ||
      heroDefId === 'light_archangel' ||
      heroDefId === 'light_griffin' ||
      heroDefId === 'light_angel' ||
      heroDefId === 'dark_efreet' ||
      heroDefId === 'dark_devil' ||
      heroDefId === 'undead_lich' ||
      heroDefId === 'undead_wraith';

  const starScale = star === 3 ? 1.28 : star === 2 ? 1.12 : 1.0;
  const baseHeight = (isSummon ? 2.15 : isBig ? 4.35 : 3.25) * starScale;

  // Ground shadow disc
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x05080f,
    transparent: true,
    opacity: isGhost ? 0.14 : 0.36,
    depthWrite: false,
  });
  const shadowDisc = new THREE.Mesh(sharedShadowGeo, shadowMat);
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.05;
  shadowDisc.scale.setScalar((isBig ? 1.4 : isSummon ? 0.65 : 0.95) * starScale);
  root.add(shadowDisc);

  // Subtle team/star base ring
  const ringColor = isGhost
    ? new THREE.Color(playerColorHex).getHex()
    : star === 3
      ? 0xfbbf24
      : star === 2
        ? 0xe2e8f0
        : new THREE.Color(playerColorHex).getHex();
  const ringMat = new THREE.MeshBasicMaterial({
    color: ringColor,
    transparent: true,
    opacity: isGhost ? 0.38 : star >= 2 ? 0.78 : 0.55,
    side: THREE.DoubleSide,
  });
  const ringMesh = new THREE.Mesh(sharedRingGeo, ringMat);
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.y = 0.08;
  ringMesh.scale.setScalar((isBig ? 1.32 : isSummon ? 0.62 : 0.92) * starScale);
  root.add(ringMesh);

  // Upright camera-facing billboard
  const billboard = new THREE.Group();
  root.add(billboard);

  const flipGroup = new THREE.Group();
  const nativeFlipSign: 1 | -1 = SPRITE_NATIVE_FACING_LEFT.has(spriteId) ? -1 : 1;
  // Default visual orientation faces RIGHT until UnitMesh updates facing relative to camera
  flipGroup.scale.x = nativeFlipSign;
  billboard.add(flipGroup);

  const tex = getSpriteTexture(spriteId);
  const material = new THREE.MeshStandardMaterial({
    map: tex,
    alphaTest: isGhost ? 0.25 : 0.42,
    transparent: isGhost,
    opacity: isGhost ? 0.5 : 1.0,
    roughness: 0.78,
    metalness: 0.04,
    side: THREE.DoubleSide,
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0,
  });
  // NOTE: do NOT tag texture as ownedTexture because it is cached and shared!

  const spriteMesh = new THREE.Mesh(sharedPlaneGeo, material);
  spriteMesh.scale.set(baseHeight, baseHeight, 1);
  spriteMesh.position.y = baseHeight * 0.48;
  spriteMesh.castShadow = !isGhost;
  flipGroup.add(spriteMesh);

  // Stun stars above head
  const stunStars = new THREE.Group();
  stunStars.position.y = baseHeight + 0.15;
  stunStars.visible = false;
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3;
    const starMesh = new THREE.Mesh(
      sharedStarGeo,
      new THREE.MeshBasicMaterial({ color: 0xfde047 }),
    );
    starMesh.position.set(Math.cos(a) * 0.55, 0, Math.sin(a) * 0.55);
    stunStars.add(starMesh);
  }
  billboard.add(stunStars);

  return {
    root,
    billboard,
    flipGroup,
    spriteMesh,
    material,
    shadowDisc,
    stunStars,
    baseColorHex: 0x000000,
    baseHeight,
    isGhost,
    isSummon,
    isFloating,
    facingLeft: false,
    nativeFlipSign,
    classId,
    faction,
    heroDefId,
  };
}

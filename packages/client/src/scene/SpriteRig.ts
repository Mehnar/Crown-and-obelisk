import * as THREE from 'three';
import { HERO_MAP } from '@crown/data';
import type { BranchKey, ClassId, FactionId, StarLevel } from '@crown/data';

export const LAYER_WORLD = 0;
export const LAYER_UNITS = 1;
export const LAYER_OVERLAY = 2;

export type SpritePose = 'idle' | 'attack' | 'hit';

export interface SpriteRig {
  root: THREE.Group;
  billboard: THREE.Group;
  flipGroup: THREE.Group;
  tiltGroup: THREE.Group;
  spriteMesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  shadowDisc: THREE.Mesh;
  baseMedallion: THREE.Mesh;
  stunStars: THREE.Group;
  poseTextures: Record<SpritePose, THREE.Texture>;
  poseDepthMaterials: Record<SpritePose, THREE.MeshDepthMaterial>;
  currentPose: SpritePose;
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

// All 24 heroes + 2 summons upgraded to the 3/4 dark-fantasy 3-pose battle sprite pipeline (all native facing RIGHT)
const MULTI_STATE_SPRITES: ReadonlySet<string> = new Set([
  // Light Faction (8/8)
  'light_paladin',
  'light_archer',
  'light_cleric',
  'light_catapult',
  'light_griffin',
  'light_angel',
  'light_archangel',
  'light_titan',
  // Fallen Legion (8/8)
  'dark_orc',
  'dark_bomber',
  'dark_imp_master',
  'dark_warlock',
  'dark_rider',
  'dark_dragon',
  'dark_efreet',
  'dark_devil',
  // Undead Horde (8/8)
  'undead_golem',
  'undead_crossbow',
  'undead_necro',
  'undead_lich',
  'undead_vampire',
  'undead_dragon',
  'undead_death_knight',
  'undead_wraith',
  // Summons (2/2)
  'summon_imp',
  'summon_skeleton',
]);

// Audited visually from the legacy raw HD-2D sprite PNGs:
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

const UNIT_SPRITE_VERSION = 'v3';
const textureLoader = new THREE.TextureLoader();
const textureCache = new Map<string, THREE.Texture>();
const depthMaterialCache = new Map<string, THREE.MeshDepthMaterial>();
const medallionTexCache = new Map<string, THREE.CanvasTexture>();
let contactShadowTexCache: THREE.CanvasTexture | null = null;

const sharedShadowGeo = new THREE.CircleGeometry(1.12, 20);
const sharedBaseDiscGeo = new THREE.CircleGeometry(1.18, 28);
const sharedPlaneGeo = new THREE.PlaneGeometry(1, 1);
const sharedStarGeo = new THREE.OctahedronGeometry(0.14, 0);

export const SHARED_SPRITE_GEOS: ReadonlySet<THREE.BufferGeometry> = new Set([
  sharedShadowGeo,
  sharedBaseDiscGeo,
  sharedPlaneGeo,
  sharedStarGeo,
]);

function getSpriteTexture(spriteKey: string): THREE.Texture {
  const existing = textureCache.get(spriteKey);
  if (existing) return existing;
  const tex = textureLoader.load(`/sprites/hd2d/${spriteKey}.png?v=${UNIT_SPRITE_VERSION}`);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  textureCache.set(spriteKey, tex);
  return tex;
}

function getSpriteDepthMaterial(spriteKey: string, tex: THREE.Texture): THREE.MeshDepthMaterial {
  const existing = depthMaterialCache.get(spriteKey);
  if (existing) return existing;
  const mat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: tex,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
  });
  depthMaterialCache.set(spriteKey, mat);
  return mat;
}

function getContactShadowTexture(): THREE.CanvasTexture {
  if (contactShadowTexCache) return contactShadowTexCache;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(S / 2, S / 2, 4, S / 2, S / 2, S / 2);
  grad.addColorStop(0.0, 'rgba(5, 7, 11, 0.74)');
  grad.addColorStop(0.42, 'rgba(5, 7, 11, 0.34)');
  grad.addColorStop(0.78, 'rgba(5, 7, 11, 0.08)');
  grad.addColorStop(1.0, 'rgba(5, 7, 11, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  contactShadowTexCache = tex;
  return tex;
}

function mixHexColor(hexA: string, hexB: string, t: number): string {
  const a = new THREE.Color(hexA);
  const b = new THREE.Color(hexB);
  a.lerp(b, t);
  return `#${a.getHexString()}`;
}

function getMedallionBaseTexture(playerColorHex: string, star: StarLevel, isGhost: boolean): THREE.CanvasTexture {
  const key = `${playerColorHex}|${star}|${isGhost ? 1 : 0}`;
  const existing = medallionTexCache.get(key);
  if (existing) return existing;

  const S = 128;
  const cx = S / 2;
  const cy = S / 2;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;

  const mutedTeam = mixHexColor(playerColorHex, '#1f242c', isGhost ? 0.42 : 0.45);
  const outerRim = isGhost
    ? mixHexColor(playerColorHex, '#334155', 0.4)
    : star === 3
      ? '#c89d4c'
      : star === 2
        ? '#a8b4c4'
        : '#4b5563';

  // Soft outer drop shadow on ground
  const drop = ctx.createRadialGradient(cx, cy, 42, cx, cy, 62);
  drop.addColorStop(0, 'rgba(4, 6, 10, 0.68)');
  drop.addColorStop(1, 'rgba(4, 6, 10, 0)');
  ctx.fillStyle = drop;
  ctx.beginPath();
  ctx.arc(cx, cy, 62, 0, Math.PI * 2);
  ctx.fill();

  // Subtle recessed dark interior disc
  const innerFill = ctx.createRadialGradient(cx, cy, 6, cx, cy, 47);
  innerFill.addColorStop(0, isGhost ? 'rgba(15, 23, 32, 0.14)' : 'rgba(10, 12, 16, 0.34)');
  innerFill.addColorStop(1, isGhost ? 'rgba(15, 23, 32, 0.24)' : 'rgba(18, 22, 28, 0.56)');
  ctx.fillStyle = innerFill;
  ctx.beginPath();
  ctx.arc(cx, cy, 47, 0, Math.PI * 2);
  ctx.fill();

  // Forged dark-iron beveled ring body
  ctx.strokeStyle = '#161a20';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(cx, cy, 49, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#363e49';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(cx, cy, 49, 0, Math.PI * 2);
  ctx.stroke();

  // Muted inlaid team-color tactical band
  ctx.strokeStyle = mutedTeam;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, 48.5, 0, Math.PI * 2);
  ctx.stroke();

  // Star rank outer edge accent
  ctx.strokeStyle = outerRim;
  ctx.lineWidth = star === 3 ? 3 : 2.2;
  ctx.beginPath();
  ctx.arc(cx, cy, 54, 0, Math.PI * 2);
  ctx.stroke();

  // Inner dark metallic bevel edge
  ctx.strokeStyle = 'rgba(8, 10, 14, 0.9)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 43.5, 0, Math.PI * 2);
  ctx.stroke();

  // 6 hex-notch rivets around rim
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const rx = cx + Math.cos(a) * 49;
    const ry = cy + Math.sin(a) * 49;
    ctx.fillStyle = '#0d1015';
    ctx.beginPath();
    ctx.arc(rx, ry, 2.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = star === 3 ? '#dfc07a' : star === 2 ? '#cbd5e1' : '#64748b';
    ctx.beginPath();
    ctx.arc(rx - 0.5, ry - 0.5, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  medallionTexCache.set(key, tex);
  return tex;
}

const SPRITE_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  #include <fog_pars_vertex>
  void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const SPRITE_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uAlphaTest;
  uniform float uOpacity;
  uniform vec3 uTint;
  uniform float uDesat;
  uniform float uContrast;
  uniform float uGroundAo;
  uniform vec3 uRimColor;
  uniform float uRimStrength;
  uniform vec3 uEmissive;
  uniform float uEmissiveIntensity;
  varying vec2 vUv;
  #include <fog_pars_fragment>
  void main() {
    vec4 texel = texture2D(uMap, vUv);
    if (texel.a < uAlphaTest) discard;

    vec3 col = texel.rgb;
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(col, vec3(luma), uDesat);
    col = (col - 0.5) * uContrast + 0.5;
    col = max(col, vec3(0.0)) * uTint;

    // Subtle ground ambient occlusion anchoring boots to soil
    float footAo = mix(1.0 - uGroundAo, 1.0, smoothstep(0.02, 0.22, vUv.y));
    col *= footAo;

    // Soft cool overcast top sky rim
    float topRim = smoothstep(0.58, 0.96, vUv.y) * uRimStrength;
    col += uRimColor * topRim * (0.35 + 0.65 * luma);

    // Hit flash emissive pulse
    col += uEmissive * uEmissiveIntensity;

    gl_FragColor = vec4(col, texel.a * uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

function buildSpriteShaderMaterial(
  tex: THREE.Texture,
  isGhost: boolean,
  isLegacySprite: boolean,
): THREE.ShaderMaterial {
  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uMap: { value: tex },
      uAlphaTest: { value: isGhost ? 0.22 : 0.42 },
      uOpacity: { value: isGhost ? 0.46 : 1.0 },
      uTint: { value: new THREE.Color(isLegacySprite ? 0xcad2dc : 0xf4f6f8) },
      uDesat: { value: isGhost ? 0.62 : isLegacySprite ? 0.25 : 0.04 },
      uContrast: { value: isLegacySprite ? 1.06 : 1.04 },
      uGroundAo: { value: isGhost ? 0.15 : 0.24 },
      uRimColor: { value: new THREE.Color(0xd8e4f0) },
      uRimStrength: { value: isGhost ? 0.35 : 0.16 },
      uEmissive: { value: new THREE.Color(0x000000) },
      uEmissiveIntensity: { value: 0.0 },
    },
  ]);

  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: SPRITE_VERTEX_SHADER,
    fragmentShader: SPRITE_FRAGMENT_SHADER,
    fog: true,
    side: THREE.DoubleSide,
    transparent: isGhost,
    depthWrite: !isGhost,
  });
}

export function setSpritePose(rig: SpriteRig, pose: SpritePose): void {
  if (rig.currentPose === pose) return;
  rig.currentPose = pose;
  rig.material.uniforms.uMap.value = rig.poseTextures[pose];
  rig.spriteMesh.customDepthMaterial = rig.poseDepthMaterials[pose];
}

export function setSpriteEmissive(rig: SpriteRig, hex: number, intensity: number): void {
  (rig.material.uniforms.uEmissive.value as THREE.Color).setHex(hex);
  rig.material.uniforms.uEmissiveIntensity.value = intensity;
}

export function setSpriteOpacity(rig: SpriteRig, opacity: number): void {
  rig.material.uniforms.uOpacity.value = opacity;
}

export function getHeroSpriteUrl(heroDefId: string): string {
  return `/sprites/hd2d/${heroDefId}.png?v=${UNIT_SPRITE_VERSION}`;
}

export function buildSpriteRig(opts: BuildSpriteOptions): SpriteRig {
  const { heroDefId, classId, faction, playerColorHex, isSummon, summonKind, isGhost } = opts;
  const star: StarLevel = opts.star ?? 1;
  const spriteId = isSummon ? (summonKind === 'imp' ? 'summon_imp' : 'summon_skeleton') : heroDefId;
  const isFullMultiPose = MULTI_STATE_SPRITES.has(spriteId);
  const isUpgradedArt = isFullMultiPose;
  const isLegacySprite = !isUpgradedArt;

  const root = new THREE.Group();

  const TOWERING_HERO_SIZE: Partial<Record<string, number>> = {
    light_titan: 5.40,
    dark_devil: 5.15,
    dark_orc: 4.90,
    undead_golem: 4.90,
  };
  const toweringSize = !isSummon ? TOWERING_HERO_SIZE[heroDefId] : undefined;
  const isTowering = toweringSize !== undefined;
  const isBig =
    isTowering ||
    heroDefId.includes('dragon') ||
    heroDefId === 'light_catapult' ||
    heroDefId === 'light_archangel' ||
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

  const starScale = star === 3 ? 1.26 : star === 2 ? 1.11 : 1.0;
  // Slightly larger canvas headroom on 3-pose battle sprites so weapon swings stay proportional
  const poseHeightBoost = isUpgradedArt ? 1.14 : 1.0;
  const unitSize = isSummon ? 2.15 : toweringSize ?? (isBig ? 4.35 : 3.25);
  const baseHeight = unitSize * starScale * poseHeightBoost;

  // Soft radial contact AO shadow directly under boots
  const shadowMat = new THREE.MeshBasicMaterial({
    map: getContactShadowTexture(),
    transparent: true,
    opacity: isGhost ? 0.22 : 0.88,
    depthWrite: false,
  });
  // NOTE: do NOT tag cached contact shadow texture as ownedTexture!
  const shadowDisc = new THREE.Mesh(sharedShadowGeo, shadowMat);
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.055;
  shadowDisc.scale.setScalar((isTowering ? 1.50 : isBig ? 1.45 : isSummon ? 0.68 : 1.02) * starScale);
  root.add(shadowDisc);

  // Forged dark-iron tactical medallion base with muted team band & star accent
  const baseMedallionMat = new THREE.MeshBasicMaterial({
    map: getMedallionBaseTexture(playerColorHex, star, isGhost),
    transparent: true,
    opacity: isGhost ? 0.56 : 0.94,
    depthWrite: false,
  });
  // NOTE: do NOT tag cached medallion texture as ownedTexture!
  const baseMedallion = new THREE.Mesh(sharedBaseDiscGeo, baseMedallionMat);
  baseMedallion.rotation.x = -Math.PI / 2;
  baseMedallion.position.y = 0.07;
  baseMedallion.scale.setScalar((isTowering ? 1.38 : isBig ? 1.32 : isSummon ? 0.62 : 0.94) * starScale);
  root.add(baseMedallion);

  // Upright camera-facing billboard
  const billboard = new THREE.Group();
  root.add(billboard);

  const flipGroup = new THREE.Group();
  const nativeFlipSign: 1 | -1 = isUpgradedArt
    ? 1
    : SPRITE_NATIVE_FACING_LEFT.has(spriteId)
      ? -1
      : 1;
  // Default visual orientation faces RIGHT until UnitMesh updates facing relative to camera
  flipGroup.scale.x = nativeFlipSign;
  billboard.add(flipGroup);

  // Slight backward tilt around y=0 keeps boots glued to ground while facing elevated isometric camera
  const tiltGroup = new THREE.Group();
  tiltGroup.rotation.x = -0.12;
  flipGroup.add(tiltGroup);

  let poseTextures: Record<SpritePose, THREE.Texture>;
  let poseDepthMaterials: Record<SpritePose, THREE.MeshDepthMaterial>;
  if (isFullMultiPose) {
    const idleKey = `${spriteId}_idle`;
    const atkKey = `${spriteId}_attack`;
    const hitKey = `${spriteId}_hit`;
    const idleTex = getSpriteTexture(idleKey);
    const atkTex = getSpriteTexture(atkKey);
    const hitTex = getSpriteTexture(hitKey);
    poseTextures = { idle: idleTex, attack: atkTex, hit: hitTex };
    poseDepthMaterials = {
      idle: getSpriteDepthMaterial(idleKey, idleTex),
      attack: getSpriteDepthMaterial(atkKey, atkTex),
      hit: getSpriteDepthMaterial(hitKey, hitTex),
    };
  } else {
    const tex = getSpriteTexture(spriteId);
    const dm = getSpriteDepthMaterial(spriteId, tex);
    poseTextures = { idle: tex, attack: tex, hit: tex };
    poseDepthMaterials = { idle: dm, attack: dm, hit: dm };
  }

  const material = buildSpriteShaderMaterial(poseTextures.idle, isGhost, isLegacySprite);
  // NOTE: do NOT tag texture as ownedTexture because it is cached and shared!

  const spriteMesh = new THREE.Mesh(sharedPlaneGeo, material);
  spriteMesh.scale.set(baseHeight, baseHeight, 1);
  spriteMesh.position.y = baseHeight * 0.48;
  spriteMesh.castShadow = !isGhost;
  spriteMesh.customDepthMaterial = poseDepthMaterials.idle;
  spriteMesh.layers.set(LAYER_UNITS);
  tiltGroup.add(spriteMesh);

  // Stun stars above head
  const stunStars = new THREE.Group();
  stunStars.position.y = baseHeight * 0.94;
  stunStars.visible = false;
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3;
    const starMesh = new THREE.Mesh(
      sharedStarGeo,
      new THREE.MeshBasicMaterial({ color: 0xe8c468 }),
    );
    starMesh.position.set(Math.cos(a) * 0.55, 0, Math.sin(a) * 0.55);
    starMesh.layers.set(LAYER_UNITS);
    stunStars.add(starMesh);
  }
  billboard.add(stunStars);

  return {
    root,
    billboard,
    flipGroup,
    tiltGroup,
    spriteMesh,
    material,
    shadowDisc,
    baseMedallion,
    stunStars,
    poseTextures,
    poseDepthMaterials,
    currentPose: 'idle',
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

import * as THREE from 'three';

export type DarkFantasyPreset =
  | 'light_castle'
  | 'dark_castle'
  | 'undead_castle'
  | 'tower'
  | 'rock'
  | 'pillar'
  | 'tree';

interface StoneTexPair {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

let cachedStone: StoneTexPair | null = null;
let cachedHexSlab: StoneTexPair | null = null;
let cachedObeliskPlaza: THREE.CanvasTexture | null = null;
let cachedMist: THREE.CanvasTexture | null = null;
let cachedFoliage: THREE.CanvasTexture | null = null;

function hash2d(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Generates and caches a 512x512 seamless weathered stone albedo + bump pair
 * for castles, towers, rocks, ruins, and the central Obelisk monolith.
 */
export function getWeatheredStoneTextures(): StoneTexPair {
  if (cachedStone) return cachedStone;
  const S = 512;

  const albedo = document.createElement('canvas');
  albedo.width = S;
  albedo.height = S;
  const actx = albedo.getContext('2d')!;

  const bump = document.createElement('canvas');
  bump.width = S;
  bump.height = S;
  const bctx = bump.getContext('2d')!;

  actx.fillStyle = '#6c7078';
  actx.fillRect(0, 0, S, S);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, S, S);

  const rows = 8;
  const rowH = S / rows;
  for (let r = 0; r < rows; r++) {
    const cols = 4 + (r % 2);
    const colW = S / cols;
    const offset = r % 2 === 0 ? 0 : colW * 0.45;
    for (let c = -1; c <= cols; c++) {
      const bx = c * colW + offset;
      const by = r * rowH;
      const shade = Math.round(98 + hash2d(c + 13, r * 3.1) * 46);
      const warm = Math.round((hash2d(r * 7, c + 5) - 0.5) * 14);
      actx.fillStyle = `rgb(${shade + warm}, ${shade + Math.round(warm * 0.4)}, ${shade - Math.round(warm * 0.3)})`;
      actx.fillRect(bx + 2, by + 2, colW - 4, rowH - 4);

      const bVal = Math.round(115 + hash2d(c * 2.3, r * 5.7) * 60);
      bctx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
      bctx.fillRect(bx + 3, by + 3, colW - 6, rowH - 6);

      actx.strokeStyle = 'rgba(18, 22, 28, 0.78)';
      actx.lineWidth = 3;
      actx.strokeRect(bx + 1, by + 1, colW - 2, rowH - 2);

      bctx.strokeStyle = 'rgb(24,24,24)';
      bctx.lineWidth = 4;
      bctx.strokeRect(bx + 1, by + 1, colW - 2, rowH - 2);
    }
  }

  for (let i = 0; i < 1800; i++) {
    const px = hash2d(i, 1.7) * S;
    const py = hash2d(i, 9.3) * S;
    const sz = 2 + hash2d(i, 4.1) * 10;
    const isMoss = i % 11 === 0;
    if (isMoss) {
      actx.fillStyle = `rgba(42, 74, 52, ${0.16 + hash2d(i, 2.2) * 0.16})`;
    } else if (i % 2 === 0) {
      actx.fillStyle = `rgba(18, 22, 28, ${0.14 + hash2d(i, 5.1) * 0.16})`;
    } else {
      actx.fillStyle = `rgba(185, 190, 184, ${0.1 + hash2d(i, 8.1) * 0.12})`;
    }
    actx.fillRect(px, py, sz, sz * 0.75);

    const bv = i % 2 === 0 ? 70 : 185;
    bctx.fillStyle = `rgba(${bv},${bv},${bv},0.24)`;
    bctx.fillRect(px, py, sz * 0.8, sz * 0.8);
  }

  actx.strokeStyle = 'rgba(12, 16, 22, 0.5)';
  actx.lineWidth = 1.4;
  bctx.strokeStyle = 'rgba(18, 18, 18, 0.68)';
  bctx.lineWidth = 2;
  for (let k = 0; k < 22; k++) {
    let cx = hash2d(k, 17.3) * S;
    let cy = hash2d(k, 31.1) * S;
    actx.beginPath();
    bctx.beginPath();
    actx.moveTo(cx, cy);
    bctx.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      cx += (hash2d(k * 9 + s, 3.3) - 0.5) * 44;
      cy += (hash2d(k * 9 + s, 6.6) - 0.5) * 44;
      actx.lineTo(cx, cy);
      bctx.lineTo(cx, cy);
    }
    actx.stroke();
    bctx.stroke();
  }

  const map = new THREE.CanvasTexture(albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.anisotropy = 4;
  map.userData = { sharedAsset: true };

  const bumpMap = new THREE.CanvasTexture(bump);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);
  bumpMap.anisotropy = 4;
  bumpMap.userData = { sharedAsset: true };

  cachedStone = { map, bumpMap };
  return cachedStone;
}

/**
 * Generates and caches a crisp 512x512 natural dark-slate slab texture for the
 * extruded 3D beveled hex tiles (broad weathered flagstones with hairline cracks
 * & subtle mossy speckles — NO repeating brick grid so every hex reads as one slab!).
 */
export function getHexSlabTextures(): StoneTexPair {
  if (cachedHexSlab) return cachedHexSlab;
  const S = 512;

  const albedo = document.createElement('canvas');
  albedo.width = S;
  albedo.height = S;
  const actx = albedo.getContext('2d')!;

  const bump = document.createElement('canvas');
  bump.width = S;
  bump.height = S;
  const bctx = bump.getContext('2d')!;

  actx.fillStyle = '#c4ccd1';
  actx.fillRect(0, 0, S, S);
  bctx.fillStyle = '#888888';
  bctx.fillRect(0, 0, S, S);

  // Broad mineral blotches (slate, cool grey, subtle weathered moss hints)
  for (let i = 0; i < 620; i++) {
    const px = hash2d(i, 3.7) * S;
    const py = hash2d(i, 8.9) * S;
    const r = 10 + hash2d(i, 5.2) * 38;
    const t = i % 5;
    if (t === 0) {
      actx.fillStyle = `rgba(218, 224, 228, ${0.14 + hash2d(i, 1.3) * 0.14})`;
    } else if (t === 1) {
      actx.fillStyle = `rgba(82, 94, 102, ${0.14 + hash2d(i, 2.7) * 0.16})`;
    } else if (t === 2) {
      actx.fillStyle = `rgba(84, 114, 78, ${0.1 + hash2d(i, 4.4) * 0.14})`;
    } else {
      actx.fillStyle = `rgba(130, 140, 146, ${0.1 + hash2d(i, 6.1) * 0.15})`;
    }
    actx.beginPath();
    actx.arc(px, py, r, 0, Math.PI * 2);
    actx.fill();

    const bv = t === 0 ? 180 : t === 1 ? 82 : 132;
    bctx.fillStyle = `rgba(${bv},${bv},${bv},0.16)`;
    bctx.beginPath();
    bctx.arc(px, py, r * 0.85, 0, Math.PI * 2);
    bctx.fill();
  }

  // Fine mineral grain
  for (let i = 0; i < 2400; i++) {
    const px = hash2d(i, 11.3) * S;
    const py = hash2d(i, 19.7) * S;
    const sz = 1.5 + hash2d(i, 4.3) * 4.5;
    const dark = i % 2 === 0;
    actx.fillStyle = dark ? 'rgba(32, 40, 46, 0.22)' : 'rgba(235, 240, 244, 0.18)';
    actx.fillRect(px, py, sz, sz);
    bctx.fillStyle = dark ? 'rgba(60, 60, 60, 0.3)' : 'rgba(205, 205, 205, 0.26)';
    bctx.fillRect(px, py, sz, sz);
  }

  // Crisp stone fracture cracks
  actx.strokeStyle = 'rgba(26, 34, 40, 0.56)';
  actx.lineWidth = 2.0;
  bctx.strokeStyle = 'rgba(22, 22, 22, 0.78)';
  bctx.lineWidth = 3.2;
  for (let k = 0; k < 26; k++) {
    let cx = hash2d(k, 23.1) * S;
    let cy = hash2d(k, 41.7) * S;
    actx.beginPath();
    bctx.beginPath();
    actx.moveTo(cx, cy);
    bctx.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      cx += (hash2d(k * 7 + s, 2.2) - 0.5) * 64;
      cy += (hash2d(k * 7 + s, 5.5) - 0.5) * 64;
      actx.lineTo(cx, cy);
      bctx.lineTo(cx, cy);
    }
    actx.stroke();
    bctx.stroke();
  }

  const map = new THREE.CanvasTexture(albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(0.22, 0.22); // world-scale natural slab grain per beveled hex!
  map.anisotropy = 4;
  map.userData = { sharedAsset: true };

  const bumpMap = new THREE.CanvasTexture(bump);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(0.22, 0.22);
  bumpMap.anisotropy = 4;
  bumpMap.userData = { sharedAsset: true };

  cachedHexSlab = { map, bumpMap };
  return cachedHexSlab;
}

/**
 * Generates and caches a 512x512 glowing carved circular runic plaza texture for the Obelisk dais.
 */
export function getObeliskPlazaTexture(): THREE.CanvasTexture {
  if (cachedObeliskPlaza) return cachedObeliskPlaza;
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const cx = S / 2;
  const cy = S / 2;

  ctx.clearRect(0, 0, S, S);

  // Outer stone halo glow
  const glow = ctx.createRadialGradient(cx, cy, 40, cx, cy, 240);
  glow.addColorStop(0, 'rgba(56, 189, 248, 0.55)');
  glow.addColorStop(0.55, 'rgba(14, 165, 233, 0.28)');
  glow.addColorStop(0.85, 'rgba(56, 189, 248, 0.08)');
  glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, 240, 0, Math.PI * 2);
  ctx.fill();

  // Concentric etched arcane rings
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.92)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, 198, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, 152, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 114, 0, Math.PI * 2);
  ctx.stroke();

  // Runic glyphs around the ring
  ctx.strokeStyle = 'rgba(224, 242, 254, 0.95)';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  const glyphCount = 24;
  for (let i = 0; i < glyphCount; i++) {
    const a = (i / glyphCount) * Math.PI * 2;
    ctx.save();
    ctx.translate(cx + Math.cos(a) * 175, cy + Math.sin(a) * 175);
    ctx.rotate(a + Math.PI / 2);
    ctx.beginPath();
    if (i % 3 === 0) {
      ctx.moveTo(0, -10);
      ctx.lineTo(0, 10);
      ctx.moveTo(-6, -4);
      ctx.lineTo(6, -10);
      ctx.moveTo(-6, 4);
      ctx.lineTo(6, 0);
    } else if (i % 3 === 1) {
      ctx.moveTo(-6, 10);
      ctx.lineTo(0, -10);
      ctx.lineTo(6, 10);
      ctx.moveTo(-4, 2);
      ctx.lineTo(4, 2);
    } else {
      ctx.moveTo(-5, -10);
      ctx.lineTo(5, -2);
      ctx.lineTo(-5, 6);
      ctx.lineTo(5, 10);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Radial rune spokes
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
  ctx.lineWidth = 2.5;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 114, cy + Math.sin(a) * 114);
    ctx.lineTo(cx + Math.cos(a) * 152, cy + Math.sin(a) * 152);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.userData = { sharedAsset: true };
  cachedObeliskPlaza = tex;
  return tex;
}

/**
 * Generates and caches a soft radial misty-cloud alpha texture for the chasm fog planes.
 */
export function getMistTexture(): THREE.CanvasTexture {
  if (cachedMist) return cachedMist;
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);

  for (let i = 0; i < 28; i++) {
    const a = hash2d(i, 1.3) * Math.PI * 2;
    const d = hash2d(i, 4.9) * S * 0.28;
    const px = S / 2 + Math.cos(a) * d;
    const py = S / 2 + Math.sin(a) * d;
    const r = 75 + hash2d(i, 7.1) * 125;
    const g = ctx.createRadialGradient(px, py, 8, px, py, r);
    g.addColorStop(0, 'rgba(130, 178, 194, 0.22)');
    g.addColorStop(0.55, 'rgba(84, 128, 144, 0.11)');
    g.addColorStop(1, 'rgba(42, 74, 88, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData = { sharedAsset: true };
  cachedMist = tex;
  return tex;
}

/**
 * Generates and caches a 256x256 deep dark-fantasy pine/forest foliage texture.
 */
export function getDarkFoliageTexture(): THREE.CanvasTexture {
  if (cachedFoliage) return cachedFoliage;
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#243528';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 950; i++) {
    const px = hash2d(i, 2.1) * S;
    const py = hash2d(i, 6.7) * S;
    const w = 3 + hash2d(i, 3.4) * 10;
    ctx.fillStyle =
      i % 4 === 0
        ? 'rgba(18, 28, 20, 0.55)'
        : i % 3 === 0
          ? 'rgba(54, 78, 52, 0.35)'
          : 'rgba(38, 54, 38, 0.45)';
    ctx.fillRect(px, py, w, w * 0.55);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.userData = { sharedAsset: true };
  cachedFoliage = tex;
  return tex;
}

/**
 * Restyles flat-shaded Quaternius `.glb` environment/castle assets into gritty,
 * weathered dark-fantasy stone, obsidian, crypt moss, timber, and dramatic roofs
 * matching the reference concept screenshot.
 */
export function applyDarkFantasyStyle(root: THREE.Object3D, preset: DarkFantasyPreset): void {
  const stone = getWeatheredStoneTextures();
  const foliage = getDarkFoliageTexture();

  const presetCfg: Record<
    DarkFantasyPreset,
    {
      stoneMult: number;
      roofTint: number;
      emissive: number;
      emissiveInt: number;
      roughness: number;
      bumpScale: number;
    }
  > = {
    light_castle: { stoneMult: 0xb6c4d4, roofTint: 0x2563eb, emissive: 0x16386b, emissiveInt: 0.28, roughness: 0.72, bumpScale: 0.18 },
    dark_castle: { stoneMult: 0x5c4c4f, roofTint: 0x991b1b, emissive: 0x4f1208, emissiveInt: 0.34, roughness: 0.76, bumpScale: 0.24 },
    undead_castle: { stoneMult: 0x708b80, roofTint: 0x0f766e, emissive: 0x065f46, emissiveInt: 0.32, roughness: 0.78, bumpScale: 0.22 },
    tower: { stoneMult: 0x9aa6b2, roofTint: 0x3b4a5e, emissive: 0x162230, emissiveInt: 0.16, roughness: 0.78, bumpScale: 0.2 },
    rock: { stoneMult: 0x586268, roofTint: 0x424a4f, emissive: 0x091014, emissiveInt: 0.08, roughness: 0.92, bumpScale: 0.26 },
    pillar: { stoneMult: 0x6b747a, roofTint: 0x4b555c, emissive: 0x0c2130, emissiveInt: 0.14, roughness: 0.84, bumpScale: 0.24 },
    tree: { stoneMult: 0x2f5434, roofTint: 0x213d26, emissive: 0x050d08, emissiveInt: 0.08, roughness: 0.92, bumpScale: 0.16 },
  };

  const cfg = presetCfg[preset];

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];

    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      if (!std.isMeshStandardMaterial) continue;

      const matName = (std.name || '').toLowerCase();
      const hsl = { h: 0, s: 0, l: 0 };
      std.color.getHSL(hsl);

      const isFoliage =
        preset === 'tree' ||
        matName.includes('leaf') ||
        matName.includes('leaves') ||
        matName.includes('green') ||
        matName.includes('grass') ||
        (hsl.h > 0.19 && hsl.h < 0.45 && hsl.s > 0.22);

      const isWater =
        matName.includes('water') ||
        (hsl.h > 0.46 && hsl.h < 0.64 && hsl.s > 0.25 && preset === 'light_castle');

      const isWood = matName.includes('wood') || matName.includes('bark') || (hsl.h > 0.04 && hsl.h < 0.13 && hsl.l < 0.42);
      const isRoof = matName.includes('roof') || (hsl.s > 0.35 && hsl.l > 0.2 && !isFoliage && !isWater);

      if (isWater) {
        std.color.setHex(0x163856);
        std.roughness = 0.22;
        std.metalness = 0.4;
        std.emissive.setHex(0x0c4a6e);
        std.emissiveIntensity = 0.5;
      } else if (isFoliage) {
        std.map = foliage;
        std.color.setHex(preset === 'undead_castle' ? 0x2e4a3d : preset === 'dark_castle' ? 0x322624 : 0x2d4832);
        std.roughness = 0.92;
        std.metalness = 0.02;
        std.emissive.setHex(0x060b07);
        std.emissiveIntensity = 0.08;
      } else if (isWood) {
        std.color.multiply(new THREE.Color(0x524034));
        std.roughness = 0.9;
        std.metalness = 0.04;
      } else if (isRoof) {
        std.map = stone.map;
        std.bumpMap = stone.bumpMap;
        std.bumpScale = cfg.bumpScale * 0.7;
        std.color.setHex(cfg.roofTint);
        std.roughness = 0.65;
        std.metalness = 0.24;
        std.emissive.setHex(cfg.emissive);
        std.emissiveIntensity = cfg.emissiveInt * 1.35;
      } else {
        std.map = stone.map;
        std.bumpMap = stone.bumpMap;
        std.bumpScale = cfg.bumpScale;
        std.color.setHex(cfg.stoneMult);
        std.roughness = cfg.roughness;
        std.metalness = 0.1;
        std.emissive.setHex(cfg.emissive);
        std.emissiveIntensity = cfg.emissiveInt;
      }

      std.flatShading = false;
      std.needsUpdate = true;
    }
  });
}

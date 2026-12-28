import * as THREE from 'three';

export type DarkFantasyPreset =
  | 'light_castle'
  | 'dark_castle'
  | 'undead_castle'
  | 'tower'
  | 'rock'
  | 'pillar'
  | 'tree';

export interface StoneTexPair {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.CanvasTexture;
}

let cachedStone: StoneTexPair | null = null;
let cachedHexSlab: StoneTexPair | null = null;
let cachedObeliskPlaza: THREE.CanvasTexture | null = null;
let cachedMist: THREE.CanvasTexture | null = null;
let cachedFlame: THREE.CanvasTexture | null = null;
let cachedFoliage: THREE.CanvasTexture | null = null;
let cachedLavaCrack: THREE.CanvasTexture | null = null;

function hash2d(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Generates a tileable tangent-space normalMap DataTexture from a height Canvas
 * using a Sobel filter (wrap-around edges so seams stay invisible).
 */
function buildNormalMapFromHeight(heightCanvas: HTMLCanvasElement, strength = 2.6): THREE.DataTexture {
  const W = heightCanvas.width;
  const H = heightCanvas.height;
  const ctx = heightCanvas.getContext('2d')!;
  const src = ctx.getImageData(0, 0, W, H).data;
  const out = new Uint8Array(W * H * 4);

  const sample = (x: number, y: number) => {
    const wx = ((x % W) + W) % W;
    const wy = ((y % H) + H) % H;
    return src[(wy * W + wx) * 4] / 255;
  };

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const len = Math.hypot(dx, dy, dz) || 1;
      const nx = -dx / len;
      const ny = -dy / len;
      const nz = dz / len;

      const idx = (y * W + x) * 4;
      out[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(out, W, H, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  tex.userData = { sharedAsset: true };
  return tex;
}

/**
 * Generates and caches a 512x512 seamless PBR weathered ashlar stone set
 * (albedo + bump + Sobel normal + roughness) for walls, ruins, plinths & rocks.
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

  const rough = document.createElement('canvas');
  rough.width = S;
  rough.height = S;
  const rctx = rough.getContext('2d')!;

  actx.fillStyle = '#7c848c';
  actx.fillRect(0, 0, S, S);
  bctx.fillStyle = '#606060';
  bctx.fillRect(0, 0, S, S);
  rctx.fillStyle = '#d4d4d4';
  rctx.fillRect(0, 0, S, S);

  const rows = 8;
  const rowH = S / rows;
  for (let r = 0; r < rows; r++) {
    const cols = 4 + (r % 2);
    const colW = S / cols;
    const offset = r % 2 === 0 ? 0 : colW * 0.45;
    for (let c = -1; c <= cols; c++) {
      const bx = c * colW + offset;
      const by = r * rowH;
      const shade = Math.round(112 + hash2d(c + 13, r * 3.1) * 44);
      const warm = Math.round((hash2d(r * 7, c + 5) - 0.5) * 12);
      actx.fillStyle = `rgb(${shade + warm}, ${shade + Math.round(warm * 0.35)}, ${shade - Math.round(warm * 0.25)})`;
      actx.fillRect(bx + 2, by + 2, colW - 4, rowH - 4);

      // Subtle bevel edge highlight on upper-left of each stone block
      actx.strokeStyle = 'rgba(210, 218, 224, 0.22)';
      actx.lineWidth = 2;
      actx.beginPath();
      actx.moveTo(bx + 3, by + rowH - 4);
      actx.lineTo(bx + 3, by + 3);
      actx.lineTo(bx + colW - 4, by + 3);
      actx.stroke();

      const bVal = Math.round(140 + hash2d(c * 2.3, r * 5.7) * 55);
      bctx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
      bctx.fillRect(bx + 3, by + 3, colW - 6, rowH - 6);

      const rVal = Math.round(170 + hash2d(c * 4.1, r * 3.3) * 60);
      rctx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
      rctx.fillRect(bx + 3, by + 3, colW - 6, rowH - 6);

      actx.strokeStyle = 'rgba(24, 30, 36, 0.62)';
      actx.lineWidth = 2.6;
      actx.strokeRect(bx + 1, by + 1, colW - 2, rowH - 2);

      bctx.strokeStyle = 'rgb(28,28,28)';
      bctx.lineWidth = 4;
      bctx.strokeRect(bx + 1, by + 1, colW - 2, rowH - 2);
    }
  }

  for (let i = 0; i < 1600; i++) {
    const px = hash2d(i, 1.7) * S;
    const py = hash2d(i, 9.3) * S;
    const sz = 2 + hash2d(i, 4.1) * 9;
    const isMoss = i % 13 === 0;
    if (isMoss) {
      actx.fillStyle = `rgba(48, 86, 58, ${0.14 + hash2d(i, 2.2) * 0.14})`;
    } else if (i % 2 === 0) {
      actx.fillStyle = `rgba(20, 26, 34, ${0.12 + hash2d(i, 5.1) * 0.14})`;
    } else {
      actx.fillStyle = `rgba(205, 212, 216, ${0.09 + hash2d(i, 8.1) * 0.11})`;
    }
    actx.fillRect(px, py, sz, sz * 0.72);

    const bv = i % 2 === 0 ? 90 : 185;
    bctx.fillStyle = `rgba(${bv},${bv},${bv},0.2)`;
    bctx.fillRect(px, py, sz * 0.75, sz * 0.75);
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

  const normalMap = buildNormalMapFromHeight(bump, 2.4);
  normalMap.repeat.set(2, 2);

  const roughnessMap = new THREE.CanvasTexture(rough);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2, 2);
  roughnessMap.anisotropy = 4;
  roughnessMap.userData = { sharedAsset: true };

  cachedStone = { map, bumpMap, normalMap, roughnessMap };
  return cachedStone;
}

/**
 * Generates and caches a crisp 512x512 seamless natural stone-flagstone PBR set
 * for the monolithic beveled hex arena slabs (subtle mineral mottling, fine fractures,
 * natural roughness variation — NO loud bathroom-tile borders!).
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

  const rough = document.createElement('canvas');
  rough.width = S;
  rough.height = S;
  const rctx = rough.getContext('2d')!;

  actx.fillStyle = '#bcc4cc';
  actx.fillRect(0, 0, S, S);
  bctx.fillStyle = '#8a8a8a';
  bctx.fillRect(0, 0, S, S);
  rctx.fillStyle = '#cfcfcf';
  rctx.fillRect(0, 0, S, S);

  // Broad organic mineral clouds (seamless wrap by stamping shifted copies near edges)
  const stampWrap = (ctx: CanvasRenderingContext2D, px: number, py: number, r: number, fill: string) => {
    ctx.fillStyle = fill;
    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) {
        const cx = px + ox;
        const cy = py + oy;
        if (cx + r < 0 || cx - r > S || cy + r < 0 || cy - r > S) continue;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  };

  for (let i = 0; i < 420; i++) {
    const px = hash2d(i, 3.7) * S;
    const py = hash2d(i, 8.9) * S;
    const r = 14 + hash2d(i, 5.2) * 44;
    const t = i % 5;
    const aFill =
      t === 0
        ? `rgba(218, 226, 232, ${0.11 + hash2d(i, 1.3) * 0.1})`
        : t === 1
          ? `rgba(92, 102, 112, ${0.11 + hash2d(i, 2.7) * 0.1})`
          : t === 2
            ? `rgba(110, 128, 114, ${0.07 + hash2d(i, 4.4) * 0.08})`
            : `rgba(148, 158, 168, ${0.08 + hash2d(i, 6.1) * 0.1})`;
    stampWrap(actx, px, py, r, aFill);

    const bv = t === 0 ? 175 : t === 1 ? 94 : 136;
    stampWrap(bctx, px, py, r * 0.88, `rgba(${bv},${bv},${bv},0.16)`);

    // Subtle sheen differences: worn centers smoother, pits rougher
    const rv = t === 0 ? 156 : t === 1 ? 230 : 196;
    stampWrap(rctx, px, py, r * 0.82, `rgba(${rv},${rv},${rv},0.22)`);
  }

  // Fine mineral grain
  for (let i = 0; i < 2800; i++) {
    const px = hash2d(i, 11.3) * S;
    const py = hash2d(i, 19.7) * S;
    const sz = 1.4 + hash2d(i, 4.3) * 3.8;
    const dark = i % 2 === 0;
    actx.fillStyle = dark ? 'rgba(42, 50, 58, 0.15)' : 'rgba(235, 240, 245, 0.13)';
    actx.fillRect(px, py, sz, sz);
    bctx.fillStyle = dark ? 'rgba(72, 72, 72, 0.24)' : 'rgba(198, 198, 198, 0.22)';
    bctx.fillRect(px, py, sz, sz);
  }

  // Delicate hairline fractures for authentic carved flagstone surface
  actx.strokeStyle = 'rgba(34, 42, 50, 0.34)';
  actx.lineWidth = 1.5;
  bctx.strokeStyle = 'rgba(32, 32, 32, 0.62)';
  bctx.lineWidth = 2.6;
  for (let k = 0; k < 20; k++) {
    let cx = hash2d(k, 23.1) * S;
    let cy = hash2d(k, 41.7) * S;
    actx.beginPath();
    bctx.beginPath();
    actx.moveTo(cx, cy);
    bctx.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      cx += (hash2d(k * 7 + s, 2.2) - 0.5) * 58;
      cy += (hash2d(k * 7 + s, 5.5) - 0.5) * 58;
      actx.lineTo(cx, cy);
      bctx.lineTo(cx, cy);
    }
    actx.stroke();
    bctx.stroke();
  }

  const map = new THREE.CanvasTexture(albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(0.18, 0.18);
  map.anisotropy = 4;
  map.userData = { sharedAsset: true };

  const bumpMap = new THREE.CanvasTexture(bump);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(0.18, 0.18);
  bumpMap.anisotropy = 4;
  bumpMap.userData = { sharedAsset: true };

  const normalMap = buildNormalMapFromHeight(bump, 2.0);
  normalMap.repeat.set(0.18, 0.18);

  const roughnessMap = new THREE.CanvasTexture(rough);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(0.18, 0.18);
  roughnessMap.anisotropy = 4;
  roughnessMap.userData = { sharedAsset: true };

  cachedHexSlab = { map, bumpMap, normalMap, roughnessMap };
  return cachedHexSlab;
}

/**
 * Generates and caches a crisp 512x512 glowing carved circular runic compass plaza
 * flush on the central Obelisk island.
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

  // Soft arcane inner pool glow fading cleanly to zero before outer edge
  const glow = ctx.createRadialGradient(cx, cy, 24, cx, cy, 232);
  glow.addColorStop(0, 'rgba(125, 211, 252, 0.5)');
  glow.addColorStop(0.45, 'rgba(56, 189, 248, 0.22)');
  glow.addColorStop(0.78, 'rgba(14, 165, 233, 0.08)');
  glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, 232, 0, Math.PI * 2);
  ctx.fill();

  // Concentric etched arcane rings
  ctx.strokeStyle = 'rgba(186, 230, 253, 0.9)';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.arc(cx, cy, 206, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(125, 211, 252, 0.72)';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.arc(cx, cy, 192, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(cx, cy, 148, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(125, 211, 252, 0.58)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(cx, cy, 110, 0, Math.PI * 2);
  ctx.stroke();

  // Crisp Nordic/arcane rune glyphs evenly spaced around the ring
  ctx.strokeStyle = 'rgba(224, 242, 254, 0.95)';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const glyphCount = 24;
  for (let i = 0; i < glyphCount; i++) {
    const a = (i / glyphCount) * Math.PI * 2;
    ctx.save();
    ctx.translate(cx + Math.cos(a) * 170, cy + Math.sin(a) * 170);
    ctx.rotate(a + Math.PI / 2);
    ctx.beginPath();
    if (i % 4 === 0) {
      ctx.moveTo(0, -10);
      ctx.lineTo(0, 10);
      ctx.moveTo(-6, -3);
      ctx.lineTo(0, -10);
      ctx.lineTo(6, -3);
    } else if (i % 4 === 1) {
      ctx.moveTo(-5, -10);
      ctx.lineTo(-5, 10);
      ctx.moveTo(-5, -7);
      ctx.lineTo(6, -1);
      ctx.lineTo(-5, 5);
    } else if (i % 4 === 2) {
      ctx.moveTo(-6, 9);
      ctx.lineTo(0, -9);
      ctx.lineTo(6, 9);
      ctx.moveTo(-3.5, 2);
      ctx.lineTo(3.5, 2);
    } else {
      ctx.moveTo(-5, -9);
      ctx.lineTo(5, 0);
      ctx.lineTo(-5, 9);
      ctx.moveTo(5, -9);
      ctx.lineTo(-5, 0);
      ctx.lineTo(5, 9);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 8-point radial arcane star spokes
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
  ctx.lineWidth = 2.0;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 110, cy + Math.sin(a) * 110);
    ctx.lineTo(cx + Math.cos(a) * 148, cy + Math.sin(a) * 148);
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
 * Generates a soft circularly-vignetted wispy cloud/mist alpha texture
 * (guaranteed alpha = 0 on all 4 edges so mist layers have zero hard seams!).
 */
export function getMistTexture(): THREE.CanvasTexture {
  if (cachedMist) return cachedMist;
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);

  for (let i = 0; i < 42; i++) {
    const a = hash2d(i, 1.3) * Math.PI * 2;
    const d = hash2d(i, 4.9) * S * 0.24;
    const px = S / 2 + Math.cos(a) * d;
    const py = S / 2 + Math.sin(a) * d;
    const r = 68 + hash2d(i, 7.1) * 105;
    const g = ctx.createRadialGradient(px, py, 6, px, py, r);
    g.addColorStop(0, 'rgba(148, 198, 218, 0.16)');
    g.addColorStop(0.5, 'rgba(92, 146, 168, 0.08)');
    g.addColorStop(1, 'rgba(32, 62, 78, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Soft circular vignette mask so borders ALWAYS reach alpha = 0
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(S / 2, S / 2, S * 0.14, S / 2, S / 2, S * 0.49);
  mask.addColorStop(0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.65, 'rgba(255,255,255,0.65)');
  mask.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, S, S);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData = { sharedAsset: true };
  cachedMist = tex;
  return tex;
}

/**
 * Soft radial glowing teardrop flame / spark sprite texture.
 */
export function getFlameTexture(): THREE.CanvasTexture {
  if (cachedFlame) return cachedFlame;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(S / 2, S * 0.62, 4, S / 2, S * 0.56, S * 0.46);
  g.addColorStop(0, 'rgba(255, 255, 235, 1)');
  g.addColorStop(0.32, 'rgba(255, 198, 86, 0.92)');
  g.addColorStop(0.68, 'rgba(249, 115, 22, 0.42)');
  g.addColorStop(1, 'rgba(239, 68, 68, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData = { sharedAsset: true };
  cachedFlame = tex;
  return tex;
}

/**
 * Glowing volcanic fissure decal texture for the Fallen Legion (Dark) sector edge.
 */
export function getLavaCrackTexture(): THREE.CanvasTexture {
  if (cachedLavaCrack) return cachedLavaCrack;
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);

  const branches = 5;
  for (let b = 0; b < branches; b++) {
    const baseA = (b / branches) * Math.PI * 2 + hash2d(b, 2.2) * 0.5;
    let x = S / 2;
    let y = S / 2;
    ctx.strokeStyle = 'rgba(251, 113, 36, 0.45)';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    const pts: Array<[number, number]> = [[x, y]];
    for (let s = 1; s <= 5; s++) {
      const a = baseA + (hash2d(b * 7 + s, 5.1) - 0.5) * 0.65;
      const step = 16 + hash2d(b, s * 3.3) * 10;
      x += Math.cos(a) * step;
      y += Math.sin(a) * step;
      ctx.lineTo(x, y);
      pts.push([x, y]);
    }
    ctx.stroke();

    ctx.strokeStyle = 'rgba(254, 215, 102, 0.92)';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData = { sharedAsset: true };
  cachedLavaCrack = tex;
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
  ctx.fillStyle = '#2d4b37';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 950; i++) {
    const px = hash2d(i, 2.1) * S;
    const py = hash2d(i, 6.7) * S;
    const w = 3 + hash2d(i, 3.4) * 10;
    ctx.fillStyle =
      i % 4 === 0
        ? 'rgba(26, 46, 34, 0.45)'
        : i % 3 === 0
          ? 'rgba(72, 114, 78, 0.35)'
          : 'rgba(48, 76, 56, 0.4)';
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
 * Fallback dark-fantasy material restyler (keeps mid-tones crisp and readable
 * under twilight lighting so no asset ever collapses into pitch-black silhouettes).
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
    light_castle: { stoneMult: 0xd8d2c6, roofTint: 0x2563eb, emissive: 0x1e3a8a, emissiveInt: 0.14, roughness: 0.68, bumpScale: 0.14 },
    dark_castle: { stoneMult: 0x6e6266, roofTint: 0x991b1b, emissive: 0x5c140a, emissiveInt: 0.18, roughness: 0.72, bumpScale: 0.18 },
    undead_castle: { stoneMult: 0x869e94, roofTint: 0x0f766e, emissive: 0x065f46, emissiveInt: 0.16, roughness: 0.74, bumpScale: 0.18 },
    tower: { stoneMult: 0xaab4be, roofTint: 0x4b5c70, emissive: 0x162230, emissiveInt: 0.08, roughness: 0.76, bumpScale: 0.16 },
    rock: { stoneMult: 0x76828c, roofTint: 0x5c6872, emissive: 0x0e1820, emissiveInt: 0.06, roughness: 0.88, bumpScale: 0.22 },
    pillar: { stoneMult: 0x8e98a2, roofTint: 0x64707a, emissive: 0x0e2a3c, emissiveInt: 0.1, roughness: 0.82, bumpScale: 0.2 },
    tree: { stoneMult: 0x4a7852, roofTint: 0x355c3c, emissive: 0x0a1a0f, emissiveInt: 0.08, roughness: 0.88, bumpScale: 0.14 },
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
        std.color.setHex(0x1f5f8a);
        std.roughness = 0.2;
        std.metalness = 0.32;
        std.emissive.setHex(0x0ea5e9);
        std.emissiveIntensity = 0.35;
      } else if (isFoliage) {
        std.map = foliage;
        std.color.setHex(preset === 'undead_castle' ? 0x456b58 : preset === 'dark_castle' ? 0x523c36 : 0x3f6e49);
        std.roughness = 0.88;
        std.metalness = 0.02;
        std.emissive.setHex(0x08140b);
        std.emissiveIntensity = 0.08;
      } else if (isWood) {
        std.color.setHex(0x6e513b);
        std.roughness = 0.86;
        std.metalness = 0.04;
      } else if (isRoof) {
        std.map = stone.map;
        std.normalMap = stone.normalMap;
        std.color.setHex(cfg.roofTint);
        std.roughness = 0.62;
        std.metalness = 0.22;
        std.emissive.setHex(cfg.emissive);
        std.emissiveIntensity = cfg.emissiveInt;
      } else {
        std.map = stone.map;
        std.normalMap = stone.normalMap;
        std.color.setHex(cfg.stoneMult);
        std.roughness = cfg.roughness;
        std.metalness = 0.08;
        std.emissive.setHex(cfg.emissive);
        std.emissiveIntensity = cfg.emissiveInt * 0.7;
      }

      std.flatShading = false;
      std.needsUpdate = true;
    }
  });
}

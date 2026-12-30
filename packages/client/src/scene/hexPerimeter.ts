import * as THREE from 'three';

const SQRT3 = Math.sqrt(3);

export function getSingleHexPerimeter(hexR: number): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let k = 0; k < 6; k++) {
    const ang = Math.PI / 6 + (Math.PI / 3) * k;
    pts.push([Math.cos(ang) * hexR, Math.sin(ang) * hexR]);
  }
  return pts;
}

/**
 * Computes the exact outer boundary polygon of an arbitrary connected cluster
 * of pointy-top axial hexes (q, r) in XZ world coordinates.
 */
export function getHexClusterPerimeter(
  axialCoords: ReadonlyArray<readonly [number, number]>,
  hexR: number,
): Array<[number, number]> {
  const roundKey = (x: number, z: number) => `${Math.round(x * 1000)},${Math.round(z * 1000)}`;
  const edgeKey = (ax: number, az: number, bx: number, bz: number) => {
    const ka = roundKey(ax, az);
    const kb = roundKey(bx, bz);
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
  };

  const edgeCounts = new Map<string, number>();
  const allEdges: Array<[[number, number], [number, number], string]> = [];
  for (const [q, r] of axialCoords) {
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
  const maxSteps = adj.size + 4;
  for (let i = 0; i < maxSteps; i++) {
    const entry = adj.get(curKey);
    if (!entry) break;
    loop.push(entry.pt);
    curKey = entry.nextKey;
    if (curKey === startKey) break;
  }
  return loop;
}

export function getSevenHexPerimeter(hexR: number): Array<[number, number]> {
  const coords: Array<[number, number]> = [];
  for (let q = -1; q <= 1; q++) {
    for (let r = -1; r <= 1; r++) {
      if (Math.abs(q + r) <= 1) coords.push([q, r]);
    }
  }
  return getHexClusterPerimeter(coords, hexR);
}

/**
 * Exact 19-hex (30-edge) outer perimeter matching the Obelisk plaza tiles
 * (map.ts: dist <= 8.2 at ARENA_HEX_RADIUS = 2.2 -> axial hex distance <= 2).
 */
export function getNineteenHexPerimeter(hexR: number): Array<[number, number]> {
  const coords: Array<[number, number]> = [];
  for (let q = -2; q <= 2; q++) {
    for (let r = -2; r <= 2; r++) {
      if (Math.abs(q + r) <= 2) coords.push([q, r]);
    }
  }
  return getHexClusterPerimeter(coords, hexR);
}

export function createPerimeterOutlineGeometry(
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

export function createPerimeterFillGeometry(
  ptsXZ: Array<[number, number]>,
  scale = 1.0,
): THREE.ShapeGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < ptsXZ.length; i++) {
    const [x, z] = ptsXZ[i];
    if (i === 0) shape.moveTo(x * scale, -z * scale);
    else shape.lineTo(x * scale, -z * scale);
  }
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

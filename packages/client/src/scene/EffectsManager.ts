import * as THREE from 'three';
import type { FactionId } from '@crown/data';
import type { BattleFrame, VfxEvent } from '../clientTypes.js';
import { disposeObject3D } from './dispose.js';
import { LAYER_OVERLAY } from './SpriteRig.js';

function setLayerRecursive(obj: THREE.Object3D, layer: number): void {
  obj.traverse((child) => {
    child.layers.set(layer);
  });
}

interface TransientFx {
  obj: THREE.Object3D;
  life: number;
  maxLife: number;
  update: (t: number, obj: THREE.Object3D) => void;
}

interface Particle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  gravity: number;
}

type DecalKind = 'blood' | 'ichor' | 'scorch';

const sharedParticleGeo = new THREE.OctahedronGeometry(0.16, 0);
const sharedArrowGeo = new THREE.ConeGeometry(0.11, 0.72, 4);
sharedArrowGeo.rotateX(Math.PI / 2);
const sharedSphereGeo = new THREE.SphereGeometry(0.32, 8, 6);
const sharedUnitRingGeo = new THREE.RingGeometry(0.68, 1.0, 28);
sharedUnitRingGeo.rotateX(-Math.PI / 2);
const sharedDecalGeo = new THREE.PlaneGeometry(1, 1);
sharedDecalGeo.rotateX(-Math.PI / 2);

const SHARED_GEOS: ReadonlySet<THREE.BufferGeometry> = new Set([
  sharedParticleGeo,
  sharedArrowGeo,
  sharedSphereGeo,
  sharedUnitRingGeo,
  sharedDecalGeo,
]);
const cachedBasicMaterials = new Map<string, THREE.MeshBasicMaterial>();
const decalTexCache = new Map<DecalKind, THREE.CanvasTexture>();
const SHARED_MATS = new Set<THREE.Material>();

function getSharedBasicMat(colorHex: string | number): THREE.MeshBasicMaterial {
  const key = typeof colorHex === 'number' ? `#${colorHex.toString(16).padStart(6, '0')}` : colorHex;
  let mat = cachedBasicMaterials.get(key);
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({ color: key, transparent: true, opacity: 0.95 });
    cachedBasicMaterials.set(key, mat);
    SHARED_MATS.add(mat);
  }
  return mat;
}

function getDecalTexture(kind: DecalKind): THREE.CanvasTexture {
  const existing = decalTexCache.get(kind);
  if (existing) return existing;

  const S = 128;
  const cx = S / 2;
  const cy = S / 2;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;

  if (kind === 'scorch') {
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, 56);
    g.addColorStop(0.0, 'rgba(14, 14, 16, 0.92)');
    g.addColorStop(0.48, 'rgba(22, 18, 16, 0.62)');
    g.addColorStop(0.82, 'rgba(24, 20, 18, 0.18)');
    g.addColorStop(1.0, 'rgba(16, 16, 18, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, 56, 0, Math.PI * 2);
    ctx.fill();

    // Subtle soot streaks
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + (i % 3) * 0.2;
      const dist = 16 + (i % 5) * 6;
      ctx.fillStyle = 'rgba(12, 12, 14, 0.42)';
      ctx.beginPath();
      ctx.ellipse(
        cx + Math.cos(a) * dist,
        cy + Math.sin(a) * dist,
        12 + (i % 4) * 3,
        4 + (i % 3) * 1.5,
        a,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  } else {
    const mainColor = kind === 'blood' ? '74, 9, 18' : '17, 61, 34';
    const edgeColor = kind === 'blood' ? '44, 6, 12' : '10, 36, 20';

    // Irregular central pool
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, 34);
    g.addColorStop(0.0, `rgba(${edgeColor}, 0.88)`);
    g.addColorStop(0.65, `rgba(${mainColor}, 0.72)`);
    g.addColorStop(1.0, `rgba(${mainColor}, 0.0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, 34, 0, Math.PI * 2);
    ctx.fill();

    // Organic splatter droplets
    for (let i = 0; i < 16; i++) {
      const a = (i * 2.39996) % (Math.PI * 2);
      const r = 10 + ((i * 19) % 34);
      const dx = cx + Math.cos(a) * r;
      const dy = cy + Math.sin(a) * r;
      const rx = 3.5 + (i % 6) * 1.8;
      const ry = 2.5 + (i % 4) * 1.4;
      ctx.fillStyle = `rgba(${i % 3 === 0 ? edgeColor : mainColor}, ${(0.55 + (i % 4) * 0.1).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(dx, dy, rx, ry, a, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  decalTexCache.set(kind, tex);
  return tex;
}

const MAX_GROUND_DECALS = 72;

export class EffectsManager {
  public readonly group = new THREE.Group();
  private decalsGroup = new THREE.Group();
  private projMeshes = new Map<string, THREE.Mesh>();
  private zoneMeshes = new Map<string, THREE.Mesh>();
  private transients: TransientFx[] = [];
  private particles: Particle[] = [];
  private decals: THREE.Mesh[] = [];
  private reticle: THREE.Mesh;
  public onScreenShake?: (intensity: number) => void;

  constructor() {
    this.group.add(this.decalsGroup);
    const rGeo = new THREE.RingGeometry(0.88, 1.0, 36);
    rGeo.rotateX(-Math.PI / 2);
    this.reticle = new THREE.Mesh(
      rGeo,
      new THREE.MeshBasicMaterial({ color: 0xdcb04c, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    );
    this.reticle.position.y = 0.28;
    this.reticle.visible = false;
    this.group.add(this.reticle);
  }

  public setReticle(visible: boolean, x = 0, z = 0, radius = 6.5, color = 0xdcb04c): void {
    this.reticle.visible = visible;
    if (visible) {
      this.reticle.position.set(x, 0.28, z);
      this.reticle.scale.set(radius, 1, radius);
      (this.reticle.material as THREE.MeshBasicMaterial).color.setHex(color);
    }
  }

  public spawnBurst(
    x: number,
    y: number,
    z: number,
    colorHex: string | number,
    count: number,
    speed = 5,
    gravity = 9.5,
    life = 0.55,
  ): void {
    if (this.particles.length > 200) return;
    const mat = getSharedBasicMat(colorHex);
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(sharedParticleGeo, mat);
      m.position.set(x, y, z);
      const a = Math.random() * Math.PI * 2;
      const spd = speed * (0.4 + Math.random() * 0.7);
      setLayerRecursive(m, LAYER_OVERLAY);
      this.group.add(m);
      this.particles.push({
        mesh: m,
        vx: Math.cos(a) * spd,
        vy: speed * (0.45 + Math.random() * 0.8),
        vz: Math.sin(a) * spd,
        age: 0,
        life: life * (0.7 + Math.random() * 0.5),
        gravity,
      });
    }
  }

  public spawnHitFeedback(x: number, z: number, faction: FactionId): void {
    if (faction === 'undead') {
      this.spawnBurst(x, 1.15, z, '#22c55e', 3, 3.6, 11, 0.36);
      this.spawnBurst(x, 1.25, z, '#a8a29e', 2, 4.2, 9, 0.32);
    } else if (faction === 'dark') {
      this.spawnBurst(x, 1.15, z, '#991b1b', 3, 3.8, 12, 0.38);
      this.spawnBurst(x, 1.3, z, '#f59e0b', 2, 5.2, 8, 0.28);
    } else {
      this.spawnBurst(x, 1.15, z, '#b91c1c', 3, 3.8, 12, 0.38);
      this.spawnBurst(x, 1.3, z, '#e2e8f0', 2, 5.0, 8, 0.26);
    }
  }

  public spawnDeathFeedback(x: number, z: number, faction: FactionId, isBig: boolean): void {
    const mult = isBig ? 1.6 : 1.0;
    if (faction === 'undead') {
      this.spawnBurst(x, 1.1, z, '#16a34a', Math.round(7 * mult), 5.6, 11, 0.65);
      this.spawnBurst(x, 1.2, z, '#44403c', Math.round(5 * mult), 4.2, 6, 0.72);
    } else {
      this.spawnBurst(x, 1.1, z, '#7f1d1d', Math.round(8 * mult), 6.0, 12, 0.62);
      this.spawnBurst(x, 1.2, z, '#292524', Math.round(4 * mult), 4.0, 5, 0.74);
    }
  }

  public spawnGroundDecal(x: number, z: number, kind: DecalKind): void {
    // Cap round-scoped decals FIFO
    if (this.decals.length >= MAX_GROUND_DECALS) {
      const oldest = this.decals.shift()!;
      this.decalsGroup.remove(oldest);
      (oldest.material as THREE.Material).dispose();
    }

    const mat = new THREE.MeshBasicMaterial({
      map: getDecalTexture(kind),
      transparent: true,
      opacity: kind === 'scorch' ? 0.68 : 0.62,
      depthWrite: false,
    });
    // NOTE: do NOT tag cached decal texture as ownedTexture!
    const mesh = new THREE.Mesh(sharedDecalGeo, mat);
    const scale =
      kind === 'scorch'
        ? 2.6 + Math.random() * 1.4
        : 1.1 + Math.random() * 1.0;
    mesh.position.set(
      x + (Math.random() - 0.5) * 0.45,
      0.045 + (this.decals.length % 5) * 0.0005,
      z + (Math.random() - 0.5) * 0.45,
    );
    mesh.rotation.y = Math.random() * Math.PI * 2;
    mesh.scale.set(scale, 1, scale);
    this.decalsGroup.add(mesh);
    this.decals.push(mesh);
  }

  public syncBattleFrame(frame: BattleFrame): void {
    const seenP = new Set<string>();
    for (const p of frame.projectiles) {
      seenP.add(p.id);
      let mesh = this.projMeshes.get(p.id);
      const isElongated = p.kind === 'arrow' || p.kind === 'bolt';
      if (!mesh) {
        mesh = new THREE.Mesh(
          isElongated ? sharedArrowGeo : sharedSphereGeo,
          getSharedBasicMat(p.color),
        );
        if (!isElongated) {
          const s = p.kind === 'boulder' ? 1.4 : p.kind === 'bomb' || p.kind === 'fireball' ? 1.15 : p.kind === 'tower' ? 0.95 : 0.65;
          mesh.scale.setScalar(s);
        }
        setLayerRecursive(mesh, LAYER_OVERLAY);
        this.group.add(mesh);
        this.projMeshes.set(p.id, mesh);
      }

      const arcPeak = p.kind === 'boulder' ? 6.5 : p.kind === 'bomb' ? 5.2 : p.kind === 'arrow' || p.kind === 'bolt' ? 2.4 : 1.1;
      const y = 1.3 + Math.sin(p.progress * Math.PI) * arcPeak;
      mesh.position.set(p.x, y, p.z);

      if (isElongated && (p.vx !== 0 || p.vz !== 0)) {
        mesh.rotation.y = Math.atan2(p.vx, p.vz);
        mesh.rotation.x = (p.progress - 0.5) * 0.55;
      }
    }

    for (const [id, mesh] of this.projMeshes.entries()) {
      if (!seenP.has(id)) {
        this.group.remove(mesh);
        this.projMeshes.delete(id);
      }
    }

    const seenZ = new Set<string>();
    for (const z of frame.zones) {
      seenZ.add(z.id);
      let mesh = this.zoneMeshes.get(z.id);
      if (!mesh) {
        const g = new THREE.CircleGeometry(z.radius, 28);
        g.rotateX(-Math.PI / 2);
        mesh = new THREE.Mesh(
          g,
          new THREE.MeshBasicMaterial({ color: z.color, transparent: true, opacity: 0.3, side: THREE.DoubleSide }),
        );
        mesh.position.set(z.x, 0.14, z.z);
        setLayerRecursive(mesh, LAYER_OVERLAY);
        this.group.add(mesh);
        this.zoneMeshes.set(z.id, mesh);
      }
      (mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0.08, z.alpha * 0.34);
    }

    for (const [id, mesh] of this.zoneMeshes.entries()) {
      if (!seenZ.has(id)) {
        this.group.remove(mesh);
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
        this.zoneMeshes.delete(id);
      }
    }
  }

  public spawnEvent(ev: VfxEvent): void {
    const color = ev.color ? new THREE.Color(ev.color) : new THREE.Color(0xdcb04c);

    if (ev.type === 'obelisk_lightning' && ev.targetX !== undefined && ev.targetZ !== undefined) {
      const pts: THREE.Vector3[] = [];
      const start = new THREE.Vector3(ev.x, 5.2, ev.z);
      const end = new THREE.Vector3(ev.targetX, 6.2, ev.targetZ);
      const segs = 9;
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const p = new THREE.Vector3().lerpVectors(start, end, t);
        if (i > 0 && i < segs) {
          p.x += (Math.random() - 0.5) * 2.2;
          p.y += Math.sin(t * Math.PI) * 3.0 + (Math.random() - 0.5) * 1.4;
          p.z += (Math.random() - 0.5) * 2.2;
        }
        pts.push(p);
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const beam = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 18, 0.28, 6, false),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 }),
      );
      setLayerRecursive(beam, LAYER_OVERLAY);
      this.group.add(beam);
      this.transients.push({
        obj: beam,
        life: 0.45,
        maxLife: 0.45,
        update: (t, obj) => {
          ((obj as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 1 - t;
        },
      });
      this.spawnBurst(ev.targetX, 4.5, ev.targetZ, ev.color ?? '#38bdf8', 10, 7, 10, 0.5);
      this.onScreenShake?.(0.45);
    } else if (ev.type === 'spell_cast') {
      const maxR = ev.radius ?? 7.0;
      if (ev.spellId === 'dark_chaos_meteor') {
        const meteor = new THREE.Mesh(
          new THREE.DodecahedronGeometry(2.1, 0),
          new THREE.MeshBasicMaterial({ color: 0xff5722 }),
        );
        meteor.position.set(ev.x, 24, ev.z);
        setLayerRecursive(meteor, LAYER_OVERLAY);
        this.group.add(meteor);
        this.transients.push({
          obj: meteor,
          life: 0.45,
          maxLife: 0.45,
          update: (t, obj) => {
            obj.position.y = 24 * (1 - t * t);
            obj.rotation.x += 0.25;
            obj.rotation.z += 0.18;
            if (t > 0.92) {
              this.spawnBurst(ev.x, 0.8, ev.z, 0xff7043, 18, 9, 12, 0.75);
              this.spawnGroundDecal(ev.x, ev.z, 'scorch');
              this.onScreenShake?.(0.75);
            }
          },
        });
      } else {
        const cyl = new THREE.Mesh(
          new THREE.CylinderGeometry(maxR * 0.55, maxR, 15, 24, 1, true),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, side: THREE.DoubleSide }),
        );
        cyl.position.set(ev.x, 7.5, ev.z);
        setLayerRecursive(cyl, LAYER_OVERLAY);
        this.group.add(cyl);
        this.transients.push({
          obj: cyl,
          life: 0.95,
          maxLife: 0.95,
          update: (t, obj) => {
            ((obj as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.6;
            obj.scale.set(1 + t * 0.28, 1, 1 + t * 0.28);
            obj.rotation.y += 0.08;
          },
        });
        this.spawnBurst(ev.x, 1.0, ev.z, ev.color ?? '#fde047', 14, 5, -2.5, 0.8);
        this.onScreenShake?.(0.32);
      }
      this.spawnRing(ev.x, ev.z, maxR, color, 0.75);
    } else if (ev.type === 'squad_order') {
      const banner = new THREE.Group();
      banner.position.set(ev.x, 0, ev.z);
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.08, 3.6, 5),
        new THREE.MeshBasicMaterial({ color }),
      );
      pole.position.y = 1.8;
      banner.add(pole);
      const flag = new THREE.Mesh(
        new THREE.BoxGeometry(1.5, 1.05, 0.1),
        new THREE.MeshBasicMaterial({ color }),
      );
      flag.position.set(0.75, 3.0, 0);
      banner.add(flag);
      setLayerRecursive(banner, LAYER_OVERLAY);
      this.group.add(banner);
      this.transients.push({
        obj: banner,
        life: 1.4,
        maxLife: 1.4,
        update: (t, obj) => {
          obj.position.y = t > 0.78 ? -((t - 0.78) / 0.22) * 3.8 : 0;
        },
      });
      this.spawnRing(ev.x, ev.z, ev.radius ?? 4.5, color, 0.95);
    } else if (ev.type === 'hero_died') {
      this.spawnRing(ev.x, ev.z, 2.8, color, 0.65);
      this.spawnBurst(ev.x, 1.5, ev.z, 0xb91c1c, 8, 5, 10, 0.6);
    } else if (ev.type === 'revive') {
      this.spawnRing(ev.x, ev.z, 3.6, color, 0.9);
      this.spawnBurst(ev.x, 1.2, ev.z, 0xe8c468, 16, 6, -3, 0.85);
    } else if (ev.type === 'castle_hit') {
      this.spawnBurst(ev.x, 2.5, ev.z, 0x9ca3af, 5, 5, 11, 0.5);
    } else if (ev.type === 'player_eliminated') {
      this.spawnBurst(ev.x, 3.5, ev.z, 0xdc2626, 24, 10, 12, 0.9);
      this.onScreenShake?.(0.95);
    } else if (ev.type === 'explosion' || ev.type === 'summon' || ev.type === 'heal_pulse') {
      this.spawnRing(ev.x, ev.z, ev.radius ?? 2.8, color, 0.55);
      if (ev.type === 'explosion') {
        this.spawnBurst(ev.x, 0.6, ev.z, ev.color ?? '#ea580c', 8, 5.5, 10, 0.45);
        this.spawnGroundDecal(ev.x, ev.z, 'scorch');
      }
    }
  }

  private spawnRing(x: number, z: number, maxR: number, color: THREE.Color, dur: number): void {
    const ring = new THREE.Mesh(
      sharedUnitRingGeo,
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.86, side: THREE.DoubleSide }),
    );
    ring.position.set(x, 0.25, z);
    setLayerRecursive(ring, LAYER_OVERLAY);
    this.group.add(ring);
    this.transients.push({
      obj: ring,
      life: dur,
      maxLife: dur,
      update: (t, obj) => {
        const s = 0.4 + t * maxR;
        obj.scale.set(s, s, 1);
        ((obj as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.86;
      },
    });
  }

  public update(dt: number): void {
    for (let i = this.transients.length - 1; i >= 0; i--) {
      const fx = this.transients[i];
      fx.life -= dt;
      const progress = Math.min(1, 1 - fx.life / fx.maxLife);
      fx.update(progress, fx.obj);
      if (fx.life <= 0) {
        this.group.remove(fx.obj);
        disposeObject3D(fx.obj, SHARED_GEOS, SHARED_MATS);
        this.transients.splice(i, 1);
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.age += dt;
      if (pt.age >= pt.life) {
        this.group.remove(pt.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      pt.vy -= pt.gravity * dt;
      pt.mesh.position.x += pt.vx * dt;
      pt.mesh.position.y = Math.max(0.08, pt.mesh.position.y + pt.vy * dt);
      pt.mesh.position.z += pt.vz * dt;
      pt.mesh.rotation.x += 6 * dt;
      pt.mesh.rotation.y += 5 * dt;
      const s = 1 - pt.age / pt.life;
      pt.mesh.scale.setScalar(Math.max(0.05, s));
    }
  }

  public clearAll(): void {
    for (const m of this.projMeshes.values()) this.group.remove(m);
    this.projMeshes.clear();
    for (const m of this.zoneMeshes.values()) {
      this.group.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.zoneMeshes.clear();
    for (const fx of this.transients) {
      this.group.remove(fx.obj);
      disposeObject3D(fx.obj, SHARED_GEOS, SHARED_MATS);
    }
    this.transients = [];
    for (const p of this.particles) this.group.remove(p.mesh);
    this.particles = [];
    for (const d of this.decals) {
      this.decalsGroup.remove(d);
      (d.material as THREE.Material).dispose();
    }
    this.decals = [];
  }
}

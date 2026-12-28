import * as THREE from 'three';
import type { BattleFrame, VfxEvent } from '../clientTypes.js';
import { disposeObject3D } from './dispose.js';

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

const sharedParticleGeo = new THREE.OctahedronGeometry(0.16, 0);
const sharedArrowGeo = new THREE.ConeGeometry(0.11, 0.72, 4);
sharedArrowGeo.rotateX(Math.PI / 2);
const sharedSphereGeo = new THREE.SphereGeometry(0.32, 8, 6);
const sharedUnitRingGeo = new THREE.RingGeometry(0.68, 1.0, 28);
sharedUnitRingGeo.rotateX(-Math.PI / 2);
const SHARED_GEOS: ReadonlySet<THREE.BufferGeometry> = new Set([
  sharedParticleGeo,
  sharedArrowGeo,
  sharedSphereGeo,
  sharedUnitRingGeo,
]);
const cachedBasicMaterials = new Map<string, THREE.MeshBasicMaterial>();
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

export class EffectsManager {
  public readonly group = new THREE.Group();
  private projMeshes = new Map<string, THREE.Mesh>();
  private zoneMeshes = new Map<string, THREE.Mesh>();
  private transients: TransientFx[] = [];
  private particles: Particle[] = [];
  private reticle: THREE.Mesh;
  public onScreenShake?: (intensity: number) => void;

  constructor() {
    const rGeo = new THREE.RingGeometry(0.88, 1.0, 36);
    rGeo.rotateX(-Math.PI / 2);
    this.reticle = new THREE.Mesh(
      rGeo,
      new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    );
    this.reticle.position.y = 0.28;
    this.reticle.visible = false;
    this.group.add(this.reticle);
  }

  public setReticle(visible: boolean, x = 0, z = 0, radius = 6.5, color = 0xfbbf24): void {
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
    // Keep particle pool lean for mobile GTX 1650
    if (this.particles.length > 180) return;
    const mat = getSharedBasicMat(colorHex);
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(sharedParticleGeo, mat);
      m.position.set(x, y, z);
      const a = Math.random() * Math.PI * 2;
      const spd = speed * (0.4 + Math.random() * 0.7);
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
        this.group.add(mesh);
        this.projMeshes.set(p.id, mesh);
      }

      // Parabolic arc height based on flight progress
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
    const color = ev.color ? new THREE.Color(ev.color) : new THREE.Color(0xfbbf24);

    if ((ev.type === 'obelisk_lightning' || ev.type === 'shard_strike') && ev.targetX !== undefined && ev.targetZ !== undefined) {
      // Multi-segment jagged lightning bolt!
      const pts: THREE.Vector3[] = [];
      const start = new THREE.Vector3(ev.x, ev.type === 'shard_strike' ? 4.8 : 5.6, ev.z);
      const end = new THREE.Vector3(ev.targetX, 6.2, ev.targetZ);
      const segs = 10;
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const p = new THREE.Vector3().lerpVectors(start, end, t);
        if (i > 0 && i < segs) {
          p.x += (Math.random() - 0.5) * 2.4;
          p.y += Math.sin(t * Math.PI) * 3.2 + (Math.random() - 0.5) * 1.4;
          p.z += (Math.random() - 0.5) * 2.4;
        }
        pts.push(p);
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const boltColor = ev.color ? new THREE.Color(ev.color) : new THREE.Color(0x7dd3fc);
      const beam = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 20, ev.type === 'shard_strike' ? 0.24 : 0.3, 6, false),
        new THREE.MeshBasicMaterial({ color: boltColor, transparent: true, opacity: 1 }),
      );
      this.group.add(beam);
      this.transients.push({
        obj: beam,
        life: 0.52,
        maxLife: 0.52,
        update: (t, obj) => {
          ((obj as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 1 - t;
        },
      });
      this.spawnBurst(ev.targetX, 4.5, ev.targetZ, ev.color ?? '#7dd3fc', 12, 7.5, 10, 0.55);
      this.spawnRing(ev.targetX, ev.targetZ, 4.2, boltColor, 0.5);
      this.onScreenShake?.(ev.type === 'shard_strike' ? 0.35 : 0.45);
    } else if (ev.type === 'object_captured') {
      const capColor = ev.color ? new THREE.Color(ev.color) : new THREE.Color(0xfbbf24);
      this.spawnRing(ev.x, ev.z, 6.2, capColor, 0.9);
      this.spawnRing(ev.x, ev.z, 4.1, new THREE.Color(0xffffff), 0.55);
      this.spawnBurst(ev.x, 2.2, ev.z, ev.color ?? '#fbbf24', 18, 6.5, -3.5, 0.9);
      this.onScreenShake?.(0.28);
    } else if (ev.type === 'spell_cast') {
      const maxR = ev.radius ?? 7.0;
      if (ev.spellId === 'dark_chaos_meteor') {
        // Dramatic falling blazing meteor with glowing halo & impact shockwave!
        const meteorGroup = new THREE.Group();
        const meteor = new THREE.Mesh(
          new THREE.DodecahedronGeometry(2.35, 0),
          new THREE.MeshBasicMaterial({ color: 0xff6b2b }),
        );
        const halo = new THREE.Mesh(
          new THREE.SphereGeometry(3.2, 12, 10),
          new THREE.MeshBasicMaterial({
            color: 0xffa726,
            transparent: true,
            opacity: 0.35,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        );
        meteorGroup.add(meteor, halo);
        meteorGroup.position.set(ev.x, 26, ev.z);
        this.group.add(meteorGroup);
        this.transients.push({
          obj: meteorGroup,
          life: 0.72,
          maxLife: 0.72,
          update: (t, obj) => {
            obj.position.y = 26 * (1 - t * t);
            obj.rotation.x += 0.2;
            obj.rotation.z += 0.15;
            if (t > 0.94) {
              this.spawnBurst(ev.x, 0.9, ev.z, 0xff7043, 22, 9.5, 11, 0.85);
              this.spawnRing(ev.x, ev.z, maxR * 1.05, new THREE.Color(0xff9800), 0.7);
              this.onScreenShake?.(0.8);
            }
          },
        });
      } else {
        // Radiant Dawn Beam or Emerald Death Vortex
        const cyl = new THREE.Mesh(
          new THREE.CylinderGeometry(maxR * 0.55, maxR, 15, 24, 1, true),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, side: THREE.DoubleSide }),
        );
        cyl.position.set(ev.x, 7.5, ev.z);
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
    } else if (ev.type === 'horn') {
      // Planted War Banner tinted by Horn mode (gold rally / orange siege / crimson focus) + acoustic ring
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
      this.group.add(banner);
      this.transients.push({
        obj: banner,
        life: 3.5,
        maxLife: 3.5,
        update: (t, obj) => {
          obj.position.y = t > 0.85 ? -((t - 0.85) / 0.15) * 4 : 0;
        },
      });
      this.spawnRing(ev.x, ev.z, ev.radius ?? 6, color, 1.15);
    } else if (ev.type === 'hero_died') {
      this.spawnRing(ev.x, ev.z, 2.8, color, 0.65);
      this.spawnBurst(ev.x, 1.5, ev.z, 0xf87171, 8, 5, 8, 0.6);
    } else if (ev.type === 'revive') {
      this.spawnRing(ev.x, ev.z, 3.6, color, 0.9);
      this.spawnBurst(ev.x, 1.2, ev.z, 0xfde047, 16, 6, -3, 0.85);
    } else if (ev.type === 'castle_hit') {
      this.spawnBurst(ev.x, 2.5, ev.z, 0xd6d3d1, 5, 5, 11, 0.5);
    } else if (ev.type === 'player_eliminated') {
      this.spawnBurst(ev.x, 3.5, ev.z, 0xef4444, 24, 10, 12, 0.9);
      this.onScreenShake?.(0.95);
    } else if (ev.type === 'explosion' || ev.type === 'summon' || ev.type === 'heal_pulse') {
      this.spawnRing(ev.x, ev.z, ev.radius ?? 2.8, color, 0.55);
      if (ev.type === 'explosion') {
        this.spawnBurst(ev.x, 0.6, ev.z, ev.color ?? '#fb923c', 8, 5.5, 10, 0.45);
      }
    }
  }

  private spawnRing(x: number, z: number, maxR: number, color: THREE.Color, dur: number): void {
    const ring = new THREE.Mesh(
      sharedUnitRingGeo,
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
    );
    ring.position.set(x, 0.25, z);
    this.group.add(ring);
    this.transients.push({
      obj: ring,
      life: dur,
      maxLife: dur,
      update: (t, obj) => {
        const s = 0.4 + t * maxR;
        obj.scale.set(s, s, 1);
        ((obj as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.9;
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
  }
}

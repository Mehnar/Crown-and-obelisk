import * as THREE from 'three';

interface FloatingEntry {
  el: HTMLElement;
  worldPos: THREE.Vector3;
  age: number;
  duration: number;
  riseSpeed: number;
}

export class FloatingTextManager {
  private container: HTMLElement;
  private entries: FloatingEntry[] = [];
  private tmpVec = new THREE.Vector3();
  private battleMode = false;

  public setBattleMode(active: boolean): void {
    this.battleMode = active;
  }

  constructor() {
    this.container = document.createElement('div');
    this.container.className = 'floating-text-layer';
  }

  public getElement(): HTMLElement {
    return this.container;
  }

  public spawn(
    text: string,
    x: number,
    y: number,
    z: number,
    opts: { color?: string; size?: 'sm' | 'md' | 'lg'; duration?: number } = {},
  ): void {
    // Hard cap to avoid DOM overload in huge battles
    if (this.entries.length > 36) {
      const old = this.entries.shift()!;
      old.el.remove();
    }

    const el = document.createElement('div');
    el.className = `float-num float-${opts.size ?? 'sm'}`;
    el.textContent = text;
    if (opts.color) el.style.color = opts.color;
    this.container.appendChild(el);

    this.entries.push({
      el,
      worldPos: new THREE.Vector3(x + (Math.random() - 0.5) * 0.8, y, z + (Math.random() - 0.5) * 0.8),
      age: 0,
      duration: opts.duration ?? 0.95,
      riseSpeed: opts.size === 'lg' ? 3.2 : 2.4,
    });
  }

  public update(dt: number, camera: THREE.Camera): void {
    const w = window.innerWidth;
    const h = window.innerHeight;

    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      e.age += dt;
      if (e.age >= e.duration) {
        e.el.remove();
        this.entries.splice(i, 1);
        continue;
      }

      const t = e.age / e.duration;
      e.worldPos.y += e.riseSpeed * dt;
      this.tmpVec.copy(e.worldPos).project(camera);

      if (this.tmpVec.z > 1) {
        e.el.style.opacity = '0';
        continue;
      }

      const sx = (this.tmpVec.x * 0.5 + 0.5) * w;
      let sy = (-this.tmpVec.y * 0.5 + 0.5) * h;
      const pop = t < 0.16 ? 0.6 + (t / 0.16) * 0.6 : 1.0 + (1 - t) * 0.1;
      let opacity = t > 0.65 ? (1 - t) / 0.35 : 1;

      // Keep floating combat numbers clear of the top-center Obelisk banner
      if (this.battleMode && sy < 134 && sx >= w * 0.33 && sx <= w * 0.67) {
        sy = 134;
        opacity *= 0.85;
      }

      e.el.style.transform = `translate(-50%, -50%) translate(${sx}px, ${sy}px) scale(${pop.toFixed(2)})`;
      e.el.style.opacity = opacity.toFixed(2);
    }
  }

  public clear(): void {
    for (const e of this.entries) e.el.remove();
    this.entries = [];
  }
}

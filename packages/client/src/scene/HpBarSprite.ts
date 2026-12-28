import * as THREE from 'three';
import type { StarLevel } from '@crown/data';

/**
 * Underlords-style segmented HP bar sprite with stars (★/★★/★★★),
 * 250-HP divider ticks, and a golden pip when the hero holds an item.
 * Redraws its offscreen canvas ONLY when its rendered key changes.
 */
export class HpBarSprite {
  public readonly sprite: THREE.Sprite;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private texture: THREE.CanvasTexture;
  private material: THREE.SpriteMaterial;
  private lastKey = '';

  constructor(isSummon = false) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 160;
    this.canvas.height = 46;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.material = new THREE.SpriteMaterial({
      map: this.texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.material.userData.ownedTexture = this.texture;
    this.sprite = new THREE.Sprite(this.material);
    this.sprite.renderOrder = 20;
    this.sprite.scale.set(isSummon ? 1.55 : 2.95, isSummon ? 0.45 : 0.85, 1);
  }

  public update(
    hp: number,
    maxHp: number,
    colorHex: string,
    star: StarLevel,
    hasItem: boolean,
    isSummon: boolean,
    selected = false,
  ): void {
    const rHp = Math.max(0, Math.round(hp));
    const rMax = Math.max(1, Math.round(maxHp));
    const step = Math.max(1, Math.round(rMax / 64));
    const dispHp = rHp === 0 || rHp >= rMax ? rHp : Math.round(rHp / step) * step;
    const key = `${dispHp}|${rMax}|${colorHex}|${star}|${hasItem ? 1 : 0}|${isSummon ? 1 : 0}|${selected ? 1 : 0}`;
    if (key === this.lastKey) return;
    this.lastKey = key;

    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.clearRect(0, 0, W, H);

    const barW = isSummon ? 84 : star === 3 ? 132 : star === 2 ? 120 : 108;
    const barH = isSummon ? 12 : 16;
    const bx = Math.round((W - barW) / 2) - (hasItem ? 6 : 0);
    const by = 22;

    // Stars centered above HP bar (heroes only)
    if (!isSummon) {
      const starsStr = '★'.repeat(star);
      ctx.font = 'bold 18px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
      ctx.strokeText(starsStr, bx + barW / 2, by - 1);
      ctx.fillStyle = star === 3 ? '#fbbf24' : star === 2 ? '#f1f5f9' : '#cbd5e1';
      ctx.fillText(starsStr, bx + barW / 2, by - 1);
    }

    // Backing box
    ctx.fillStyle = 'rgba(8, 12, 22, 0.92)';
    ctx.strokeStyle = selected ? '#ffffff' : 'rgba(15, 23, 42, 0.95)';
    ctx.lineWidth = selected ? 3 : 2;
    ctx.fillRect(bx - 2, by - 2, barW + 4, barH + 4);
    ctx.strokeRect(bx - 2, by - 2, barW + 4, barH + 4);

    // HP fill
    const ratio = Math.max(0, Math.min(1, rHp / rMax));
    const fillW = Math.round(barW * ratio);
    if (fillW > 0) {
      ctx.fillStyle = colorHex;
      ctx.fillRect(bx, by, fillW, barH);
      // Subtle top gloss highlight
      ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.fillRect(bx, by, fillW, Math.max(2, Math.floor(barH * 0.34)));
    }

    // 250-HP segment divider ticks
    if (!isSummon && rMax > 250) {
      const segs = Math.min(10, Math.floor(rMax / 250));
      ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
      for (let s = 1; s <= segs; s++) {
        const tx = Math.round(bx + ((s * 250) / rMax) * barW);
        if (tx > bx + 2 && tx < bx + barW - 2) {
          ctx.fillRect(tx, by, s % 4 === 0 ? 2.5 : 1.5, barH);
        }
      }
    }

    // Golden item pip next to HP bar
    if (hasItem) {
      const ix = bx + barW + 10;
      const iy = by + barH / 2;
      ctx.beginPath();
      ctx.arc(ix, iy, 6.2, 0, Math.PI * 2);
      ctx.fillStyle = '#fbbf24';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#111827';
      ctx.stroke();
    }

    this.texture.needsUpdate = true;
  }

  public dispose(): void {
    this.texture.dispose();
    this.material.dispose();
  }
}

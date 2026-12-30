import * as THREE from 'three';
import type { StarLevel } from '@crown/data';
import { LAYER_OVERLAY } from './SpriteRig.js';

/**
 * Forged dark-iron / bronze Battle Brothers style segmented HP bar sprite
 * with antique star glyphs, 250-HP divider notches, and brass-rimmed item pip.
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
    this.canvas.height = 36;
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
    this.sprite.center.set(0.5, 0.0);
    this.sprite.renderOrder = 20;
    this.sprite.scale.set(isSummon ? 1.40 : 2.55, isSummon ? 0.32 : 0.57, 1);
    this.sprite.layers.set(LAYER_OVERLAY);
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
    const key = `${rHp}|${rMax}|${colorHex}|${star}|${hasItem ? 1 : 0}|${isSummon ? 1 : 0}|${selected ? 1 : 0}`;
    if (key === this.lastKey) return;
    this.lastKey = key;

    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.clearRect(0, 0, W, H);

    const barW = isSummon ? 78 : star === 3 ? 122 : star === 2 ? 110 : 98;
    const barH = isSummon ? 6 : 8;
    const bx = Math.round((W - barW) / 2) - (hasItem ? 5 : 0);
    const by = H - barH - 3;

    // Antique forged stars centered above HP bar (heroes only)
    if (!isSummon) {
      const starsStr = '★'.repeat(star);
      ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(5, 7, 10, 0.94)';
      ctx.strokeText(starsStr, bx + barW / 2, by - 2);
      ctx.fillStyle = star === 3 ? '#dfc07a' : star === 2 ? '#cbd5e1' : '#8b95a3';
      ctx.fillText(starsStr, bx + barW / 2, by - 2);
    }

    // Outer forged dark-iron drop shadow & recessed backing
    ctx.fillStyle = 'rgba(5, 7, 10, 0.96)';
    ctx.fillRect(bx - 2, by - 2, barW + 4, barH + 4);

    // Beveled dark steel border
    ctx.strokeStyle = selected ? '#f1f5f9' : '#47515e';
    ctx.lineWidth = selected ? 2.0 : 1.3;
    ctx.strokeRect(bx - 1.5, by - 1.5, barW + 3, barH + 3);

    // Subtle dark metallic inner trough
    ctx.fillStyle = '#0d1116';
    ctx.fillRect(bx, by, barW, barH);

    // Top-left bevel highlight on outer iron frame
    ctx.strokeStyle = selected ? 'rgba(255, 255, 255, 0.65)' : 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(bx - 1.5, by + barH + 1.5);
    ctx.lineTo(bx - 1.5, by - 1.5);
    ctx.lineTo(bx + barW + 1.5, by - 1.5);
    ctx.stroke();

    // Grounded gradient HP fill (slightly muted bottom edge + steel specular bar)
    const ratio = Math.max(0, Math.min(1, rHp / rMax));
    const fillW = Math.round(barW * ratio);
    if (fillW > 0) {
      const baseCol = new THREE.Color(colorHex);
      const darkCol = baseCol.clone().multiplyScalar(0.62);
      const fillGrad = ctx.createLinearGradient(0, by, 0, by + barH);
      fillGrad.addColorStop(0, `#${baseCol.getHexString()}`);
      fillGrad.addColorStop(1, `#${darkCol.getHexString()}`);
      ctx.fillStyle = fillGrad;
      ctx.fillRect(bx, by, fillW, barH);

      // Subtle forged sheen across upper third
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.fillRect(bx, by, fillW, Math.max(1, Math.floor(barH * 0.32)));
    }

    // 250-HP segment divider notches
    if (!isSummon && rMax > 250) {
      const segs = Math.min(10, Math.floor(rMax / 250));
      ctx.fillStyle = 'rgba(5, 7, 10, 0.85)';
      for (let s = 1; s <= segs; s++) {
        const tx = Math.round(bx + ((s * 250) / rMax) * barW);
        if (tx > bx + 2 && tx < bx + barW - 2) {
          ctx.fillRect(tx, by, s % 4 === 0 ? 2 : 1.2, barH);
        }
      }
    }

    // Brass-rimmed item pip next to HP bar
    if (hasItem) {
      const ix = bx + barW + 8;
      const iy = by + barH / 2;
      ctx.beginPath();
      ctx.arc(ix, iy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#d4af5a';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#090c10';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ix - 1.1, iy - 1.1, 1.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 248, 220, 0.55)';
      ctx.fill();
    }

    this.texture.needsUpdate = true;
  }

  public dispose(): void {
    this.texture.dispose();
    this.material.dispose();
  }
}

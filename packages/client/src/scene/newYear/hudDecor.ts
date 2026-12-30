import { NEW_YEAR_EVENT_ENABLED } from './config.js';

const BULB_COLORS = ['#ffd166', '#ff4d5a', '#4cc9f0', '#4ade80'];
const FLAKE_GLYPHS = ['❄', '✦', '•', '❅', '•'];

let initialized = false;

export function initNewYearHud(): void {
  if (!NEW_YEAR_EVENT_ENABLED || initialized) return;
  initialized = true;

  document.body.classList.add('ny-event-active');

  const mountRoot = document.getElementById('ui-root') ?? document.body;

  // Responsive SVG holiday garland draped across the top of the screen
  if (!document.getElementById('co-ny-garland')) {
    const garland = document.createElement('div');
    garland.id = 'co-ny-garland';

    const W = 1600;
    const swags = 8;
    const swagW = W / swags;
    const cordPaths: string[] = [];
    const bulbs: string[] = [];
    let bulbIdx = 0;

    for (let s = 0; s < swags; s++) {
      const x0 = s * swagW;
      const xMid = x0 + swagW * 0.5;
      const x1 = x0 + swagW;
      cordPaths.push(`M ${x0} 2 Q ${xMid} 26 ${x1} 2`);

      // 3 bulbs along each swag curve
      for (const t of [0.22, 0.5, 0.78]) {
        const bx = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * xMid + t * t * x1;
        const by = (1 - t) * (1 - t) * 2 + 2 * (1 - t) * t * 26 + t * t * 2;
        const col = BULB_COLORS[bulbIdx % BULB_COLORS.length];
        const dur = (1.6 + (bulbIdx % 5) * 0.35).toFixed(2);
        const delay = ((bulbIdx % 7) * 0.28).toFixed(2);
        bulbs.push(
          `<line x1="${bx.toFixed(1)}" y1="${by.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${(by + 4).toFixed(1)}" stroke="#1e293b" stroke-width="1.4" />`,
          `<circle class="ny-bulb-halo" cx="${bx.toFixed(1)}" cy="${(by + 7).toFixed(1)}" r="10.5" fill="${col}" style="--ny-dur:${dur}s;--ny-delay:${delay}s" />`,
          `<circle class="ny-bulb" cx="${bx.toFixed(1)}" cy="${(by + 7).toFixed(1)}" r="4.1" fill="${col}" style="--ny-dur:${dur}s;--ny-delay:${delay}s" />`,
          `<circle cx="${(bx - 1.1).toFixed(1)}" cy="${(by + 5.7).toFixed(1)}" r="1.2" fill="rgba(255,255,255,0.85)" />`,
        );
        bulbIdx++;
      }
    }

    garland.innerHTML = `<svg viewBox="0 0 ${W} 38" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
      <path d="${cordPaths.join(' ')}" fill="none" stroke="rgba(18, 30, 44, 0.92)" stroke-width="2.4" />
      <path d="${cordPaths.join(' ')}" fill="none" stroke="rgba(186, 230, 255, 0.32)" stroke-width="0.9" />
      ${bulbs.join('')}
    </svg>`;
    mountRoot.appendChild(garland);
  }

  // Subtle holiday badge in Lobby
  if (!document.getElementById('co-ny-badge')) {
    const badge = document.createElement('div');
    badge.id = 'co-ny-badge';
    badge.textContent = '❄ С Новым Годом!';
    mountRoot.appendChild(badge);
  }

  // CSS snowfall for Lobby (fades out once inside a match)
  if (!document.getElementById('co-ny-lobby-snow')) {
    const snowWrap = document.createElement('div');
    snowWrap.id = 'co-ny-lobby-snow';
    const parts: string[] = [];
    for (let i = 0; i < 28; i++) {
      const left = ((i * 37.3 + 5) % 98).toFixed(1);
      const size = (10 + (i % 5) * 4).toFixed(0);
      const fall = (8.5 + (i % 7) * 1.9).toFixed(1);
      const sway = (3.0 + (i % 4) * 1.1).toFixed(1);
      const delay = (-((i * 1.37) % 14)).toFixed(2);
      const drift = (16 + (i % 5) * 9).toFixed(0);
      const opacity = (0.45 + (i % 4) * 0.14).toFixed(2);
      const glyph = FLAKE_GLYPHS[i % FLAKE_GLYPHS.length];
      parts.push(
        `<span class="ny-flake" style="left:${left}%;font-size:${size}px;opacity:${opacity};--ny-fall:${fall}s;--ny-sway:${sway}s;--ny-delay:${delay}s;--ny-drift:${drift}px">${glyph}</span>`,
      );
    }
    snowWrap.innerHTML = parts.join('');
    mountRoot.appendChild(snowWrap);
  }
}

export function setNewYearInMatch(inMatch: boolean): void {
  if (!NEW_YEAR_EVENT_ENABLED) return;
  document.body.classList.toggle('ny-in-match', inMatch);
}

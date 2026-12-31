import type { CitadelFactionId, ClassId } from '@crown/data';
import type { SquadId } from '../clientTypes.js';

export const SQUAD_IDS: SquadId[] = [1, 2, 3];
export const SQUAD_NAMES: Record<SquadId, string> = {
  1: 'Левый',
  2: 'Центр',
  3: 'Правый',
};
export const SQUAD_COLORS: Record<SquadId, string> = {
  1: '#38bdf8',
  2: '#fbbf24',
  3: '#c084fc',
};

export function factionIcon(faction: CitadelFactionId, size = 14): string {
  if (faction === 'light') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#f5d061" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4" fill="#f5d061"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/></svg>`;
  }
  if (faction === 'dark') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="#ef5350"><path d="M12 2C9 7 5 9.5 5 14a7 7 0 0 0 14 0c0-4.5-4-7-7-12zm0 16a3 3 0 0 1-3-3c0-1.5 1-3 3-5 2 2 3 3.5 3 5a3 3 0 0 1-3 3z"/></svg>`;
  }
  if (faction === 'arcane') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="1.8" stroke-linejoin="round"><polygon points="12,2 19,10 12,22 5,10" fill="rgba(56,189,248,0.28)"/><path d="M12 2v20M5 10h14" stroke="#a78bfa" stroke-width="1.4"/></svg>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="#66bb6a"><path d="M12 3a7 7 0 0 0-7 7c0 2.7 1.5 5 3.7 6.2V19a1 1 0 0 0 1 1h4.6a1 1 0 0 0 1-1v-2.8C17.5 15 19 12.7 19 10a7 7 0 0 0-7-7zM9.5 12a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z"/></svg>`;
}

export const PORTRAIT_ASSET_VERSION = 'v2';

export function citadelAvatarHtml(
  faction: CitadelFactionId,
  className: string,
  borderColor?: string,
  alt = '',
): string {
  const styleAttr = borderColor ? ` style="border-color:${borderColor}"` : '';
  return `<img class="${className}" src="/portraits/faction_${faction}.png?v=${PORTRAIT_ASSET_VERSION}" alt="${alt}" draggable="false"${styleAttr} />`;
}

export function classIcon(classId: ClassId, size = 14): string {
  if (classId === 'tank') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="#94a3b8" stroke="#e2e8f0" stroke-width="1.5"><path d="M12 3l8 3v6c0 5-3.4 8.5-8 10-4.6-1.5-8-5-8-10V6l8-3z"/></svg>`;
  }
  if (classId === 'ranged') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#4fc3f7" stroke-width="2" stroke-linecap="round"><path d="M5 19c8-1 13-6 14-14M5 19L18 6M13 6h5v5"/></svg>`;
  }
  if (classId === 'mage') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="#ba68c8"><path d="M12 2l2.6 6.4L21 11l-6.4 2.6L12 20l-2.6-6.4L3 11l6.4-2.6L12 2z"/></svg>`;
  }
  if (classId === 'summoner') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#2dd4bf" stroke-width="2"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="#2dd4bf"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>`;
  }
  if (classId === 'siege') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="#f97316"><path d="M4 17l10-10 3 3L7 20H4v-3zm12-12l2-2 3 3-2 2-3-3zM5 6h5v2H5V6z"/></svg>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#ffb74d" stroke-width="2.2" stroke-linecap="round"><path d="M14.5 17.5L3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4"/></svg>`;
}

export function mergeStars(star: 1 | 2 | 3): string {
  const cls = star === 3 ? 'star-3' : star === 2 ? 'star-2' : 'star-1';
  return `<span class="merge-stars ${cls}">${'★'.repeat(star)}</span>`;
}

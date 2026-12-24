import type { ClassId, FactionId } from '@crown/data';

export function factionIcon(faction: FactionId, size = 14): string {
  if (faction === 'light') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#f5d061" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4" fill="#f5d061"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/></svg>`;
  }
  if (faction === 'dark') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="#ef5350"><path d="M12 2C9 7 5 9.5 5 14a7 7 0 0 0 14 0c0-4.5-4-7-7-12zm0 16a3 3 0 0 1-3-3c0-1.5 1-3 3-5 2 2 3 3.5 3 5a3 3 0 0 1-3 3z"/></svg>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="#66bb6a"><path d="M12 3a7 7 0 0 0-7 7c0 2.7 1.5 5 3.7 6.2V19a1 1 0 0 0 1 1h4.6a1 1 0 0 0 1-1v-2.8C17.5 15 19 12.7 19 10a7 7 0 0 0-7-7zM9.5 12a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z"/></svg>`;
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
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#ffb74d" stroke-width="2.2" stroke-linecap="round"><path d="M14.5 17.5L3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4"/></svg>`;
}

export function tierStars(tier: number): string {
  return `<span class="tier-stars">${'★'.repeat(tier)}</span>`;
}

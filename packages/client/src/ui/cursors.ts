function svgCursor(svgBody: string, hotX: number, hotY: number, fallback: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">${svgBody}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hotX} ${hotY}, ${fallback}`;
}

// Own ungrouped hero: crisp dark-outlined bright gold tactical pointer
export const CURSOR_UNIT_SELECT = svgCursor(
  `<path d="M4 3 L4 21 L9.2 16.2 L12.8 23.2 L15.6 21.8 L12 14.9 L18.5 14.9 Z" fill="#facc15" stroke="#0f172a" stroke-width="2" stroke-linejoin="round"/>`,
  4,
  3,
  'pointer',
);

// Hero belonging to a squad: cyan/gold tactical pointer with a crisp squad shield badge
export const CURSOR_SQUAD_SELECT = svgCursor(
  `<path d="M4 3 L4 20 L9 15.6 L12.3 22.1 L14.9 20.8 L11.7 14.3 L17.6 14.3 Z" fill="#38bdf8" stroke="#0f172a" stroke-width="2" stroke-linejoin="round"/>` +
    `<path d="M20.5 14 L25.5 15.8 L25.5 20.2 C25.5 23.1 23.2 25.2 20.5 26.2 C17.8 25.2 15.5 23.1 15.5 20.2 L15.5 15.8 Z" fill="#facc15" stroke="#0f172a" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<path d="M18.3 20.1 L19.9 21.7 L22.9 18.5" fill="none" stroke="#0f172a" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
  4,
  3,
  'pointer',
);

// Shift/Ctrl/Cmd + hover own hero: emerald pointer with "+" badge for multi-select / squad toggle
export const CURSOR_SQUAD_ADD = svgCursor(
  `<path d="M4 3 L4 20 L9 15.6 L12.3 22.1 L14.9 20.8 L11.7 14.3 L17.6 14.3 Z" fill="#4ade80" stroke="#0f172a" stroke-width="2" stroke-linejoin="round"/>` +
    `<circle cx="20.5" cy="20.5" r="5.2" fill="#0f172a" stroke="#4ade80" stroke-width="1.5"/>` +
    `<path d="M20.5 17.6 L20.5 23.4 M17.6 20.5 L23.4 20.5" stroke="#4ade80" stroke-width="2" stroke-linecap="round"/>`,
  4,
  3,
  'copy',
);

// Hovering a valid waypoint target (Obelisk / map object / castle) with units selected
export const CURSOR_ORDER_TARGET = svgCursor(
  `<path d="M4 3 L4 20 L9 15.6 L12.3 22.1 L14.9 20.8 L11.7 14.3 L17.6 14.3 Z" fill="#fbbf24" stroke="#0f172a" stroke-width="2" stroke-linejoin="round"/>` +
    `<path d="M18 15 L18 25.5" stroke="#0f172a" stroke-width="3" stroke-linecap="round"/>` +
    `<path d="M18 15 L25.5 17.8 L18 20.6 Z" fill="#f97316" stroke="#0f172a" stroke-width="1.3" stroke-linejoin="round"/>` +
    `<path d="M18 15.2 L18 25.2" stroke="#f8fafc" stroke-width="1.4" stroke-linecap="round"/>`,
  4,
  3,
  'pointer',
);

// Hovering an enemy unit for inspection
export const CURSOR_ENEMY_INSPECT = svgCursor(
  `<path d="M4 3 L4 21 L9.2 16.2 L12.8 23.2 L15.6 21.8 L12 14.9 L18.5 14.9 Z" fill="#f87171" stroke="#0f172a" stroke-width="2" stroke-linejoin="round"/>`,
  4,
  3,
  'pointer',
);

// Squad order: Attack enemy squad (bold crimson sword)
export const CURSOR_ORDER_ATTACK = svgCursor(
  `<path d="M5 5 L11 6 L22 17 L19 20 L8 9 Z" fill="#ef4444" stroke="#0f172a" stroke-width="1.8" stroke-linejoin="round"/>` +
    `<path d="M6.5 6.5 L19.5 19.5" stroke="#fecaca" stroke-width="1.4" stroke-linecap="round"/>` +
    `<path d="M16 22 L22 16" stroke="#fbbf24" stroke-width="2.6" stroke-linecap="round"/>` +
    `<path d="M19 19 L24 24" stroke="#92400e" stroke-width="2.8" stroke-linecap="round"/>` +
    `<path d="M19 19 L24 24" stroke="#fde68a" stroke-width="1.2" stroke-linecap="round"/>`,
  5,
  5,
  'crosshair',
);

// Squad order: Siege enemy tower / castle (orange crosshair reticle)
export const CURSOR_ORDER_SIEGE = svgCursor(
  `<circle cx="14" cy="14" r="8.5" fill="rgba(249,115,22,0.22)" stroke="#0f172a" stroke-width="3.6"/>` +
    `<circle cx="14" cy="14" r="8.5" fill="none" stroke="#f97316" stroke-width="2"/>` +
    `<path d="M14 2.5 L14 8 M14 20 L14 25.5 M2.5 14 L8 14 M20 14 L25.5 14" stroke="#0f172a" stroke-width="3.4" stroke-linecap="round"/>` +
    `<path d="M14 2.5 L14 8 M14 20 L14 25.5 M2.5 14 L8 14 M20 14 L25.5 14" stroke="#ffedd5" stroke-width="1.6" stroke-linecap="round"/>` +
    `<circle cx="14" cy="14" r="2.2" fill="#f97316" stroke="#0f172a" stroke-width="1"/>`,
  14,
  14,
  'crosshair',
);

// Squad order: Capture Obelisk / map object (gold pointer with flag pennant)
export const CURSOR_ORDER_CAPTURE = svgCursor(
  `<path d="M4 3 L4 20 L9 15.6 L12.3 22.1 L14.9 20.8 L11.7 14.3 L17.6 14.3 Z" fill="#fbbf24" stroke="#0f172a" stroke-width="2" stroke-linejoin="round"/>` +
    `<path d="M18.5 13 L18.5 25" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round"/>` +
    `<path d="M18.5 13 L26 16.2 L18.5 19.6 Z" fill="#f97316" stroke="#0f172a" stroke-width="1.4" stroke-linejoin="round"/>` +
    `<path d="M18.5 13.4 L18.5 24.6" stroke="#fef08a" stroke-width="1.4" stroke-linecap="round"/>`,
  4,
  3,
  'pointer',
);

// Squad order: Assist friendly squad (emerald pointer with shield + plus)
export const CURSOR_ORDER_ASSIST = svgCursor(
  `<path d="M4 3 L4 20 L9 15.6 L12.3 22.1 L14.9 20.8 L11.7 14.3 L17.6 14.3 Z" fill="#34d399" stroke="#0f172a" stroke-width="2" stroke-linejoin="round"/>` +
    `<path d="M20.5 13 L25.5 14.8 L25.5 19.5 C25.5 22.6 23.2 24.8 20.5 26 C17.8 24.8 15.5 22.6 15.5 19.5 L15.5 14.8 Z" fill="#10b981" stroke="#0f172a" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<path d="M20.5 16.6 L20.5 22.2 M17.7 19.4 L23.3 19.4" stroke="#ecfdf5" stroke-width="1.9" stroke-linecap="round"/>`,
  4,
  3,
  'pointer',
);

// Squad order: Retreat / Guard own castle (sky-blue pointer with return shield)
export const CURSOR_ORDER_RETREAT = svgCursor(
  `<path d="M4 3 L4 20 L9 15.6 L12.3 22.1 L14.9 20.8 L11.7 14.3 L17.6 14.3 Z" fill="#60a5fa" stroke="#0f172a" stroke-width="2" stroke-linejoin="round"/>` +
    `<path d="M20.5 13 L25.5 14.8 L25.5 19.5 C25.5 22.6 23.2 24.8 20.5 26 C17.8 24.8 15.5 22.6 15.5 19.5 L15.5 14.8 Z" fill="#2563eb" stroke="#0f172a" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<path d="M22.2 17 L18.5 19.4 L22.2 21.8" fill="none" stroke="#eff6ff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
  4,
  3,
  'pointer',
);

// Squad order: Patrol empty ground (cyan pointer with waypoint ring dot)
export const CURSOR_ORDER_PATROL = svgCursor(
  `<path d="M4 3 L4 20 L9 15.6 L12.3 22.1 L14.9 20.8 L11.7 14.3 L17.6 14.3 Z" fill="#38bdf8" stroke="#0f172a" stroke-width="2" stroke-linejoin="round"/>` +
    `<circle cx="20.5" cy="20.5" r="4.6" fill="rgba(56,189,248,0.22)" stroke="#0f172a" stroke-width="2.4"/>` +
    `<circle cx="20.5" cy="20.5" r="4.6" fill="none" stroke="#7dd3fc" stroke-width="1.2"/>` +
    `<circle cx="20.5" cy="20.5" r="1.5" fill="#f0f9ff"/>`,
  4,
  3,
  'pointer',
);

export const CURSOR_HELP_INFO = 'help';

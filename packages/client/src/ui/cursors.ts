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

export const CURSOR_HELP_INFO = 'help';

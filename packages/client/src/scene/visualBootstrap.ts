import { HEROES } from '@crown/data';
import { initNewYearHud } from './newYear/hudDecor.js';
import type { SceneManager } from './SceneManager.js';
import { getHeroSpriteUrl } from './SpriteRig.js';

export interface VisualBootstrapDeps {
  heroPortraits: Record<string, string>;
  scene: SceneManager;
  getSelectedHeroUids: () => Set<string>;
  onPortraitsUpdated: () => void;
}

export function createHeroPortraits(): Record<string, string> {
  return Object.fromEntries(HEROES.map((h) => [h.id, getHeroSpriteUrl(h.id)]));
}

export function initVisualAssets(_deps: VisualBootstrapDeps): void {
  // HD-2D sprites load on demand via SpriteRig; no async 3D preloading needed.
  initNewYearHud();
}

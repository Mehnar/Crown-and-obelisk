import { preloadEnvModels } from './EnvModelLoader.js';
import { preloadManifestModels } from './ModelLoader.js';
import { generateHeroPortraits, refreshHeroPortraits } from './PortraitRenderer.js';
import type { SceneManager } from './SceneManager.js';

export interface VisualBootstrapDeps {
  heroPortraits: Record<string, string>;
  scene: SceneManager;
  getSelectedHeroUids: () => Set<string>;
  onPortraitsUpdated: () => void;
}

export function createHeroPortraits(): Record<string, string> {
  return generateHeroPortraits();
}

export function initVisualAssets(deps: VisualBootstrapDeps): void {
  preloadManifestModels().then((loadedIds) => {
    if (loadedIds.length === 0) return;
    refreshHeroPortraits(deps.heroPortraits, loadedIds);
    deps.scene.refreshCustomModels(deps.getSelectedHeroUids());
    deps.onPortraitsUpdated();
  });

  preloadEnvModels().then((loadedIds) => {
    if (loadedIds.length === 0) return;
    deps.scene.refreshEnvironmentModels();
  });
}

import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { HEROES, TIER_COLORS } from '@crown/data';
import { buildCharacterRig } from './CharacterBuilder.js';
import { clearAndDisposeGroup } from './dispose.js';

function renderPortraitsInto(target: Record<string, string>, filterIds?: Set<string>): void {
  const defs = filterIds ? HEROES.filter((h) => filterIds.has(h.id)) : HEROES;
  if (defs.length === 0) return;

  const size = 128;
  try {
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(size, size);
    renderer.setPixelRatio(1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.28;

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 1.15;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x3b3556, 1.55);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffedd5, 3.0);
    key.position.set(2.5, 4, 3.8);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x7dd3fc, 1.75);
    rim.position.set(-3, 2.4, -2);
    scene.add(rim);

    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
    const holder = new THREE.Group();
    scene.add(holder);

    for (const def of defs) {
      clearAndDisposeGroup(holder);
      const rig = buildCharacterRig({
        heroDefId: def.id,
        classId: def.classes[0],
        faction: def.faction,
        playerColorHex: TIER_COLORS[def.tier],
        star: 1,
        isSummon: false,
        isGhost: false,
      });
      rig.root.rotation.y = 0.32;
      holder.add(rig.root);

      const isBig =
        def.id.includes('dragon') ||
        def.id === 'light_catapult' ||
        def.id === 'light_archangel' ||
        def.id === 'light_titan' ||
        def.id === 'undead_wraith';
      const isFly = def.id.includes('dragon') || def.id === 'light_griffin';
      if (rig.isCustomModel) {
        camera.position.set(0, isFly ? 3.2 : isBig ? 2.55 : 2.15, isFly ? 8.8 : isBig ? 6.8 : 5.6);
        camera.lookAt(0, isFly ? 2.45 : isBig ? 1.85 : 1.55, 0);
      } else {
        camera.position.set(0, isBig ? 1.9 : 1.45, isBig ? 5.8 : 4.3);
        camera.lookAt(0, isBig ? 1.15 : 1.05, 0);
      }

      renderer.clear();
      renderer.render(scene, camera);
      target[def.id] = renderer.domElement.toDataURL('image/png');
    }

    clearAndDisposeGroup(holder);
    envTex.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  } catch {
    // Graceful fallback if headless browser blocks second WebGL context
  }
}

/**
 * Generates crisp 3D portrait PNG dataURLs for all heroes once at startup
 * using a temporary offscreen WebGL renderer, then immediately disposes it.
 */
export function generateHeroPortraits(): Record<string, string> {
  const portraits: Record<string, string> = {};
  renderPortraitsInto(portraits);
  return portraits;
}

/**
 * Re-renders portraits in place for heroes whose custom `.glb` models just finished loading.
 */
export function refreshHeroPortraits(target: Record<string, string>, onlyIds?: string[]): void {
  renderPortraitsInto(target, onlyIds ? new Set(onlyIds) : undefined);
}

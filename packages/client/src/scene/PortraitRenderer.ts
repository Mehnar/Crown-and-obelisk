import * as THREE from 'three';
import { HEROES, TIER_COLORS } from '@crown/data';
import { buildCharacterRig } from './CharacterBuilder.js';
import { clearAndDisposeGroup } from './dispose.js';

/**
 * Generates crisp 3D portrait PNG dataURLs for all 18 heroes once at startup
 * using a temporary offscreen WebGL renderer, then immediately disposes it.
 */
export function generateHeroPortraits(): Record<string, string> {
  const portraits: Record<string, string> = {};
  const size = 128;

  try {
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(size, size);
    renderer.setPixelRatio(1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;

    const scene = new THREE.Scene();
    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x1e1b2e, 1.15);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffdfa8, 2.1);
    key.position.set(2.5, 4, 3.5);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x60a5fa, 1.3);
    rim.position.set(-3, 2.2, -2);
    scene.add(rim);

    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
    const holder = new THREE.Group();
    scene.add(holder);

    for (const def of HEROES) {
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
      rig.root.rotation.y = 0.42;
      holder.add(rig.root);

      const isBig = def.id.includes('dragon') || def.id === 'light_catapult' || def.id === 'light_archangel';
      camera.position.set(0, isBig ? 1.85 : 1.35, isBig ? 5.6 : 4.1);
      camera.lookAt(0, isBig ? 1.0 : 0.88, 0);

      renderer.clear();
      renderer.render(scene, camera);
      portraits[def.id] = renderer.domElement.toDataURL('image/png');
    }

    clearAndDisposeGroup(holder);
    renderer.dispose();
    renderer.forceContextLoss();
  } catch {
    // Graceful fallback if headless browser blocks second WebGL context
  }

  return portraits;
}

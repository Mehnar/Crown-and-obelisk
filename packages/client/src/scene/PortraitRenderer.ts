import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { HEROES, TIER_COLORS } from '@crown/data';
import { buildCharacterRig } from './CharacterBuilder.js';
import { clearAndDisposeGroup } from './dispose.js';

function computeHeroBodyBox(root: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    // Skip flat floor aura discs / player hex rings / stun stars (MeshBasicMaterial)
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (mat && (mat as THREE.MeshBasicMaterial).isMeshBasicMaterial) return;
    const sk = mesh as THREE.SkinnedMesh;
    if (sk.isSkinnedMesh) {
      sk.computeBoundingBox();
      if (sk.boundingBox) box.union(sk.boundingBox.clone().applyMatrix4(sk.matrixWorld));
    } else if (mesh.geometry) {
      mesh.geometry.computeBoundingBox();
      if (mesh.geometry.boundingBox) box.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
    }
  });
  return box;
}

function renderPortraitsInto(target: Record<string, string>, filterIds?: Set<string>): void {
  const defs = filterIds ? HEROES.filter((h) => filterIds.has(h.id)) : HEROES;
  if (defs.length === 0) return;

  const size = 128;
  try {
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(size, size);
    renderer.setPixelRatio(1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.32;

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 1.35;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x3b3556, 1.55);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffedd5, 3.4);
    key.position.set(2.8, 4.2, 4.0);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x7dd3fc, 1.85);
    rim.position.set(-3, 2.5, -2);
    scene.add(rim);

    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40);
    const holder = new THREE.Group();
    scene.add(holder);

    const isWideSet = new Set(['dark_rider', 'light_catapult', 'light_griffin', 'dark_dragon', 'undead_dragon']);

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

      // Zero hover offset inside portraits & hide flat base rings so cards crop tightly on the hero!
      rig.hips.position.y = 0;
      rig.root.position.y = 0;
      rig.root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        if (mat && (mat as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
          mesh.visible = false;
        }
      });

      const isSide34 = def.id === 'dark_rider' || def.id === 'light_catapult';
      rig.root.rotation.y = isSide34 ? 0.58 : 0.28;
      holder.add(rig.root);

      const box = computeHeroBodyBox(rig.root);
      const boxSize = new THREE.Vector3();
      const boxCenter = new THREE.Vector3();
      if (!box.isEmpty()) {
        box.getSize(boxSize);
        box.getCenter(boxCenter);
      } else {
        boxSize.set(1.5, 3.0, 1.5);
        boxCenter.set(0, 1.5, 0);
      }

      if (isWideSet.has(def.id)) {
        const fit = Math.max(boxSize.x * 0.42, boxSize.y * 0.72, 0.9);
        const dist = (fit / Math.tan((15 * Math.PI) / 180)) * 0.88;
        camera.position.set(boxCenter.x, boxCenter.y + boxSize.y * 0.14, boxCenter.z + dist);
        camera.lookAt(boxCenter.x, boxCenter.y, boxCenter.z);
      } else {
        // Bold heroic upper-body/bust crop with safe headroom for halos, horns & crowns
        const bodyH = Math.min(4.2, Math.max(2.6, boxSize.y));
        const targetY = box.min.y + bodyH * 0.58;
        const dist = bodyH * 1.48;
        camera.position.set(boxCenter.x * 0.35, targetY + bodyH * 0.06, boxCenter.z + dist);
        camera.lookAt(boxCenter.x * 0.35, targetY, boxCenter.z);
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

import * as THREE from 'three';
import type { BranchKey, ClassId, FactionId, StarLevel } from '@crown/data';
import { getModelManifestEntry, hasLoadedModel, instantiateModel } from './ModelLoader.js';
import type { ModelActionMap } from './ModelLoader.js';

export interface CharacterRig {
  root: THREE.Group;
  hips: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  weapon: THREE.Group;
  leftWing?: THREE.Group;
  rightWing?: THREE.Group;
  mountLegs?: THREE.Group[];
  cape?: THREE.Mesh;
  hoverRings?: THREE.Group;
  staffOrb?: THREE.Mesh;
  stunStars: THREE.Group;
  hitFlashMaterials: THREE.MeshStandardMaterial[];
  baseEmissiveColors: number[];
  baseEmissiveIntensities: number[];
  isFloating: boolean;
  isMounted: boolean;
  isWinged: boolean;
  classId: ClassId;
  faction: FactionId;
  heroDefId: string;
  isCustomModel?: boolean;
  customWrapper?: THREE.Group;
  mixer?: THREE.AnimationMixer | null;
  actions?: ModelActionMap;
  activeClip?: 'idle' | 'walk' | 'attack' | 'death';
}

export interface BuildCharacterOptions {
  heroDefId: string;
  classId: ClassId;
  faction: FactionId;
  playerColorHex: string;
  star?: StarLevel;
  isSummon: boolean;
  summonKind?: 'imp' | 'skeleton';
  isGhost: boolean;
  tier2Branch?: BranchKey | null;
  tier3Branch?: BranchKey | null;
}

const FACTION_GLOW: Record<FactionId, number> = {
  light: 0xfde047,
  dark: 0xf43f5e,
  undead: 0x34d399,
};

function makeMat(
  color: number | string,
  opts: {
    roughness?: number;
    metalness?: number;
    emissive?: number;
    emissiveIntensity?: number;
    isGhost?: boolean;
    side?: THREE.Side;
    flashList?: THREE.MeshStandardMaterial[];
  } = {},
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    roughness: opts.roughness ?? 0.6,
    metalness: opts.metalness ?? 0.08,
    emissive: new THREE.Color(opts.emissive ?? 0x000000),
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    flatShading: true,
    transparent: Boolean(opts.isGhost),
    opacity: opts.isGhost ? 0.42 : 1.0,
    side: opts.side ?? THREE.FrontSide,
  });
  if (opts.flashList && !opts.isGhost) {
    opts.flashList.push(mat);
  }
  return mat;
}

function addShadow(mesh: THREE.Mesh, isGhost: boolean): THREE.Mesh {
  mesh.castShadow = !isGhost;
  mesh.receiveShadow = !isGhost;
  return mesh;
}

export function buildCharacterRig(opts: BuildCharacterOptions): CharacterRig {
  const { heroDefId, classId, faction, playerColorHex, isSummon, summonKind, isGhost, tier2Branch, tier3Branch } = opts;
  const star: StarLevel = opts.star ?? 1;

  const modelKey = isSummon ? (summonKind === 'imp' ? 'summon_imp' : 'summon_skeleton') : heroDefId;
  if (hasLoadedModel(modelKey)) {
    const isDragon = heroDefId.includes('dragon');
    const isGriffin = heroDefId === 'light_griffin';
    const isCatapult = heroDefId === 'light_catapult';
    const isFlyingCreature = isDragon || isGriffin;
    const isBig =
      isDragon ||
      heroDefId === 'light_archangel' ||
      heroDefId === 'light_titan' ||
      heroDefId === 'undead_wraith' ||
      isCatapult;
    const targetHeight = isSummon ? 1.95 : isDragon ? 3.55 : isGriffin ? 2.85 : isCatapult ? 2.55 : isBig ? 3.85 : 3.15;
    const inst = instantiateModel(modelKey, { targetHeight, isGhost, isSummon, playerColorHex, classId });
    if (inst) {
      const root = new THREE.Group();
      const starScale = isSummon ? 1.0 : star === 3 ? 1.32 : star === 2 ? 1.15 : 1.0;
      root.scale.setScalar(starScale);

      const hips = new THREE.Group();
      if (isFlyingCreature) hips.position.y = isDragon ? 0.92 : 0.72;
      hips.add(inst.wrapper);
      root.add(hips);

      // Vivid glowing faction/heroic aura disc beneath feet so heroes pop boldly on dark slate hexes
      const auraColor = new THREE.Color(
        star === 3 ? 0xfbbf24 : faction === 'light' ? 0xfde047 : faction === 'dark' ? 0xf97316 : 0x22d3ee,
      );
      const auraDisc = new THREE.Mesh(
        new THREE.CircleGeometry(isDragon ? 1.65 : isCatapult ? 1.48 : 1.24, 24),
        new THREE.MeshBasicMaterial({
          color: auraColor,
          transparent: true,
          opacity: isGhost ? 0.1 : star === 3 ? 0.34 : star === 2 ? 0.25 : 0.18,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        }),
      );
      auraDisc.rotation.x = -Math.PI / 2;
      auraDisc.position.y = 0.06;
      root.add(auraDisc);

      const playerBaseRing = new THREE.Mesh(
        new THREE.RingGeometry(isDragon ? 1.35 : 1.0, isDragon ? 1.56 : 1.18, 6),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(playerColorHex),
          transparent: true,
          opacity: isGhost ? 0.14 : 0.42,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      playerBaseRing.rotation.x = -Math.PI / 2;
      playerBaseRing.rotation.z = Math.PI / 6;
      playerBaseRing.position.y = 0.08;
      root.add(playerBaseRing);

      const entry = getModelManifestEntry(modelKey);
      let leftWing: THREE.Group | undefined;
      let rightWing: THREE.Group | undefined;
      const wingKind = entry?.wings;
      if (wingKind) {
        const featherMat = makeMat(wingKind === 'angel' ? 0xfffbeb : 0x3b0764, {
          roughness: 0.35,
          emissive: wingKind === 'angel' ? 0xfbbf24 : 0xe11d48,
          emissiveIntensity: wingKind === 'angel' ? 0.55 : 0.32,
          isGhost,
        });
        const trimMat = makeMat(wingKind === 'angel' ? 0xf59e0b : 0x991b1b, {
          roughness: 0.25,
          metalness: 0.72,
          emissive: wingKind === 'angel' ? 0xd97706 : 0x7f1d1d,
          emissiveIntensity: wingKind === 'angel' ? 0.35 : 0.18,
          isGhost,
        });
        leftWing = buildFeatheredWing(featherMat, trimMat, -1, isGhost);
        rightWing = buildFeatheredWing(featherMat, trimMat, 1, isGhost);
        leftWing.position.set(-0.18, targetHeight * 0.64, -0.44);
        rightWing.position.set(0.18, targetHeight * 0.64, -0.44);
        leftWing.scale.setScalar(1.22);
        rightWing.scale.setScalar(1.22);
        leftWing.rotation.y = -0.46;
        rightWing.rotation.y = 0.46;
        hips.add(leftWing);
        hips.add(rightWing);
      }

      const stunStars = new THREE.Group();
      stunStars.visible = false;
      stunStars.position.y = targetHeight + (isFlyingCreature ? 1.15 : 0.35);
      const starMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });
      const starGeo = new THREE.OctahedronGeometry(0.14, 0);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const s = new THREE.Mesh(starGeo, starMat);
        s.position.set(Math.cos(a) * 0.45, 0, Math.sin(a) * 0.45);
        stunStars.add(s);
      }
      root.add(stunStars);

      return {
        root,
        hips,
        torso: new THREE.Group(),
        head: new THREE.Group(),
        leftArm: new THREE.Group(),
        rightArm: new THREE.Group(),
        leftLeg: new THREE.Group(),
        rightLeg: new THREE.Group(),
        weapon: new THREE.Group(),
        leftWing,
        rightWing,
        stunStars,
        hitFlashMaterials: inst.hitFlashMaterials,
        baseEmissiveColors: inst.baseEmissiveColors,
        baseEmissiveIntensities: inst.baseEmissiveIntensities,
        isFloating: isFlyingCreature,
        isMounted: false,
        isWinged: Boolean(wingKind) || isFlyingCreature,
        classId,
        faction,
        heroDefId,
        isCustomModel: true,
        customWrapper: inst.wrapper,
        mixer: inst.mixer,
        actions: inst.actions,
        activeClip: inst.actions.idle ? 'idle' : undefined,
      };
    }
  }

  const root = new THREE.Group();
  const scale = isSummon ? 0.78 : star === 3 ? 1.72 : star === 2 ? 1.44 : 1.18;
  root.scale.setScalar(scale);

  const flashList: THREE.MeshStandardMaterial[] = [];

  const primaryMat = makeMat(playerColorHex, { roughness: 0.5, metalness: 0.14, isGhost, flashList });
  const accentColor = FACTION_GLOW[faction];
  const branchGlow = (tier2Branch ? 0.2 : 0) + (tier3Branch ? 0.28 : 0);
  const accentMat = makeMat(accentColor, {
    roughness: 0.35,
    metalness: 0.25,
    emissive: accentColor,
    emissiveIntensity: isGhost ? 0.08 : 0.16 + branchGlow,
    isGhost,
    flashList,
  });
  const goldMat = makeMat(0xfbbf24, {
    roughness: 0.28,
    metalness: 0.65,
    emissive: 0xd97706,
    emissiveIntensity: star === 3 && !isGhost ? 0.55 : star === 2 && !isGhost ? 0.28 : 0.08,
    isGhost,
    flashList,
  });
  const steelMat = makeMat(0xcbd5e1, { roughness: 0.32, metalness: 0.6, isGhost, flashList });
  const darkIronMat = makeMat(0x334155, { roughness: 0.48, metalness: 0.5, isGhost, flashList });
  const woodMat = makeMat(0x7c4a2d, { roughness: 0.85, isGhost, flashList });
  const clothDarkMat = makeMat(0x1f2937, { roughness: 0.85, isGhost, side: THREE.DoubleSide, flashList });
  const boneMat = makeMat(0xe5e0d5, { roughness: 0.75, isGhost, flashList });
  const orcSkinMat = makeMat(0x557a3c, { roughness: 0.7, isGhost, flashList });
  const goblinSkinMat = makeMat(0x65a30d, { roughness: 0.68, isGhost, flashList });
  const paleSkinMat = makeMat(0xd6d3d1, { roughness: 0.65, isGhost, flashList });

  const hips = new THREE.Group();
  hips.position.y = 0.56;
  root.add(hips);

  const torso = new THREE.Group();
  hips.add(torso);

  const head = new THREE.Group();
  head.position.y = 0.72;
  torso.add(head);

  const leftArm = new THREE.Group();
  leftArm.position.set(-0.34, 0.56, 0);
  torso.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.34, 0.56, 0);
  torso.add(rightArm);

  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.15, 0, 0);
  hips.add(leftLeg);

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.15, 0, 0);
  hips.add(rightLeg);

  const weapon = new THREE.Group();
  rightArm.add(weapon);

  let leftWing: THREE.Group | undefined;
  let rightWing: THREE.Group | undefined;
  let mountLegs: THREE.Group[] | undefined;
  let cape: THREE.Mesh | undefined;
  let hoverRings: THREE.Group | undefined;
  let staffOrb: THREE.Mesh | undefined;
  let isFloating = false;
  let isMounted = false;
  let isWinged = false;

  // Helper to build simple biped legs
  const buildLegs = (legMat: THREE.Material, bootMat: THREE.Material, len = 0.52) => {
    for (const side of [leftLeg, rightLeg]) {
      const thigh = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.18, len * 0.65, 0.18), legMat), isGhost);
      thigh.position.y = -len * 0.32;
      side.add(thigh);
      const boot = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.2, len * 0.42, 0.28), bootMat), isGhost);
      boot.position.set(0, -len * 0.78, 0.04);
      side.add(boot);
    }
  };

  // Helper to build simple arms
  const buildArms = (sleeveMat: THREE.Material, handMat: THREE.Material, thick = 0.14) => {
    for (const arm of [leftArm, rightArm]) {
      const upper = addShadow(new THREE.Mesh(new THREE.BoxGeometry(thick, 0.42, thick), sleeveMat), isGhost);
      upper.position.y = -0.2;
      arm.add(upper);
      const fist = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(thick * 0.65, 0), handMat), isGhost);
      fist.position.y = -0.44;
      arm.add(fist);
    }
  };

  // ── SUMMONS ──────────────────────────────────────────────
  if (isSummon && summonKind === 'skeleton') {
    buildLegs(boneMat, boneMat, 0.48);
    const spine = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.52, 0.2), boneMat), isGhost);
    spine.position.y = 0.3;
    torso.add(spine);
    const ribs = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.26), darkIronMat), isGhost);
    ribs.position.y = 0.38;
    torso.add(ribs);
    const skull = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), boneMat), isGhost);
    skull.position.y = 0.1;
    head.add(skull);
    buildArms(boneMat, boneMat, 0.1);
    const blade = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.75, 0.14), steelMat), isGhost);
    blade.position.set(0, -0.35, 0.34);
    blade.rotation.x = Math.PI / 2.2;
    weapon.add(blade);
    const buckler = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.08, 6), woodMat), isGhost);
    buckler.rotation.x = Math.PI / 2;
    buckler.position.set(-0.08, -0.32, 0.18);
    leftArm.add(buckler);
  } else if (isSummon && summonKind === 'imp') {
    isWinged = true;
    isFloating = true;
    const impMat = makeMat(0xdc2626, { roughness: 0.5, emissive: 0x7f1d1d, emissiveIntensity: 0.25, isGhost, flashList });
    buildLegs(impMat, darkIronMat, 0.35);
    const body = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), impMat), isGhost);
    body.scale.set(0.95, 1.1, 0.8);
    body.position.y = 0.32;
    torso.add(body);
    const impHead = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.23, 0), impMat), isGhost);
    impHead.position.y = 0.05;
    head.add(impHead);
    // Horns
    for (const sx of [-0.14, 0.14]) {
      const horn = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.28, 5), darkIronMat), isGhost);
      horn.position.set(sx, 0.24, 0.04);
      horn.rotation.z = sx > 0 ? -0.4 : 0.4;
      head.add(horn);
    }
    buildArms(impMat, impMat, 0.1);
    const wingGeo = new THREE.ConeGeometry(0.26, 0.65, 4);
    leftWing = new THREE.Group();
    leftWing.position.set(-0.22, 0.42, -0.18);
    const lw = addShadow(new THREE.Mesh(wingGeo, clothDarkMat), isGhost);
    lw.rotation.z = Math.PI / 2.4;
    lw.position.x = -0.3;
    leftWing.add(lw);
    torso.add(leftWing);
    rightWing = new THREE.Group();
    rightWing.position.set(0.22, 0.42, -0.18);
    const rw = addShadow(new THREE.Mesh(wingGeo, clothDarkMat), isGhost);
    rw.rotation.z = -Math.PI / 2.4;
    rw.position.x = 0.3;
    rightWing.add(rw);
    torso.add(rightWing);
  } else {
    // ── 18 UNIQUE FANTASY HERO DESIGNS ────────────────────
    switch (heroDefId) {
      case 'light_paladin': {
        buildLegs(steelMat, darkIronMat);
        const chest = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.66, 0.36), steelMat), isGhost);
        chest.position.y = 0.34;
        torso.add(chest);
        const tabard = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.72, 0.4), primaryMat), isGhost);
        tabard.position.y = 0.22;
        torso.add(tabard);
        for (const sx of [-0.36, 0.36]) {
          const pauldron = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.2, 0), goldMat), isGhost);
          pauldron.position.set(sx, 0.62, 0);
          torso.add(pauldron);
        }
        // Knight helm + visor + plume
        const helm = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.4, 0.38), steelMat), isGhost);
        helm.position.y = 0.14;
        head.add(helm);
        const visor = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.08, 0.12), goldMat), isGhost);
        visor.position.set(0, 0.16, 0.17);
        head.add(visor);
        const plume = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.34), primaryMat), isGhost);
        plume.position.set(0, 0.4, -0.04);
        head.add(plume);
        buildArms(steelMat, goldMat, 0.16);
        // Kite shield with golden cross
        const shield = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.74, 0.1), primaryMat), isGhost);
        shield.position.set(-0.08, -0.32, 0.24);
        leftArm.add(shield);
        const crossV = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.56, 0.12), goldMat), isGhost);
        crossV.position.set(-0.08, -0.32, 0.25);
        leftArm.add(crossV);
        const crossH = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.09, 0.12), goldMat), isGhost);
        crossH.position.set(-0.08, -0.22, 0.25);
        leftArm.add(crossH);
        // Radiant warhammer / sword
        const handle = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.95, 5), woodMat), isGhost);
        handle.position.set(0, -0.34, 0.32);
        handle.rotation.x = Math.PI / 2.6;
        weapon.add(handle);
        const blade = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.76, 0.18), accentMat), isGhost);
        blade.position.set(0, -0.14, 0.68);
        blade.rotation.x = Math.PI / 2.6;
        weapon.add(blade);
        // Cape
        cape = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.85, 0.06), primaryMat), isGhost);
        cape.position.set(0, 0.25, -0.24);
        cape.rotation.x = 0.2;
        torso.add(cape);
        break;
      }

      case 'light_archer': {
        buildLegs(woodMat, darkIronMat);
        const tunic = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.32, 0.68, 6), primaryMat), isGhost);
        tunic.position.y = 0.32;
        torso.add(tunic);
        // Hooded head
        const face = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.19, 0), paleSkinMat), isGhost);
        face.position.y = 0.1;
        head.add(face);
        const hood = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.44, 6), primaryMat), isGhost);
        hood.position.set(0, 0.26, -0.04);
        hood.rotation.x = -0.25;
        head.add(hood);
        // Quiver with arrows
        const quiver = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.07, 0.5, 6), woodMat), isGhost);
        quiver.position.set(0.12, 0.42, -0.24);
        quiver.rotation.z = 0.3;
        torso.add(quiver);
        buildArms(primaryMat, paleSkinMat, 0.12);
        // Elven longbow
        const bow = addShadow(new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.045, 5, 12, Math.PI * 1.15), goldMat), isGhost);
        bow.rotation.y = Math.PI / 2;
        bow.rotation.z = -Math.PI * 0.58;
        bow.position.set(0, -0.32, 0.3);
        leftArm.add(bow);
        // Drawn arrow on weapon
        const arrow = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.72, 4), accentMat), isGhost);
        arrow.rotation.x = Math.PI / 2;
        arrow.position.set(-0.08, -0.32, 0.36);
        weapon.add(arrow);
        break;
      }

      case 'light_cleric': {
        isFloating = true;
        buildLegs(boneMat, goldMat, 0.38);
        const robe = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.42, 0.92, 8), boneMat), isGhost);
        robe.position.y = 0.16;
        torso.add(robe);
        const stole = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.8, 0.36), primaryMat), isGhost);
        stole.position.y = 0.28;
        torso.add(stole);
        const face = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.19, 0), paleSkinMat), isGhost);
        face.position.y = 0.1;
        head.add(face);
        // Radiant Sun Halo
        const halo = addShadow(new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.035, 6, 16), goldMat), isGhost);
        halo.position.set(0, 0.18, -0.18);
        head.add(halo);
        buildArms(boneMat, paleSkinMat, 0.13);
        // Sun staff
        const pole = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.45, 6), goldMat), isGhost);
        pole.position.set(0, -0.1, 0.24);
        weapon.add(pole);
        staffOrb = addShadow(new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), accentMat), isGhost);
        staffOrb.position.set(0, 0.68, 0.24);
        weapon.add(staffOrb);
        break;
      }

      case 'light_griffin': {
        isWinged = true;
        isFloating = true;
        buildLegs(goldMat, darkIronMat, 0.46);
        const chest = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.64, 0.34), goldMat), isGhost);
        chest.position.y = 0.34;
        torso.add(chest);
        const surcoat = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.68, 0.38), primaryMat), isGhost);
        surcoat.position.y = 0.28;
        torso.add(surcoat);
        // Eagle-crested helm
        const helm = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), goldMat), isGhost);
        helm.position.y = 0.12;
        head.add(helm);
        const beak = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.26, 4), goldMat), isGhost);
        beak.rotation.x = Math.PI / 2;
        beak.position.set(0, 0.1, 0.24);
        head.add(beak);
        buildArms(steelMat, goldMat, 0.14);
        // Diving Lance
        const lance = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.09, 1.65, 5), accentMat), isGhost);
        lance.rotation.x = Math.PI / 2.2;
        lance.position.set(0, -0.25, 0.68);
        weapon.add(lance);
        // Large articulated feathered wings
        leftWing = buildFeatheredWing(boneMat, goldMat, -1, isGhost);
        leftWing.position.set(-0.24, 0.56, -0.16);
        torso.add(leftWing);
        rightWing = buildFeatheredWing(boneMat, goldMat, 1, isGhost);
        rightWing.position.set(0.24, 0.56, -0.16);
        torso.add(rightWing);
        break;
      }

      case 'dark_orc': {
        buildLegs(darkIronMat, darkIronMat, 0.48);
        const chest = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.68, 0.44), orcSkinMat), isGhost);
        chest.position.y = 0.34;
        torso.add(chest);
        const harness = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.34, 0.46), primaryMat), isGhost);
        harness.position.y = 0.22;
        torso.add(harness);
        for (const sx of [-0.42, 0.42]) {
          const spike = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.38, 5), darkIronMat), isGhost);
          spike.position.set(sx, 0.66, 0);
          spike.rotation.z = sx > 0 ? -0.5 : 0.5;
          torso.add(spike);
        }
        // Tusked orc head
        const orcHead = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.36, 0.36), orcSkinMat), isGhost);
        orcHead.position.y = 0.1;
        head.add(orcHead);
        const jaw = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.22), darkIronMat), isGhost);
        jaw.position.set(0, -0.04, 0.14);
        head.add(jaw);
        for (const sx of [-0.1, 0.1]) {
          const tusk = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.14, 4), boneMat), isGhost);
          tusk.position.set(sx, 0.04, 0.22);
          head.add(tusk);
        }
        buildArms(orcSkinMat, orcSkinMat, 0.19);
        // Huge double battle axe
        const shaft = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.35, 5), woodMat), isGhost);
        shaft.position.set(0, -0.32, 0.42);
        shaft.rotation.x = Math.PI / 2.4;
        weapon.add(shaft);
        const axeHead1 = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.54, 0.38), steelMat), isGhost);
        axeHead1.position.set(0, -0.1, 0.85);
        axeHead1.rotation.x = Math.PI / 2.4;
        weapon.add(axeHead1);
        const axeEdge = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.58, 0.1), accentMat), isGhost);
        axeEdge.position.set(0, -0.05, 1.04);
        axeEdge.rotation.x = Math.PI / 2.4;
        weapon.add(axeEdge);
        break;
      }

      case 'dark_bomber': {
        hips.position.y = 0.42;
        buildLegs(primaryMat, darkIronMat, 0.36);
        const chest = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.48, 0.3), primaryMat), isGhost);
        chest.position.y = 0.26;
        torso.add(chest);
        // Powder barrel backpack
        const barrel = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.46, 8), woodMat), isGhost);
        barrel.position.set(0, 0.34, -0.28);
        torso.add(barrel);
        // Goblin head + pointed ears + brass goggles
        head.position.y = 0.58;
        const gHead = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), goblinSkinMat), isGhost);
        gHead.position.y = 0.1;
        head.add(gHead);
        for (const sx of [-0.26, 0.26]) {
          const ear = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.24, 4), goblinSkinMat), isGhost);
          ear.position.set(sx, 0.1, 0);
          ear.rotation.z = sx > 0 ? -Math.PI / 2.2 : Math.PI / 2.2;
          head.add(ear);
        }
        const goggles = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.11, 0.12), goldMat), isGhost);
        goggles.position.set(0, 0.15, 0.19);
        head.add(goggles);
        buildArms(goblinSkinMat, goblinSkinMat, 0.12);
        // Sputtering iron bomb in right hand
        const bomb = addShadow(new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), darkIronMat), isGhost);
        bomb.position.set(0, -0.35, 0.26);
        weapon.add(bomb);
        staffOrb = addShadow(new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), accentMat), isGhost);
        staffOrb.position.set(0, -0.14, 0.28);
        weapon.add(staffOrb);
        break;
      }

      case 'dark_warlock': {
        buildLegs(clothDarkMat, darkIronMat, 0.44);
        const robe = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.46, 0.92, 6), clothDarkMat), isGhost);
        robe.position.y = 0.18;
        torso.add(robe);
        const mantle = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.28, 0.4), primaryMat), isGhost);
        mantle.position.y = 0.56;
        torso.add(mantle);
        // Horned demon hood
        const hood = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), darkIronMat), isGhost);
        hood.position.y = 0.1;
        head.add(hood);
        for (const sx of [-0.18, 0.18]) {
          const horn = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.44, 5), accentMat), isGhost);
          horn.position.set(sx, 0.3, 0.02);
          horn.rotation.z = sx > 0 ? -0.45 : 0.45;
          horn.rotation.x = 0.2;
          head.add(horn);
        }
        buildArms(clothDarkMat, darkIronMat, 0.13);
        const staff = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.5, 5), darkIronMat), isGhost);
        staff.position.set(0, -0.08, 0.24);
        weapon.add(staff);
        staffOrb = addShadow(new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), accentMat), isGhost);
        staffOrb.position.set(0, 0.72, 0.24);
        weapon.add(staffOrb);
        break;
      }

      case 'dark_rider': {
        isMounted = true;
        hips.position.y = 0.85;
        // Sculpted low-poly warhorse underneath
        const horseBody = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.46, 1.25), darkIronMat), isGhost);
        horseBody.position.set(0, -0.18, 0);
        hips.add(horseBody);
        const barding = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.34, 0.88), primaryMat), isGhost);
        barding.position.set(0, -0.12, 0.06);
        hips.add(barding);
        const neck = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.56, 0.34), darkIronMat), isGhost);
        neck.position.set(0, 0.14, 0.58);
        neck.rotation.x = 0.38;
        hips.add(neck);
        const hHead = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, 0.44), darkIronMat), isGhost);
        hHead.position.set(0, 0.34, 0.82);
        hHead.rotation.x = 0.2;
        hips.add(hHead);
        const hEyes = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, 0.08), accentMat), isGhost);
        hEyes.position.set(0, 0.38, 0.94);
        hips.add(hEyes);
        // 4 articulated galloping horse legs
        mountLegs = [];
        for (const [lx, lz] of [[-0.2, 0.44], [0.2, 0.44], [-0.2, -0.44], [0.2, -0.44]]) {
          const legPivot = new THREE.Group();
          legPivot.position.set(lx, -0.35, lz);
          const legMesh = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.55, 0.14), darkIronMat), isGhost);
          legMesh.position.y = -0.25;
          legPivot.add(legMesh);
          hips.add(legPivot);
          mountLegs.push(legPivot);
        }
        // Chaos Rider seated on top
        torso.position.y = 0.14;
        const rChest = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.56, 0.34), primaryMat), isGhost);
        rChest.position.y = 0.28;
        torso.add(rChest);
        const rHelm = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), darkIronMat), isGhost);
        rHelm.position.y = 0.08;
        head.position.y = 0.65;
        head.add(rHelm);
        for (const sx of [-0.16, 0.16]) {
          const horn = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.3, 4), accentMat), isGhost);
          horn.position.set(sx, 0.26, 0);
          horn.rotation.z = sx > 0 ? -0.45 : 0.45;
          head.add(horn);
        }
        buildArms(darkIronMat, steelMat, 0.14);
        const lance = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.09, 1.9, 5), accentMat), isGhost);
        lance.rotation.x = Math.PI / 2;
        lance.position.set(0, -0.26, 0.85);
        weapon.add(lance);
        cape = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.72, 0.06), primaryMat), isGhost);
        cape.position.set(0, 0.26, -0.24);
        cape.rotation.x = 0.45;
        torso.add(cape);
        break;
      }

      case 'undead_golem': {
        const stoneMat = makeMat(0x526058, { roughness: 0.92, isGhost, flashList });
        hips.position.y = 0.6;
        buildLegs(stoneMat, darkIronMat, 0.56);
        // Hulking asymmetric stone torso
        const hulk = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.56, 0), stoneMat), isGhost);
        hulk.scale.set(1.15, 0.95, 0.85);
        hulk.position.y = 0.38;
        torso.add(hulk);
        // Glowing necromantic core rune
        const core = addShadow(new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), accentMat), isGhost);
        core.position.set(0, 0.38, 0.42);
        torso.add(core);
        // Floating shoulder boulders
        for (const sx of [-0.56, 0.56]) {
          const rock = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.26, 0), stoneMat), isGhost);
          rock.position.set(sx, 0.68, 0);
          torso.add(rock);
        }
        const gHead = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 0.32), boneMat), isGhost);
        gHead.position.y = 0.14;
        head.position.y = 0.78;
        head.add(gHead);
        const gEyes = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.08), accentMat), isGhost);
        gEyes.position.set(0, 0.16, 0.15);
        head.add(gEyes);
        leftArm.position.set(-0.56, 0.56, 0);
        rightArm.position.set(0.56, 0.56, 0);
        buildArms(stoneMat, stoneMat, 0.24);
        const club = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.75, 0.26), darkIronMat), isGhost);
        club.position.set(0, -0.45, 0.3);
        club.rotation.x = Math.PI / 2.6;
        weapon.add(club);
        break;
      }

      case 'undead_crossbow': {
        buildLegs(boneMat, darkIronMat);
        const rib = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.58, 0.26), primaryMat), isGhost);
        rib.position.y = 0.3;
        torso.add(rib);
        const skull = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.21, 0), boneMat), isGhost);
        skull.position.y = 0.1;
        head.add(skull);
        const hood = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.4, 6), clothDarkMat), isGhost);
        hood.position.set(0, 0.24, -0.05);
        head.add(hood);
        buildArms(boneMat, boneMat, 0.11);
        // Heavy Crossbow
        const stock = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.72), woodMat), isGhost);
        stock.position.set(0, -0.32, 0.32);
        weapon.add(stock);
        const prod = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.08, 0.1), steelMat), isGhost);
        prod.position.set(0, -0.32, 0.58);
        weapon.add(prod);
        const boltTip = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.22, 4), accentMat), isGhost);
        boltTip.rotation.x = Math.PI / 2;
        boltTip.position.set(0, -0.28, 0.72);
        weapon.add(boltTip);
        break;
      }

      case 'undead_lich': {
        isFloating = true;
        hips.position.y = 0.78;
        // Tattered floating shroud (NO legs!)
        const shroud = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.48, 1.15, 7), clothDarkMat), isGhost);
        shroud.position.y = 0.06;
        torso.add(shroud);
        const mantle = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.28, 0.38), primaryMat), isGhost);
        mantle.position.y = 0.5;
        torso.add(mantle);
        const skull = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), boneMat), isGhost);
        skull.position.y = 0.1;
        head.add(skull);
        const lEyes = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.06, 0.1), accentMat), isGhost);
        lEyes.position.set(0, 0.12, 0.16);
        head.add(lEyes);
        // Jagged frost crown
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2;
          const sp = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.28, 4), accentMat), isGhost);
          sp.position.set(Math.sin(a) * 0.18, 0.32, Math.cos(a) * 0.18);
          head.add(sp);
        }
        buildArms(clothDarkMat, boneMat, 0.12);
        const scepter = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.5, 5), boneMat), isGhost);
        scepter.position.set(0, -0.05, 0.24);
        weapon.add(scepter);
        staffOrb = addShadow(new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), accentMat), isGhost);
        staffOrb.position.set(0, 0.76, 0.24);
        weapon.add(staffOrb);
        // Orbiting arcane rings below shroud
        hoverRings = new THREE.Group();
        hoverRings.position.y = -0.45;
        const r1 = new THREE.Mesh(
          new THREE.TorusGeometry(0.56, 0.035, 5, 18),
          new THREE.MeshBasicMaterial({ color: accentColor, transparent: true, opacity: isGhost ? 0.2 : 0.75 }),
        );
        r1.rotation.x = Math.PI / 2;
        hoverRings.add(r1);
        hips.add(hoverRings);
        break;
      }

      case 'light_catapult': {
        // Stylized low-poly wooden siege catapult on 4 wheels
        hips.position.y = 0.42;
        const chassis = addShadow(new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.26, 1.38), woodMat), isGhost);
        torso.add(chassis);
        for (const [wx, wz] of [[-0.6, 0.46], [0.6, 0.46], [-0.6, -0.46], [0.6, -0.46]]) {
          const wh = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.14, 8), darkIronMat), isGhost);
          wh.rotation.z = Math.PI / 2;
          wh.position.set(wx, -0.08, wz);
          torso.add(wh);
        }
        // Frame uprights
        for (const sx of [-0.42, 0.42]) {
          const post = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.88, 0.18), woodMat), isGhost);
          post.position.set(sx, 0.52, 0.12);
          torso.add(post);
        }
        const trimBar = addShadow(new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.14, 0.18), primaryMat), isGhost);
        trimBar.position.set(0, 0.94, 0.12);
        torso.add(trimBar);
        // Throwing arm + glowing stone payload attached to rightArm for recoil animation
        rightArm.position.set(0, 0.35, 0.0);
        const beam = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 1.35), woodMat), isGhost);
        beam.position.set(0, 0.38, -0.35);
        beam.rotation.x = 0.42;
        rightArm.add(beam);
        const rock = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.28, 0), accentMat), isGhost);
        rock.position.set(0, 0.62, -0.82);
        rightArm.add(rock);
        break;
      }

      case 'light_archangel': {
        isWinged = true;
        isFloating = true;
        hips.position.y = 0.85;
        const robe = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.46, 0.96, 8), boneMat), isGhost);
        robe.position.y = 0.14;
        torso.add(robe);
        const plate = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.62, 0.38), goldMat), isGhost);
        plate.position.y = 0.4;
        torso.add(plate);
        const aHead = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), paleSkinMat), isGhost);
        aHead.position.y = 0.12;
        head.add(aHead);
        const halo = addShadow(new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.045, 6, 18), accentMat), isGhost);
        halo.position.set(0, 0.28, -0.18);
        head.add(halo);
        buildArms(goldMat, boneMat, 0.15);
        const greatsword = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.45, 0.2), accentMat), isGhost);
        greatsword.position.set(0, -0.18, 0.55);
        greatsword.rotation.x = Math.PI / 2.6;
        weapon.add(greatsword);
        leftWing = buildFeatheredWing(boneMat, goldMat, -1, isGhost);
        leftWing.scale.setScalar(1.35);
        leftWing.position.set(-0.26, 0.62, -0.2);
        torso.add(leftWing);
        rightWing = buildFeatheredWing(boneMat, goldMat, 1, isGhost);
        rightWing.scale.setScalar(1.35);
        rightWing.position.set(0.26, 0.62, -0.2);
        torso.add(rightWing);
        break;
      }

      case 'dark_imp_master': {
        buildLegs(clothDarkMat, darkIronMat, 0.45);
        const cloak = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.85, 6), primaryMat), isGhost);
        cloak.position.y = 0.28;
        torso.add(cloak);
        const iHead = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), darkIronMat), isGhost);
        iHead.position.y = 0.1;
        head.add(iHead);
        for (const sx of [-0.15, 0.15]) {
          const horn = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.34, 5), accentMat), isGhost);
          horn.position.set(sx, 0.28, 0);
          horn.rotation.z = sx > 0 ? -0.45 : 0.45;
          head.add(horn);
        }
        buildArms(clothDarkMat, darkIronMat, 0.12);
        const cageStaff = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.4, 5), darkIronMat), isGhost);
        cageStaff.position.set(0, -0.1, 0.22);
        weapon.add(cageStaff);
        staffOrb = addShadow(new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), makeMat(0xf97316, { emissive: 0xea580c, emissiveIntensity: 0.7, isGhost })), isGhost);
        staffOrb.position.set(0, 0.68, 0.22);
        weapon.add(staffOrb);
        break;
      }

      case 'dark_dragon': {
        isWinged = true;
        isFloating = true;
        const scaleMat = makeMat(0x7f1d1d, { roughness: 0.45, metalness: 0.2, isGhost, flashList });
        hips.position.y = 0.92;
        const body = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.62, 1.48), scaleMat), isGhost);
        body.position.y = 0.22;
        torso.add(body);
        const belly = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.28, 1.25), primaryMat), isGhost);
        belly.position.y = -0.02;
        torso.add(belly);
        const tail = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.24, 1.2, 5), scaleMat), isGhost);
        tail.rotation.x = -Math.PI / 2.2;
        tail.position.set(0, 0.12, -1.18);
        torso.add(tail);
        const neck = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.65, 0.42), scaleMat), isGhost);
        neck.position.set(0, 0.62, 0.68);
        neck.rotation.x = 0.4;
        torso.add(neck);
        head.position.set(0, 0.95, 0.95);
        const dHead = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.32, 0.62), scaleMat), isGhost);
        head.add(dHead);
        const dEyes = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.08, 0.12), accentMat), isGhost);
        dEyes.position.set(0, 0.08, 0.16);
        head.add(dEyes);
        for (const sx of [-0.18, 0.18]) {
          const horn = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.44, 4), goldMat), isGhost);
          horn.position.set(sx, 0.28, -0.18);
          horn.rotation.x = -0.5;
          head.add(horn);
        }
        leftWing = buildFeatheredWing(clothDarkMat, scaleMat, -1, isGhost);
        leftWing.scale.setScalar(1.45);
        leftWing.position.set(-0.38, 0.46, 0.1);
        torso.add(leftWing);
        rightWing = buildFeatheredWing(clothDarkMat, scaleMat, 1, isGhost);
        rightWing.scale.setScalar(1.45);
        rightWing.position.set(0.38, 0.46, 0.1);
        torso.add(rightWing);
        break;
      }

      case 'undead_necro': {
        buildLegs(clothDarkMat, boneMat, 0.44);
        const robe = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.44, 0.9, 6), clothDarkMat), isGhost);
        robe.position.y = 0.18;
        torso.add(robe);
        const collar = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.24, 0.38), primaryMat), isGhost);
        collar.position.y = 0.54;
        torso.add(collar);
        const skull = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.21, 0), boneMat), isGhost);
        skull.position.y = 0.1;
        head.add(skull);
        const nHood = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.46, 6), primaryMat), isGhost);
        nHood.position.set(0, 0.26, -0.05);
        head.add(nHood);
        buildArms(clothDarkMat, boneMat, 0.12);
        const scythe = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.55, 5), boneMat), isGhost);
        scythe.position.set(0, -0.05, 0.24);
        weapon.add(scythe);
        staffOrb = addShadow(new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), accentMat), isGhost);
        staffOrb.position.set(0, 0.72, 0.24);
        weapon.add(staffOrb);
        break;
      }

      case 'undead_dragon': {
        isWinged = true;
        isFloating = true;
        hips.position.y = 0.9;
        const spine = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.52, 1.52), boneMat), isGhost);
        spine.position.y = 0.2;
        torso.add(spine);
        const glowCore = addShadow(new THREE.Mesh(new THREE.OctahedronGeometry(0.34, 0), accentMat), isGhost);
        glowCore.position.set(0, 0.25, 0.12);
        torso.add(glowCore);
        const tail = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.2, 1.25, 5), boneMat), isGhost);
        tail.rotation.x = -Math.PI / 2.2;
        tail.position.set(0, 0.12, -1.2);
        torso.add(tail);
        const neck = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.62, 0.36), boneMat), isGhost);
        neck.position.set(0, 0.58, 0.68);
        neck.rotation.x = 0.38;
        torso.add(neck);
        head.position.set(0, 0.92, 0.95);
        const skull = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.3, 0.6), boneMat), isGhost);
        head.add(skull);
        const bEyes = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.08, 0.1), accentMat), isGhost);
        bEyes.position.set(0, 0.08, 0.16);
        head.add(bEyes);
        leftWing = buildFeatheredWing(primaryMat, boneMat, -1, isGhost);
        leftWing.scale.setScalar(1.4);
        leftWing.position.set(-0.34, 0.45, 0.08);
        torso.add(leftWing);
        rightWing = buildFeatheredWing(primaryMat, boneMat, 1, isGhost);
        rightWing.scale.setScalar(1.4);
        rightWing.position.set(0.34, 0.45, 0.08);
        torso.add(rightWing);
        break;
      }

      case 'light_angel': {
        buildLegs(primaryMat, steelMat);
        const robe = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.36, 0.85, 6), primaryMat), isGhost);
        robe.position.y = 0.25;
        torso.add(robe);
        const hood = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.5, 6), primaryMat), isGhost);
        hood.position.y = 0.14;
        head.add(hood);
        const halo = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.03, 6, 16), goldMat);
        halo.position.set(0, 0.35, -0.08);
        head.add(halo);
        buildArms(steelMat, primaryMat, 0.12);
        const sword = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.05, 0.12), goldMat), isGhost);
        sword.position.set(0, -0.3, 0.45);
        sword.rotation.x = Math.PI / 2.2;
        weapon.add(sword);
        leftWing = buildFeatheredWing(primaryMat, goldMat, -1, isGhost);
        leftWing.position.set(-0.22, 0.5, -0.2);
        torso.add(leftWing);
        rightWing = buildFeatheredWing(primaryMat, goldMat, 1, isGhost);
        rightWing.position.set(0.22, 0.5, -0.2);
        torso.add(rightWing);
        break;
      }

      case 'light_titan': {
        buildLegs(steelMat, goldMat);
        const chest = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.86, 0.54), steelMat), isGhost);
        chest.position.y = 0.4;
        torso.add(chest);
        const helm = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.27, 0.36, 8), goldMat), isGhost);
        helm.position.y = 0.12;
        head.add(helm);
        const crest = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.28, 0.46), goldMat), isGhost);
        crest.position.set(0, 0.36, -0.02);
        head.add(crest);
        buildArms(steelMat, goldMat, 0.18);
        const orb = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.22, 0),
          makeMat(0x38bdf8, { emissive: 0x38bdf8, emissiveIntensity: 1.5, isGhost }),
        );
        orb.position.set(0, -0.45, 0.22);
        leftArm.add(orb);
        break;
      }

      case 'dark_efreet': {
        const tail = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.95, 8), makeMat(0xf97316, { emissive: 0xea580c, emissiveIntensity: 0.9, isGhost })), isGhost);
        tail.rotation.x = Math.PI;
        tail.position.y = 0.42;
        hips.add(tail);
        const chest = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.24, 0.66, 7), makeMat(0xdc2626, { emissive: 0x991b1b, emissiveIntensity: 0.3, isGhost })), isGhost);
        chest.position.y = 0.36;
        torso.add(chest);
        const eHead = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), makeMat(0xdc2626, { isGhost })), isGhost);
        eHead.position.y = 0.12;
        head.add(eHead);
        buildArms(makeMat(0xdc2626, { isGhost }), goldMat, 0.14);
        const scimitar = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.95, 0.16), makeMat(0xfbbf24, { emissive: 0xf97316, emissiveIntensity: 1.1, isGhost })), isGhost);
        scimitar.position.set(0, -0.35, 0.38);
        scimitar.rotation.x = Math.PI / 2.2;
        weapon.add(scimitar);
        break;
      }

      case 'dark_devil': {
        buildLegs(makeMat(0x991b1b, { isGhost }), darkIronMat);
        const plate = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.78, 0.46), darkIronMat), isGhost);
        plate.position.y = 0.36;
        torso.add(plate);
        const dHead = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), makeMat(0xb91c1c, { isGhost })), isGhost);
        dHead.position.y = 0.12;
        head.add(dHead);
        for (const sx of [-1, 1]) {
          const horn = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.38, 5), darkIronMat), isGhost);
          horn.position.set(sx * 0.18, 0.34, -0.02);
          horn.rotation.z = -sx * 0.45;
          head.add(horn);
        }
        buildArms(darkIronMat, makeMat(0xb91c1c, { isGhost }), 0.16);
        const trident = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.8, 5), darkIronMat), isGhost);
        trident.position.set(0, -0.3, 0.5);
        trident.rotation.x = Math.PI / 2.1;
        weapon.add(trident);
        leftWing = buildFeatheredWing(makeMat(0x450a0a, { isGhost }), darkIronMat, -1, isGhost);
        leftWing.position.set(-0.24, 0.5, -0.2);
        torso.add(leftWing);
        rightWing = buildFeatheredWing(makeMat(0x450a0a, { isGhost }), darkIronMat, 1, isGhost);
        rightWing.position.set(0.24, 0.5, -0.2);
        torso.add(rightWing);
        break;
      }

      case 'undead_death_knight': {
        buildLegs(darkIronMat, darkIronMat);
        const armor = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.74, 0.42), darkIronMat), isGhost);
        armor.position.y = 0.34;
        torso.add(armor);
        const neckFlame = new THREE.Mesh(
          new THREE.ConeGeometry(0.16, 0.38, 6),
          makeMat(0x2dd4bf, { emissive: 0x10b981, emissiveIntensity: 1.5, isGhost }),
        );
        neckFlame.position.y = 0.08;
        head.add(neckFlame);
        buildArms(darkIronMat, boneMat, 0.15);
        const blade = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.25, 0.16), darkIronMat), isGhost);
        blade.position.set(0, -0.32, 0.48);
        blade.rotation.x = Math.PI / 2.2;
        weapon.add(blade);
        const skullHelm = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 0), boneMat), isGhost);
        skullHelm.position.set(0, -0.45, 0.18);
        leftArm.add(skullHelm);
        break;
      }

      case 'undead_wraith': {
        const shroud = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.55, 7), clothDarkMat), isGhost);
        shroud.position.y = 0.55;
        hips.add(shroud);
        const hood = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.52, 6), clothDarkMat), isGhost);
        hood.position.y = 0.16;
        head.add(hood);
        const eyes = new THREE.Mesh(
          new THREE.BoxGeometry(0.2, 0.06, 0.08),
          makeMat(0x22d3ee, { emissive: 0x22d3ee, emissiveIntensity: 1.8, isGhost }),
        );
        eyes.position.set(0, 0.12, 0.18);
        head.add(eyes);
        buildArms(clothDarkMat, boneMat, 0.13);
        const scytheShaft = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.0, 5), darkIronMat), isGhost);
        scytheShaft.position.set(0, -0.2, 0.48);
        scytheShaft.rotation.x = Math.PI / 2.1;
        weapon.add(scytheShaft);
        const scytheBlade = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.14, 0.06), makeMat(0x67e8f9, { emissive: 0x0891b2, emissiveIntensity: 0.9, isGhost })), isGhost);
        scytheBlade.position.set(-0.3, 0.72, 0.52);
        weapon.add(scytheBlade);
        break;
      }

      case 'undead_vampire':
      default: {
        buildLegs(clothDarkMat, darkIronMat);
        const coat = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.38, 0.74, 6), primaryMat), isGhost);
        coat.position.y = 0.28;
        torso.add(coat);
        // High aristocratic Dracula collar
        const collar = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.26, 0.32, 6, 1, true, Math.PI * 0.25, Math.PI * 1.5), clothDarkMat), isGhost);
        collar.rotation.y = Math.PI;
        collar.position.set(0, 0.68, -0.04);
        torso.add(collar);
        const vHead = addShadow(new THREE.Mesh(new THREE.DodecahedronGeometry(0.21, 0), paleSkinMat), isGhost);
        vHead.position.y = 0.1;
        head.add(vHead);
        const redEyes = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.05, 0.08), makeMat(0xef4444, { emissive: 0xef4444, emissiveIntensity: 0.9, isGhost })), isGhost);
        redEyes.position.set(0, 0.13, 0.18);
        head.add(redEyes);
        buildArms(clothDarkMat, paleSkinMat, 0.13);
        // Twin curved crimson sabers
        const s1 = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.78, 0.12), accentMat), isGhost);
        s1.position.set(0, -0.35, 0.36);
        s1.rotation.x = Math.PI / 2.2;
        weapon.add(s1);
        const s2 = s1.clone();
        leftArm.add(s2);
        // Bat-wing mantle
        cape = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.88, 0.06), clothDarkMat), isGhost);
        cape.position.set(0, 0.24, -0.22);
        cape.rotation.x = 0.24;
        torso.add(cape);
        break;
      }
    }
  }

  // ── 2★ SILVER / 3★ GOLDEN CROWN & BACK BANNER ──────────
  if (star >= 2 && !isSummon && !heroDefId.includes('dragon') && heroDefId !== 'light_catapult') {
    const crownGroup = new THREE.Group();
    crownGroup.position.y = 0.38;
    const crownMat = star === 3 ? goldMat : steelMat;
    const band = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.21, 0.14, 8), crownMat), isGhost);
    crownGroup.add(band);
    const pts = star === 3 ? 5 : 3;
    for (let i = 0; i < pts; i++) {
      const a = (i * Math.PI * 2) / pts;
      const point = addShadow(new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.18, 4), crownMat), isGhost);
      point.position.set(Math.sin(a) * 0.2, 0.13, Math.cos(a) * 0.2);
      crownGroup.add(point);
    }
    head.add(crownGroup);
  }

  // ── STUN STARS (3 orbiting golden stars, hidden until stunned) ──
  const stunStars = new THREE.Group();
  stunStars.position.y = 2.05;
  stunStars.visible = false;
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3;
    const star = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.11, 0),
      new THREE.MeshBasicMaterial({ color: 0xfde047 }),
    );
    star.position.set(Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42);
    stunStars.add(star);
  }
  root.add(stunStars);

  // Dark ink outline shells + larger dramatic scale (×1.28) for dark-fantasy readability!
  if (!isGhost) {
    const outlineMat = new THREE.MeshBasicMaterial({ color: 0x070a12, side: THREE.BackSide });
    const toOutline: THREE.Mesh[] = [];
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        if (m.geometry && !m.userData.isOutline) toOutline.push(m);
      }
    });
    for (const m of toOutline) {
      const shell = new THREE.Mesh(m.geometry, outlineMat);
      shell.scale.setScalar(1.075);
      shell.userData.isOutline = true;
      m.add(shell);
    }
    root.scale.multiplyScalar(isSummon ? 1.15 : 1.28);
  }

  return {
    root,
    hips,
    torso,
    head,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    weapon,
    leftWing,
    rightWing,
    mountLegs,
    cape,
    hoverRings,
    staffOrb,
    stunStars,
    hitFlashMaterials: flashList,
    baseEmissiveColors: flashList.map((m) => m.emissive.getHex()),
    baseEmissiveIntensities: flashList.map((m) => m.emissiveIntensity),
    isFloating,
    isMounted,
    isWinged,
    classId,
    faction,
    heroDefId,
  };
}

function buildFeatheredWing(
  featherMat: THREE.Material,
  trimMat: THREE.Material,
  dir: -1 | 1,
  isGhost: boolean,
): THREE.Group {
  const wg = new THREE.Group();
  // Swept golden upper wing bone arch
  const arch1 = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.14, 0.18), trimMat), isGhost);
  arch1.position.set(dir * 0.28, 0.22, 0);
  arch1.rotation.z = dir * 0.42;
  wg.add(arch1);

  const arch2 = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.11, 0.14), trimMat), isGhost);
  arch2.position.set(dir * 0.82, 0.42, -0.14);
  arch2.rotation.z = dir * 0.08;
  arch2.rotation.y = dir * 0.28;
  wg.add(arch2);

  // Layered primary & secondary sculpted tapered feathers
  const featherShape = new THREE.Shape();
  featherShape.moveTo(0, 0);
  featherShape.quadraticCurveTo(0.09, -0.35, 0.04, -0.95);
  featherShape.lineTo(0, -1.08);
  featherShape.lineTo(-0.04, -0.95);
  featherShape.quadraticCurveTo(-0.09, -0.35, 0, 0);
  const fGeo = new THREE.ExtrudeGeometry(featherShape, { depth: 0.03, bevelEnabled: false });

  for (let i = 0; i < 6; i++) {
    const f = addShadow(new THREE.Mesh(fGeo, featherMat), isGhost);
    const t = i / 5;
    const len = 0.72 + Math.sin(t * Math.PI) * 0.42 + (i > 3 ? 0.18 : 0);
    f.scale.set(1.05 - t * 0.18, len, 1);
    f.position.set(dir * (0.2 + i * 0.18), 0.28 + Math.sin(t * Math.PI * 0.65) * 0.22, -0.05 - i * 0.05);
    f.rotation.z = dir * (0.2 + i * 0.14);
    f.rotation.y = dir * (0.14 + i * 0.08);
    f.rotation.x = 0.18;
    wg.add(f);
  }
  return wg;
}

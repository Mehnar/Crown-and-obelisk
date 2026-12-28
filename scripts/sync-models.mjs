import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const modelsDir = path.join(rootDir, 'packages', 'client', 'public', 'models');
const animsDir = path.join(modelsDir, 'anims');
const manifestPath = path.join(modelsDir, 'manifest.json');

const EXPECTED_HERO_AND_SUMMON_IDS = [
  'light_paladin',
  'light_archer',
  'light_cleric',
  'light_griffin',
  'light_catapult',
  'light_archangel',
  'light_angel',
  'light_titan',
  'dark_orc',
  'dark_imp_master',
  'dark_bomber',
  'dark_rider',
  'dark_warlock',
  'dark_dragon',
  'dark_efreet',
  'dark_devil',
  'undead_crossbow',
  'undead_necro',
  'undead_vampire',
  'undead_golem',
  'undead_lich',
  'undead_dragon',
  'undead_death_knight',
  'undead_wraith',
  'summon_imp',
  'summon_skeleton',
];

const EXPECTED_ENV_IDS = [
  'castle_light',
  'castle_dark',
  'castle_undead',
  'obelisk',
  'tower',
  'obs_tree',
  'obs_rock',
  'obs_pillar',
];

fs.mkdirSync(modelsDir, { recursive: true });
fs.mkdirSync(animsDir, { recursive: true });

let existingModels = {};
if (fs.existsSync(manifestPath)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (parsed && typeof parsed.models === 'object' && parsed.models !== null) {
      existingModels = parsed.models;
    }
  } catch (err) {
    console.warn(`Warning: failed to parse existing manifest.json (${err.message}), rebuilding cleanly.`);
  }
}

const rawModelFiles = fs
  .readdirSync(modelsDir)
  .filter((name) => /\.(glb|fbx)$/i.test(name))
  .sort();

const availableFiles = new Set(rawModelFiles);

// Prefer .glb over .fbx when both exist for the same asset id
const chosenById = new Map();
for (const file of rawModelFiles) {
  const id = file.replace(/\.(glb|fbx)$/i, '');
  const isGlb = /\.glb$/i.test(file);
  if (!chosenById.has(id) || isGlb) {
    chosenById.set(id, file);
  }
}

const preserveFields = (prev, file) => {
  const entry = {
    file,
    scale: typeof prev?.scale === 'number' ? prev.scale : 1.0,
    rotationY: typeof prev?.rotationY === 'number' ? prev.rotationY : 0,
    yOffset: typeof prev?.yOffset === 'number' ? prev.yOffset : 0,
  };
  if (typeof prev?.tint === 'string') entry.tint = prev.tint;
  if (typeof prev?.emissiveTint === 'string') entry.emissiveTint = prev.emissiveTint;
  if (typeof prev?.emissiveIntensity === 'number') entry.emissiveIntensity = prev.emissiveIntensity;
  if (prev?.wings === 'angel' || prev?.wings === 'demon') entry.wings = prev.wings;
  if (typeof prev?.animStyle === 'string') entry.animStyle = prev.animStyle;
  return entry;
};

const nextModelsMap = new Map();

// Keep alias entries whose referenced file still exists on disk
for (const [id, prev] of Object.entries(existingModels)) {
  if (prev?.file && availableFiles.has(prev.file)) {
    nextModelsMap.set(id, preserveFields(prev, prev.file));
  }
}

// Add any disk files whose basename id is not already mapped
for (const [id, file] of chosenById.entries()) {
  if (!nextModelsMap.has(id)) {
    nextModelsMap.set(id, preserveFields(existingModels[id], file));
  }
}

const nextModels = Object.fromEntries(
  [...nextModelsMap.entries()].sort((a, b) => a[0].localeCompare(b[0])),
);

const animFiles = fs
  .readdirSync(animsDir)
  .filter((name) => /\.(glb|fbx)$/i.test(name))
  .sort();

const animById = new Map();
for (const file of animFiles) {
  const id = file.replace(/\.(glb|fbx)$/i, '');
  const isGlb = /\.glb$/i.test(file);
  if (!animById.has(id) || isGlb) {
    animById.set(id, `anims/${file}`);
  }
}
const nextAnims = Object.fromEntries([...animById.entries()].sort((a, b) => a[0].localeCompare(b[0])));

const out = { models: nextModels, anims: nextAnims };
fs.writeFileSync(manifestPath, `${JSON.stringify(out, null, 2)}\n`, 'utf8');

const foundIds = new Set(Object.keys(nextModels));
const missingHeroes = EXPECTED_HERO_AND_SUMMON_IDS.filter((id) => !foundIds.has(id));
const foundEnv = EXPECTED_ENV_IDS.filter((id) => foundIds.has(id));

console.log(
  `Synced ${Object.keys(nextModels).length} model entry/entries (${rawModelFiles.length} file(s)) and ${Object.keys(nextAnims).length} shared anim(s) into packages/client/public/models/manifest.json`,
);
if (Object.keys(nextModels).length > 0) {
  console.log(`  Models: ${Object.entries(nextModels).map(([id, m]) => `${id} (${m.file})`).join(', ')}`);
}
if (Object.keys(nextAnims).length > 0) {
  console.log(`  Shared anims: ${Object.keys(nextAnims).join(', ')}`);
}
console.log(
  `  Heroes & summons: ${EXPECTED_HERO_AND_SUMMON_IDS.length - missingHeroes.length}/${EXPECTED_HERO_AND_SUMMON_IDS.length}` +
    (missingHeroes.length > 0 ? ` (missing: ${missingHeroes.join(', ')})` : ' (complete!)'),
);
console.log(`  Environment props: ${foundEnv.length}/${EXPECTED_ENV_IDS.length}`);

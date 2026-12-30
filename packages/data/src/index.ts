export * from './types.js';
export * from './heroes.data.js';
export * from './synergies.data.js';
export * from './artifacts.data.js';
export * from './spells.data.js';
export * from './balance.data.js';
export * from './mapObjects.data.js';
export * from './citadels.data.js';

import { HEROES } from './heroes.data.js';
import { SYNERGIES } from './synergies.data.js';
import { ARTIFACTS } from './artifacts.data.js';
import { SPELLS } from './spells.data.js';
import { MAP_OBJECTS } from './mapObjects.data.js';
import type { ArtifactDef, CitadelFactionId, ClassId, FactionId, HeroDef, MapObjectDef, MapObjectKind, SpellDef, SynergyDef } from './types.js';

export const HERO_MAP: Record<string, HeroDef> = Object.fromEntries(HEROES.map((h) => [h.id, h]));
export const SYNERGY_MAP: Record<string, SynergyDef> = Object.fromEntries(SYNERGIES.map((s) => [s.id, s]));
export const ARTIFACT_MAP: Record<string, ArtifactDef> = Object.fromEntries(ARTIFACTS.map((a) => [a.id, a]));
export const MAP_OBJECT_MAP: Record<MapObjectKind, MapObjectDef> = Object.fromEntries(
  MAP_OBJECTS.map((o) => [o.id, o]),
) as Record<MapObjectKind, MapObjectDef>;
export const SPELL_BY_FACTION: Record<CitadelFactionId, SpellDef> = Object.fromEntries(
  SPELLS.map((sp) => [sp.faction, sp]),
) as Record<CitadelFactionId, SpellDef>;

export const FACTION_NAMES: Record<FactionId, string> = {
  light: 'Союз Света',
  dark: 'Легион Падших',
  undead: 'Орда Нежити',
};

export const CLASS_NAMES: Record<ClassId, string> = {
  tank: 'Танк',
  ranged: 'Стрелок',
  mage: 'Маг',
  assassin: 'Убийца',
  summoner: 'Призыватель',
  siege: 'Осадник',
};

export const ROUTE_NAMES: Record<'center' | 'left' | 'right' | 'guard', string> = {
  center: 'Центр',
  left: 'Левый',
  right: 'Правый',
  guard: 'Охрана',
};

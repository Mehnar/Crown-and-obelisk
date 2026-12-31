import { describe, expect, it } from 'vitest';
import { ARTIFACTS, HEROES } from '@crown/data';
import {
  buildBattleFrame,
  castGuildSpell,
  createBattleState,
  issueSquadOrder,
  stepBattle,
} from '../combat.js';
import { generateArenaMap } from '../map.js';
import { MatchEngine } from '../match.js';
import { SeededRng } from '../rng.js';

describe('Full V2 Feature Coverage (24 Heroes, 96 Evolution Branches, 9 Doctrines, 6 Items, 4x3 Maps)', () => {
  it('simulates all 24 heroes at 3★ across both A/A and B/B evolution paths without NaN', () => {
    expect(HEROES.length).toBe(24);
    for (const def of HEROES) {
      for (const branch of ['branchA', 'branchB'] as const) {
        const engine = new MatchEngine(
          [
            { id: 'p1', name: 'Hero', isBot: false },
            { id: 'p2', name: 'Dummy', isBot: false },
          ],
          500 + def.tier,
        );
        const p1 = engine.getPlayer('p1')!;
        const p2 = engine.getPlayer('p2')!;
        p1.heroes = [
          {
            uid: 'u1',
            defId: def.id,
            star: 3,
            slotIndex: 0,
            benchIndex: null,
            route: 'center',
            tier2Branch: branch,
            tier3Branch: branch,
            artifactId: null,
            investedGold: def.cost * 9,
            purchasedThisRound: false,
          },
        ];
        p2.heroes = [
          {
            uid: 'u2',
            defId: 'light_paladin',
            star: 2,
            slotIndex: 0,
            benchIndex: null,
            route: 'center',
            tier2Branch: 'branchA',
            tier3Branch: null,
            artifactId: null,
            investedGold: 3,
            purchasedThisRound: false,
          },
        ];
        const rng = new SeededRng(42);
        const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
        for (let t = 0; t < 200 && !battle.finished; t++) {
          stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
        }
        const frame = buildBattleFrame(battle);
        for (const u of frame.units) {
          expect(Number.isFinite(u.x)).toBe(true);
          expect(Number.isFinite(u.z)).toBe(true);
          expect(Number.isFinite(u.hp)).toBe(true);
        }
        expect(frame.damageStats.length).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('activates all 9 doctrines and all 6 hero items cleanly', () => {
    const doctrines = ARTIFACTS.filter((a) => a.kind === 'doctrine').map((a) => a.id);
    const items = ARTIFACTS.filter((a) => a.kind === 'item').map((a) => a.id);
    expect(doctrines.length).toBe(9);
    expect(items.length).toBe(6);

    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'Relic', isBot: false },
        { id: 'p2', name: 'Foe', isBot: false },
      ],
      555,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p1.townHallLevel = 6;
    p1.doctrines = [...doctrines];
    p1.heroes = items.map((artId, idx) => ({
      uid: `a_${idx}`,
      defId: HEROES[idx * 3].id,
      star: 2,
      slotIndex: idx,
      benchIndex: null,
      route: 'center',
      tier2Branch: 'branchA',
      tier3Branch: null,
      artifactId: artId,
      investedGold: 4,
      purchasedThisRound: false,
    }));
    p2.heroes = [
      {
        uid: 'foe_1',
        defId: 'dark_dragon',
        star: 2,
        slotIndex: 0,
        benchIndex: null,
        route: 'center',
        tier2Branch: 'branchA',
        tier3Branch: null,
        artifactId: null,
        investedGold: 15,
        purchasedThisRound: false,
      },
    ];
    const rng = new SeededRng(555);
    const battle = createBattleState(2, engine.state.players, engine.state.map, rng);
    for (let t = 0; t < 160 && !battle.finished; t++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    }
    const frame = buildBattleFrame(battle);
    expect(frame.units.every((u) => Number.isFinite(u.hp) && Number.isFinite(u.x))).toBe(true);
  });

  it('casts all 4 Citadel Global Spells and Squad Order and generates 3-zone 15-slot grids for 2-4 players', () => {
    for (const faction of ['light', 'dark', 'undead', 'arcane'] as const) {
      const hDef = HEROES.find((h) => h.faction === (faction === 'arcane' ? 'light' : faction))!;
      const engine = new MatchEngine(
        [
          { id: 'p1', name: 'Caster', isBot: false, faction },
          { id: 'p2', name: 'Target', isBot: false, faction: 'light' },
        ],
        88,
      );
      const p1 = engine.getPlayer('p1')!;
      const p2 = engine.getPlayer('p2')!;
      p1.guildLevel = 3;
      p1.heroes = [
        { uid: 'c1', defId: hDef.id, star: 2, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: 'branchA', tier3Branch: null, artifactId: null, investedGold: 3, purchasedThisRound: false },
      ];
      p2.heroes = [
        { uid: 't1', defId: 'light_paladin', star: 1, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
      ];
      const rng = new SeededRng(88);
      const battle = createBattleState(3, engine.state.players, engine.state.map, rng);

      expect(issueSquadOrder(battle, 'p1', 1, 0, 0).ok).toBe(true);
      battle.controls.p1.spellChargesLeft = 1;
      battle.controls.p1.spellReady = true;
      expect(castGuildSpell(battle, p1, 0, 0).ok).toBe(true);
      const frame = buildBattleFrame(battle);
      expect(frame.events.some((e) => e.type === 'squad_order')).toBe(true);
      expect(frame.events.some((e) => e.type === 'spell_cast')).toBe(true);
    }

    for (const count of [2, 3, 4]) {
      const map = generateArenaMap(count, 2);
      expect(map.corners.length).toBe(count);
      for (const c of map.corners) {
        expect(c.slots.length).toBe(15);
        expect(c.towerPositions.length).toBe(2);
      }
    }
  });

  it('exposes live synergies (active + in-progress), citadelFaction, and spellFaction on PublicEnemyView for hover & spectator mode', () => {
    const engine = new MatchEngine(
      [
        { id: 'spec', name: 'Eliminated', isBot: false, faction: 'arcane' },
        { id: 'p2', name: 'ActiveFoe', isBot: false, faction: 'dark' },
      ],
      1234,
    );
    const spec = engine.getPlayer('spec')!;
    spec.alive = false;
    spec.hp = 0;
    spec.eliminatedAtRound = 3;
    spec.heroes = [];

    const p2 = engine.getPlayer('p2')!;
    p2.heroes = [
      { uid: 'u1', defId: 'dark_orc', star: 1, slotIndex: 0, benchIndex: null, route: 'center', waypoints: [{ kind: 'obelisk' }], tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
      { uid: 'u2', defId: 'dark_bomber', star: 1, slotIndex: 1, benchIndex: null, route: 'center', waypoints: [{ kind: 'obelisk' }], tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
      { uid: 'u3', defId: 'dark_warlock', star: 1, slotIndex: 2, benchIndex: null, route: 'center', waypoints: [{ kind: 'obelisk' }], tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 3, purchasedThisRound: false },
    ];

    const snap = engine.getClientSnapshot('spec');
    expect(snap.self.alive).toBe(false);
    const foeView = snap.players.find((p) => p.id === 'p2')!;
    expect(foeView.citadelFaction).toBe('dark');
    expect(foeView.spellFaction).toBe('dark');
    expect(foeView.dominantFaction).toBe('dark');
    expect(foeView.synergies.some((s) => s.id === 'dark' && s.count === 4 && s.activeTierCount === 3)).toBe(true);
    expect(foeView.synergies.some((s) => s.id === 'tank' && s.count === 1 && s.activeTierCount === null)).toBe(true);
  });
});

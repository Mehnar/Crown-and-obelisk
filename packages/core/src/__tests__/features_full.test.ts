import { describe, expect, it } from 'vitest';
import { ARTIFACTS, SQUADS } from '@crown/data';
import {
  buildBattleFrame,
  castBattleHorn,
  castGuildSpell,
  createBattleState,
  stepBattle,
} from '../combat.js';
import { generateArenaMap } from '../map.js';
import { MatchEngine } from '../match.js';
import { SeededRng } from '../rng.js';

describe('Full Feature Coverage (All 12 Squads, 24 Branches, 12 Artifacts, 3 Spells, 2-4p Maps)', () => {
  it('spawns and simulates every single squad with branchA and branchB without NaN or crashes', () => {
    for (const def of SQUADS) {
      for (const branch of ['branchA', 'branchB'] as const) {
        const engine = new MatchEngine(
          [
            { id: 'p1', name: 'Tester', isBot: false },
            { id: 'p2', name: 'Dummy', isBot: false },
          ],
          1000 + def.name.length,
        );
        const p1 = engine.getPlayer('p1')!;
        const p2 = engine.getPlayer('p2')!;
        p1.squads = [
          {
            uid: 't_sq_1',
            defId: def.id,
            slotIndex: 0,
            benchIndex: null,
            route: 'center',
            branch,
            mastery: true,
            artifactId: null,
            investedGold: def.cost,
            purchasedThisRound: false,
          },
        ];
        p2.squads = [
          {
            uid: 't_sq_2',
            defId: 'light_paladin',
            slotIndex: 0,
            benchIndex: null,
            route: 'center',
            branch: null,
            mastery: false,
            artifactId: null,
            investedGold: 3,
            purchasedThisRound: false,
          },
        ];

        const rng = new SeededRng(42);
        const battle = createBattleState(1, engine.state.players, engine.state.map, rng);

        // Undead crossbow branchB spawns 6 soldiers + 1 commander = 7
        if (def.id === 'undead_crossbow' && branch === 'branchB') {
          expect(battle.units.filter((u) => u.playerId === 'p1').length).toBe(7);
        }

        // Run 12 seconds of real combat (240 ticks)
        for (let t = 0; t < 240 && !battle.finished; t++) {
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

  it('activates all 12 artifacts (6 global relics + 6 commander auras) cleanly in battle', () => {
    const globals = ARTIFACTS.filter((a) => a.kind === 'global').map((a) => a.id);
    const commanders = ARTIFACTS.filter((a) => a.kind === 'commander').map((a) => a.id);
    expect(globals.length).toBe(6);
    expect(commanders.length).toBe(6);

    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'Relic', isBot: false },
        { id: 'p2', name: 'Foe', isBot: false },
      ],
      555,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p1.townHallLevel = 4;
    p1.globalRelics = [...globals];
    p1.squads = commanders.map((artId, idx) => ({
      uid: `a_${idx}`,
      defId: SQUADS[idx % SQUADS.length].id,
      slotIndex: idx,
      benchIndex: null,
      route: 'center',
      branch: 'branchA',
      mastery: false,
      artifactId: artId,
      investedGold: 4,
      purchasedThisRound: false,
    }));
    p2.squads = [
      {
        uid: 'foe_1',
        defId: 'dark_orc',
        slotIndex: 0,
        benchIndex: null,
        route: 'center',
        branch: null,
        mastery: false,
        artifactId: null,
        investedGold: 3,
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

  it('casts all 3 Guild Global Spells and Battle Horn properly', () => {
    for (const faction of ['light', 'dark', 'undead'] as const) {
      const sqDef = SQUADS.find((s) => s.faction === faction)!;
      const engine = new MatchEngine(
        [
          { id: 'p1', name: 'Caster', isBot: false },
          { id: 'p2', name: 'Target', isBot: false },
        ],
        88,
      );
      const p1 = engine.getPlayer('p1')!;
      const p2 = engine.getPlayer('p2')!;
      p1.guildLevel = 3;
      p1.squads = [
        {
          uid: 'c1',
          defId: sqDef.id,
          slotIndex: 0,
          benchIndex: null,
          route: 'center',
          branch: null,
          mastery: false,
          artifactId: null,
          investedGold: 3,
          purchasedThisRound: false,
        },
      ];
      p2.squads = [
        {
          uid: 't1',
          defId: 'light_paladin',
          slotIndex: 0,
          benchIndex: null,
          route: 'center',
          branch: null,
          mastery: false,
          artifactId: null,
          investedGold: 3,
          purchasedThisRound: false,
        },
      ];
      const rng = new SeededRng(88);
      const battle = createBattleState(3, engine.state.players, engine.state.map, rng);

      expect(castBattleHorn(battle, 'p1', 0, 0).ok).toBe(true);
      expect(castBattleHorn(battle, 'p1', 0, 0).ok).toBe(false); // once per round
      expect(castGuildSpell(battle, p1, 0, 0).ok).toBe(true);
      expect(castGuildSpell(battle, p1, 0, 0).ok).toBe(false);

      const frame = buildBattleFrame(battle);
      expect(frame.events.some((e) => e.type === 'horn')).toBe(true);
      expect(frame.events.some((e) => e.type === 'spell_cast')).toBe(true);
      if (faction === 'dark' || faction === 'undead') {
        expect(frame.zones.length).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('generates symmetric rotating maps for 2, 3, and 4 players', () => {
    for (const count of [2, 3, 4]) {
      for (const round of [1, 2, 3]) {
        const map = generateArenaMap(count, round);
        expect(map.corners.length).toBe(count);
        expect(map.obstacles.length).toBeGreaterThanOrEqual(count);
        for (const c of map.corners) {
          expect(c.slots.length).toBe(6);
          expect(c.towerPositions.length).toBe(2);
        }
      }
    }
  });
});

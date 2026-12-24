import { describe, expect, it } from 'vitest';
import { computePlayerSynergies } from '../synergies.js';
import { MatchEngine } from '../match.js';
import { createBattleState, stepBattle } from '../combat.js';
import { SeededRng } from '../rng.js';

describe('Synergies, Artifacts & Commander Death Rule', () => {
  it('activates Fall from Grace cross-faction synergy (Light counts as Undead)', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
      ],
      77,
    );
    const p1 = engine.getPlayer('p1')!;
    p1.townHallLevel = 4;
    p1.squads = [
      {
        uid: 's1',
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
      {
        uid: 's2',
        defId: 'light_archer',
        slotIndex: 1,
        benchIndex: null,
        route: 'center',
        branch: null,
        mastery: false,
        artifactId: null,
        investedGold: 3,
        purchasedThisRound: false,
      },
    ];

    const before = computePlayerSynergies(p1);
    expect(before.factionCounts.light).toBe(2);
    expect(before.factionCounts.undead).toBe(0);
    expect(before.allLifesteal).toBe(0);

    // Equip Fall from Grace relic -> both Light squads also count as Undead (2)!
    p1.globalRelics.push('fall_from_grace');
    const after = computePlayerSynergies(p1);
    expect(after.factionCounts.light).toBe(2);
    expect(after.factionCounts.undead).toBe(2);
    expect(after.allLifesteal).toBeGreaterThan(0);

    // Chaining Chaos Pact -> Light -> Undead -> Dark (2)
    p1.globalRelics.push('chaos_pact');
    const chained = computePlayerSynergies(p1);
    expect(chained.factionCounts.dark).toBe(2);
    expect(chained.allDamageMult).toBeGreaterThan(1);
  });

  it('disables Commander aura and equipped Commander artifact aura when Commander dies', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
      ],
      101,
    );
    const p1 = engine.getPlayer('p1')!;
    p1.squads = [
      {
        uid: 's1',
        defId: 'light_paladin',
        slotIndex: 0,
        benchIndex: null,
        route: 'center',
        branch: null,
        mastery: false,
        artifactId: 'war_drums',
        investedGold: 3,
        purchasedThisRound: false,
      },
    ];

    const battle = createBattleState(1, engine.state.players, engine.state.map);
    const rng = new SeededRng(101);
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);

    const soldier = battle.units.find((u) => u.role === 'soldier')!;
    const commander = battle.units.find((u) => u.role === 'commander')!;
    expect(soldier.frameArmorBonus).toBeGreaterThan(0);
    expect(soldier.frameAtkSpeedMult).toBeGreaterThan(1);

    // Kill the commander directly
    commander.hp = 0;
    commander.alive = false;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);

    expect(soldier.frameArmorBonus).toBe(0);
    expect(soldier.frameAtkSpeedMult).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';
import { computePlayerSynergies } from '../synergies.js';
import { generateArenaMap, getNeighborIndices } from '../map.js';
import { MatchEngine } from '../match.js';
import { createBattleState, stepBattle } from '../combat.js';
import { SeededRng } from '../rng.js';

describe('Unique-Hero Synergies, Doctrines, Auras & Routes', () => {
  it('counts ONLY UNIQUE hero defId with 3/5 faction thresholds (3 = faction-only)', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false, faction: 'dark' },
        { id: 'p2', name: 'Two', isBot: false, faction: 'undead' },
      ],
      77,
    );
    const p1 = engine.getPlayer('p1')!;
    p1.heroes = [
      {
        uid: 'h1',
        defId: 'light_paladin',
        star: 1,
        slotIndex: 0,
        benchIndex: null,
        route: 'center',
        tier2Branch: null,
        tier3Branch: null,
        artifactId: null,
        investedGold: 1,
        purchasedThisRound: false,
      },
      {
        uid: 'h2',
        defId: 'light_paladin',
        star: 1,
        slotIndex: 1,
        benchIndex: null,
        route: 'center',
        tier2Branch: null,
        tier3Branch: null,
        artifactId: null,
        investedGold: 1,
        purchasedThisRound: false,
      },
    ];

    const dup = computePlayerSynergies(p1);
    expect(dup.uniqueHeroCount).toBe(1);
    expect(dup.factionCounts.light).toBe(1);
    expect(dup.classCounts.tank).toBe(1);
    expect(dup.allArmor).toBe(0);
    expect(dup.factionBonuses.light.armor).toBe(0);

    // 2 unique Light heroes (non-Light citadel) do NOT yet activate Light (3)
    p1.heroes[1].defId = 'light_archer';
    const twoUniq = computePlayerSynergies(p1);
    expect(twoUniq.uniqueHeroCount).toBe(2);
    expect(twoUniq.factionCounts.light).toBe(2);
    expect(twoUniq.allArmor).toBe(0);
    expect(twoUniq.factionBonuses.light.armor).toBe(0);

    // With Light citadel emblem (+1), 2 unique Light heroes DO activate Light (3)!
    const lightEmblem = computePlayerSynergies({ ...p1, citadelFaction: 'light' });
    expect(lightEmblem.citadelEmblemActive).toBe(true);
    expect(lightEmblem.factionCounts.light).toBe(3);
    expect(lightEmblem.factionBonuses.light.armor).toBe(20);

    // 3rd unique Light hero activates Light (3) as faction-only bonus!
    p1.heroes.push({
      uid: 'h3',
      defId: 'light_cleric',
      star: 1,
      slotIndex: 2,
      benchIndex: null,
      route: 'center',
      tier2Branch: null,
      tier3Branch: null,
      artifactId: null,
      investedGold: 2,
      purchasedThisRound: false,
    });
    const threeUniq = computePlayerSynergies(p1);
    expect(threeUniq.uniqueHeroCount).toBe(3);
    expect(threeUniq.factionCounts.light).toBe(3);
    expect(threeUniq.allArmor).toBe(0);
    expect(threeUniq.factionBonuses.light.armor).toBe(20);

    // Cross-faction chaining: Fall from Grace + Chaos Pact triggers Undead (3) & Dark (3)
    p1.doctrines.push('fall_from_grace', 'chaos_pact');
    const chained = computePlayerSynergies(p1);
    expect(chained.factionCounts.undead).toBe(3);
    expect(chained.factionCounts.dark).toBe(4); // 3 chained + 1 Dark citadel emblem!
    expect(chained.factionBonuses.undead.lifesteal).toBeGreaterThan(0);
    expect(chained.factionBonuses.dark.damageMult).toBeGreaterThan(0);
  });

  it('maps Left/Right neighbors to match camera view and steers flank route strictly', () => {
    const map = generateArenaMap(3, 1);
    const { left, right } = getNeighborIndices(0, 3);
    expect(map.corners[0].castlePos.z).toBeGreaterThan(0);
    expect(map.corners[left].castlePos.x).toBeLessThan(0);
    expect(map.corners[right].castlePos.x).toBeGreaterThan(0);

    const engine = new MatchEngine(
      [
        { id: 'p0', name: 'Zero', isBot: false },
        { id: 'p1', name: 'LeftFoe', isBot: false },
        { id: 'p2', name: 'RightFoe', isBot: false },
      ],
      202,
    );
    const p0 = engine.getPlayer('p0')!;
    // Place on right squad zone (slotIndex 10, x > 0) and order Squad 3 toward left neighbor castle!
    p0.heroes = [
      {
        uid: 'flanker',
        defId: 'light_griffin',
        star: 1,
        slotIndex: 10,
        benchIndex: null,
        route: 'left',
        tier2Branch: null,
        tier3Branch: null,
        artifactId: null,
        investedGold: 4,
        purchasedThisRound: false,
      },
    ];
    p0.squadOrders[3] = { kind: 'castle', playerIndex: left };
    expect(engine.state.map.corners[0].slots[10].x).toBeGreaterThan(0);

    const rng = new SeededRng(202);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const startX = battle.units[0].x;
    for (let i = 0; i < 20; i++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    }
    expect(battle.units[0].x).toBeLessThan(startX - 2);
  });

  it('applies Blood Contract instantly and disables hero aura on death', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
      ],
      101,
    );
    const p1 = engine.getPlayer('p1')!;
    const hp0 = p1.hp;
    const g0 = p1.gold;
    p1.pendingDraft = { kind: 'doctrine', options: ['blood_contract'] };
    expect(engine.applyPlanningCommand('p1', { type: 'pick_draft_artifact', artifactId: 'blood_contract' }).ok).toBe(true);
    expect(p1.hp).toBe(hp0 - 8);
    expect(p1.gold).toBe(g0 + 14);

    p1.heroes = [
      {
        uid: 'h1',
        defId: 'light_paladin',
        star: 2,
        slotIndex: 0,
        benchIndex: null,
        route: 'center',
        tier2Branch: 'branchA',
        tier3Branch: null,
        artifactId: 'war_drums',
        investedGold: 3,
        purchasedThisRound: false,
      },
      {
        uid: 'h2',
        defId: 'light_archer',
        star: 1,
        slotIndex: 1,
        benchIndex: null,
        route: 'center',
        tier2Branch: null,
        tier3Branch: null,
        artifactId: null,
        investedGold: 1,
        purchasedThisRound: false,
      },
    ];

    const rng = new SeededRng(101);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);

    const paladin = battle.units.find((u) => u.heroUid === 'h1')!;
    const archer = battle.units.find((u) => u.heroUid === 'h2')!;
    expect(archer.frameArmorBonus).toBeGreaterThan(0);
    expect(archer.frameAtkSpeedMult).toBeCloseTo(1.42, 2); // 1 + 0.12 self + 0.30 war_drums

    paladin.hp = 0;
    paladin.alive = false;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);

    expect(archer.frameArmorBonus).toBe(0);
    expect(archer.frameAtkSpeedMult).toBeCloseTo(1.12, 2); // only archer's own aura remains!
  });
});

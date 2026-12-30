import { describe, expect, it } from 'vitest';
import { HERO_MAP } from '@crown/data';
import { MatchEngine } from '../match.js';
import { castBattleHorn, createBattleState, stepBattle } from '../combat.js';
import { SeededRng } from '../rng.js';
import { resolveAutoMerges } from '../shop.js';
import type { HeroInstance } from '../types.js';

function makeHero(
  uid: string,
  defId: string,
  slotIndex: number | null,
  benchIndex: number | null = null,
  overrides: Partial<HeroInstance> = {},
): HeroInstance {
  return {
    uid,
    defId,
    star: 1,
    slotIndex,
    benchIndex,
    route: 'center',
    waypoints: [{ kind: 'obelisk' }],
    squadId: null,
    tier2Branch: null,
    tier3Branch: null,
    artifactId: null,
    investedGold: HERO_MAP[defId]?.cost ?? 1,
    purchasedThisRound: false,
    ...overrides,
  };
}

function createEngine() {
  return new MatchEngine(
    [
      { id: 'p0', name: 'Alice', isBot: false, faction: 'light' },
      { id: 'p1', name: 'Bob', isBot: false, faction: 'dark' },
    ],
    4242,
  );
}

describe('Permanent Squads (1–4) with Shared Routes', () => {
  it('newly bought hero starts unassigned (squadId: null)', () => {
    const engine = createEngine();
    const p = engine.getPlayer('p0')!;
    p.gold = 20;
    const res = engine.applyPlanningCommand('p0', { type: 'buy_hero', shopIndex: 0 });
    expect(res.ok).toBe(true);
    expect(p.heroes.length).toBe(1);
    expect(p.heroes[0].squadId ?? null).toBeNull();
    expect(p.heroes[0].waypoints).toEqual([{ kind: 'obelisk' }]);
  });

  it('adding to an empty squad adopts hero route; adding to non-empty squad inherits squad multi-waypoint route', () => {
    const engine = createEngine();
    const p = engine.getPlayer('p0')!;
    const objId = engine.state.map.mapObjects[0].id;
    const route = [{ kind: 'map_object' as const, objectId: objId }, { kind: 'obelisk' as const }, { kind: 'castle' as const, playerIndex: 1 }];
    p.heroes = [
      makeHero('h1', 'light_paladin', 0, null, { waypoints: route }),
      makeHero('h2', 'light_archer', 1, null, { waypoints: [{ kind: 'guard' }] }),
      makeHero('h3', 'light_cleric', 2, null, { waypoints: [{ kind: 'obelisk' }] }),
    ];

    // Empty squad 2 adopts h1's route
    expect(
      engine.applyPlanningCommand('p0', { type: 'assign_squad', squadId: 2, heroUids: ['h1'], mode: 'add' }).ok,
    ).toBe(true);
    expect(p.heroes[0].squadId).toBe(2);
    expect(p.heroes[0].waypoints).toEqual(route);

    // Non-empty squad 2 propagates its route to h2 and h3
    expect(
      engine.applyPlanningCommand('p0', { type: 'assign_squad', squadId: 2, heroUids: ['h2', 'h3'], mode: 'add' }).ok,
    ).toBe(true);
    expect(p.heroes[1].squadId).toBe(2);
    expect(p.heroes[2].squadId).toBe(2);
    expect(p.heroes[1].waypoints).toEqual(route);
    expect(p.heroes[2].waypoints).toEqual(route);
  });

  it('set mode overwrites squad, detaches removed members (keeping their routes), and unifies new members', () => {
    const engine = createEngine();
    const p = engine.getPlayer('p0')!;
    p.heroes = [
      makeHero('h1', 'light_paladin', 0, null, { squadId: 1, waypoints: [{ kind: 'guard' }] }),
      makeHero('h2', 'light_archer', 1, null, { squadId: 1, waypoints: [{ kind: 'guard' }] }),
      makeHero('h3', 'dark_orc', 2, null, { waypoints: [{ kind: 'castle', playerIndex: 1 }] }),
      makeHero('h4', 'dark_bomber', 3, null, { waypoints: [{ kind: 'obelisk' }] }),
    ];

    expect(
      engine.applyPlanningCommand('p0', { type: 'assign_squad', squadId: 1, heroUids: ['h3', 'h4'], mode: 'set' }).ok,
    ).toBe(true);

    // Old members detached but keep guard route
    expect(p.heroes[0].squadId).toBeNull();
    expect(p.heroes[0].waypoints).toEqual([{ kind: 'guard' }]);
    expect(p.heroes[1].squadId).toBeNull();
    expect(p.heroes[1].waypoints).toEqual([{ kind: 'guard' }]);

    // New members share h3's route
    expect(p.heroes[2].squadId).toBe(1);
    expect(p.heroes[3].squadId).toBe(1);
    expect(p.heroes[2].waypoints).toEqual([{ kind: 'castle', playerIndex: 1 }]);
    expect(p.heroes[3].waypoints).toEqual([{ kind: 'castle', playerIndex: 1 }]);
  });

  it('set_waypoints detaches single hero when detachFromSquad=true, keeps squad when false', () => {
    const engine = createEngine();
    const p = engine.getPlayer('p0')!;
    p.heroes = [
      makeHero('h1', 'light_paladin', 0, null, { squadId: 3, waypoints: [{ kind: 'obelisk' }] }),
      makeHero('h2', 'light_archer', 1, null, { squadId: 3, waypoints: [{ kind: 'obelisk' }] }),
    ];

    // Order whole squad (detachFromSquad: false)
    expect(
      engine.applyPlanningCommand('p0', {
        type: 'set_waypoints',
        heroUids: ['h1', 'h2'],
        waypoints: [{ kind: 'castle', playerIndex: 1 }],
        detachFromSquad: false,
      }).ok,
    ).toBe(true);
    expect(p.heroes[0].squadId).toBe(3);
    expect(p.heroes[1].squadId).toBe(3);
    expect(p.heroes[0].waypoints).toEqual([{ kind: 'castle', playerIndex: 1 }]);

    // Order single hero (detachFromSquad: true) -> detaches only h1
    expect(
      engine.applyPlanningCommand('p0', {
        type: 'set_waypoints',
        heroUids: ['h1'],
        waypoints: [{ kind: 'guard' }],
        detachFromSquad: true,
      }).ok,
    ).toBe(true);
    expect(p.heroes[0].squadId).toBeNull();
    expect(p.heroes[0].waypoints).toEqual([{ kind: 'guard' }]);
    expect(p.heroes[1].squadId).toBe(3);
    expect(p.heroes[1].waypoints).toEqual([{ kind: 'castle', playerIndex: 1 }]);
  });

  it('move_to_bench and bench swap via place_hero detach hero from squad', () => {
    const engine = createEngine();
    const p = engine.getPlayer('p0')!;
    p.heroes = [
      makeHero('h1', 'light_paladin', 0, null, { squadId: 2, waypoints: [{ kind: 'guard' }] }),
      makeHero('h2', 'light_archer', 1, null, { squadId: 2, waypoints: [{ kind: 'guard' }] }),
      makeHero('b1', 'dark_orc', null, 0, { squadId: null }),
    ];

    // Move h1 to bench
    expect(engine.applyPlanningCommand('p0', { type: 'move_to_bench', heroUid: 'h1' }).ok).toBe(true);
    expect(p.heroes.find((h) => h.uid === 'h1')!.squadId).toBeNull();
    expect(p.heroes.find((h) => h.uid === 'h2')!.squadId).toBe(2);

    // Swap bench hero b1 onto h2's slot 1 -> h2 goes to bench & detaches
    expect(engine.applyPlanningCommand('p0', { type: 'place_hero', heroUid: 'b1', slotIndex: 1 }).ok).toBe(true);
    expect(p.heroes.find((h) => h.uid === 'h2')!.slotIndex).toBeNull();
    expect(p.heroes.find((h) => h.uid === 'h2')!.squadId).toBeNull();
    expect(p.heroes.find((h) => h.uid === 'b1')!.slotIndex).toBe(1);
  });

  it('clear_squad removes squadId while keeping hero routes intact', () => {
    const engine = createEngine();
    const p = engine.getPlayer('p0')!;
    p.heroes = [
      makeHero('h1', 'light_paladin', 0, null, { squadId: 4, waypoints: [{ kind: 'castle', playerIndex: 1 }] }),
      makeHero('h2', 'light_archer', 1, null, { squadId: 4, waypoints: [{ kind: 'castle', playerIndex: 1 }] }),
    ];

    expect(engine.applyPlanningCommand('p0', { type: 'clear_squad', squadId: 4 }).ok).toBe(true);
    expect(p.heroes[0].squadId).toBeNull();
    expect(p.heroes[1].squadId).toBeNull();
    expect(p.heroes[0].waypoints).toEqual([{ kind: 'castle', playerIndex: 1 }]);
    expect(p.heroes[1].waypoints).toEqual([{ kind: 'castle', playerIndex: 1 }]);
  });

  it('3-in-1 auto-merge preserves squadId on field survivor and inherits from consumed field copy; clears on bench', () => {
    const engine = createEngine();
    const p = engine.getPlayer('p0')!;

    // Case A: survivor already has squadId 2
    p.heroes = [
      makeHero('a1', 'light_paladin', 0, null, { squadId: 2, waypoints: [{ kind: 'castle', playerIndex: 1 }] }),
      makeHero('a2', 'light_paladin', null, 0),
      makeHero('a3', 'light_paladin', null, 1),
    ];
    resolveAutoMerges(p);
    expect(p.heroes.length).toBe(1);
    expect(p.heroes[0].star).toBe(2);
    expect(p.heroes[0].squadId).toBe(2);

    // Case B: survivor on field has no squadId, consumed field copy has squadId 3
    p.heroes = [
      makeHero('b1', 'light_archer', 0, null, { tier2Branch: 'branchA', squadId: null }),
      makeHero('b2', 'light_archer', 1, null, { squadId: 3, waypoints: [{ kind: 'guard' }] }),
      makeHero('b3', 'light_archer', null, 0),
    ];
    resolveAutoMerges(p);
    expect(p.heroes.length).toBe(1);
    expect(p.heroes[0].star).toBe(2);
    expect(p.heroes[0].squadId).toBe(3);
    expect(p.heroes[0].waypoints).toEqual([{ kind: 'guard' }]);

    // Case C: all copies on bench -> survivor has squadId null
    p.heroes = [
      makeHero('c1', 'dark_orc', null, 0, { squadId: 1 }),
      makeHero('c2', 'dark_orc', null, 1, { squadId: 1 }),
      makeHero('c3', 'dark_orc', null, 2),
    ];
    resolveAutoMerges(p);
    expect(p.heroes.length).toBe(1);
    expect(p.heroes[0].slotIndex).toBeNull();
    expect(p.heroes[0].squadId).toBeNull();
  });

  it('autoFormSquad creates squad 1, then squad 2, reuses exact match, skips single hero, and preserves full squads', () => {
    const engine = createEngine();
    const p = engine.getPlayer('p0')!;
    const objId = engine.state.map.mapObjects[0].id;
    p.heroes = [
      makeHero('h1', 'light_paladin', 0),
      makeHero('h2', 'light_archer', 1),
      makeHero('h3', 'dark_orc', 2),
      makeHero('h4', 'dark_bomber', 3),
      makeHero('h5', 'light_cleric', 4),
    ];

    // Single hero must NOT auto-create a squad
    expect(
      engine.applyPlanningCommand('p0', {
        type: 'set_waypoints',
        heroUids: ['h5'],
        waypoints: [{ kind: 'guard' }],
        detachFromSquad: true,
        autoFormSquad: true,
      }).ok,
    ).toBe(true);
    expect(p.heroes.find((h) => h.uid === 'h5')!.squadId).toBeNull();

    // First batch of 2 ungrouped heroes -> auto Squad 1
    expect(
      engine.applyPlanningCommand('p0', {
        type: 'set_waypoints',
        heroUids: ['h1', 'h2'],
        waypoints: [{ kind: 'map_object', objectId: objId }],
        detachFromSquad: true,
        autoFormSquad: true,
      }).ok,
    ).toBe(true);
    expect(p.heroes.find((h) => h.uid === 'h1')!.squadId).toBe(1);
    expect(p.heroes.find((h) => h.uid === 'h2')!.squadId).toBe(1);

    // Second distinct batch of 2 ungrouped heroes -> auto Squad 2 (Squad 1 intact)
    expect(
      engine.applyPlanningCommand('p0', {
        type: 'set_waypoints',
        heroUids: ['h3', 'h4'],
        waypoints: [{ kind: 'castle', playerIndex: 1 }],
        detachFromSquad: true,
        autoFormSquad: true,
      }).ok,
    ).toBe(true);
    expect(p.heroes.find((h) => h.uid === 'h1')!.squadId).toBe(1);
    expect(p.heroes.find((h) => h.uid === 'h3')!.squadId).toBe(2);
    expect(p.heroes.find((h) => h.uid === 'h4')!.squadId).toBe(2);

    // Ordering exact same members of Squad 1 reuses Squad 1
    expect(
      engine.applyPlanningCommand('p0', {
        type: 'set_waypoints',
        heroUids: ['h1', 'h2'],
        waypoints: [{ kind: 'obelisk' }],
        detachFromSquad: true,
        autoFormSquad: true,
      }).ok,
    ).toBe(true);
    expect(p.heroes.find((h) => h.uid === 'h1')!.squadId).toBe(1);
    expect(p.heroes.find((h) => h.uid === 'h2')!.squadId).toBe(1);
    expect(p.heroes.find((h) => h.uid === 'h1')!.waypoints).toEqual([{ kind: 'obelisk' }]);

    // All 4 squads occupied with other remaining members -> does NOT overwrite unrelated squads
    p.heroes = [
      makeHero('a1', 'light_paladin', 0, null, { squadId: 1 }),
      makeHero('a2', 'light_archer', 1, null, { squadId: 1 }),
      makeHero('b1', 'dark_orc', 2, null, { squadId: 2 }),
      makeHero('b2', 'dark_bomber', 3, null, { squadId: 2 }),
      makeHero('c1', 'light_cleric', 4, null, { squadId: 3 }),
      makeHero('c2', 'dark_rider', 5, null, { squadId: 3 }),
      makeHero('d1', 'undead_golem', 6, null, { squadId: 4 }),
      makeHero('d2', 'undead_lich', 7, null, { squadId: 4 }),
    ];
    expect(
      engine.applyPlanningCommand('p0', {
        type: 'set_waypoints',
        heroUids: ['a1', 'b1'],
        waypoints: [{ kind: 'guard' }],
        detachFromSquad: true,
        autoFormSquad: true,
      }).ok,
    ).toBe(true);
    expect(p.heroes.find((h) => h.uid === 'a1')!.squadId).toBeNull();
    expect(p.heroes.find((h) => h.uid === 'b1')!.squadId).toBeNull();
    expect(p.heroes.find((h) => h.uid === 'a2')!.squadId).toBe(1);
    expect(p.heroes.find((h) => h.uid === 'b2')!.squadId).toBe(2);
    expect(p.heroes.find((h) => h.uid === 'c1')!.squadId).toBe(3);
    expect(p.heroes.find((h) => h.uid === 'd1')!.squadId).toBe(4);
  });

  it('keeps squad cohesive in combat: defends stunned squadmate under attack and stops ranged hero from deserting via loneRangedOnCastle', () => {
    const engine = createEngine();
    const p0 = engine.getPlayer('p0')!;
    const p1 = engine.getPlayer('p1')!;
    const objId = engine.state.map.mapObjects[0].id;
    p0.heroes = [
      makeHero('t1', 'light_paladin', 0, null, { squadId: 1, waypoints: [{ kind: 'map_object', objectId: objId }] }),
      makeHero('r1', 'light_archer', 1, null, { squadId: 1, waypoints: [{ kind: 'map_object', objectId: objId }] }),
      makeHero('m1', 'dark_rider', 2, null, { squadId: 1, waypoints: [{ kind: 'map_object', objectId: objId }] }),
    ];
    p1.heroes = [makeHero('e1', 'dark_orc', 0, null, { waypoints: [{ kind: 'obelisk' }] })];

    const rng = new SeededRng(777);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const t1 = battle.units.find((u) => u.heroUid === 't1')!;
    const r1 = battle.units.find((u) => u.heroUid === 'r1')!;
    const m1 = battle.units.find((u) => u.heroUid === 'm1')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;

    // Squadmate t1 is stunned (targetId=null) and attacked by e1 14 units away from m1/r1
    t1.x = 0;
    t1.z = 22;
    t1.stunTimer = 5;
    t1.targetId = null;
    r1.x = 12;
    r1.z = 22;
    m1.x = -14;
    m1.z = 22;
    e1.x = 1.5;
    e1.z = 22;
    e1.targetId = t1.id;

    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(r1.targetId).toBe(e1.id);
    expect(m1.targetId).toBe(e1.id);

    // Case 2: Ranged hero in a squad must NOT desert via loneRangedOnCastle even if squadmate is >18u away
    const b2 = createBattleState(1, engine.state.players, engine.state.map, new SeededRng(888));
    const castle1 = b2.castles.find((c) => c.playerIndex === 1)!;
    const t2 = b2.units.find((u) => u.heroUid === 't1')!;
    const r2 = b2.units.find((u) => u.heroUid === 'r1')!;
    const m2 = b2.units.find((u) => u.heroUid === 'm1')!;
    const eFar = b2.units.find((u) => u.heroUid === 'e1')!;
    for (const u of [t2, r2, m2]) {
      u.waypoints = [{ kind: 'castle', playerIndex: 1 }];
      u.waypointIndex = 0;
      u.targetId = null;
    }
    m2.alive = false;
    r2.x = castle1.x + 12;
    r2.z = castle1.z;
    t2.x = castle1.x - 10; // >18 units away from r2 (breaks old findFlankMeleeEscort)
    t2.z = castle1.z;
    eFar.x = castle1.x + 48; // Distant enemy 36u from r2 (would trigger old loneRangedOnCastle pivot)
    eFar.z = castle1.z;

    stepBattle(b2, engine.state.players, engine.state.map, new SeededRng(888), 0.05);
    expect(r2.targetId).not.toBe(eFar.id);
  });

  it('throttles fast/flying squad hero during march so squad stays grouped with slower mate', () => {
    const engine = createEngine();
    const p0 = engine.getPlayer('p0')!;
    p0.heroes = [
      makeHero('fast', 'light_griffin', 0, null, { squadId: 1, waypoints: [{ kind: 'obelisk' }] }),
      makeHero('slow', 'undead_golem', 1, null, { squadId: 1, waypoints: [{ kind: 'obelisk' }] }),
    ];
    engine.getPlayer('p1')!.heroes = [];

    const rng = new SeededRng(999);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const fast = battle.units.find((u) => u.heroUid === 'fast')!;
    const slow = battle.units.find((u) => u.heroUid === 'slow')!;
    // Fast hero starts 7 units ahead of slow hero toward obelisk (0, 0)
    fast.x = 0;
    fast.z = 26;
    slow.x = 0;
    slow.z = 33;
    const fastBaseSpeed = fast.speed;

    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    const fastMoveSpeed = Math.hypot(fast.vx, fast.vz);
    expect(fastMoveSpeed).toBeLessThan(fastBaseSpeed * 0.85);
  });

  it('Battle Horn keeps all 5 cohesive squad members together instead of splitting 4 + 1', () => {
    const engine = createEngine();
    const p0 = engine.getPlayer('p0')!;
    p0.townHallLevel = 2;
    p0.heroes = [
      makeHero('h1', 'light_paladin', 0, null, { squadId: 1 }),
      makeHero('h2', 'light_archer', 1, null, { squadId: 1 }),
      makeHero('h3', 'light_cleric', 2, null, { squadId: 1 }),
      makeHero('h4', 'dark_orc', 3, null, { squadId: 1 }),
      makeHero('h5', 'dark_bomber', 4, null, { squadId: 1 }),
    ];
    engine.getPlayer('p1')!.heroes = [];

    const rng = new SeededRng(1010);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const myHeroes = battle.units.filter((u) => u.playerId === 'p0' && u.role === 'hero');
    expect(myHeroes.length).toBe(5);
    myHeroes.forEach((u, i) => {
      u.x = i * 2.0;
      u.z = 20;
    });

    const res = castBattleHorn(battle, 'p0', 0, 0);
    expect(res.ok).toBe(true);
    for (const u of myHeroes) {
      expect(u.rallyTimer).toBeGreaterThan(0);
      expect(u.rallyTarget).not.toBeNull();
    }
  });
});

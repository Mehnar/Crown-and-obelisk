import { describe, expect, it } from 'vitest';
import { BALANCE, HERO_MAP } from '@crown/data';
import { MatchEngine } from '../match.js';
import { createBattleState, issueSquadOrder, stepBattle } from '../combat.js';
import { slotIndexToSquadId } from '../map.js';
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
    squadId: slotIndex !== null ? slotIndexToSquadId(slotIndex) : null,
    route: 'center',
    waypoints: [{ kind: 'obelisk' }],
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

describe('Physical 3-Zone Squads (1–3) with Shared Orders & Cohesion', () => {
  it('newly bought hero is placed into a physical squad zone and inherits that squad order', () => {
    const engine = createEngine();
    const p = engine.getPlayer('p0')!;
    p.gold = 20;
    const objId = engine.state.map.mapObjects[0].id;
    expect(
      engine.applyPlanningCommand('p0', {
        type: 'set_squad_order',
        squadId: 2,
        target: { kind: 'map_object', objectId: objId },
      }).ok,
    ).toBe(true);

    const res = engine.applyPlanningCommand('p0', { type: 'buy_hero', shopIndex: 0 });
    expect(res.ok).toBe(true);
    expect(p.heroes.length).toBe(1);
    const bought = p.heroes[0];
    expect(bought.slotIndex).not.toBeNull();
    expect(bought.squadId).toBe(slotIndexToSquadId(bought.slotIndex!));
    expect(bought.squadId).toBe(2);
    expect(bought.waypoints).toEqual([{ kind: 'map_object', objectId: objId }]);
  });

  it('place_hero moves hero between squad zones, updates squadId and syncs order; swaps exchange squadIds', () => {
    const engine = createEngine();
    const p = engine.getPlayer('p0')!;
    const objId = engine.state.map.mapObjects[0].id;
    p.squadOrders[1] = { kind: 'map_object', objectId: objId };
    p.squadOrders[3] = { kind: 'castle', playerIndex: 1 };
    p.heroes = [
      makeHero('h1', 'light_paladin', 0),
      makeHero('h2', 'light_archer', 10),
    ];

    // Swap h1 (slot 0, Squad 1) with h2 (slot 10, Squad 3)
    expect(engine.applyPlanningCommand('p0', { type: 'place_hero', heroUid: 'h1', slotIndex: 10 }).ok).toBe(true);
    const h1 = p.heroes.find((h) => h.uid === 'h1')!;
    const h2 = p.heroes.find((h) => h.uid === 'h2')!;
    expect(h1.slotIndex).toBe(10);
    expect(h1.squadId).toBe(3);
    expect(h1.waypoints).toEqual([{ kind: 'castle', playerIndex: 1 }]);
    expect(h2.slotIndex).toBe(0);
    expect(h2.squadId).toBe(1);
    expect(h2.waypoints).toEqual([{ kind: 'map_object', objectId: objId }]);
  });

  it('set_squad_order updates the squad zone order and syncs every hero standing in that zone', () => {
    const engine = createEngine();
    const p = engine.getPlayer('p0')!;
    p.heroes = [
      makeHero('h1', 'light_paladin', 0),
      makeHero('h2', 'light_archer', 1),
      makeHero('h3', 'dark_orc', 5),
    ];

    expect(
      engine.applyPlanningCommand('p0', {
        type: 'set_squad_order',
        squadId: 1,
        target: { kind: 'guard' },
      }).ok,
    ).toBe(true);
    expect(p.squadOrders[1]).toEqual({ kind: 'guard' });
    expect(p.heroes[0].waypoints).toEqual([{ kind: 'guard' }]);
    expect(p.heroes[1].waypoints).toEqual([{ kind: 'guard' }]);
    expect(p.heroes[2].waypoints).toEqual([{ kind: 'obelisk' }]);
  });

  it('move_to_bench and bench swap via place_hero detach hero from squad', () => {
    const engine = createEngine();
    const p = engine.getPlayer('p0')!;
    p.heroes = [
      makeHero('h1', 'light_paladin', 5),
      makeHero('h2', 'light_archer', 6),
      makeHero('b1', 'dark_orc', null, 0),
    ];

    expect(engine.applyPlanningCommand('p0', { type: 'move_to_bench', heroUid: 'h1' }).ok).toBe(true);
    expect(p.heroes.find((h) => h.uid === 'h1')!.squadId).toBeNull();
    expect(p.heroes.find((h) => h.uid === 'h2')!.squadId).toBe(2);

    expect(engine.applyPlanningCommand('p0', { type: 'place_hero', heroUid: 'b1', slotIndex: 6 }).ok).toBe(true);
    expect(p.heroes.find((h) => h.uid === 'h2')!.slotIndex).toBeNull();
    expect(p.heroes.find((h) => h.uid === 'h2')!.squadId).toBeNull();
    expect(p.heroes.find((h) => h.uid === 'b1')!.slotIndex).toBe(6);
    expect(p.heroes.find((h) => h.uid === 'b1')!.squadId).toBe(2);
  });

  it('3-in-1 auto-merge derives squadId from surviving slot and clears on bench', () => {
    const engine = createEngine();
    const p = engine.getPlayer('p0')!;
    p.squadOrders[2] = { kind: 'castle', playerIndex: 1 };

    // Case A: survivor sits in Squad 2 (slot 5)
    p.heroes = [
      makeHero('a1', 'light_paladin', 5),
      makeHero('a2', 'light_paladin', null, 0),
      makeHero('a3', 'light_paladin', null, 1),
    ];
    resolveAutoMerges(p);
    expect(p.heroes.length).toBe(1);
    expect(p.heroes[0].star).toBe(2);
    expect(p.heroes[0].slotIndex).toBe(5);
    expect(p.heroes[0].squadId).toBe(2);
    expect(p.heroes[0].waypoints).toEqual([{ kind: 'castle', playerIndex: 1 }]);

    // Case B: survivor on slot 0, consumed field copy on slot 10 -> survivor keeps its physical slot 0 (Squad 1)
    p.heroes = [
      makeHero('b1', 'light_archer', 0, null, { tier2Branch: 'branchA' }),
      makeHero('b2', 'light_archer', 10),
      makeHero('b3', 'light_archer', null, 0),
    ];
    resolveAutoMerges(p);
    expect(p.heroes.length).toBe(1);
    expect(p.heroes[0].slotIndex).toBe(0);
    expect(p.heroes[0].squadId).toBe(1);

    // Case C: all copies on bench -> squadId null
    p.heroes = [
      makeHero('c1', 'dark_orc', null, 0),
      makeHero('c2', 'dark_orc', null, 1),
      makeHero('c3', 'dark_orc', null, 2),
    ];
    resolveAutoMerges(p);
    expect(p.heroes.length).toBe(1);
    expect(p.heroes[0].slotIndex).toBeNull();
    expect(p.heroes[0].squadId).toBeNull();
  });

  it('keeps squad cohesive in combat: defends stunned squadmate under attack and respects squad order', () => {
    const engine = createEngine();
    const p0 = engine.getPlayer('p0')!;
    const p1 = engine.getPlayer('p1')!;
    const objId = engine.state.map.mapObjects[0].id;
    p0.squadOrders[1] = { kind: 'map_object', objectId: objId };
    p0.heroes = [
      makeHero('t1', 'light_paladin', 0),
      makeHero('r1', 'light_archer', 1),
      makeHero('m1', 'dark_rider', 2),
    ];
    p1.heroes = [makeHero('e1', 'dark_orc', 0)];

    const rng = new SeededRng(777);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const t1 = battle.units.find((u) => u.heroUid === 't1')!;
    const r1 = battle.units.find((u) => u.heroUid === 'r1')!;
    const m1 = battle.units.find((u) => u.heroUid === 'm1')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;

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
  });

  it('throttles fast/flying squad hero during march so squad stays grouped with slower mate', () => {
    const engine = createEngine();
    const p0 = engine.getPlayer('p0')!;
    p0.heroes = [
      makeHero('fast', 'light_griffin', 0),
      makeHero('slow', 'undead_golem', 1),
    ];
    engine.getPlayer('p1')!.heroes = [];

    const rng = new SeededRng(999);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const fast = battle.units.find((u) => u.heroUid === 'fast')!;
    const slow = battle.units.find((u) => u.heroUid === 'slow')!;
    fast.x = 0;
    fast.z = 26;
    slow.x = 0;
    slow.z = 33;
    const fastBaseSpeed = fast.speed;

    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    const fastMoveSpeed = Math.hypot(fast.vx, fast.vz);
    expect(fastMoveSpeed).toBeLessThan(fastBaseSpeed * 0.85);
  });

  it('issueSquadOrder commands all 5 squad members together and spends 1 shared command charge', () => {
    const engine = createEngine();
    const p0 = engine.getPlayer('p0')!;
    p0.townHallLevel = 2;
    p0.heroes = [
      makeHero('h1', 'light_paladin', 0),
      makeHero('h2', 'light_archer', 1),
      makeHero('h3', 'light_cleric', 2),
      makeHero('h4', 'dark_orc', 3),
      makeHero('h5', 'dark_bomber', 4),
    ];
    engine.getPlayer('p1')!.heroes = [];

    const rng = new SeededRng(1010);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const myHeroes = battle.units.filter((u) => u.playerId === 'p0' && u.role === 'hero');
    expect(myHeroes.length).toBe(5);
    expect(myHeroes.every((u) => u.squadId === 1)).toBe(true);

    expect(battle.controls['p0'].commandCharges).toBe(BALANCE.commandOrders.startingCharges);
    const res = issueSquadOrder(battle, 'p0', 1, 12, 18);
    expect(res.ok).toBe(true);
    expect(battle.controls['p0'].commandCharges).toBe(BALANCE.commandOrders.startingCharges - 1);
    for (const u of myHeroes) {
      expect(u.orderBurstTimer).toBeCloseTo(BALANCE.commandOrders.marchBurstSec, 2);
      expect(u.waypoints).toEqual([{ kind: 'position', x: 12, z: 18 }]);
    }
  });

  it('enforces march intercept radius and hold leash for holding/patrolling squads', () => {
    const engine = createEngine();
    const p0 = engine.getPlayer('p0')!;
    const p1 = engine.getPlayer('p1')!;
    const objA = engine.state.map.mapObjects[0];
    p0.squadOrders[1] = { kind: 'map_object', objectId: objA.id };
    p0.heroes = [makeHero('a1', 'light_paladin', 0)];
    p1.heroes = [makeHero('e1', 'dark_orc', 0)];

    const rng = new SeededRng(1201);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const a1 = battle.units.find((u) => u.heroUid === 'a1')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;

    // 1) Marching squad ignores enemy farther than interceptRadius (7.5)
    a1.x = 0;
    a1.z = 30;
    e1.x = 0;
    e1.z = 20; // dist = 10 > 7.5
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(a1.targetId).not.toBe(e1.id);

    // 2) Enemy inside interceptRadius (7.5) triggers contact intercept
    e1.x = 0;
    e1.z = 24; // dist = 6 <= 7.5
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(a1.targetId).toBe(e1.id);

    // 3) Holding patrol squad drops chase when enemy leaves patrolLeashRadius (10.5)
    const sq1 = battle.squads.find((s) => s.playerId === 'p0' && s.squadId === 1)!;
    sq1.order = { kind: 'patrol', x: 0, z: 30, issuedAtSec: 0, burstUntilSec: 0, disengageUntilSec: 0 };
    sq1.holdAnchor = { x: 0, z: 30 };
    sq1.holdRadius = BALANCE.commandOrders.patrolRadius;
    sq1.leashRadius = BALANCE.commandOrders.patrolLeashRadius;
    e1.x = 0;
    e1.z = 16; // dist 14 from holdAnchor > 10.5 leash
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(a1.targetId).toBeNull();
  });
});

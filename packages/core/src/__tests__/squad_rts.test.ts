import { describe, expect, it } from 'vitest';
import { BALANCE, HERO_MAP } from '@crown/data';
import {
  castGuildSpell,
  createBattleState,
  endBattleEarly,
  issueSquadOrder,
  stepBattle,
} from '../combat.js';
import { generateArenaMap, isGroundConnected, slotIndexToSquadId } from '../map.js';
import { MatchEngine } from '../match.js';
import { hexKey, isGroundPassableTile } from '../pathfinding.js';
import { SeededRng } from '../rng.js';
import type { HeroInstance, SquadId } from '../types.js';

function makeHero(uid: string, defId: string, slotIndex: number | null, overrides: Partial<HeroInstance> = {}): HeroInstance {
  return {
    uid,
    defId,
    star: 1,
    slotIndex,
    benchIndex: null,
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

function hexDist(aq: number, ar: number, bq: number, br: number): number {
  return (Math.abs(aq - bq) + Math.abs(ar - br) + Math.abs(aq + ar - bq - br)) / 2;
}

describe('Tactical Squad-RTS System', () => {
  it('generates 3 separated 5-hex squad zones for 2p/3p/4p with no river/tower/obstacle overlap and BFS connectivity', () => {
    for (const n of [2, 3, 4]) {
      const map = generateArenaMap(n, 2026 + n);
      const hmap = new Map(map.hexTiles.map((t) => [hexKey(t.q, t.r), t]));
      const req: string[] = [];

      for (const c of map.corners) {
        expect(c.slots.length).toBe(15);
        const bySq: Record<SquadId, typeof c.slots> = { 1: [], 2: [], 3: [] };
        for (const s of c.slots) {
          expect(s.squadId).toBe(slotIndexToSquadId(s.slotIndex));
          bySq[s.squadId].push(s);
          const tile = hmap.get(hexKey(s.q!, s.r!));
          expect(tile).toBeDefined();
          expect(tile!.kind).toBe('slot');
          expect(isGroundPassableTile(tile)).toBe(true);
          for (const tp of c.towerPositions) {
            expect(Math.hypot(s.x - tp.x, s.z - tp.z)).toBeGreaterThanOrEqual(8);
          }
          for (const obs of map.obstacles) {
            expect(Math.hypot(s.x - obs.x, s.z - obs.z)).toBeGreaterThanOrEqual(5.0);
          }
        }
        expect(bySq[1].length).toBe(5);
        expect(bySq[2].length).toBe(5);
        expect(bySq[3].length).toBe(5);

        // Zones must be separated by at least 1 empty hex column (minHexDist >= 2)
        for (const [a, b] of [
          [1, 2],
          [2, 3],
          [1, 3],
        ] as Array<[SquadId, SquadId]>) {
          let minD = Infinity;
          for (const sa of bySq[a]) {
            for (const sb of bySq[b]) {
              minD = Math.min(minD, hexDist(sa.q!, sa.r!, sb.q!, sb.r!));
            }
          }
          expect(minD).toBeGreaterThanOrEqual(2);
        }
        req.push(hexKey(c.slots[0].q!, c.slots[0].r!));
        req.push(hexKey(c.slots[5].q!, c.slots[5].r!));
        req.push(hexKey(c.slots[10].q!, c.slots[10].r!));
      }
      expect(isGroundConnected(hmap, req)).toBe(true);
    }
  });

  it('enforces shared command charge limits (3/3), 7s recharge, instant sole-survivor refill + 2s recharge + endBattleEarly', () => {
    const engine = new MatchEngine(
      [
        { id: 'p0', name: 'A', isBot: false },
        { id: 'p1', name: 'B', isBot: false },
      ],
      101,
    );
    const p0 = engine.getPlayer('p0')!;
    const p1 = engine.getPlayer('p1')!;
    p0.heroes = [makeHero('h1', 'light_paladin', 0)];
    p1.heroes = [makeHero('e1', 'dark_orc', 0)];
    const rng = new SeededRng(101);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);

    expect(battle.controls.p0.commandCharges).toBe(BALANCE.commandOrders.startingCharges);
    expect(battle.controls.p0.maxCommandCharges).toBe(BALANCE.commandOrders.maxCharges);
    expect(BALANCE.commandOrders.maxCharges).toBe(3);

    // Spend all 3 charges
    expect(issueSquadOrder(battle, 'p0', 1, 0, 20).ok).toBe(true);
    expect(issueSquadOrder(battle, 'p0', 1, 5, 22).ok).toBe(true);
    expect(issueSquadOrder(battle, 'p0', 1, 10, 22).ok).toBe(true);
    expect(battle.controls.p0.commandCharges).toBe(0);
    // Fourth order rejected
    expect(issueSquadOrder(battle, 'p0', 1, 12, 22).ok).toBe(false);

    // Normal recharge is 7.0s while enemy lives
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(battle.controls.p0.commandRechargeDuration).toBe(BALANCE.commandOrders.rechargeSec);
    expect(BALANCE.commandOrders.rechargeSec).toBe(7.0);
    for (let i = 0; i < 138; i++) stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(battle.controls.p0.commandCharges).toBe(0);
    for (let i = 0; i < 5; i++) stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(battle.controls.p0.commandCharges).toBe(1);

    // While enemy lives, cannot endBattleEarly
    expect(endBattleEarly(battle, 'p0').ok).toBe(false);

    // Kill enemy -> sole survivor gets instant refill to 3/3, then 2.0s recharge and can endBattleEarly
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;
    e1.alive = false;
    e1.hp = 0;
    battle.controls.p0.commandCharges = 0;
    battle.controls.p0.commandRechargeTimer = 3.0;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(battle.controls.p0.canEndRoundEarly).toBe(true);
    expect(battle.controls.p0.commandCharges).toBe(BALANCE.commandOrders.maxCharges);
    expect(battle.controls.p0.commandRechargeTimer).toBe(0);
    expect(battle.controls.p0.commandRechargeDuration).toBe(BALANCE.commandOrders.soleSurvivorRechargeSec);

    // After spending all 3 charges as sole survivor, recharge takes 2.0s (no second auto-refill)
    battle.controls.p0.commandCharges = 0;
    battle.controls.p0.commandRechargeTimer = 0;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(battle.controls.p0.commandCharges).toBe(0);
    for (let i = 0; i < 42; i++) stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(battle.controls.p0.commandCharges).toBe(1);

    expect(endBattleEarly(battle, 'p0').ok).toBe(true);
    expect(battle.finished).toBe(true);
    expect(battle.winnerSurvivorId).toBe('p0');
  });

  it('grants +1 bonus charge on objective capture (capped at max), enforces strict auto-finish, and applies 25s cleanup deadline', () => {
    const engine = new MatchEngine(
      [
        { id: 'p0', name: 'A', isBot: false },
        { id: 'p1', name: 'B', isBot: false },
      ],
      606,
    );
    const p0 = engine.getPlayer('p0')!;
    const p1 = engine.getPlayer('p1')!;
    const obj = engine.state.map.mapObjects[0];
    p0.heroes = [makeHero('h1', 'light_paladin', 0)];
    p1.heroes = [makeHero('e1', 'dark_orc', 0)];
    const rng = new SeededRng(606);
    // Capture bonus charge while both sides are alive
    p0.squadOrders[1] = { kind: 'map_object', objectId: obj.id };
    p1.squadOrders[1] = { kind: 'patrol', x: -30, z: -30 };
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const h1 = battle.units.find((u) => u.heroUid === 'h1')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;
    const foeCastle = battle.castles.find((c) => c.playerId === 'p1')!;
    const sq0 = battle.squads.find((s) => s.playerId === 'p0' && s.squadId === 1)!;

    battle.controls.p0.commandCharges = 1;
    battle.controls.p0.commandRechargeTimer = 4.0;
    h1.x = obj.x;
    h1.z = obj.z;
    e1.x = -30;
    e1.z = -30;
    const objState = battle.mapObjects.find((o) => o.id === obj.id)!;
    for (let i = 0; i < 80 && objState.ownerPlayerId !== 'p0'; i++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    }
    expect(objState.ownerPlayerId).toBe('p0');
    expect(battle.controls.p0.commandCharges).toBe(2);
    expect(battle.vfxQueue.some((e) => e.type === 'charge_gain' && e.playerId === 'p0')).toBe(true);
    battle.vfxQueue = [];

    // Capturing Obelisk while at 2 -> capped at 3 and timer cleared
    sq0.order = { kind: 'obelisk', x: battle.obelisk.x, z: battle.obelisk.z, issuedAtSec: 0, burstUntilSec: 0, disengageUntilSec: 0 };
    sq0.holdAnchor = null;
    h1.x = battle.obelisk.x;
    h1.z = battle.obelisk.z;
    for (let i = 0; i < 120 && battle.obelisk.ownerPlayerId !== 'p0'; i++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    }
    expect(battle.obelisk.ownerPlayerId).toBe('p0');
    expect(battle.controls.p0.commandCharges).toBe(3);
    expect(battle.controls.p0.commandRechargeTimer).toBe(0);

    // Strict auto-finish: sole survivor with shielded enemy castle & Obelisk,
    // but an unowned map object keeps the round open with 25s cleanup deadline.
    e1.alive = false;
    e1.hp = 0;
    foeCastle.shieldActive = true;
    const otherObjs = battle.mapObjects.filter((o) => o.id !== obj.id);
    if (otherObjs.length > 0) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
      expect(battle.finished).toBe(false);
      expect(battle.siegeRushTimer).not.toBeNull();
      expect(battle.siegeRushTimer!).toBeLessThanOrEqual(BALANCE.commandOrders.soleSurvivorCleanupSec);

      // Once all map objects are owned too -> strict auto-finish triggers immediately
      for (const o of otherObjs) o.ownerPlayerId = 'p0';
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
      expect(battle.finished).toBe(true);
      expect(battle.winnerSurvivorId).toBe('p0');
    }

    // Separate check: 25s cleanup deadline ends the round even if an enemy castle is unshielded
    const battle2 = createBattleState(1, engine.state.players, engine.state.map, new SeededRng(607));
    const h2 = battle2.units.find((u) => u.playerId === 'p0')!;
    const e2 = battle2.units.find((u) => u.playerId === 'p1')!;
    e2.alive = false;
    e2.hp = 0;
    battle2.obelisk.ownerPlayerId = 'p0';
    h2.x = 0;
    h2.z = 20;
    // Issue patrol so survivorNeedsCapture is false
    battle2.squads.find((s) => s.playerId === 'p0' && s.squadId === 1)!.order = {
      kind: 'patrol',
      x: 0,
      z: 20,
    };
    const startElapsed = battle2.elapsedSec;
    stepBattle(battle2, engine.state.players, engine.state.map, new SeededRng(607), 0.05);
    expect(battle2.finished).toBe(false);
    expect(battle2.soleSurvivorDeadlineSec).toBeCloseTo(
      startElapsed + 0.05 + BALANCE.commandOrders.soleSurvivorCleanupSec,
      1,
    );
    battle2.elapsedSec = battle2.soleSurvivorDeadlineSec! + 0.1;
    stepBattle(battle2, engine.state.players, engine.state.map, new SeededRng(607), 0.05);
    expect(battle2.finished).toBe(true);
    expect(battle2.winnerSurvivorId).toBe('p0');
  });

  it('supports patrol ground hex snap, hold/leash, attack_unit without dmg bonus -> idle, and retreat instant disengage', () => {
    const engine = new MatchEngine(
      [
        { id: 'p0', name: 'A', isBot: false },
        { id: 'p1', name: 'B', isBot: false },
      ],
      202,
    );
    const p0 = engine.getPlayer('p0')!;
    const p1 = engine.getPlayer('p1')!;
    p0.heroes = [makeHero('h1', 'light_paladin', 0)];
    p1.heroes = [makeHero('e1', 'dark_orc', 0)];
    const rng = new SeededRng(202);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const h1 = battle.units.find((u) => u.heroUid === 'h1')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;
    const riverTile = engine.state.map.hexTiles.find((t) => t.kind === 'river')!;

    // 1. Patrol ordered onto a river tile snaps ground squad onto passable ground
    expect(issueSquadOrder(battle, 'p0', 1, riverTile.x, riverTile.z).ok).toBe(true);
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    const sq1 = battle.squads.find((s) => s.playerId === 'p0' && s.squadId === 1)!;
    expect(sq1.order.kind).toBe('patrol');
    expect(Math.hypot(sq1.order.x - riverTile.x, sq1.order.z - riverTile.z)).toBeGreaterThan(0.1);

    // 2. Retreat instantaneously clears target & grants +28% speed burst
    h1.targetId = e1.id;
    battle.controls.p0.commandCharges = 2;
    const ownCastle = battle.castles.find((c) => c.playerId === 'p0')!;
    expect(issueSquadOrder(battle, 'p0', 1, ownCastle.x, ownCastle.z, ownCastle.id, 'own_castle').ok).toBe(true);
    expect(sq1.order.kind).toBe('retreat');
    expect(h1.targetId).toBeNull();
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(h1.frameMoveSpeedMult).toBeGreaterThanOrEqual(1 + BALANCE.commandOrders.retreatSpeedBonus - 0.01);
    expect(h1.targetId).toBeNull();

    // 3. attack_unit deals base damage (no extra order dmg bonus) and transitions to idle once target dies
    expect(BALANCE.commandOrders.attackDmgBonus).toBe(0);
    expect(BALANCE.commandOrders.siegeDmgBonus).toBe(0);
    h1.x = 0;
    h1.z = 20;
    e1.x = 0;
    e1.z = 18.8;
    e1.hp = 1000;
    e1.maxHp = 1000;
    e1.baseMaxHp = 1000;
    e1.armor = 0;
    e1.damage = 0;
    h1.atkTimer = 0;
    h1.critChance = 0;
    battle.controls.p0.commandCharges = 2;
    expect(issueSquadOrder(battle, 'p0', 1, e1.x, e1.z, e1.id, 'unit').ok).toBe(true);
    expect(sq1.order.kind).toBe('attack_unit');
    expect(sq1.order.targetUnitId).toBeUndefined();
    expect(sq1.order.targetSquadId).toBe(1);
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    const expectedDmg =
      h1.damage * (1 + BALANCE.commandOrders.attackDmgBonus) * (100 / (100 + Math.max(0, e1.armor + e1.frameArmorBonus)));
    expect(1000 - e1.hp).toBeCloseTo(expectedDmg, 1);

    e1.hp = 0;
    e1.alive = false;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(sq1.status).toBe('idle');
    expect(sq1.objectiveCompleted).toBe(true);
  });

  it('assist_squad reinforces ally in combat and continues together toward ally goal after fight', () => {
    const engine = new MatchEngine(
      [
        { id: 'p0', name: 'A', isBot: false },
        { id: 'p1', name: 'B', isBot: false },
      ],
      303,
    );
    const p0 = engine.getPlayer('p0')!;
    const p1 = engine.getPlayer('p1')!;
    p0.heroes = [
      makeHero('a1', 'light_paladin', 0),
      makeHero('a2', 'light_archer', 5),
    ];
    p1.heroes = [makeHero('e1', 'dark_orc', 0)];
    p0.squadOrders[1] = { kind: 'obelisk' };
    const rng = new SeededRng(303);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const a1 = battle.units.find((u) => u.heroUid === 'a1')!;
    const a2 = battle.units.find((u) => u.heroUid === 'a2')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;
    const sq2 = battle.squads.find((s) => s.playerId === 'p0' && s.squadId === 2)!;

    a1.x = 0;
    a1.z = 22;
    e1.x = 1.5;
    e1.z = 22;
    a1.targetId = e1.id;
    e1.targetId = a1.id;
    a2.x = 10;
    a2.z = 22;

    expect(issueSquadOrder(battle, 'p0', 2, a1.x, a1.z, undefined, 'ally_squad', 1).ok).toBe(true);
    expect(sq2.order.kind).toBe('assist_squad');
    expect(sq2.order.targetSquadId).toBe(1);

    // While ally is fighting, helper targets the enemy threatening ally
    battle.elapsedSec = BALANCE.commandOrders.disengageGraceSec + 0.1;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(a2.targetId).toBe(e1.id);

    // After enemy is slain, helper continues moving toward ally's goal (Obelisk at 0, 0)
    e1.hp = 0;
    e1.alive = false;
    a1.targetId = null;
    a2.targetId = null;
    const zBefore = a2.z;
    for (let i = 0; i < 20; i++) stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(a2.z).toBeLessThan(zBefore - 2);
  });

  it('recharges cooldown Citadel Magic (6s initial, 35s CD, Mage 5 -35% CDR & 2 max charges)', () => {
    const engine = new MatchEngine(
      [
        { id: 'arc', name: 'Arcane', isBot: false, faction: 'arcane' },
        { id: 'lgt', name: 'Light', isBot: false, faction: 'light' },
      ],
      404,
    );
    const arc = engine.getPlayer('arc')!;
    const lgt = engine.getPlayer('lgt')!;
    arc.heroes = [
      makeHero('m1', 'light_cleric', 0),
      makeHero('m2', 'undead_necro', 1),
      makeHero('m3', 'dark_warlock', 2),
      makeHero('m4', 'undead_lich', 3),
    ];
    lgt.heroes = [makeHero('p1', 'light_paladin', 0)];
    const rng = new SeededRng(404);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);

    expect(battle.controls.arc.spellChargesLeft).toBe(0);
    expect(battle.controls.arc.spellMaxCharges).toBe(2);
    expect(battle.controls.arc.spellCooldownTotal).toBeCloseTo(
      BALANCE.citadelMagic.cooldownSec * (1 - BALANCE.citadelMagic.mageSynergyCdr),
      2,
    );
    expect(battle.controls.lgt.spellMaxCharges).toBe(1);
    expect(battle.controls.lgt.spellCooldownTotal).toBeCloseTo(BALANCE.citadelMagic.cooldownSec, 2);

    // Advance 6.1s -> first charge becomes ready for both
    for (let i = 0; i < 122; i++) stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(battle.controls.arc.spellChargesLeft).toBe(1);
    expect(battle.controls.arc.spellReady).toBe(true);
    expect(battle.controls.lgt.spellChargesLeft).toBe(1);

    // Cast arcane spell -> drops back to 0 and starts 22.75s cooldown
    expect(castGuildSpell(battle, arc, 0, 0).ok).toBe(true);
    expect(battle.controls.arc.spellChargesLeft).toBe(0);
    expect(battle.controls.arc.spellCooldownRemaining).toBeLessThanOrEqual(battle.controls.arc.spellCooldownTotal);
    expect(battle.controls.arc.spellCooldownRemaining).toBeGreaterThanOrEqual(battle.controls.arc.spellCooldownTotal - 0.15);
  });

  it('capturing squad drops chase once retreating enemy leaves captureRadius + 3.5 and finishes capturing', () => {
    const engine = new MatchEngine(
      [
        { id: 'p0', name: 'Capturer', isBot: false },
        { id: 'p1', name: 'Runner', isBot: false },
      ],
      505,
    );
    const p0 = engine.getPlayer('p0')!;
    const p1 = engine.getPlayer('p1')!;
    const obj = engine.state.map.mapObjects[0];
    const otherObj = engine.state.map.mapObjects[1];
    p0.squadOrders[1] = { kind: 'map_object', objectId: obj.id };
    p1.squadOrders[1] = { kind: 'map_object', objectId: obj.id };
    p0.heroes = [makeHero('c1', 'light_paladin', 0)];
    p1.heroes = [makeHero('r1', 'light_griffin', 0)];

    const rng = new SeededRng(505);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const capturer = battle.units.find((u) => u.heroUid === 'c1')!;
    const runner = battle.units.find((u) => u.heroUid === 'r1')!;
    capturer.hp = capturer.maxHp = capturer.baseMaxHp = 5000;
    runner.hp = runner.maxHp = runner.baseMaxHp = 5000;

    // Place both units inside the unowned object ring fighting each other
    capturer.x = obj.x - 1.5;
    capturer.z = obj.z;
    runner.x = obj.x + 1.5;
    runner.z = obj.z;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(capturer.targetId).toBe(runner.id);

    // Enemy retreats to another objective — capturer must drop chase past captureRadius + 3.5 and capture obj!
    expect(issueSquadOrder(battle, 'p1', 1, otherObj.x, otherObj.z, otherObj.id, 'map_object').ok).toBe(true);
    const objState = battle.mapObjects.find((o) => o.id === obj.id)!;
    for (let i = 0; i < 240 && objState.ownerPlayerId !== 'p0'; i++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
      const runnerDistFromObj = Math.hypot(runner.x - obj.x, runner.z - obj.z);
      if (runnerDistFromObj > BALANCE.mapObjectCaptureRadius + 3.5) {
        expect(capturer.targetId).toBeNull();
      }
    }
    expect(objState.ownerPlayerId).toBe('p0');
    expect(Math.hypot(capturer.x - obj.x, capturer.z - obj.z)).toBeLessThanOrEqual(
      BALANCE.mapObjectCaptureRadius + 2.0,
    );
  });

  it('siege switches from tower to arriving defender, then resumes tower once defender dies', () => {
    const engine = new MatchEngine(
      [
        { id: 'p0', name: 'Sieger', isBot: false },
        { id: 'p1', name: 'Defender', isBot: false },
      ],
      707,
    );
    const p0 = engine.getPlayer('p0')!;
    const p1 = engine.getPlayer('p1')!;
    p0.heroes = [makeHero('h1', 'light_paladin', 0)];
    p1.heroes = [makeHero('e1', 'dark_orc', 0)];
    const rng = new SeededRng(707);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const h1 = battle.units.find((u) => u.heroUid === 'h1')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;
    const tower = battle.towers.find((t) => t.playerId === 'p1' && t.alive)!;

    // Start next to tower with defender far away -> hits tower first
    h1.x = tower.x + 2.2;
    h1.z = tower.z;
    h1.hp = h1.maxHp = h1.baseMaxHp = 5000;
    h1.atkTimer = 0;
    h1.critChance = 0;
    e1.x = -35;
    e1.z = -35;
    e1.hp = e1.maxHp = e1.baseMaxHp = 500;
    e1.damage = 0;
    tower.atkTimer = 999;

    expect(issueSquadOrder(battle, 'p0', 1, tower.x, tower.z, tower.id, 'tower').ok).toBe(true);
    const towerHpBefore = tower.hp;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(tower.hp).toBeLessThan(towerHpBefore);

    // Arriving defender enters contact range -> switches target to defender
    e1.x = h1.x + 2.0;
    e1.z = h1.z;
    h1.atkTimer = 0;
    const defHpBefore = e1.hp;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(h1.targetId).toBe(e1.id);
    expect(e1.hp).toBeLessThan(defHpBefore);

    // Defender dies -> resumes hitting tower
    e1.alive = false;
    e1.hp = 0;
    const towerHpMid = tower.hp;
    h1.atkTimer = 0;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(h1.targetId).toBe(tower.id);
    expect(tower.hp).toBeLessThan(towerHpMid);
  });

  it('assist_squad and long-range attack_unit fight road interceptors before continuing to distant target', () => {
    // 1. assist_squad with distant ally fight & nearby interceptor
    const eng1 = new MatchEngine(
      [
        { id: 'p0', name: 'A', isBot: false },
        { id: 'p1', name: 'B', isBot: false },
      ],
      808,
    );
    const aP0 = eng1.getPlayer('p0')!;
    const aP1 = eng1.getPlayer('p1')!;
    aP0.heroes = [
      makeHero('a1', 'light_paladin', 0),
      makeHero('a2', 'light_griffin', 5),
    ];
    aP1.heroes = [
      makeHero('e1', 'dark_orc', 0),
      makeHero('e2', 'dark_orc', 5),
    ];
    const rng1 = new SeededRng(808);
    const b1 = createBattleState(1, eng1.state.players, eng1.state.map, rng1);
    const a1 = b1.units.find((u) => u.heroUid === 'a1')!;
    const a2 = b1.units.find((u) => u.heroUid === 'a2')!;
    const e1 = b1.units.find((u) => u.heroUid === 'e1')!;
    const e2 = b1.units.find((u) => u.heroUid === 'e2')!;
    const c0s0 = eng1.state.map.corners[0].slots[0];
    const c0s1 = eng1.state.map.corners[0].slots[1];
    const c1s0 = eng1.state.map.corners[1].slots[0];
    a1.x = c1s0.x;
    a1.z = c1s0.z;
    e1.x = c1s0.x + 1.5;
    e1.z = c1s0.z;
    a1.targetId = e1.id;
    e1.targetId = a1.id;
    a2.x = c0s0.x;
    a2.z = c0s0.z;
    e2.x = c0s1.x;
    e2.z = c0s1.z;
    a2.hp = a2.maxHp = a2.baseMaxHp = 5000;
    e2.hp = e2.maxHp = e2.baseMaxHp = 500;
    e2.damage = 0;

    expect(issueSquadOrder(b1, 'p0', 2, a1.x, a1.z, undefined, 'ally_squad', 1).ok).toBe(true);
    b1.elapsedSec = BALANCE.commandOrders.disengageGraceSec + 0.1;
    stepBattle(b1, eng1.state.players, eng1.state.map, rng1, 0.05);
    expect(a2.targetId).toBe(e2.id);

    e2.alive = false;
    e2.hp = 0;
    stepBattle(b1, eng1.state.players, eng1.state.map, rng1, 0.05);
    expect(a2.targetId).toBe(e1.id);

    // 2. attack_unit with distant locked target & nearby interceptor
    const eng2 = new MatchEngine(
      [
        { id: 'p0', name: 'A', isBot: false },
        { id: 'p1', name: 'B', isBot: false },
      ],
      809,
    );
    const bP0 = eng2.getPlayer('p0')!;
    const bP1 = eng2.getPlayer('p1')!;
    bP0.heroes = [makeHero('h1', 'light_paladin', 0)];
    bP1.heroes = [
      makeHero('t1', 'dark_orc', 0),
      makeHero('t2', 'dark_orc', 5),
    ];
    const rng2 = new SeededRng(809);
    const b2 = createBattleState(1, eng2.state.players, eng2.state.map, rng2);
    const h1 = b2.units.find((u) => u.heroUid === 'h1')!;
    const t1 = b2.units.find((u) => u.heroUid === 't1')!;
    const t2 = b2.units.find((u) => u.heroUid === 't2')!;
    const b0s0 = eng2.state.map.corners[0].slots[0];
    const b0s1 = eng2.state.map.corners[0].slots[1];
    const b1s0 = eng2.state.map.corners[1].slots[0];
    h1.x = b0s0.x;
    h1.z = b0s0.z;
    t1.x = b1s0.x;
    t1.z = b1s0.z;
    t2.x = b0s1.x;
    t2.z = b0s1.z;
    h1.hp = h1.maxHp = h1.baseMaxHp = 5000;
    t2.hp = t2.maxHp = t2.baseMaxHp = 500;
    t2.damage = 0;

    expect(issueSquadOrder(b2, 'p0', 1, t1.x, t1.z, t1.id, 'unit').ok).toBe(true);
    stepBattle(b2, eng2.state.players, eng2.state.map, rng2, 0.05);
    expect(h1.targetId).toBe(t2.id);

    t2.alive = false;
    t2.hp = 0;
    stepBattle(b2, eng2.state.players, eng2.state.map, rng2, 0.05);
    expect(h1.targetId).toBe(t1.id);
  });

  it('completes deterministic 2p, 3p, and 4p bot matches without NaN or infinite loops', () => {
    for (const count of [2, 3, 4]) {
      const bots = Array.from({ length: count }, (_, idx) => ({
        id: `bot_${idx}`,
        name: `Bot ${idx + 1}`,
        isBot: true,
      }));
      const engine = new MatchEngine(bots, 9000 + count);
      let maxRound = 0;
      while (engine.state.phase !== 'GAME_OVER' && maxRound < 30) {
        maxRound = Math.max(maxRound, engine.state.round);
        if (engine.state.phase === 'PLANNING') {
          engine.runBotsPlanning();
          engine.startBattleIfReady();
        } else if (engine.state.phase === 'BATTLE') {
          const frame = engine.tickBattle(0.05);
          if (frame) {
            for (const u of frame.units) {
              expect(Number.isFinite(u.x)).toBe(true);
              expect(Number.isFinite(u.z)).toBe(true);
              expect(Number.isFinite(u.hp)).toBe(true);
            }
          }
        } else if (engine.state.phase === 'ROUND_SUMMARY') {
          engine.startNextPlanningRound();
        }
      }
      expect(engine.state.phase).toBe('GAME_OVER');
      expect(engine.state.winnerId).toBeTruthy();
    }
  });
});

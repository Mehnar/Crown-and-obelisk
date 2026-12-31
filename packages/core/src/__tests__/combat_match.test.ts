import { describe, expect, it } from 'vitest';
import { BALANCE } from '@crown/data';
import {
  createBattleState,
  getRoundCastleDamageCap,
  issueSquadOrder,
  stepBattle,
} from '../combat.js';
import { MatchEngine } from '../match.js';
import { SeededRng } from '../rng.js';

function runFullBotMatch(seed: number) {
  const engine = new MatchEngine(
    [
      { id: 'b1', name: 'Bot Alpha', isBot: true },
      { id: 'b2', name: 'Bot Beta', isBot: true },
      { id: 'b3', name: 'Bot Gamma', isBot: true },
    ],
    seed,
  );

  let maxRoundSeen = 0;
  let maxSingleRoundDamage = 0;
  let obeliskStrikeSeen = false;
  let totalBattleTicks = 0;
  let totalMerges = 0;

  while (engine.state.phase !== 'GAME_OVER' && maxRoundSeen < 35) {
    maxRoundSeen = Math.max(maxRoundSeen, engine.state.round);

    if (engine.state.phase === 'PLANNING') {
      engine.runBotsPlanning();
      totalMerges = engine.state.players.reduce((sum, p) => sum + p.mergeSeq, 0);
      engine.startBattleIfReady();
    } else if (engine.state.phase === 'BATTLE') {
      const frame = engine.tickBattle(0.05);
      totalBattleTicks++;
      if (frame) {
        for (const ev of frame.events) {
          if (ev.type === 'obelisk_lightning') obeliskStrikeSeen = true;
        }
        for (const c of frame.castles) {
          expect(c.roundDamageTaken).toBeLessThanOrEqual(BALANCE.maxRoundCastleDamage + 0.01);
        }
        for (const u of frame.units) {
          expect(Number.isFinite(u.x)).toBe(true);
          expect(Number.isFinite(u.z)).toBe(true);
          expect(Number.isFinite(u.hp)).toBe(true);
        }
      }
    } else if (engine.state.phase === 'ROUND_SUMMARY') {
      const sum = engine.state.lastSummary;
      if (sum) {
        for (const d of sum.playerDeltas) {
          // Castle shield caps combat/lightning damage; Obelisk Shard intentionally bypasses the shield.
          maxSingleRoundDamage = Math.max(maxSingleRoundDamage, Math.max(0, d.damageTaken - d.shardDamageTaken));
        }
      }
      engine.startNextPlanningRound();
    }
  }

  return {
    phase: engine.state.phase,
    winnerId: engine.state.winnerId,
    rounds: maxRoundSeen,
    maxSingleRoundDamage,
    obeliskStrikeSeen,
    totalBattleTicks,
    totalMerges,
    finalHps: engine.state.players.map((p) => p.hp),
  };
}

describe('Deterministic 3-Bot Full Match Simulation (V2 Solo Heroes)', () => {
  it('completes cleanly within 25 rounds, obeys 25 HP cap, and triggers Obelisk strikes', () => {
    const res = runFullBotMatch(20261224);
    expect(res.phase).toBe('GAME_OVER');
    expect(res.winnerId).toBeTruthy();
    expect(res.rounds).toBeGreaterThanOrEqual(6);
    expect(res.rounds).toBeLessThanOrEqual(25);
    expect(res.maxSingleRoundDamage).toBeLessThanOrEqual(BALANCE.maxRoundCastleDamage);
    expect(res.obeliskStrikeSeen).toBe(true);
    expect(res.totalBattleTicks).toBeGreaterThan(200);
  });

  it('produces identical outcomes for identical seeds', () => {
    const a = runFullBotMatch(777);
    const b = runFullBotMatch(777);
    expect(a.winnerId).toBe(b.winnerId);
    expect(a.rounds).toBe(b.rounds);
    expect(a.finalHps).toEqual(b.finalHps);
  });

  it('prevents alive units from penetrating Obelisk, alive Castles, alive Towers, or Obstacles', () => {
    const engine = new MatchEngine(
      [
        { id: 'b1', name: 'Bot Alpha', isBot: true },
        { id: 'b2', name: 'Bot Beta', isBot: true },
        { id: 'b3', name: 'Bot Gamma', isBot: true },
      ],
      1337,
    );

    let ticksChecked = 0;
    while (engine.state.phase !== 'GAME_OVER' && engine.state.round <= 6) {
      if (engine.state.phase === 'PLANNING') {
        engine.runBotsPlanning();
        engine.startBattleIfReady();
      } else if (engine.state.phase === 'BATTLE') {
        engine.tickBattle(0.05);
        const battle = engine.state.battle;
        if (!battle) continue;
        ticksChecked++;
        for (const u of battle.units) {
          if (!u.alive) continue;
          const obDist = Math.hypot(u.x - engine.state.map.obeliskPos.x, u.z - engine.state.map.obeliskPos.z);
          expect(obDist).toBeGreaterThanOrEqual(4.35 + u.radius - 0.1);
          for (const c of battle.castles) {
            if (!c.alive) continue;
            expect(Math.hypot(u.x - c.x, u.z - c.z)).toBeGreaterThanOrEqual(5.1 + u.radius - 0.1);
          }
          for (const t of battle.towers) {
            if (!t.alive) continue;
            expect(Math.hypot(u.x - t.x, u.z - t.z)).toBeGreaterThanOrEqual(2.25 + u.radius - 0.1);
          }
          for (const obs of engine.state.map.obstacles) {
            if (!u.isFlying) {
              expect(Math.hypot(u.x - obs.x, u.z - obs.z)).toBeGreaterThanOrEqual(obs.radius + u.radius + 0.05);
            }
          }
        }
      } else if (engine.state.phase === 'ROUND_SUMMARY') {
        engine.startNextPlanningRound();
      }
    }
    expect(ticksChecked).toBeGreaterThan(200);
  });

  it('sole survivor center unit finishes capturing Obelisk first, awards +2g, then triggers Siege Rush', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'Sole', isBot: false },
        { id: 'p2', name: 'Empty1', isBot: false },
        { id: 'p3', name: 'Empty2', isBot: false },
      ],
      404,
    );
    const p1 = engine.getPlayer('p1')!;
    p1.heroes = [
      {
        uid: 'c1',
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
    engine.getPlayer('p2')!.heroes = [];
    engine.getPlayer('p3')!.heroes = [];

    const rng = new SeededRng(404);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    let sawFinishing = false;
    let sawGoldOnCapture = false;
    let sawSiegeRush = false;

    for (let i = 0; i < 360 && !battle.finished; i++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
      if (battle.obeliskFinishingCapture) sawFinishing = true;
      if (battle.vfxQueue.some((e) => e.type === 'gold_gain' && e.playerId === 'p1')) sawGoldOnCapture = true;
      if (battle.obelisk.ownerPlayerId === 'p1' && battle.siegeRushTimer !== null) sawSiegeRush = true;
    }

    expect(sawFinishing).toBe(true);
    expect(battle.obelisk.ownerPlayerId).toBe('p1');
    expect(sawGoldOnCapture).toBe(true);
    expect(sawSiegeRush).toBe(true);
  });

  it('archer ordered to enemy castle obeys the order and engages the tower instead of deserting across the map', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'Flanker', isBot: false },
        { id: 'p2', name: 'Neighbor', isBot: false },
        { id: 'p3', name: 'Other', isBot: false },
      ],
      909,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p1.heroes = [
      {
        uid: 'a1',
        defId: 'light_archer',
        star: 1,
        slotIndex: 0,
        benchIndex: null,
        route: 'left',
        waypoints: [{ kind: 'castle', playerIndex: 1 }],
        tier2Branch: null,
        tier3Branch: null,
        artifactId: null,
        investedGold: 1,
        purchasedThisRound: false,
      },
    ];
    p2.heroes = [
      {
        uid: 'e1',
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
    ];

    p1.squadOrders[1] = { kind: 'castle', playerIndex: 1 };
    const rng = new SeededRng(909);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const p2Tower = battle.towers.find((t) => t.playerId === 'p2' && t.alive)!;
    const archer = battle.units.find((u) => u.heroUid === 'a1')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;
    archer.x = p2Tower.x + 14;
    archer.z = p2Tower.z;
    e1.x = 35;
    e1.z = 35;

    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(archer.targetId).toBe(p2Tower.id);
  });

  it('flank melee escort leads ahead of flank archer toward enemy tower', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'Escort', isBot: false },
        { id: 'p2', name: 'Defender', isBot: false },
        { id: 'p3', name: 'Other', isBot: false },
      ],
      606,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    // Place archer slightly in front of paladin on the SAME flank — paladin must overtake and lead!
    p1.heroes = [
      {
        uid: 'arch',
        defId: 'light_archer',
        star: 1,
        slotIndex: 0,
        benchIndex: null,
        route: 'left',
        tier2Branch: null,
        tier3Branch: null,
        artifactId: null,
        investedGold: 1,
        purchasedThisRound: false,
      },
      {
        uid: 'tank',
        defId: 'light_paladin',
        star: 1,
        slotIndex: 4,
        benchIndex: null,
        route: 'left',
        tier2Branch: null,
        tier3Branch: null,
        artifactId: null,
        investedGold: 1,
        purchasedThisRound: false,
      },
    ];
    p1.squadOrders[1] = { kind: 'castle', playerIndex: 1 };
    p2.heroes = [];

    const rng = new SeededRng(606);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const p2Tower = battle.towers.find((t) => t.playerId === 'p2' && t.alive)!;

    let firstInTowerRange: string | null = null;
    for (let i = 0; i < 500 && !battle.finished && !firstInTowerRange; i++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
      const arch = battle.units.find((u) => u.heroUid === 'arch' && u.alive);
      const tank = battle.units.find((u) => u.heroUid === 'tank' && u.alive);
      if (tank && Math.hypot(tank.x - p2Tower.x, tank.z - p2Tower.z) <= BALANCE.fortifications.towerRange) {
        firstInTowerRange = 'tank';
      } else if (arch && Math.hypot(arch.x - p2Tower.x, arch.z - p2Tower.z) <= BALANCE.fortifications.towerRange) {
        firstInTowerRange = 'arch';
      }
    }

    expect(firstInTowerRange).toBe('tank');
  });

  it('scales castle damage cap by round (10 on R1, 14 on R3, 25 on R9+)', () => {
    expect(getRoundCastleDamageCap(1)).toBe(10);
    expect(getRoundCastleDamageCap(2)).toBe(10);
    expect(getRoundCastleDamageCap(3)).toBe(14);
    expect(getRoundCastleDamageCap(4)).toBe(14);
    expect(getRoundCastleDamageCap(5)).toBe(18);
    expect(getRoundCastleDamageCap(7)).toBe(22);
    expect(getRoundCastleDamageCap(9)).toBe(BALANCE.maxRoundCastleDamage);

    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
      ],
      111,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p1.heroes = [
      {
        uid: 'd1',
        defId: 'dark_dragon',
        star: 3,
        slotIndex: 0,
        benchIndex: null,
        route: 'left',
        tier2Branch: 'branchA',
        tier3Branch: 'branchA',
        artifactId: null,
        investedGold: 45,
        purchasedThisRound: false,
      },
    ];
    p2.heroes = [];
    const rng = new SeededRng(111);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    for (let i = 0; i < 600 && !battle.finished; i++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    }
    const c2 = battle.castles.find((c) => c.playerId === 'p2')!;
    expect(c2.roundDamageTaken).toBeLessThanOrEqual(10 + 0.001);
  });

  it('Patrol order performs attack-move (engages enemies along the path instead of walking past blindly)', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'Raider', isBot: false },
        { id: 'p2', name: 'Blocker', isBot: false },
      ],
      222,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p1.heroes = [
      { uid: 'h1', defId: 'light_paladin', star: 1, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
    ];
    p2.heroes = [
      { uid: 'h2', defId: 'dark_orc', star: 1, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
    ];
    const rng = new SeededRng(222);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const u1 = battle.units.find((u) => u.heroUid === 'h1')!;
    const u2 = battle.units.find((u) => u.heroUid === 'h2')!;
    u1.x = 0; u1.z = 8;
    u2.x = 0; u2.z = 4;
    // Patrol behind the enemy orc (empty ground stays in Attack-Move 'patrol' mode)
    expect(issueSquadOrder(battle, 'p1', 1, 0, -25).ok).toBe(true);
    const sq1 = battle.squads.find((s) => s.playerId === 'p1' && s.squadId === 1)!;
    expect(sq1.order.kind).toBe('patrol');
    for (let i = 0; i < 60; i++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    }
    expect(u2.hp).toBeLessThan(u2.maxHp);
    expect(battle.damageByHero['h1'].damage).toBeGreaterThan(0);
  });

  it('Squad siege order engages blocking defenders first, then hits target tower without extra siege bonus', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'Sieger', isBot: false },
        { id: 'p2', name: 'Defender', isBot: false },
      ],
      404,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p1.heroes = [
      { uid: 'h1', defId: 'light_paladin', star: 1, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
      { uid: 'h1r', defId: 'light_archer', star: 1, slotIndex: 1, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
    ];
    p2.heroes = [
      { uid: 'h2', defId: 'dark_orc', star: 1, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
    ];
    const rng = new SeededRng(404);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const paladin = battle.units.find((u) => u.heroUid === 'h1')!;
    const archer = battle.units.find((u) => u.heroUid === 'h1r')!;
    const blocker = battle.units.find((u) => u.heroUid === 'h2')!;
    const tower = battle.towers.find((t) => t.playerId === 'p2' && t.alive)!;

    const dirX = tower.x === 0 && tower.z === 0 ? 1 : -tower.x / Math.hypot(tower.x, tower.z);
    const dirZ = tower.x === 0 && tower.z === 0 ? 0 : -tower.z / Math.hypot(tower.x, tower.z);
    paladin.x = tower.x + dirX * 14;
    paladin.z = tower.z + dirZ * 14;
    archer.x = tower.x + dirX * 10.5;
    archer.z = tower.z + dirZ * 10.5;
    blocker.x = tower.x + dirX * 8;
    blocker.z = tower.z + dirZ * 8;
    blocker.damage = 0;

    expect(issueSquadOrder(battle, 'p1', 1, tower.x, tower.z, tower.id, 'tower').ok).toBe(true);
    const sq1 = battle.squads.find((s) => s.playerId === 'p1' && s.squadId === 1)!;
    expect(sq1.order.kind).toBe('siege');
    expect(sq1.order.targetTowerId).toBe(tower.id);

    const startTowerHp = tower.hp;
    const startBlockerHp = blocker.hp;
    for (let i = 0; i < 40; i++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    }
    expect(blocker.hp).toBeLessThan(startBlockerHp);

    // Once blocking defender falls, squad resumes attacking the tower
    blocker.alive = false;
    blocker.hp = 0;
    for (let i = 0; i < 65; i++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    }
    expect(tower.hp).toBeLessThan(startTowerHp);
    const archerDist = Math.hypot(archer.x - tower.x, archer.z - tower.z);
    expect(archerDist).toBeLessThan(12.0);
  });

  it('Squad attack order targets enemy squad as a whole without sniping past frontline tank', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'Assassin', isBot: false },
        { id: 'p2', name: 'BacklineOwner', isBot: false },
      ],
      505,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p1.heroes = [
      { uid: 'h1', defId: 'light_paladin', star: 1, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
    ];
    p2.heroes = [
      { uid: 'h2t', defId: 'dark_orc', star: 1, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
      { uid: 'h2a', defId: 'light_archer', star: 1, slotIndex: 1, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
    ];
    const rng = new SeededRng(505);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const paladin = battle.units.find((u) => u.heroUid === 'h1')!;
    const tank = battle.units.find((u) => u.heroUid === 'h2t')!;
    const archer = battle.units.find((u) => u.heroUid === 'h2a')!;

    paladin.x = 0; paladin.z = 8.2;
    tank.x = 0; tank.z = 5.5;
    archer.x = 4.5; archer.z = 4.5;
    tank.damage = 0;
    archer.damage = 0;

    expect(issueSquadOrder(battle, 'p1', 1, archer.x, archer.z, archer.id, 'unit').ok).toBe(true);
    const sq1 = battle.squads.find((s) => s.playerId === 'p1' && s.squadId === 1)!;
    expect(sq1.order.kind).toBe('attack_unit');
    expect(sq1.order.targetUnitId).toBeUndefined();
    expect(sq1.order.targetPlayerId).toBe('p2');
    expect(sq1.order.targetSquadId).toBe(1);

    const startTankHp = tank.hp;
    const startArcherHp = archer.hp;
    for (let i = 0; i < 40; i++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    }
    expect(tank.hp).toBeLessThan(startTankHp);
    expect(archer.hp).toBe(startArcherHp);
  });

  it('keeps Sudden Death zone disabled even late in battle (no ring burn damage)', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'TankA', isBot: false },
        { id: 'p2', name: 'TankB', isBot: false },
      ],
      333,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p1.heroes = [
      { uid: 't1', defId: 'light_paladin', star: 3, slotIndex: 0, benchIndex: null, route: 'guard', tier2Branch: 'branchA', tier3Branch: 'branchA', artifactId: null, investedGold: 9, purchasedThisRound: false },
    ];
    p2.heroes = [
      { uid: 't2', defId: 'undead_golem', star: 3, slotIndex: 0, benchIndex: null, route: 'guard', tier2Branch: 'branchB', tier3Branch: 'branchB', artifactId: null, investedGold: 9, purchasedThisRound: false },
    ];
    const rng = new SeededRng(333);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const u1 = battle.units.find((u) => u.heroUid === 't1')!;
    u1.armor = 500;
    u1.x = 0;
    u1.z = 29;
    const hpBefore = u1.hp;
    battle.elapsedSec = 45;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(battle.suddenDeathActive).toBe(false);
    expect(battle.suddenDeathRadius).toBe(999);
    expect(u1.hp).toBe(hpBefore);
    expect(u1.frameDmgMult).toBeCloseTo(1.0, 2);
    expect(battle.vfxQueue.some((e) => e.type === 'damage_num' && e.color === '#ff4d4f')).toBe(false);
  });

  it('prevents stalemate between catapult holding captured Obelisk and guard unit at castle', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'ObeliskHolder', isBot: false },
        { id: 'p2', name: 'Defender', isBot: false },
        { id: 'p3', name: 'Empty', isBot: false },
      ],
      612,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p1.heroes = [
      { uid: 'cat', defId: 'light_catapult', star: 2, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: 'branchA', tier3Branch: null, artifactId: null, investedGold: 9, purchasedThisRound: false },
    ];
    p2.heroes = [
      { uid: 'grd', defId: 'light_paladin', star: 2, slotIndex: 0, benchIndex: null, route: 'guard', tier2Branch: 'branchA', tier3Branch: null, artifactId: null, investedGold: 3, purchasedThisRound: false },
    ];
    engine.getPlayer('p3')!.heroes = [];

    const rng = new SeededRng(612);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    battle.obelisk.ownerPlayerId = 'p1';
    battle.obelisk.progress = 1;
    const cat = battle.units.find((u) => u.heroUid === 'cat')!;
    const grd = battle.units.find((u) => u.heroUid === 'grd')!;
    cat.x = 2;
    cat.z = 5;
    const catStartX = cat.x;
    const catStartZ = cat.z;
    const grdStartX = grd.x;
    const grdStartZ = grd.z;
    const grdStartHp = grd.hp;
    const catStartHp = cat.hp;

    for (let i = 0; i < 300 && !battle.finished; i++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    }

    const catMoved = Math.hypot(cat.x - catStartX, cat.z - catStartZ) > 3;
    const grdMoved = Math.hypot(grd.x - grdStartX, grd.z - grdStartZ) > 3;
    expect(catMoved || grdMoved).toBe(true);
    expect(grd.hp < grdStartHp || cat.hp < catStartHp || battle.damageByHero['cat'].damage > 0 || battle.damageByHero['grd'].damage > 0).toBe(true);
  });

  it('nerfs summons vs structures, resets inherited siegeBonus, and towers shred summons 2.5x', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'Summoner', isBot: false },
        { id: 'p2', name: 'Defender', isBot: false },
      ],
      444,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p1.heroes = [
      { uid: 's1', defId: 'dark_imp_master', star: 2, slotIndex: 0, benchIndex: null, route: 'left', tier2Branch: 'branchB', tier3Branch: null, artifactId: null, investedGold: 6, purchasedThisRound: false },
    ];
    p1.squadOrders[1] = { kind: 'castle', playerIndex: 1 };
    p2.heroes = [];
    const rng = new SeededRng(444);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const master = battle.units.find((u) => u.heroUid === 's1')!;
    master.siegeBonus = 2.0; // should NOT leak to spawned imps!
    master.summonTimer = 0.01;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    const imp = battle.units.find((u) => u.role === 'summon');
    expect(imp).toBeTruthy();
    expect(imp!.siegeBonus).toBe(0);
    expect(imp!.lifespanTimer).toBeDefined();

    // Place imp next to enemy tower & measure tower damage multiplier (2.5x)
    const p2Tower = battle.towers.find((t) => t.playerId === 'p2' && t.alive)!;
    const towerHpBefore = p2Tower.hp;
    imp!.x = p2Tower.x + 2.0;
    imp!.z = p2Tower.z;
    imp!.atkTimer = 0;
    master.alive = false; // isolate imp vs tower
    p2Tower.atkTimer = 0;
    imp!.hp = 500;
    imp!.maxHp = 500;
    const impHpBefore = imp!.hp;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    // Imp deals 0.35x damage to tower (no extra siege order bonus), mitigated by Lv.1 tower armor (20)
    expect(towerHpBefore - p2Tower.hp).toBeCloseTo(
      imp!.damage * (1 + BALANCE.commandOrders.siegeDmgBonus) * 0.35 * (100 / (100 + p2Tower.armor)),
      1,
    );
    // Advance until tower projectile hits imp
    for (let i = 0; i < 15 && imp!.alive; i++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    }
    const expectedTowerHit = p2Tower.damage * 2.5 * (100 / (100 + imp!.armor));
    expect(impHpBefore - imp!.hp).toBeGreaterThanOrEqual(expectedTowerHit - 1);
  });

  it('populates activeSynergies on RoundSummary playerDeltas', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'SynPlayer', isBot: false },
        { id: 'p2', name: 'Other', isBot: false },
      ],
      555,
    );
    const p1 = engine.getPlayer('p1')!;
    p1.heroes = [
      { uid: 'h1', defId: 'light_paladin', star: 1, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
      { uid: 'h2', defId: 'light_archer', star: 1, slotIndex: 1, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
      { uid: 'h3', defId: 'light_cleric', star: 1, slotIndex: 2, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 2, purchasedThisRound: false },
    ];
    engine.getPlayer('p2')!.heroes = [];
    engine.enterBattle();
    for (let i = 0; i < 1200 && engine.state.phase === 'BATTLE'; i++) {
      engine.tickBattle(0.05);
    }
    expect(engine.state.lastSummary).toBeTruthy();
    const d1 = engine.state.lastSummary!.playerDeltas.find((d) => d.playerId === 'p1')!;
    expect(d1.activeSynergies.some((s) => s.id === 'light' && s.activeTierCount === 3)).toBe(true);
    expect(d1.color).toBeTruthy();
    expect(d1.playerIndex).toBe(0);
  });

  it('supports 1v1 (2p) and 1v3 (4p) bot matches and curves 1v1 left/right flanks oppositely', () => {
    // Verify 1v1 left vs right flank curves around Obelisk on opposite X sides
    const duelEngine = new MatchEngine(
      [
        { id: 'p0', name: 'South', isBot: false },
        { id: 'p1', name: 'North', isBot: false },
      ],
      808,
    );
    const p0 = duelEngine.getPlayer('p0')!;
    const leftObj = duelEngine.state.map.mapObjects.find((o) => o.x < 0);
    const rightObj = duelEngine.state.map.mapObjects.find((o) => o.x > 0);
    p0.heroes = [
      { uid: 'fl', defId: 'light_griffin', star: 1, slotIndex: 0, benchIndex: null, route: 'left', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 4, purchasedThisRound: false },
      { uid: 'fr', defId: 'dark_rider', star: 1, slotIndex: 10, benchIndex: null, route: 'right', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 4, purchasedThisRound: false },
    ];
    p0.squadOrders[1] = leftObj ? { kind: 'map_object', objectId: leftObj.id } : { kind: 'castle', playerIndex: 1 };
    p0.squadOrders[3] = rightObj ? { kind: 'map_object', objectId: rightObj.id } : { kind: 'castle', playerIndex: 1 };
    duelEngine.getPlayer('p1')!.heroes = [
      { uid: 'def1', defId: 'light_paladin', star: 1, slotIndex: 0, benchIndex: null, route: 'guard', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
    ];
    const duelRng = new SeededRng(808);
    const duelBattle = createBattleState(1, duelEngine.state.players, duelEngine.state.map, duelRng);
    for (let i = 0; i < 40; i++) stepBattle(duelBattle, duelEngine.state.players, duelEngine.state.map, duelRng, 0.05);
    const fl = duelBattle.units.find((u) => u.heroUid === 'fl')!;
    const fr = duelBattle.units.find((u) => u.heroUid === 'fr')!;
    expect(fl.x).toBeLessThan(-2);
    expect(fr.x).toBeGreaterThan(2);

    // Full bot matches for 2p and 4p
    for (const count of [2, 4]) {
      const bots = Array.from({ length: count }, (_, idx) => ({ id: `b${idx}`, name: `Bot${idx}`, isBot: true }));
      const eng = new MatchEngine(bots, 900 + count);
      let maxR = 0;
      while (eng.state.phase !== 'GAME_OVER' && maxR < 35) {
        maxR = Math.max(maxR, eng.state.round);
        if (eng.state.phase === 'PLANNING') { eng.runBotsPlanning(); eng.startBattleIfReady(); }
        else if (eng.state.phase === 'BATTLE') { eng.tickBattle(0.05); }
        else if (eng.state.phase === 'ROUND_SUMMARY') { eng.startNextPlanningRound(); }
      }
      expect(eng.state.phase).toBe('GAME_OVER');
      expect(maxR).toBeLessThanOrEqual(25);
    }
  });

  it('scales tower HP and damage by +8%/round starting at round 3 (capped at x1.5) and sets armor', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'A', isBot: false },
        { id: 'p2', name: 'B', isBot: false },
      ],
      1001,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p1.fortificationsLevel = 1;
    p2.fortificationsLevel = 3;

    const b1 = createBattleState(1, engine.state.players, engine.state.map, new SeededRng(1001));
    const b2 = createBattleState(2, engine.state.players, engine.state.map, new SeededRng(1001));
    const b3 = createBattleState(3, engine.state.players, engine.state.map, new SeededRng(1001));
    const b5 = createBattleState(5, engine.state.players, engine.state.map, new SeededRng(1001));
    const b12 = createBattleState(12, engine.state.players, engine.state.map, new SeededRng(1001));

    const p1t1 = b1.towers.find((t) => t.playerId === 'p1')!;
    const p1t2 = b2.towers.find((t) => t.playerId === 'p1')!;
    const p1t3 = b3.towers.find((t) => t.playerId === 'p1')!;
    const p2t5 = b5.towers.find((t) => t.playerId === 'p2')!;
    const p2t12 = b12.towers.find((t) => t.playerId === 'p2')!;

    expect(p1t1.maxHp).toBe(950);
    expect(p1t1.damage).toBe(70);
    expect(p1t1.armor).toBe(20);
    expect(p1t1.range).toBe(BALANCE.fortifications.towerRange);
    expect(p1t1.range).toBe(15.3);
    expect(p1t2.maxHp).toBe(950);
    expect(p1t2.damage).toBe(70);
    expect(p1t3.maxHp).toBe(Math.round(950 * 1.08));
    expect(p1t3.damage).toBe(Math.round(70 * 1.08));
    expect(p2t5.maxHp).toBe(Math.round(2100 * 1.24));
    expect(p2t5.damage).toBe(Math.round(135 * 1.24));
    expect(p2t5.armor).toBe(50);
    expect(p2t5.slowFactor).toBeCloseTo(0.3, 4);
    expect(p2t5.splashRadius).toBeCloseTo(2.5, 4);
    // Cap at x1.5 by round 9+
    expect(p2t12.maxHp).toBe(Math.round(2100 * 1.5));
    expect(p2t12.damage).toBe(Math.round(135 * 1.5));
  });

  it('reduces melee and ranged damage to towers using standard armor formula', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'Attacker', isBot: false },
        { id: 'p2', name: 'Defender', isBot: false },
      ],
      1002,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p2.fortificationsLevel = 3;
    p1.heroes = [
      { uid: 'm1', defId: 'light_paladin', star: 1, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
      { uid: 'r1', defId: 'light_archer', star: 1, slotIndex: 1, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
    ];
    p1.squadOrders[1] = { kind: 'castle', playerIndex: 1 };
    p2.heroes = [];

    // Melee hit on Lv.3 tower (armor 50) — kill the second tower so targeting is unambiguous
    const rngMelee = new SeededRng(1002);
    const bMelee = createBattleState(1, engine.state.players, engine.state.map, rngMelee);
    const melee = bMelee.units.find((u) => u.heroUid === 'm1')!;
    const archerHidden = bMelee.units.find((u) => u.heroUid === 'r1')!;
    archerHidden.alive = false;
    const p2TowersMelee = bMelee.towers.filter((t) => t.playerId === 'p2');
    const tMelee = p2TowersMelee[0];
    p2TowersMelee[1].alive = false;
    melee.waypoints = [{ kind: 'castle', playerIndex: 1 }];
    melee.waypointIndex = 0;
    tMelee.atkTimer = 999;
    melee.x = tMelee.x + 2.0;
    melee.z = tMelee.z;
    melee.atkTimer = 0;
    const meleeHpBefore = tMelee.hp;
    stepBattle(bMelee, engine.state.players, engine.state.map, rngMelee, 0.05);
    const meleeExpected = melee.damage * (1 + melee.siegeBonus + BALANCE.commandOrders.siegeDmgBonus) * (100 / (100 + 50));
    expect(meleeHpBefore - tMelee.hp).toBeCloseTo(meleeExpected, 1);

    // Ranged hit on Lv.3 tower (armor 50)
    const rngRanged = new SeededRng(1002);
    const bRanged = createBattleState(1, engine.state.players, engine.state.map, rngRanged);
    const meleeHidden = bRanged.units.find((u) => u.heroUid === 'm1')!;
    meleeHidden.alive = false;
    const ranged = bRanged.units.find((u) => u.heroUid === 'r1')!;
    const p2TowersRanged = bRanged.towers.filter((t) => t.playerId === 'p2');
    const tRanged = p2TowersRanged[0];
    p2TowersRanged[1].alive = false;
    ranged.waypoints = [{ kind: 'castle', playerIndex: 1 }];
    ranged.waypointIndex = 0;
    tRanged.atkTimer = 999;
    ranged.x = tRanged.x + 5.0;
    ranged.z = tRanged.z;
    ranged.atkTimer = 0;
    ranged.critChance = 0;
    const rangedHpBefore = tRanged.hp;
    for (let i = 0; i < 20 && tRanged.hp === rangedHpBefore; i++) {
      stepBattle(bRanged, engine.state.players, engine.state.map, rngRanged, 0.05);
    }
    const rangedExpected = ranged.damage * (1 + ranged.siegeBonus + BALANCE.commandOrders.siegeDmgBonus) * (100 / (100 + 50));
    expect(rangedHpBefore - tRanged.hp).toBeCloseTo(rangedExpected, 1);
  });

  it('prioritizes nearest enemy hero over closer summon in tower range 15.3 (4 hexes) and fires back on long-range shooters', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'Invader', isBot: false },
        { id: 'p2', name: 'Defender', isBot: false },
      ],
      1003,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p1.heroes = [
      { uid: 's1', defId: 'dark_imp_master', star: 2, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: 'branchB', tier3Branch: null, artifactId: null, investedGold: 6, purchasedThisRound: false },
    ];
    p2.heroes = [];
    const rng = new SeededRng(1003);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const master = battle.units.find((u) => u.heroUid === 's1')!;
    const tower = battle.towers.find((t) => t.playerId === 'p2')!;

    // Spawn a summon first
    tower.atkTimer = 999;
    master.summonTimer = 0.01;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    const imp = battle.units.find((u) => u.role === 'summon')!;
    expect(imp).toBeTruthy();

    // Place summon closer (dist 4) and hero farther but within 14.0 (dist 12)
    imp.x = tower.x + 4.0;
    imp.z = tower.z;
    master.x = tower.x + 12.0;
    master.z = tower.z;
    tower.atkTimer = 0;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    const heroShot = battle.projectiles.find((p) => p.fromTower);
    expect(heroShot?.targetId).toBe(master.id);

    // Move hero outside tower range 14.0 (and clear targetId so it is not shooting own defense) -> tower falls back to summon
    battle.projectiles.length = 0;
    master.x = tower.x + BALANCE.fortifications.towerRange + 4.0;
    master.z = tower.z;
    master.targetId = null;
    tower.atkTimer = 0;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    const summonShot = battle.projectiles.find((p) => p.fromTower);
    expect(summonShot?.targetId).toBe(imp.id);
  });

  it('tower retaliates against long-range archers (Sniper + Archer 4) and Catapult shooting the tower beyond base range', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'Sniper', isBot: false },
        { id: 'p2', name: 'Defender', isBot: false },
      ],
      1009,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p1.heroes = [
      { uid: 'sn', defId: 'light_archer', star: 2, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: 'branchB', tier3Branch: null, artifactId: null, investedGold: 3, purchasedThisRound: false },
      { uid: 'cat', defId: 'light_catapult', star: 1, slotIndex: 1, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 3, purchasedThisRound: false },
      { uid: 'cb', defId: 'undead_crossbow', star: 1, slotIndex: 2, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
      { uid: 'ti', defId: 'light_titan', star: 1, slotIndex: 3, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 5, purchasedThisRound: false },
    ];
    p1.squadOrders[1] = { kind: 'castle', playerIndex: 1 };
    p2.heroes = [];
    const rng = new SeededRng(1009);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const tower = battle.towers.find((t) => t.playerId === 'p2')!;
    const sniper = battle.units.find((u) => u.heroUid === 'sn')!;
    // Hide other heroes far away so tower picks sniper unambiguously
    for (const u of battle.units) {
      if (u.heroUid !== 'sn') { u.x = -50; u.z = -50; }
    }
    // Sniper has base 11 + 2.5 (branchB) + 3.0 (Archer 4 synergy) = 16.5 range; attacks tower from 18.8 > 14.0
    expect(sniper.range).toBeCloseTo(16.5, 2);
    const dirX = -tower.x / Math.hypot(tower.x, tower.z);
    const dirZ = -tower.z / Math.hypot(tower.x, tower.z);
    sniper.x = tower.x + dirX * (sniper.range + 2.3);
    sniper.z = tower.z + dirZ * (sniper.range + 2.3);
    sniper.targetId = tower.id;
    sniper.waypoints = [{ kind: 'castle', playerIndex: 1 }];
    tower.atkTimer = 0;

    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    const shot = battle.projectiles.find((p) => p.fromTower);
    expect(shot?.targetId).toBe(sniper.id);
  });

  it('both allied towers (4-hex range 15.3 + mutual cover) fire on the same melee attacker hitting Tower 0', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'Attacker', isBot: false },
        { id: 'p2', name: 'Defender', isBot: false },
      ],
      1104,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p2.fortificationsLevel = 2; // 2 allied towers
    p1.heroes = [
      {
        uid: 'm1',
        defId: 'light_paladin',
        star: 3,
        slotIndex: 0,
        benchIndex: null,
        route: 'center',
        waypoints: [{ kind: 'castle', playerIndex: 1 }],
        tier2Branch: 'branchA',
        tier3Branch: 'branchA',
        artifactId: null,
        investedGold: 9,
        purchasedThisRound: false,
      },
    ];
    p1.squadOrders[1] = { kind: 'castle', playerIndex: 1 };
    p2.heroes = [];
    const rng = new SeededRng(1104);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const attacker = battle.units.find((u) => u.heroUid === 'm1')!;
    const towers = battle.towers.filter((t) => t.playerId === 'p2');
    expect(towers.length).toBe(2);
    const [t0, t1] = towers;
    // Place attacker right next to t0 on the side away from t1 so mutual cover must kick in if >15.3u
    const awayX = t0.x - t1.x;
    const awayZ = t0.z - t1.z;
    const awayLen = Math.hypot(awayX, awayZ) || 1;
    attacker.x = t0.x + (awayX / awayLen) * 2.4;
    attacker.z = t0.z + (awayZ / awayLen) * 2.4;
    attacker.targetId = t0.id;
    t0.atkTimer = 0;
    t1.atkTimer = 0;

    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    const towerShots = battle.projectiles.filter((p) => p.fromTower && p.targetId === attacker.id);
    expect(towerShots.length).toBe(2);
    expect(new Set(towerShots.map((p) => p.sourceUnitId)).size).toBe(2);
  });

  it('applies Lv.2 slow and Lv.3 splash (100% primary, 50% secondary, x2.5 on summons)', () => {
    // Lv.2 slow
    const eng2 = new MatchEngine(
      [
        { id: 'p1', name: 'Invader', isBot: false },
        { id: 'p2', name: 'Defender', isBot: false },
      ],
      1004,
    );
    eng2.getPlayer('p1')!.heroes = [
      { uid: 'h1', defId: 'light_paladin', star: 1, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 1, purchasedThisRound: false },
    ];
    eng2.getPlayer('p2')!.heroes = [];
    eng2.getPlayer('p2')!.fortificationsLevel = 2;
    const rng2 = new SeededRng(1004);
    const b2 = createBattleState(1, eng2.state.players, eng2.state.map, rng2);
    const h2 = b2.units.find((u) => u.heroUid === 'h1')!;
    const t2a = b2.towers.filter((t) => t.playerId === 'p2')[0];
    const t2b = b2.towers.filter((t) => t.playerId === 'p2')[1];
    t2b.alive = false;
    h2.x = t2a.x + 6.0;
    h2.z = t2a.z;
    t2a.atkTimer = 0;
    for (let i = 0; i < 15 && h2.slowTimer <= 0; i++) {
      stepBattle(b2, eng2.state.players, eng2.state.map, rng2, 0.05);
    }
    expect(h2.slowAmount).toBeCloseTo(0.3, 4);
    expect(h2.slowTimer).toBeGreaterThan(1.5);

    // Lv.3 splash: primary 100%, nearby hero 50%, nearby summon 50% * 2.5, far hero untouched
    const eng3 = new MatchEngine(
      [
        { id: 'p1', name: 'Invader', isBot: false },
        { id: 'p2', name: 'Defender', isBot: false },
      ],
      1005,
    );
    eng3.getPlayer('p1')!.heroes = [
      { uid: 'p_primary', defId: 'light_paladin', star: 2, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 3, purchasedThisRound: false },
      { uid: 'p_near', defId: 'light_paladin', star: 2, slotIndex: 1, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 3, purchasedThisRound: false },
      { uid: 'p_far', defId: 'light_paladin', star: 2, slotIndex: 2, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 3, purchasedThisRound: false },
      { uid: 's_gen', defId: 'dark_imp_master', star: 2, slotIndex: 3, benchIndex: null, route: 'center', tier2Branch: 'branchB', tier3Branch: null, artifactId: null, investedGold: 6, purchasedThisRound: false },
    ];
    eng3.getPlayer('p2')!.heroes = [];
    eng3.getPlayer('p2')!.fortificationsLevel = 3;
    const rng3 = new SeededRng(1005);
    const b3 = createBattleState(1, eng3.state.players, eng3.state.map, rng3);
    const towers3 = b3.towers.filter((t) => t.playerId === 'p2');
    const t3 = towers3[0];
    towers3[1].alive = false;
    const sGen = b3.units.find((u) => u.heroUid === 's_gen')!;
    t3.atkTimer = 999;
    sGen.summonTimer = 0.01;
    stepBattle(b3, eng3.state.players, eng3.state.map, rng3, 0.05);
    const imp = b3.units.find((u) => u.role === 'summon')!;
    expect(imp).toBeTruthy();
    sGen.alive = false;

    const primary = b3.units.find((u) => u.heroUid === 'p_primary')!;
    const near = b3.units.find((u) => u.heroUid === 'p_near')!;
    const far = b3.units.find((u) => u.heroUid === 'p_far')!;
    for (const u of [primary, near, far, imp]) {
      u.armor = 0;
      u.auraRadius = 0;
      u.auraArmor = 0;
      u.frameArmorBonus = 0;
      u.armorDebuffAmount = 0;
      u.armorDebuffTimer = 0;
      u.speed = 0;
      u.atkTimer = 999;
      u.baseMaxHp = 1000;
      u.maxHp = 1000;
      u.hp = 1000;
    }
    primary.x = t3.x + 5.0;
    primary.z = t3.z;
    near.x = t3.x + 6.8; // 1.8 from primary (inside R=2.5)
    near.z = t3.z;
    imp.x = t3.x + 6.5; // 1.5 from primary (inside R=2.5)
    imp.z = t3.z;
    far.x = t3.x + 9.0; // 4.0 from primary (outside R=2.5)
    far.z = t3.z;

    t3.atkTimer = 0;
    stepBattle(b3, eng3.state.players, eng3.state.map, rng3, 0.05);
    // Stop further tower shots so we isolate one volley
    t3.atkTimer = 999;
    for (let i = 0; i < 15 && b3.projectiles.some((p) => p.fromTower); i++) {
      stepBattle(b3, eng3.state.players, eng3.state.map, rng3, 0.05);
    }

    expect(1000 - primary.hp).toBeCloseTo(t3.damage, 1);
    expect(1000 - near.hp).toBeCloseTo(t3.damage * 0.5, 1);
    expect(1000 - imp.hp).toBeCloseTo(t3.damage * 0.5 * 2.5, 1);
    expect(far.hp).toBe(1000);
    expect(primary.slowAmount).toBeCloseTo(0.3, 4);
    expect(near.slowAmount).toBeCloseTo(0.3, 4);
    expect(imp.slowAmount).toBeCloseTo(0.3, 4);
    expect(far.slowAmount).toBe(0);
  });

  it('lets siege heroes and heroes with siegeBonus ignore 50% of tower armor', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'Siegers', isBot: false },
        { id: 'p2', name: 'Defender', isBot: false },
      ],
      1006,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p2.fortificationsLevel = 3; // armor = 50 -> effective 25 against siege
    p2.heroes = [];
    p1.heroes = [
      { uid: 'sr', defId: 'dark_rider', star: 1, slotIndex: 0, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 4, purchasedThisRound: false },
      { uid: 'sc', defId: 'light_catapult', star: 1, slotIndex: 1, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: null, investedGold: 3, purchasedThisRound: false },
      { uid: 'pr', defId: 'light_paladin', star: 1, slotIndex: 2, benchIndex: null, route: 'center', tier2Branch: null, tier3Branch: null, artifactId: 'siege_ram', investedGold: 1, purchasedThisRound: false },
    ];

    p1.squadOrders[1] = { kind: 'castle', playerIndex: 1 };
    // 1) Melee siege hero (dark_rider)
    const rng1 = new SeededRng(1006);
    const b1 = createBattleState(1, engine.state.players, engine.state.map, rng1);
    const rider = b1.units.find((u) => u.heroUid === 'sr')!;
    for (const u of b1.units) if (u.id !== rider.id) u.alive = false;
    const t1s = b1.towers.filter((t) => t.playerId === 'p2');
    const t1 = t1s[0];
    t1s[1].alive = false;
    rider.waypoints = [{ kind: 'castle', playerIndex: 1 }];
    rider.waypointIndex = 0;
    t1.atkTimer = 999;
    rider.x = t1.x + 2.0;
    rider.z = t1.z;
    rider.atkTimer = 0;
    rider.critChance = 0;
    const hp1 = t1.hp;
    stepBattle(b1, engine.state.players, engine.state.map, rng1, 0.05);
    expect(hp1 - t1.hp).toBeCloseTo(rider.damage * (1 + rider.siegeBonus + BALANCE.commandOrders.siegeDmgBonus) * (100 / (100 + 25)), 1);

    // 2) Ranged siege hero (light_catapult)
    const rng2 = new SeededRng(1006);
    const b2 = createBattleState(1, engine.state.players, engine.state.map, rng2);
    const cat = b2.units.find((u) => u.heroUid === 'sc')!;
    for (const u of b2.units) if (u.id !== cat.id) u.alive = false;
    const t2s = b2.towers.filter((t) => t.playerId === 'p2');
    const t2 = t2s[0];
    t2s[1].alive = false;
    cat.waypoints = [{ kind: 'castle', playerIndex: 1 }];
    cat.waypointIndex = 0;
    t2.atkTimer = 999;
    cat.x = t2.x + 6.0;
    cat.z = t2.z;
    cat.atkTimer = 0;
    cat.critChance = 0;
    const hp2 = t2.hp;
    for (let i = 0; i < 20 && t2.hp === hp2; i++) {
      stepBattle(b2, engine.state.players, engine.state.map, rng2, 0.05);
    }
    expect(hp2 - t2.hp).toBeCloseTo(cat.damage * (1 + cat.siegeBonus + BALANCE.commandOrders.siegeDmgBonus) * (100 / (100 + 25)), 1);

    // 3) Non-siege hero with siege_ram item (siegeBonus > 0)
    const rng3 = new SeededRng(1006);
    const b3 = createBattleState(1, engine.state.players, engine.state.map, rng3);
    const ramPal = b3.units.find((u) => u.heroUid === 'pr')!;
    for (const u of b3.units) if (u.id !== ramPal.id) u.alive = false;
    const t3s = b3.towers.filter((t) => t.playerId === 'p2');
    const t3 = t3s[0];
    t3s[1].alive = false;
    ramPal.waypoints = [{ kind: 'castle', playerIndex: 1 }];
    ramPal.waypointIndex = 0;
    t3.atkTimer = 999;
    ramPal.x = t3.x + 2.0;
    ramPal.z = t3.z;
    ramPal.atkTimer = 0;
    ramPal.critChance = 0;
    const hp3 = t3.hp;
    stepBattle(b3, engine.state.players, engine.state.map, rng3, 0.05);
    expect(ramPal.siegeBonus).toBeGreaterThan(0);
    expect(hp3 - t3.hp).toBeCloseTo(ramPal.damage * (1 + ramPal.siegeBonus + BALANCE.commandOrders.siegeDmgBonus) * (100 / (100 + 25)), 1);
  });

  it('units cannot target or damage a castle while any of its towers stands, then attack castle once destroyed; Obelisk lightning bypasses towers', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'Attacker', isBot: false, faction: 'light' },
        { id: 'p2', name: 'Defender', isBot: false, faction: 'dark' },
      ],
      2026,
    );
    const p1 = engine.getPlayer('p1')!;
    const p2 = engine.getPlayer('p2')!;
    p2.fortificationsLevel = 2; // 2 alive towers
    p1.heroes = [
      {
        uid: 'fl1',
        defId: 'light_angel',
        star: 3,
        slotIndex: 0,
        benchIndex: null,
        route: 'center',
        waypoints: [{ kind: 'castle', playerIndex: 1 }],
        tier2Branch: 'branchA',
        tier3Branch: 'branchA',
        artifactId: null,
        investedGold: 10,
        purchasedThisRound: false,
      },
    ];
    p1.squadOrders[1] = { kind: 'castle', playerIndex: 1 };
    p2.heroes = [];

    const rng = new SeededRng(2026);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const unit = battle.units.find((u) => u.heroUid === 'fl1')!;
    const castle = battle.castles.find((c) => c.playerId === 'p2')!;
    const towers = battle.towers.filter((t) => t.playerId === 'p2');
    expect(towers.length).toBe(2);
    for (const t of towers) t.atkTimer = 999;

    // Place flying melee attacker right next to the enemy castle while towers still live
    unit.x = castle.x + 6.2;
    unit.z = castle.z;
    unit.atkTimer = 0;

    // 1) Even with explicit siege order targeting castle, order redirects to an alive tower
    const orderRes = issueSquadOrder(battle, 'p1', 1, castle.x, castle.z, castle.id, 'castle');
    expect(orderRes.ok).toBe(true);
    const sq1 = battle.squads.find((s) => s.playerId === 'p1' && s.squadId === 1)!;
    expect(sq1.order.kind).toBe('siege');
    expect(towers.some((t) => t.id === sq1.order.targetTowerId)).toBe(true);

    // 2) Normal targeting & attack steps hit towers and deal 0 damage to castle while any tower lives
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(towers.some((t) => t.id === unit.targetId)).toBe(true);
    expect(castle.roundDamageTaken).toBe(0);

    // 3) Obelisk lightning MUST still hit castles directly even while towers are alive
    battle.obelisk.ownerPlayerId = 'p1';
    battle.obelisk.strikeTimer = 0.01;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(castle.roundDamageTaken).toBeGreaterThan(0);

    // 4) Once all towers are destroyed, attacker targets and damages the castle
    const dmgAfterLightning = castle.roundDamageTaken;
    battle.obelisk.ownerPlayerId = null;
    for (const t of towers) {
      t.alive = false;
      t.hp = 0;
    }
    unit.x = castle.x + 6.2;
    unit.z = castle.z;
    unit.atkTimer = 0;
    unit.targetId = null;
    for (let i = 0; i < 40 && castle.roundDamageTaken === dmgAfterLightning; i++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    }
    expect(unit.targetId).toBe(castle.id);
    expect(castle.roundDamageTaken).toBeGreaterThan(dmgAfterLightning);
  });
});

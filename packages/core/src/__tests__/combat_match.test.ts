import { describe, expect, it } from 'vitest';
import { BALANCE } from '@crown/data';
import { createBattleState, stepBattle } from '../combat.js';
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
          maxSingleRoundDamage = Math.max(maxSingleRoundDamage, d.damageTaken);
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
    expect(res.rounds).toBeGreaterThanOrEqual(4);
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
            expect(Math.hypot(u.x - obs.x, u.z - obs.z)).toBeGreaterThanOrEqual(obs.radius + u.radius + 0.4);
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

  it('lone flank archer refuses to walk into live enemy tower range and pivots into enemy army', () => {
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

    const rng = new SeededRng(909);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const p2Tower = battle.towers.find((t) => t.playerId === 'p2' && t.alive)!;

    for (let i = 0; i < 160 && !battle.finished; i++) {
      stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
      const archer = battle.units.find((u) => u.heroUid === 'a1' && u.alive);
      if (archer && p2Tower.alive) {
        const dTower = Math.hypot(archer.x - p2Tower.x, archer.z - p2Tower.z);
        expect(dTower).toBeGreaterThanOrEqual(BALANCE.fortifications.towerRange - 0.05);
      }
    }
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
    p2.heroes = [];

    const rng = new SeededRng(606);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    const p2Tower = battle.towers.find((t) => t.playerId === 'p2' && t.alive)!;

    let firstInTowerRange: string | null = null;
    for (let i = 0; i < 200 && !battle.finished && !firstInTowerRange; i++) {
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
});

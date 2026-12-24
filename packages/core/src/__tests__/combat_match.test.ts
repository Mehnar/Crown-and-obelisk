import { describe, expect, it } from 'vitest';
import { BALANCE } from '@crown/data';
import { MatchEngine } from '../match.js';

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
});

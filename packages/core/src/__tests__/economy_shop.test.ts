import { describe, expect, it } from 'vitest';
import { BALANCE, SQUAD_MAP } from '@crown/data';
import { MatchEngine } from '../match.js';

describe('Economy, Shop & Reposition Budget', () => {
  it('depletes shared pool on buy and returns squad + 75% refund + unequipped artifact on sell', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
        { id: 'p3', name: 'Three', isBot: false },
      ],
      12345,
    );

    const p1 = engine.getPlayer('p1')!;
    const targetDefId = p1.shop[0]!;
    const def = SQUAD_MAP[targetDefId];
    const poolBeforeBuy = engine.state.pool[targetDefId];

    const buyRes = engine.applyPlanningCommand('p1', { type: 'buy_squad', shopIndex: 0 });
    expect(buyRes.ok).toBe(true);
    expect(p1.squads.length).toBe(1);
    expect(p1.gold).toBe(BALANCE.startingGold - def.cost);
    expect(p1.shop[0]).toBeNull();
    // Pool was already decremented during roll; buying does not double-decrement
    expect(engine.state.pool[targetDefId]).toBe(poolBeforeBuy);

    // Give squad an artifact & branch so we verify refund and artifact return
    const sq = p1.squads[0];
    p1.artifactInventory.push('vampire_chalice');
    expect(engine.applyPlanningCommand('p1', { type: 'equip_artifact', squadUid: sq.uid, artifactId: 'vampire_chalice' }).ok).toBe(true);
    expect(sq.artifactId).toBe('vampire_chalice');

    const goldBeforeSell = p1.gold;
    const sellRes = engine.applyPlanningCommand('p1', { type: 'sell_squad', squadUid: sq.uid });
    expect(sellRes.ok).toBe(true);
    expect(p1.squads.length).toBe(0);
    expect(p1.gold).toBe(goldBeforeSell + Math.floor(sq.investedGold * BALANCE.sellRefundRatio));
    expect(p1.artifactInventory).toContain('vampire_chalice');
    expect(engine.state.pool[targetDefId]).toBe(poolBeforeBuy + 1);
  });

  it('enforces Town Hall field slot limits and uses 2 bench slots before blocking', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
      ],
      42,
    );
    const p1 = engine.getPlayer('p1')!;
    p1.gold = 50;
    // Force deterministic tier 1 shop
    p1.shop = ['light_paladin', 'light_archer', 'dark_orc', 'undead_golem'];

    // Town Hall Lv1 -> 2 field slots
    expect(engine.applyPlanningCommand('p1', { type: 'buy_squad', shopIndex: 0 }).ok).toBe(true);
    expect(engine.applyPlanningCommand('p1', { type: 'buy_squad', shopIndex: 1 }).ok).toBe(true);
    expect(p1.squads.filter((s) => s.slotIndex !== null).length).toBe(2);

    // Next 2 go to bench
    expect(engine.applyPlanningCommand('p1', { type: 'buy_squad', shopIndex: 2 }).ok).toBe(true);
    expect(engine.applyPlanningCommand('p1', { type: 'buy_squad', shopIndex: 3 }).ok).toBe(true);
    expect(p1.squads.filter((s) => s.benchIndex !== null).length).toBe(2);

    // Cannot place bench squad into empty field slot at TH Lv1
    const benchSq = p1.squads.find((s) => s.benchIndex !== null)!;
    const placeRes = engine.applyPlanningCommand('p1', {
      type: 'place_squad',
      squadUid: benchSq.uid,
      slotIndex: 5,
    });
    expect(placeRes.ok).toBe(false);

    // Upgrade Town Hall -> Lv2 (3 slots)
    expect(engine.applyPlanningCommand('p1', { type: 'upgrade_town_hall' }).ok).toBe(true);
    expect(engine.applyPlanningCommand('p1', { type: 'place_squad', squadUid: benchSq.uid, slotIndex: 5 }).ok).toBe(true);
  });

  it('tracks free reposition budget for old squads and charges extra 1g', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
      ],
      99,
    );
    const p1 = engine.getPlayer('p1')!;
    p1.shop = ['light_paladin', 'light_archer', null, null];
    engine.applyPlanningCommand('p1', { type: 'buy_squad', shopIndex: 0 });
    const sq = p1.squads[0];
    // Simulate squad carried over from previous round
    sq.purchasedThisRound = false;
    const startGold = p1.gold;

    expect(p1.freeRepositionsLeft).toBe(2);
    expect(engine.applyPlanningCommand('p1', { type: 'place_squad', squadUid: sq.uid, slotIndex: 4 }).ok).toBe(true);
    expect(p1.freeRepositionsLeft).toBe(1);
    expect(engine.applyPlanningCommand('p1', { type: 'set_route', squadUid: sq.uid, route: 'left' }).ok).toBe(true);
    expect(p1.freeRepositionsLeft).toBe(0);
    expect(p1.gold).toBe(startGold);

    // 3rd change costs 1 gold
    expect(engine.applyPlanningCommand('p1', { type: 'set_route', squadUid: sq.uid, route: 'right' }).ok).toBe(true);
    expect(p1.gold).toBe(startGold - BALANCE.extraRepositionCost);
  });
});

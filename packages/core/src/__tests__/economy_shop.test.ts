import { describe, expect, it } from 'vitest';
import { BALANCE, HERO_MAP } from '@crown/data';
import { MatchEngine } from '../match.js';
import { resolveAutoMerges } from '../shop.js';

describe('Economy, Shop, 3-in-1 Auto-Merge & 4x3 Grid', () => {
  it('auto-merges 3 identical 1★ heroes into 2★, preserves item, and returns 3 copies on sell', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
      ],
      12345,
    );
    const p1 = engine.getPlayer('p1')!;
    p1.gold = 30;
    p1.shop = ['light_paladin', 'light_paladin', 'light_paladin', null, null];
    const poolBefore = engine.state.pool.light_paladin;

    // Buy 1st & 2nd
    expect(engine.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: 0 }).ok).toBe(true);
    expect(engine.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: 1 }).ok).toBe(true);
    expect(p1.heroes.length).toBe(2);
    expect(p1.heroes.every((h) => h.star === 1)).toBe(true);

    // Equip item on 1st paladin before merge
    p1.itemInventory.push('vampire_chalice');
    const firstUid = p1.heroes[0].uid;
    expect(engine.applyPlanningCommand('p1', { type: 'equip_item', heroUid: firstUid, artifactId: 'vampire_chalice' }).ok).toBe(true);

    // Buy 3rd -> instant 3-in-1 merge into 2★!
    expect(engine.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: 2 }).ok).toBe(true);
    expect(p1.heroes.length).toBe(1);
    expect(p1.heroes[0].star).toBe(2);
    expect(p1.heroes[0].artifactId).toBe('vampire_chalice');
    expect(p1.heroes[0].investedGold).toBe(HERO_MAP.light_paladin.cost * 3);

    // Free 2★ evolution choice!
    expect(engine.applyPlanningCommand('p1', { type: 'choose_evolution', heroUid: p1.heroes[0].uid, star: 2, branch: 'branchB' }).ok).toBe(true);
    // 3★ evolution locked until 3★
    expect(engine.applyPlanningCommand('p1', { type: 'choose_evolution', heroUid: p1.heroes[0].uid, star: 3, branch: 'branchA' }).ok).toBe(false);

    // Selling 2★ returns 3 copies to shared pool + item back to inventory
    const goldBeforeSell = p1.gold;
    expect(engine.applyPlanningCommand('p1', { type: 'sell_hero', heroUid: p1.heroes[0].uid }).ok).toBe(true);
    expect(p1.heroes.length).toBe(0);
    expect(p1.itemInventory).toContain('vampire_chalice');
    expect(engine.state.pool.light_paladin).toBe(poolBefore + 3);
    expect(p1.gold).toBe(goldBeforeSell + Math.max(1, Math.floor(3 * BALANCE.sellRefundRatio)));
  });

  it('cascades 9 copies into a 3★ hero and allows merge-buy when bench is full', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
      ],
      42,
    );
    const p1 = engine.getPlayer('p1')!;
    p1.gold = 50;

    // Fill 4 field (Lv1 TH max = 4!) + 7 bench slots; include 2 light_archer copies on bench
    p1.shop = ['light_paladin', 'dark_orc', 'undead_golem', 'light_archer', 'light_archer'];
    for (let i = 0; i < 5; i++) engine.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: i });
    p1.shop = ['light_cleric', 'dark_bomber', 'undead_crossbow', 'dark_imp_master', 'undead_necro'];
    for (let i = 0; i < 5; i++) engine.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: i });
    p1.shop = ['light_angel', null, null, null, null];
    engine.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: 0 });

    expect(p1.heroes.filter((h) => h.slotIndex !== null).length).toBe(4);
    expect(p1.heroes.filter((h) => h.benchIndex !== null).length).toBe(7);

    // Buying a random non-merging unit should be blocked when bench is full
    p1.shop = ['light_catapult', 'light_archer', null, null, null];
    expect(engine.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: 0 }).ok).toBe(false);
    // Buying 3rd light_archer SUCCEEDS because it merges immediately!
    expect(engine.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: 1 }).ok).toBe(true);
    expect(p1.heroes.some((h) => h.defId === 'light_archer' && h.star === 2)).toBe(true);

    // Test 9-copy full cascade into 3★
    const e2 = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
      ],
      43,
    );
    const u1 = e2.getPlayer('p1')!;
    u1.gold = 50;
    u1.shop = ['dark_orc', 'dark_orc', 'dark_orc', 'dark_orc', 'dark_orc'];
    for (let i = 0; i < 5; i++) e2.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: i });
    u1.shop = ['dark_orc', 'dark_orc', 'dark_orc', 'dark_orc', null];
    for (let i = 0; i < 4; i++) e2.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: i });

    expect(u1.heroes.length).toBe(1);
    expect(u1.heroes[0].star).toBe(3);
    expect(e2.applyPlanningCommand('p1', { type: 'choose_evolution', heroUid: u1.heroes[0].uid, star: 2, branch: 'branchA' }).ok).toBe(true);
    expect(e2.applyPlanningCommand('p1', { type: 'choose_evolution', heroUid: u1.heroes[0].uid, star: 3, branch: 'branchB' }).ok).toBe(true);
  });

  it('tracks free reroll doctrine and keeps repositioning and waypoint orders always free', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
      ],
      99,
    );
    const p1 = engine.getPlayer('p1')!;
    expect(p1.gold).toBe(10);
    p1.pendingDraft = { kind: 'doctrine', options: ['free_reroll_doctrine'] };
    expect(engine.applyPlanningCommand('p1', { type: 'pick_draft_artifact', artifactId: 'free_reroll_doctrine' }).ok).toBe(true);
    expect(p1.freeRerollsLeft).toBe(1);

    const g0 = p1.gold;
    expect(engine.applyPlanningCommand('p1', { type: 'reroll_shop' }).ok).toBe(true);
    expect(p1.gold).toBe(g0); // free reroll consumed!
    expect(engine.applyPlanningCommand('p1', { type: 'reroll_shop' }).ok).toBe(true);
    expect(p1.gold).toBe(g0 - BALANCE.rerollCost);

    // Repositioning & route/waypoint orders are ALWAYS free in Update 0.01
    p1.shop = ['light_paladin', null, null, null, null];
    engine.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: 0 });
    const h = p1.heroes[0];
    h.purchasedThisRound = false;
    const g1 = p1.gold;
    expect(engine.applyPlanningCommand('p1', { type: 'place_hero', heroUid: h.uid, slotIndex: 12 }).ok).toBe(true);
    expect(engine.applyPlanningCommand('p1', { type: 'set_route', heroUid: h.uid, route: 'left' }).ok).toBe(true);
    expect(engine.applyPlanningCommand('p1', { type: 'set_route', heroUid: h.uid, route: 'right' }).ok).toBe(true);
    expect(engine.applyPlanningCommand('p1', { type: 'set_waypoints', heroUids: [h.uid], waypoints: [{ kind: 'obelisk' }, { kind: 'guard' }] }).ok).toBe(true);
    expect(p1.gold).toBe(g1);
  });

  it('resets tier2Branch when merging 3x 2★ heroes with conflicting 2★ branches, preserves when identical', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
      ],
      321,
    );
    const p1 = engine.getPlayer('p1')!;
    const make2Star = (uid: string, slot: number | null, bench: number | null, b2: 'branchA' | 'branchB') => ({
      uid,
      defId: 'light_paladin',
      star: 2 as const,
      slotIndex: slot,
      benchIndex: bench,
      route: 'center' as const,
      waypoints: [{ kind: 'obelisk' as const }],
      tier2Branch: b2,
      tier3Branch: null,
      artifactId: null,
      investedGold: 3,
      purchasedThisRound: false,
    });

    // Conflicting branches: A, B, A -> must reset tier2Branch to null so player can re-choose 2★ and 3★!
    p1.heroes = [
      make2Star('h1', 0, null, 'branchA'),
      make2Star('h2', null, 0, 'branchB'),
      make2Star('h3', null, 1, 'branchA'),
    ];
    resolveAutoMerges(p1);
    expect(p1.heroes.length).toBe(1);
    expect(p1.heroes[0].star).toBe(3);
    expect(p1.heroes[0].tier2Branch).toBeNull();
    expect(p1.heroes[0].tier3Branch).toBeNull();
    expect(engine.applyPlanningCommand('p1', { type: 'choose_evolution', heroUid: 'h1', star: 2, branch: 'branchB' }).ok).toBe(true);
    expect(engine.applyPlanningCommand('p1', { type: 'choose_evolution', heroUid: 'h1', star: 3, branch: 'branchA' }).ok).toBe(true);

    // Identical branches: B, B, B -> must preserve branchB!
    p1.heroes = [
      make2Star('k1', 0, null, 'branchB'),
      make2Star('k2', null, 0, 'branchB'),
      make2Star('k3', null, 1, 'branchB'),
    ];
    resolveAutoMerges(p1);
    expect(p1.heroes.length).toBe(1);
    expect(p1.heroes[0].star).toBe(3);
    expect(p1.heroes[0].tier2Branch).toBe('branchB');
    expect(p1.heroes[0].tier3Branch).toBeNull();
  });

  it('tracks purchasedThisRound for new buys, bench deployments, battle reset, and veteran field merges', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
      ],
      456,
    );
    const p1 = engine.getPlayer('p1')!;
    p1.gold = 20;
    p1.shop = ['light_paladin', 'light_paladin', 'light_archer', null, null];

    // Newly bought hero starts flagged as purchasedThisRound = true
    expect(engine.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: 0 }).ok).toBe(true);
    const vet = p1.heroes[0];
    expect(vet.purchasedThisRound).toBe(true);

    // Entering battle clears purchasedThisRound for all heroes
    engine.enterBattle();
    expect(vet.purchasedThisRound).toBe(false);

    // Return to planning simulation: move vet to bench, then redeploy -> flags as newly deployed
    engine.state.phase = 'PLANNING';
    expect(engine.applyPlanningCommand('p1', { type: 'move_to_bench', heroUid: vet.uid }).ok).toBe(true);
    vet.purchasedThisRound = false;
    expect(engine.applyPlanningCommand('p1', { type: 'place_hero', heroUid: vet.uid, slotIndex: 0 }).ok).toBe(true);
    expect(vet.purchasedThisRound).toBe(true);

    // Clear flag and merge veteran on field with 2 newly bought copies -> stays false
    vet.purchasedThisRound = false;
    p1.shop = ['light_paladin', 'light_paladin', null, null, null];
    expect(engine.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: 0 }).ok).toBe(true);
    expect(engine.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: 1 }).ok).toBe(true);
    expect(p1.heroes.length).toBe(1);
    expect(p1.heroes[0].uid).toBe(vet.uid);
    expect(p1.heroes[0].star).toBe(2);
    expect(p1.heroes[0].purchasedThisRound).toBe(false);
  });
});

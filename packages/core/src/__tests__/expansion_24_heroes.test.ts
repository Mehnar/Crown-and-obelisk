import { describe, expect, it } from 'vitest';
import { BALANCE, FACTION_NAMES, HEROES, HERO_MAP, SYNERGY_MAP } from '@crown/data';
import type { BranchKey, FactionId } from '@crown/data';
import { createBattleState, stepBattle } from '../combat.js';
import { generateArenaMap } from '../map.js';
import { MatchEngine } from '../match.js';
import { SeededRng } from '../rng.js';
import { computePlayerSynergies } from '../synergies.js';
import type { HeroInstance, PlayerState } from '../types.js';

function makeHero(
  uid: string,
  defId: string,
  opts: Partial<HeroInstance> = {},
): HeroInstance {
  const def = HERO_MAP[defId];
  return {
    uid,
    defId,
    star: 1,
    slotIndex: 0,
    benchIndex: null,
    route: 'center',
    tier2Branch: null,
    tier3Branch: null,
    artifactId: null,
    investedGold: def?.cost ?? 1,
    purchasedThisRound: false,
    ...opts,
  };
}

function makePlayer(
  id: string,
  playerIndex: number,
  heroes: HeroInstance[],
  opts: Partial<PlayerState> = {},
): PlayerState {
  return {
    id,
    name: id,
    playerIndex,
    color: playerIndex === 0 ? '#3b82f6' : '#ef4444',
    cosmeticFaction: 'light',
    citadelFaction: 'light',
    isBot: false,
    connected: true,
    alive: true,
    hp: 100,
    gold: 10,
    townHallLevel: 6,
    fortificationsLevel: 1,
    guildLevel: 1,
    loseStreak: 0,
    ready: false,
    shop: [null, null, null, null, null],
    heroes,
    doctrines: [],
    itemInventory: [],
    pendingDraft: null,
    freeRepositionsLeft: 2,
    freeRerollsLeft: 0,
    lastMergedUid: null,
    mergeSeq: 0,
    lastRoundGoldEarned: 0,
    lastRoundObeliskGold: 0,
    lastRoundDamageTaken: 0,
    lastRoundDeployment: [],
    eliminatedAtRound: null,
    ...opts,
  };
}

describe('24-Hero Expansion: Factions, Roster & Evolutions', () => {
  it('keeps exactly 3 factions, renames dark to Легион Падших, preserves IDs, and has 24 heroes / 96 branches', () => {
    expect(Object.keys(FACTION_NAMES).sort()).toEqual(['dark', 'light', 'undead']);
    expect(FACTION_NAMES.dark).toBe('Легион Падших');
    expect(SYNERGY_MAP.dark.name).toBe('Легион Падших');
    expect((FACTION_NAMES as Record<string, string>).inferno).toBeUndefined();
    expect(SYNERGY_MAP.inferno).toBeUndefined();

    expect(HEROES.length).toBe(24);
    const byFaction: Record<FactionId, number> = { light: 0, dark: 0, undead: 0 };
    const seenIds = new Set<string>();
    let totalBranches = 0;

    for (const h of HEROES) {
      expect(seenIds.has(h.id)).toBe(false);
      seenIds.add(h.id);
      byFaction[h.faction] += 1;
      expect(['light', 'dark', 'undead']).toContain(h.faction);
      expect(h.classes.length).toBeGreaterThan(0);
      for (const c of h.classes) {
        expect(['tank', 'ranged', 'mage', 'assassin', 'summoner', 'siege']).toContain(c);
      }
      expect(h.tier2A && h.tier2B && h.tier3A && h.tier3B).toBeTruthy();
      totalBranches += 4;
    }

    expect(byFaction).toEqual({ light: 8, dark: 8, undead: 8 });
    expect(totalBranches).toBe(96);

    // Rebalanced tier pyramid across all 24 heroes
    const byTier: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const h of HEROES) byTier[h.tier] += 1;
    expect(byTier).toEqual({ 1: 6, 2: 4, 3: 5, 4: 4, 5: 5 });

    // Explicit stats.speed, atkCooldown, tiers & AoE verification
    expect(HERO_MAP.light_titan.tier).toBe(5);
    expect(HERO_MAP.light_titan.cost).toBe(5);
    expect(HERO_MAP.light_titan.stats).toMatchObject({ hp: 560, damage: 72, armor: 20, range: 12.5, speed: 3.8, atkCooldown: 1.1, aoeRadius: 1.8, siegeBonus: 0.5 });
    expect(HERO_MAP.light_angel.tier).toBe(3);
    expect(HERO_MAP.light_angel.cost).toBe(3);
    expect(HERO_MAP.light_angel.movementType).toBe('flying');
    expect(HERO_MAP.light_angel.stats).toMatchObject({ hp: 355, damage: 35, armor: 12, range: 1.9, speed: 5.2, atkCooldown: 1.0 });
    expect(HERO_MAP.dark_devil.tier).toBe(4);
    expect(HERO_MAP.dark_devil.cost).toBe(4);
    expect(HERO_MAP.dark_devil.movementType).toBe('flying');
    expect(HERO_MAP.dark_devil.stats).toMatchObject({ hp: 395, damage: 48, armor: 14, range: 2.0, speed: 5.0, atkCooldown: 1.05 });
    expect(HERO_MAP.dark_efreet.tier).toBe(2);
    expect(HERO_MAP.dark_efreet.cost).toBe(2);
    expect(HERO_MAP.dark_efreet.movementType).toBe('flying');
    expect(HERO_MAP.dark_efreet.stats).toMatchObject({ hp: 275, damage: 32, armor: 7, range: 1.8, speed: 5.2, atkCooldown: 1.0 });
    expect(HERO_MAP.undead_death_knight.tier).toBe(3);
    expect(HERO_MAP.undead_death_knight.cost).toBe(3);
    expect(HERO_MAP.undead_death_knight.movementType).toBe('ground');
    expect(HERO_MAP.undead_death_knight.stats).toMatchObject({ hp: 420, damage: 46, armor: 16, range: 2.0, speed: 5.0, atkCooldown: 1.05 });
    expect(HERO_MAP.undead_wraith.tier).toBe(5);
    expect(HERO_MAP.undead_wraith.cost).toBe(5);
    expect(HERO_MAP.undead_wraith.movementType).toBe('flying');
    expect(HERO_MAP.undead_wraith.stats).toMatchObject({ hp: 620, damage: 38, armor: 22, range: 2.0, speed: 3.8, atkCooldown: 1.2 });

    // Confirm flying / ground balance: exactly 9 flying (3 per faction) & 15 ground (5 per faction)
    const flyingByFaction: Record<FactionId, number> = { light: 0, dark: 0, undead: 0 };
    for (const h of HEROES) {
      if (h.movementType === 'flying') flyingByFaction[h.faction] += 1;
    }
    expect(flyingByFaction).toEqual({ light: 3, dark: 3, undead: 3 });

    // Confirm dark_devil and dark_efreet belong strictly to 'dark'
    expect(HERO_MAP.dark_devil.faction).toBe('dark');
    expect(HERO_MAP.dark_efreet.faction).toBe('dark');

    // Confirm global maxSummonsPerPlayer remains 7
    expect(BALANCE.maxSummonsPerPlayer).toBe(7);
  });

  it('runs all 6 new heroes through every 2★/3★ combination without NaN or double-applied bonuses', () => {
    const newIds = ['light_titan', 'light_angel', 'dark_devil', 'dark_efreet', 'undead_death_knight', 'undead_wraith'];
    const combos: Array<[BranchKey, BranchKey]> = [
      ['branchA', 'branchA'],
      ['branchA', 'branchB'],
      ['branchB', 'branchA'],
      ['branchB', 'branchB'],
    ];

    for (const id of newIds) {
      for (const [b2, b3] of combos) {
        const p1 = makePlayer('p1', 0, [makeHero('h1', id, { star: 3, slotIndex: 0, tier2Branch: b2, tier3Branch: b3 })]);
        const p2 = makePlayer('p2', 1, [makeHero('h2', 'light_paladin', { star: 1, slotIndex: 0 })]);
        const map = generateArenaMap(2, 1);
        const rng = new SeededRng(42);
        const battle = createBattleState(1, [p1, p2], map, rng);
        const u = battle.units.find((it) => it.heroUid === 'h1')!;
        expect(u).toBeTruthy();
        for (let i = 0; i < 60; i++) stepBattle(battle, [p1, p2], map, rng, 0.05);
        expect(Number.isFinite(u.hp)).toBe(true);
        expect(Number.isFinite(u.x)).toBe(true);
        expect(Number.isFinite(u.z)).toBe(true);
      }
    }
  });

  it('Titan 3B sets siegeBonus to +150% total and +40% HP', () => {
    const p1 = makePlayer('p1', 0, [
      makeHero('t_base', 'light_titan', { star: 1, slotIndex: 0 }),
      makeHero('t_3b', 'light_titan', { star: 3, slotIndex: 1, tier2Branch: 'branchA', tier3Branch: 'branchB' }),
    ]);
    const p2 = makePlayer('p2', 1, [makeHero('e1', 'light_paladin', { slotIndex: 0 })]);
    const battle = createBattleState(1, [p1, p2], generateArenaMap(2, 1), new SeededRng(1));
    const uBase = battle.units.find((u) => u.heroUid === 't_base')!;
    const u3B = battle.units.find((u) => u.heroUid === 't_3b')!;
    expect(uBase.siegeBonus).toBeCloseTo(0.5, 4);
    expect(u3B.siegeBonus).toBeCloseTo(1.5, 4);
    expect(u3B.maxHp).toBe(Math.round(560 * BALANCE.starHpMult[3] * 1.4));
  });

  it('Angel aura heals self and allied heroes, does NOT stack across two Angels, and 3B cleaves at R=2.6', () => {
    const p1 = makePlayer('p1', 0, [
      makeHero('a1', 'light_angel', { star: 1, slotIndex: 0 }),
      makeHero('a2', 'light_angel', { star: 3, slotIndex: 1, tier2Branch: 'branchA', tier3Branch: 'branchA' }),
      makeHero('ally', 'dark_orc', { star: 1, slotIndex: 2 }),
      makeHero('a3b', 'light_angel', { star: 3, slotIndex: 3, tier2Branch: 'branchB', tier3Branch: 'branchB' }),
    ]);
    const p2 = makePlayer('p2', 1, [makeHero('e1', 'undead_golem', { slotIndex: 0 })]);
    const map = generateArenaMap(2, 1);
    const rng = new SeededRng(5);
    const battle = createBattleState(1, [p1, p2], map, rng);

    const a1 = battle.units.find((u) => u.heroUid === 'a1')!;
    const a2 = battle.units.find((u) => u.heroUid === 'a2')!;
    const ally = battle.units.find((u) => u.heroUid === 'ally')!;
    const a3b = battle.units.find((u) => u.heroUid === 'a3b')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;

    expect(a2.auraRadius).toBeCloseTo(8.0, 4);
    expect(a2.auraHealPerSec).toBeCloseTo(18, 4);
    expect(a3b.cleaveRatio).toBeCloseTo(0.35, 4);
    expect(a3b.cleaveRadius).toBeCloseTo(2.6, 4);

    // Put Angels together and enemy far away so only aura ticks apply
    a1.x = 0; a1.z = 10;
    a2.x = 1; a2.z = 10;
    ally.x = 0.5; ally.z = 10; ally.hp = 100;
    a2.hp = 100;
    a3b.x = -30; a3b.z = -30;
    e1.x = 30; e1.z = -30;

    // Step 1 second (20 ticks of 0.05s): should heal by max(10, 18) = 18 HP, NOT 10 + 18 = 28 HP
    for (let i = 0; i < 20; i++) stepBattle(battle, [p1, p2], map, rng, 0.05);
    expect(ally.hp).toBeCloseTo(118, 0);
    expect(a2.hp).toBeCloseTo(118, 0);
  });

  it('Devil activates Curse via factionCounts.dark (including chaos_pact), does NOT stack, and shreds armor without going below 0', () => {
    // 2 dark + 2 undead + chaos_pact => factionCounts.dark === 4!
    const p1 = makePlayer(
      'p1',
      0,
      [
        makeHero('d1', 'dark_devil', { star: 1, slotIndex: 0 }),
        makeHero('d2', 'dark_devil', { star: 3, slotIndex: 1, tier2Branch: 'branchA', tier3Branch: 'branchB' }),
        makeHero('d3', 'dark_efreet', { star: 1, slotIndex: 2 }),
        makeHero('u1', 'undead_golem', { star: 1, slotIndex: 3 }),
        makeHero('u2', 'undead_crossbow', { star: 1, slotIndex: 4 }),
      ],
      { doctrines: ['chaos_pact'], citadelFaction: 'light' },
    );
    const syn = computePlayerSynergies(p1);
    expect(syn.factionCounts.dark).toBe(4);

    // Put a light hero as target with low armor (8)
    const p2 = makePlayer('p2', 1, [makeHero('e1', 'light_archer', { star: 1, slotIndex: 0 })]);
    const map = generateArenaMap(2, 1);
    const rng = new SeededRng(9);
    const battle = createBattleState(1, [p1, p2], map, rng);

    const d1 = battle.units.find((u) => u.heroUid === 'd1')!;
    const d2 = battle.units.find((u) => u.heroUid === 'd2')!;
    const d3 = battle.units.find((u) => u.heroUid === 'd3')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;
    d1.x = -1.3; d1.z = 10; d1.atkTimer = 0.01;
    d2.x = 1.3; d2.z = 10; d2.atkTimer = 0.01;
    e1.x = 0; e1.z = 10;
    e1.hp = 5000; e1.maxHp = 5000; e1.baseMaxHp = 5000;
    d3.x = -25; d3.z = 25;
    const u1 = battle.units.find((u) => u.heroUid === 'u1')!;
    const u2 = battle.units.find((u) => u.heroUid === 'u2')!;
    u1.x = -25; u1.z = 28;
    u2.x = -25; u2.z = 30;

    // 1 tick populates frameDmgMult from Devil passive (single max: 0.12, NOT 0.24)
    stepBattle(battle, [p1, p2], map, rng, 0.05);
    expect(d3.frameDmgMult).toBeCloseTo(1.12, 3);
    expect(d2.armorShred).toBe(14);
    expect(d2.armorShredDuration).toBeCloseTo(4.0, 3);

    // Both Devils hit e1: armor debuff must equal max(8, 14) = 14 (never stack to 22) and refresh timer <= 4s
    for (let i = 0; i < 6; i++) stepBattle(battle, [p1, p2], map, rng, 0.05);
    expect(e1.armorDebuffAmount).toBe(14);
    expect(e1.armorDebuffTimer).toBeGreaterThan(0);
    expect(e1.armorDebuffTimer).toBeLessThanOrEqual(4.01);

    // Target base armor is 8; shred is 12 -> effective armor clamps at 0 (so damage must equal raw >= 100%)
    const hpBefore = e1.hp;
    d1.atkTimer = 0.01;
    stepBattle(battle, [p1, p2], map, rng, 0.05);
    expect(e1.hp).toBeLessThan(hpBefore);

    // Devil 3A gives +18% (NOT 12+18=30%)
    const p3a = makePlayer(
      'p1',
      0,
      [
        makeHero('d1', 'dark_devil', { star: 3, slotIndex: 0, tier2Branch: 'branchA', tier3Branch: 'branchA' }),
        makeHero('d2', 'dark_efreet', { slotIndex: 1 }),
        makeHero('d3', 'dark_imp_master', { slotIndex: 2 }),
        makeHero('d4', 'dark_bomber', { slotIndex: 3 }),
      ],
    );
    const b3a = createBattleState(1, [p3a, makePlayer('p2', 1, [makeHero('e', 'light_paladin', { slotIndex: 0 })])], map, rng);
    const uEfreet = b3a.units.find((u) => u.heroUid === 'd2')!;
    stepBattle(b3a, [p3a, makePlayer('p2', 1, [makeHero('e', 'light_paladin', { slotIndex: 0 })])], map, rng, 0.05);
    expect(uEfreet.frameDmgMult).toBeCloseTo(1.18, 3);
  });

  it('Efreet 3B burns BOTH primary and secondary cleave targets at 30 DPS and grants +25% HP', () => {
    const p1 = makePlayer('p1', 0, [
      makeHero('ef', 'dark_efreet', { star: 3, slotIndex: 0, tier2Branch: 'branchA', tier3Branch: 'branchB' }),
    ]);
    const p2 = makePlayer('p2', 1, [
      makeHero('primary', 'light_paladin', { star: 3, slotIndex: 0 }),
      makeHero('secondary', 'light_archer', { star: 3, slotIndex: 1 }),
    ]);
    const map = generateArenaMap(2, 1);
    const rng = new SeededRng(3);
    const battle = createBattleState(1, [p1, p2], map, rng);
    const ef = battle.units.find((u) => u.heroUid === 'ef')!;
    const primary = battle.units.find((u) => u.heroUid === 'primary')!;
    const secondary = battle.units.find((u) => u.heroUid === 'secondary')!;

    expect(ef.cleaveRadius).toBeCloseTo(2.7, 3);
    expect(ef.cleaveRatio).toBeCloseTo(0.45, 3);
    expect(ef.cleaveBurnDps).toBe(30);
    expect(ef.cleaveBurnDuration).toBe(3.0);
    expect(ef.maxHp).toBe(Math.round(275 * BALANCE.starHpMult[3] * 1.25));

    ef.x = 0; ef.z = 10; ef.atkTimer = 0;
    primary.x = 1.4; primary.z = 10; primary.hp = 5000; primary.maxHp = 5000;
    secondary.x = 3.2; secondary.z = 10; secondary.hp = 5000; secondary.maxHp = 5000;
    // Distance primary <-> secondary = 1.8 <= 2.7
    // Force Efreet to attack immediately via stepBattle
    for (let i = 0; i < 6; i++) stepBattle(battle, [p1, p2], map, rng, 0.05);
    expect(primary.burnTimer).toBeGreaterThan(0);
    expect(primary.burnDotDps).toBe(30);
    expect(secondary.burnTimer).toBeGreaterThan(0);
    expect(secondary.burnDotDps).toBe(30);
  });

  it('Death Knight aura gives +10/+15/+22 armor strictly to undead heroes (non-stacking)', () => {
    const p1 = makePlayer('p1', 0, [
      makeHero('dk1', 'undead_death_knight', { star: 1, slotIndex: 0 }),
      makeHero('dk2', 'undead_death_knight', { star: 3, slotIndex: 1, tier2Branch: 'branchA', tier3Branch: 'branchA' }),
      makeHero('uAlly', 'undead_golem', { star: 1, slotIndex: 2 }),
      makeHero('lAlly', 'light_archer', { star: 1, slotIndex: 3 }),
    ]);
    const p2 = makePlayer('p2', 1, [makeHero('e1', 'light_archer', { slotIndex: 0 })]);
    const map = generateArenaMap(2, 1);
    const rng = new SeededRng(11);
    const battle = createBattleState(1, [p1, p2], map, rng);

    const dk1 = battle.units.find((u) => u.heroUid === 'dk1')!;
    const dk2 = battle.units.find((u) => u.heroUid === 'dk2')!;
    const uAlly = battle.units.find((u) => u.heroUid === 'uAlly')!;
    const lAlly = battle.units.find((u) => u.heroUid === 'lAlly')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;

    expect(dk1.auraArmor).toBe(10);
    expect(dk2.auraArmor).toBe(22); // NOT 10 + 15 + 22 = 47!

    dk1.x = 0; dk1.z = 10;
    dk2.x = 0.8; dk2.z = 10;
    uAlly.x = 0.4; uAlly.z = 10.6;
    lAlly.x = 0.4; lAlly.z = 9.4;
    e1.x = 30; e1.z = -30;

    stepBattle(battle, [p1, p2], map, rng, 0.05);
    expect(dk2.frameArmorBonus).toBe(22);
    expect(uAlly.frameArmorBonus).toBe(22);
    expect(lAlly.frameArmorBonus).toBe(0);
  });

  it('Wraith boosts Necro/Lich/Bone Dragon/Undead-5 skeleton spawns without stacking and raises personal skeleton cap to 8/9', () => {
    const p1 = makePlayer('p1', 0, [
      makeHero('w1', 'undead_wraith', { star: 1, slotIndex: 0 }),
      makeHero('w2', 'undead_wraith', { star: 3, slotIndex: 1, tier2Branch: 'branchA', tier3Branch: 'branchA' }),
      makeHero('necro', 'undead_necro', { star: 1, slotIndex: 2 }),
      makeHero('lich', 'undead_lich', { star: 2, slotIndex: 3, tier2Branch: 'branchA' }),
      makeHero('dragon', 'undead_dragon', { star: 1, slotIndex: 4 }),
    ]);
    const p2 = makePlayer('p2', 1, [makeHero('e1', 'light_paladin', { slotIndex: 0 })]);
    const map = generateArenaMap(2, 1);
    const rng = new SeededRng(17);
    const battle = createBattleState(1, [p1, p2], map, rng);

    const w2 = battle.units.find((u) => u.heroUid === 'w2')!;
    const necro = battle.units.find((u) => u.heroUid === 'necro')!;
    const lich = battle.units.find((u) => u.heroUid === 'lich')!;
    const dragon = battle.units.find((u) => u.heroUid === 'dragon')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;

    expect(w2.skeletonSummonBonus).toBe(2);
    expect(w2.skeletonStatHpMult).toBeCloseTo(1.25, 3);
    expect(w2.skeletonStatDmgMult).toBeCloseTo(1.2, 3);

    // Verify Wraith 1★ has NO armor aura
    const w1 = battle.units.find((u) => u.heroUid === 'w1')!;
    expect(w1.auraRadius).toBe(0);
    expect(w1.auraArmor).toBe(0);

    // Keep enemy far away and trigger Bone Dragon summon first (base 2 + Wraith max 2 = 4)
    necro.summonTimer = 99;
    lich.summonTimer = 99;
    dragon.summonTimer = 0.01;
    e1.x = 30; e1.z = -30;

    stepBattle(battle, [p1, p2], map, rng, 0.05);
    let skeletons = battle.units.filter((u) => u.alive && u.role === 'summon' && u.summonKind === 'skeleton');
    expect(skeletons.length).toBe(4);
    // Bone Dragon base skeleton (160/22) * Wraith 3A (1.25/1.2) * Summoner(3) (1.7/1.6)
    expect(skeletons[0].maxHp).toBe(Math.round(Math.round(160 * 1.7) * 1.25));
    expect(skeletons[0].damage).toBe(Math.round(Math.round(22 * 1.6) * 1.2));

    // Now trigger Necromancer (base 2 + 2 = 4 -> 8) and Lich 2A (base 2 + 2 = 4 -> clamped at personal cap 9 = 7 + 2!)
    necro.summonTimer = 0.01;
    stepBattle(battle, [p1, p2], map, rng, 0.05);
    skeletons = battle.units.filter((u) => u.alive && u.role === 'summon' && u.summonKind === 'skeleton');
    expect(skeletons.length).toBe(8);

    lich.summonTimer = 0.01;
    stepBattle(battle, [p1, p2], map, rng, 0.05);
    skeletons = battle.units.filter((u) => u.alive && u.role === 'summon' && u.summonKind === 'skeleton');
    expect(skeletons.length).toBe(BALANCE.maxSummonsPerPlayer + 2);

    // With only a 1★ Wraith alive (+1), cap is 8; with no Wraith alive (or for imps), cap stays 7
    const pSingle = makePlayer('p1', 0, [
      makeHero('w1', 'undead_wraith', { star: 1, slotIndex: 0 }),
      makeHero('n1', 'undead_necro', { star: 3, slotIndex: 1, tier2Branch: 'branchA', tier3Branch: 'branchA' }), // 2+1+2 = 5 base + 1 = 6
      makeHero('n2', 'undead_necro', { star: 3, slotIndex: 2, tier2Branch: 'branchA', tier3Branch: 'branchA' }),
      makeHero('im', 'dark_imp_master', { star: 3, slotIndex: 3, tier2Branch: 'branchA', tier3Branch: 'branchA' }),
    ]);
    const pOpp = makePlayer('p2', 1, [makeHero('e1', 'light_paladin', { slotIndex: 0 })]);
    const bSingle = createBattleState(1, [pSingle, pOpp], map, rng);
    const sn1 = bSingle.units.find((u) => u.heroUid === 'n1')!;
    const sn2 = bSingle.units.find((u) => u.heroUid === 'n2')!;
    const sim = bSingle.units.find((u) => u.heroUid === 'im')!;
    const sw1 = bSingle.units.find((u) => u.heroUid === 'w1')!;
    const se1 = bSingle.units.find((u) => u.heroUid === 'e1')!;
    se1.x = 30; se1.z = -30;
    sn1.summonTimer = 0.01;
    sn2.summonTimer = 0.01;
    sim.summonTimer = 99;
    stepBattle(bSingle, [pSingle, pOpp], map, rng, 0.05);
    expect(bSingle.units.filter((u) => u.alive && u.role === 'summon').length).toBe(BALANCE.maxSummonsPerPlayer + 1);

    // Kill Wraith and try spawning imps — strictly blocked at global cap 7 (already 8 alive >= 7)
    sw1.alive = false;
    sim.summonTimer = 0.01;
    stepBattle(bSingle, [pSingle, pOpp], map, rng, 0.05);
    expect(bSingle.units.filter((u) => u.alive && u.summonKind === 'imp').length).toBe(0);
  });

  it('Wraith 3B adds +50% HP and a non-stacking +8 armor aura in R=6.5 strictly to undead heroes', () => {
    const p1 = makePlayer('p1', 0, [
      makeHero('w1', 'undead_wraith', { star: 3, slotIndex: 0, tier2Branch: 'branchB', tier3Branch: 'branchB' }),
      makeHero('w2', 'undead_wraith', { star: 3, slotIndex: 1, tier2Branch: 'branchB', tier3Branch: 'branchB' }),
      makeHero('uAlly', 'undead_golem', { star: 1, slotIndex: 2 }),
      makeHero('lAlly', 'light_archer', { star: 1, slotIndex: 3 }),
    ]);
    const p2 = makePlayer('p2', 1, [makeHero('e1', 'light_archer', { slotIndex: 0 })]);
    const map = generateArenaMap(2, 1);
    const rng = new SeededRng(21);
    const battle = createBattleState(1, [p1, p2], map, rng);

    const w1 = battle.units.find((u) => u.heroUid === 'w1')!;
    const w2 = battle.units.find((u) => u.heroUid === 'w2')!;
    const uAlly = battle.units.find((u) => u.heroUid === 'uAlly')!;
    const lAlly = battle.units.find((u) => u.heroUid === 'lAlly')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;

    expect(w1.maxHp).toBe(Math.round(620 * BALANCE.starHpMult[3] * 1.35 * 1.5));
    expect(w1.auraRadius).toBeCloseTo(6.5, 3);
    expect(w1.auraArmor).toBe(8);

    w1.x = 0; w1.z = 10;
    w2.x = 0.6; w2.z = 10;
    uAlly.x = 0.3; uAlly.z = 10.6;
    lAlly.x = 0.3; lAlly.z = 9.4;
    e1.x = 30; e1.z = -30;

    stepBattle(battle, [p1, p2], map, rng, 0.05);
    expect(w1.frameArmorBonus).toBe(8);
    expect(uAlly.frameArmorBonus).toBe(8);
    expect(lAlly.frameArmorBonus).toBe(0);
  });

  it('grants citadelFaction passives/emblem/spell without restricting the shared hero shop pool', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'LightLord', isBot: false, faction: 'light' },
        { id: 'p2', name: 'FallenLord', isBot: true, faction: 'dark' },
        { id: 'p3', name: 'DeadLord', isBot: true, faction: 'undead' },
        { id: 'p4', name: 'ArcaneLord', isBot: true, faction: 'arcane' },
      ],
      101,
    );
    const p1 = engine.getPlayer('p1')!;
    const p4 = engine.getPlayer('p4')!;
    expect(p1.citadelFaction).toBe('light');
    expect(p1.cosmeticFaction).toBe('light');
    expect(p1.hp).toBe(100);
    expect(p4.citadelFaction).toBe('arcane');
    expect(p4.cosmeticFaction).toBe('light'); // visual fallback for 2D/3D scene renderers
    p1.gold = 50;
    p1.shop = ['dark_devil', 'undead_wraith', 'light_titan', null, null];
    expect(engine.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: 0 }).ok).toBe(true);
    expect(engine.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: 1 }).ok).toBe(true);
    expect(engine.applyPlanningCommand('p1', { type: 'buy_hero', shopIndex: 2 }).ok).toBe(true);
    expect(p1.heroes.map((h) => h.defId)).toEqual(['dark_devil', 'undead_wraith', 'light_titan']);

    const syn = computePlayerSynergies(p1);
    expect(syn.citadelEmblemActive).toBe(true);
    expect(syn.factionCounts.light).toBe(2); // 1 Light Titan + 1 Light Citadel emblem
    expect(syn.spellFaction).toBe('light');
  });

  it('tags Warlock and Lich as summoners and Necromancer as mage, with rebalanced Bomber/Summoner evolution modifiers', () => {
    expect(HERO_MAP.dark_warlock.classes).toContain('summoner');
    expect(HERO_MAP.undead_lich.classes).toContain('summoner');
    expect(HERO_MAP.undead_necro.classes).toContain('mage');

    // Deploying Warlock + Lich activates Summoner (2)
    const p1 = makePlayer('p1', 0, [
      makeHero('w1', 'dark_warlock', { slotIndex: 0 }),
      makeHero('l1', 'undead_lich', { slotIndex: 1 }),
    ]);
    const syn = computePlayerSynergies(p1);
    expect(syn.classCounts.summoner).toBe(2);
    expect(syn.summonerHpMult).toBeCloseTo(1.25, 3);
    expect(syn.summonerDmgMult).toBeCloseTo(1.2, 3);

    // Check rebalanced evolution branches
    expect(HERO_MAP.dark_bomber.tier2A.modifiers).toMatchObject({ aoeRadiusMult: 1.2, fireZoneDps: 12, fireZoneDuration: 3.0 });
    expect(HERO_MAP.dark_bomber.tier2B.modifiers).toMatchObject({ rangeBonus: 2.0, damageMult: 1.2, siegeBonusAdd: 0.7 });
    expect(HERO_MAP.dark_bomber.tier3A.modifiers).toMatchObject({ doubleStrikeChance: 0.35, damageMult: 1.2 });
    expect(HERO_MAP.dark_bomber.tier3B.modifiers).toMatchObject({ damageMult: 1.45, stunDuration: 0.65, hpMult: 1.3 });

    expect(HERO_MAP.dark_imp_master.tier2B.modifiers).toMatchObject({ summonStatMult: 1.35, hpMult: 1.15 });
    expect(HERO_MAP.dark_imp_master.tier3B.modifiers).toMatchObject({ summonStatMult: 1.45, auraEnemyBurnAdd: 14 });
    expect(HERO_MAP.undead_necro.tier2B.modifiers).toMatchObject({ summonStatMult: 1.35, damageMult: 1.2 });
    expect(HERO_MAP.undead_necro.tier3B.modifiers).toMatchObject({ summonStatMult: 1.45, antiHealAdd: 0.45 });
    expect(HERO_MAP.undead_dragon.tier3B.modifiers).toMatchObject({ summonStatMult: 1.55, hpMult: 1.4 });
  });

  it('triggers on-hit stun probabilistically (30% chance, no 100% permastun)', () => {
    const map = generateArenaMap(2, 1);
    const p1 = makePlayer('p1', 0, [
      makeHero('aa', 'light_archangel', { star: 3, slotIndex: 0, tier2Branch: 'branchB', tier3Branch: 'branchB' }),
    ]);
    const p2 = makePlayer('p2', 1, [
      makeHero('dummy', 'light_paladin', { star: 3, slotIndex: 0 }),
    ]);
    const rng = new SeededRng(2026);
    const battle = createBattleState(1, [p1, p2], map, rng);
    const aa = battle.units.find((u) => u.heroUid === 'aa')!;
    const dummy = battle.units.find((u) => u.heroUid === 'dummy')!;
    expect(aa.stunDurationOnHit).toBe(1.0);
    expect(BALANCE.onHitStunChance).toBe(0.3);

    aa.x = 0; aa.z = 10;
    dummy.x = 1.6; dummy.z = 10;
    dummy.hp = 50000; dummy.maxHp = 50000; dummy.baseMaxHp = 50000;
    dummy.damage = 0;

    let stuns = 0;
    const attempts = 40;
    for (let i = 0; i < attempts; i++) {
      dummy.stunTimer = 0;
      aa.atkTimer = 0;
      aa.targetId = dummy.id;
      stepBattle(battle, [p1, p2], map, rng, 0.05);
      if (dummy.stunTimer > 0) stuns += 1;
    }
    expect(stuns).toBeGreaterThan(0);
    expect(stuns).toBeLessThan(attempts);
  });

  it('applies 60% secondary AoE damage on Archer 2★A volley shots', () => {
    const map = generateArenaMap(2, 1);
    const p1 = makePlayer('p1', 0, [
      makeHero('ar', 'light_archer', { star: 2, slotIndex: 0, tier2Branch: 'branchA' }),
    ]);
    const p2 = makePlayer('p2', 1, [
      makeHero('e1', 'dark_orc', { star: 1, slotIndex: 0 }),
      makeHero('e2', 'dark_orc', { star: 1, slotIndex: 1 }),
    ]);
    const rng = new SeededRng(77);
    const battle = createBattleState(1, [p1, p2], map, rng);
    const ar = battle.units.find((u) => u.heroUid === 'ar')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;
    const e2 = battle.units.find((u) => u.heroUid === 'e2')!;
    expect(ar.aoeSecondaryRatio).toBeCloseTo(0.6, 3);

    ar.x = 0; ar.z = 20; ar.atkTimer = 0; ar.targetId = e1.id; ar.critChance = 0;
    e1.x = 0; e1.z = 12; e1.hp = 5000; e1.maxHp = 5000; e1.baseMaxHp = 5000; e1.armor = 10; e1.damage = 0;
    e2.x = 1.6; e2.z = 12; e2.hp = 5000; e2.maxHp = 5000; e2.baseMaxHp = 5000; e2.armor = 10; e2.damage = 0;

    for (let i = 0; i < 15 && e1.hp === 5000; i++) {
      stepBattle(battle, [p1, p2], map, rng, 0.05);
    }
    const primaryDmg = 5000 - e1.hp;
    const secondaryDmg = 5000 - e2.hp;
    expect(primaryDmg).toBeGreaterThan(0);
    expect(secondaryDmg).toBeCloseTo(primaryDmg * 0.6, 0);
  });
});

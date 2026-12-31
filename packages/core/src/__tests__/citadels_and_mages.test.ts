import { describe, expect, it } from 'vitest';
import { BALANCE, CITADELS, HEROES, HERO_MAP, SPELL_BY_FACTION, SYNERGY_MAP } from '@crown/data';
import {
  castGuildSpell,
  createBattleState,
  stepBattle,
} from '../combat.js';
import { getFortificationsUpgradeCost, getGuildUpgradeCost } from '../economy.js';
import { MatchEngine } from '../match.js';
import { SeededRng } from '../rng.js';
import { computePlayerSynergies } from '../synergies.js';
import type { HeroInstance } from '../types.js';

function makeHero(
  uid: string,
  defId: string,
  slotIndex: number | null,
  overrides: Partial<HeroInstance> = {},
): HeroInstance {
  return {
    uid,
    defId,
    star: 1,
    slotIndex,
    benchIndex: null,
    route: 'center',
    tier2Branch: null,
    tier3Branch: null,
    artifactId: null,
    investedGold: HERO_MAP[defId]?.cost ?? 1,
    purchasedThisRound: false,
    ...overrides,
  };
}

describe('4 Citadels, Passives, Synergy Emblems, Arcane Frost Rift & Mage (3)/(5)', () => {
  it('assigns all 4 default citadels in a 4-player match with symmetric 6-mage pool (2/2/2)', () => {
    expect(CITADELS.map((c) => c.id)).toEqual(['light', 'dark', 'undead', 'arcane']);
    const engine = new MatchEngine(
      [
        { id: 'p0', name: 'A', isBot: false },
        { id: 'p1', name: 'B', isBot: false },
        { id: 'p2', name: 'C', isBot: false },
        { id: 'p3', name: 'D', isBot: false },
      ],
      9001,
    );
    expect(engine.state.players.map((p) => p.citadelFaction)).toEqual(['light', 'dark', 'undead', 'arcane']);
    expect(engine.state.players[3].cosmeticFaction).toBe('light');

    const mages = HEROES.filter((h) => h.classes.includes('mage'));
    expect(mages.length).toBe(6);
    expect(mages.filter((h) => h.faction === 'light').length).toBe(2);
    expect(mages.filter((h) => h.faction === 'dark').length).toBe(2);
    expect(mages.filter((h) => h.faction === 'undead').length).toBe(2);
    expect(SYNERGY_MAP.mage.tiers.map((t) => t.count)).toEqual([3, 5]);
  });

  it('Light Citadel: 100 starting HP, 4g/8g fortifications, +1 emblem, and Dawn Beam bound to citadel', () => {
    const engine = new MatchEngine(
      [
        { id: 'l', name: 'Light', isBot: false, faction: 'light' },
        { id: 'd', name: 'Dark', isBot: false, faction: 'dark' },
      ],
      11,
    );
    const l = engine.getPlayer('l')!;
    expect(l.hp).toBe(100);
    expect(getFortificationsUpgradeCost(l)).toBe(4);
    l.gold = 20;
    expect(engine.applyPlanningCommand('l', { type: 'upgrade_fortifications' }).ok).toBe(true);
    expect(l.gold).toBe(16);
    expect(getFortificationsUpgradeCost(l)).toBe(8);
    expect(engine.applyPlanningCommand('l', { type: 'upgrade_fortifications' }).ok).toBe(true);
    expect(l.gold).toBe(8);

    // 0 Light heroes => emblem does NOT activate
    l.heroes = [makeHero('d1', 'dark_orc', 0), makeHero('d2', 'dark_bomber', 1)];
    expect(computePlayerSynergies(l).citadelEmblemActive).toBe(false);
    expect(computePlayerSynergies(l).factionCounts.light).toBe(0);

    // Even with an all-Dark army, Global Magic [2] is Light Dawn Beam!
    const battle = createBattleState(1, engine.state.players, engine.state.map, new SeededRng(11));
    expect(battle.controls.l.spellId).toBe('light_dawn_beam');
    expect(battle.controls.l.spellFaction).toBe('light');
    expect(battle.castles.find((c) => c.playerId === 'l')!.maxHp).toBe(100);

    // 2 unique Light heroes => Light (3) via emblem; 4 unique => Light (5)
    l.heroes = [makeHero('l1', 'light_paladin', 0), makeHero('l2', 'light_archer', 1)];
    const syn2 = computePlayerSynergies(l);
    expect(syn2.citadelEmblemActive).toBe(true);
    expect(syn2.factionCounts.light).toBe(3);
    expect(syn2.factionBonuses.light.armor).toBe(20);

    l.heroes.push(makeHero('l3', 'light_cleric', 2), makeHero('l4', 'light_angel', 3));
    const syn4 = computePlayerSynergies(l);
    expect(syn4.factionCounts.light).toBe(5);
    expect(syn4.allArmor).toBe(25);
    expect(syn4.allHealMult).toBeCloseTo(1.25, 3);
    expect(syn4.allRegenPct).toBeCloseTo(0.02, 3);
  });

  it('Dark Citadel: Chaos Rush (+5% move, +25% atk speed, +20 armor for first 20s with VFX), +1 emblem, and Chaos Meteor', () => {
    const engine = new MatchEngine(
      [
        { id: 'd', name: 'Dark', isBot: false, faction: 'dark' },
        { id: 'l', name: 'Light', isBot: false, faction: 'light' },
      ],
      22,
    );
    const d = engine.getPlayer('d')!;
    const l = engine.getPlayer('l')!;
    d.townHallLevel = 6;
    // All-Light board (solo Paladin so no Archer atkSpeed aura overlaps!) still casts Chaos Meteor
    d.heroes = [makeHero('h1', 'light_paladin', 0)];
    l.heroes = [makeHero('e1', 'light_paladin', 0)];

    const rng = new SeededRng(22);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    expect(battle.controls.d.spellId).toBe('dark_chaos_meteor');
    expect(battle.controls.d.spellFaction).toBe('dark');
    expect(
      battle.vfxQueue.some(
        (ev) => ev.type === 'explosion' && ev.playerId === 'd' && Boolean(ev.text?.includes('Натиск Хаоса')),
      ),
    ).toBe(true);

    // During opening 20s, even non-Dark heroes in Dark Citadel get +5% move, +25% attack speed, +20 armor
    // (Note: solo Paladin has his own +12 armor aura, so total frameArmorBonus = 12 + 20 = 32 during rush)
    const dUnit = battle.units.find((u) => u.heroUid === 'h1')!;
    const lUnit = battle.units.find((u) => u.heroUid === 'e1')!;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(dUnit.frameMoveSpeedMult).toBeCloseTo(1.05, 2);
    expect(dUnit.frameAtkSpeedMult).toBeCloseTo(1.25, 2);
    expect(dUnit.frameArmorBonus).toBe(32);
    expect(lUnit.frameMoveSpeedMult).toBeCloseTo(1.0, 2);
    expect(lUnit.frameAtkSpeedMult).toBeCloseTo(1.0, 2);
    expect(lUnit.frameArmorBonus).toBe(12);

    // Periodic crimson pulse ring emits at t = 2.0s during Chaos Rush
    battle.vfxQueue = [];
    battle.elapsedSec = 1.95;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(battle.vfxQueue.some((ev) => ev.type === 'summon' && ev.playerId === 'd' && ev.color === '#ef5350')).toBe(
      true,
    );

    // Still active at 19.5s
    battle.elapsedSec = 19.5;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(dUnit.frameMoveSpeedMult).toBeCloseTo(1.05, 2);
    expect(dUnit.frameAtkSpeedMult).toBeCloseTo(1.25, 2);
    expect(dUnit.frameArmorBonus).toBe(32);

    // After 20s, Chaos Rush expires cleanly (only Paladin's +12 self aura remains)
    battle.elapsedSec = 20.5;
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.05);
    expect(dUnit.frameMoveSpeedMult).toBeCloseTo(1.0, 2);
    expect(dUnit.frameAtkSpeedMult).toBeCloseTo(1.0, 2);
    expect(dUnit.frameArmorBonus).toBe(12);

    // Dark emblem activates Dark (3) with 2 unique Dark heroes
    d.heroes = [makeHero('o1', 'dark_orc', 0), makeHero('o2', 'dark_bomber', 1)];
    const dSyn = computePlayerSynergies(d);
    expect(dSyn.citadelEmblemActive).toBe(true);
    expect(dSyn.factionCounts.dark).toBe(3);
    expect(dSyn.factionBonuses.dark.damageMult).toBeCloseTo(0.24, 3);
  });

  it('Undead Citadel: first 2 fallen heroes (even non-Undead) raise skeletons and summon cap is 8', () => {
    const engine = new MatchEngine(
      [
        { id: 'u', name: 'Undead', isBot: false, faction: 'undead' },
        { id: 'f', name: 'Foe', isBot: false, faction: 'light' },
      ],
      33,
    );
    const u = engine.getPlayer('u')!;
    const f = engine.getPlayer('f')!;
    u.townHallLevel = 4;
    u.heroes = [
      makeHero('p1', 'light_paladin', 0),
      makeHero('p2', 'light_archer', 1),
      makeHero('p3', 'dark_orc', 2),
    ];
    f.heroes = [makeHero('e1', 'dark_dragon', 0, { star: 3 })];

    const rng = new SeededRng(33);
    const battle = createBattleState(1, engine.state.players, engine.state.map, rng);
    expect(battle.controls.u.spellId).toBe('undead_death_breath');
    expect(battle.controls.u.fallenHeroSkeletonsRemaining).toBe(2);

    const enemy = battle.units.find((x) => x.playerId === 'f')!;
    const myHeroes = battle.units.filter((x) => x.playerId === 'u' && x.role === 'hero');
    myHeroes.forEach((h, i) => {
      h.x = 0 + i * 0.5;
      h.z = 0;
      h.hp = 1;
      h.armor = 0;
    });
    enemy.x = 0.5;
    enemy.z = 1;

    // Kill all 3 heroes via direct lethal damage via spell
    enemy.damage = 9999;
    f.guildLevel = 3;
    battle.controls.f.spellFaction = 'dark';
    battle.controls.f.spellId = 'dark_chaos_meteor';
    battle.controls.f.spellChargesLeft = 1;
    battle.controls.f.spellReady = true;
    expect(castGuildSpell(battle, f, 0.5, 0).ok).toBe(true);

    expect(battle.controls.u.fallenHeroSkeletonsRemaining).toBe(0);
    const skeletons = battle.units.filter((x) => x.playerId === 'u' && x.role === 'summon' && x.summonKind === 'skeleton');
    expect(skeletons.length).toBe(2); // exactly first 2 fallen heroes, NOT the 3rd!

    // Summon cap is 7 + 1 = 8 for Undead Citadel
    const u2 = engine.getPlayer('u')!;
    u2.heroes = [
      makeHero('n1', 'undead_necro', 0, { star: 3, tier2Branch: 'branchA', tier3Branch: 'branchA' }),
      makeHero('n2', 'undead_necro', 1, { star: 3, tier2Branch: 'branchA', tier3Branch: 'branchA' }),
    ];
    const f2 = engine.getPlayer('f')!;
    f2.heroes = [makeHero('dummy', 'light_paladin', 0)];
    const b2 = createBattleState(1, engine.state.players, engine.state.map, rng);
    const dummy = b2.units.find((x) => x.playerId === 'f')!;
    dummy.x = -35;
    dummy.z = -35;
    dummy.hp = 99999;
    dummy.maxHp = 99999;
    let peakAliveSkels = 0;
    for (let i = 0; i < 200; i++) {
      dummy.x = -35;
      dummy.z = -35;
      stepBattle(b2, engine.state.players, engine.state.map, rng, 0.05);
      const aliveNow = b2.units.filter((x) => x.alive && x.playerId === 'u' && x.role === 'summon').length;
      if (aliveNow > peakAliveSkels) peakAliveSkels = aliveNow;
    }
    expect(peakAliveSkels).toBe(BALANCE.maxSummonsPerPlayer + 1);
  });

  it('Arcane Citadel: 1-of-4 drafts, 4g/8g guild, +1 Mage emblem, and Frost Rift freeze + frost zone', () => {
    const engine = new MatchEngine(
      [
        { id: 'a', name: 'Arcane', isBot: false, faction: 'arcane' },
        { id: 'l', name: 'Light', isBot: false, faction: 'light' },
      ],
      44,
    );
    const a = engine.getPlayer('a')!;
    const l = engine.getPlayer('l')!;

    // Round 1 doctrine draft has 4 options
    expect(a.pendingDraft?.kind).toBe('doctrine');
    expect(a.pendingDraft?.options.length).toBe(4);
    expect(l.pendingDraft?.options.length).toBe(3);

    // Round 2 item draft has 4 options
    engine.startNextPlanningRound();
    expect(a.pendingDraft?.kind).toBe('item');
    expect(a.pendingDraft?.options.length).toBe(4);
    expect(l.pendingDraft?.options.length).toBe(3);

    // Guild discount: 4g then 8g
    expect(getGuildUpgradeCost(a)).toBe(4);
    a.gold = 20;
    expect(engine.applyPlanningCommand('a', { type: 'upgrade_guild' }).ok).toBe(true);
    expect(a.gold).toBe(16);
    expect(getGuildUpgradeCost(a)).toBe(8);
    expect(engine.applyPlanningCommand('a', { type: 'upgrade_guild' }).ok).toBe(true);
    expect(a.gold).toBe(8);

    // Mage emblem: 2 mages => Mage (3), 4 mages => Mage (5) (+1 spell charge!)
    a.heroes = [makeHero('m1', 'light_cleric', 0), makeHero('m2', 'undead_necro', 1)];
    const syn2 = computePlayerSynergies(a);
    expect(syn2.citadelEmblemActive).toBe(true);
    expect(syn2.classCounts.mage).toBe(3);
    expect(syn2.mageArmorPen).toBeCloseTo(0.25, 3);
    expect(syn2.extraSpellCharges).toBe(0);

    a.heroes.push(makeHero('m3', 'dark_warlock', 2), makeHero('m4', 'undead_lich', 3));
    const syn4 = computePlayerSynergies(a);
    expect(syn4.classCounts.mage).toBe(5);
    expect(syn4.mageArmorPen).toBeCloseTo(0.45, 3);
    expect(syn4.extraSpellCharges).toBe(1);

    // Frost Rift spell freezes enemies for 1.8s, shreds armor, and spawns a 'frost' zone
    l.heroes = [makeHero('t1', 'light_paladin', 0)];
    const rng = new SeededRng(44);
    const battle = createBattleState(2, engine.state.players, engine.state.map, rng);
    expect(battle.controls.a.spellId).toBe('arcane_frost_rift');
    expect(battle.controls.a.spellMaxCharges).toBe(2); // 1 base + 1 from Mage (5)
    expect(battle.controls.a.spellChargesLeft).toBe(0);
    expect(battle.controls.a.spellCooldownRemaining).toBeCloseTo(BALANCE.citadelMagic.initialCooldownSec, 2);
    expect(battle.controls.a.spellCooldownTotal).toBeCloseTo(
      BALANCE.citadelMagic.cooldownSec * (1 - BALANCE.citadelMagic.mageSynergyCdr),
      2,
    );
    battle.controls.a.spellChargesLeft = 2;
    battle.controls.a.spellReady = true;

    const target = battle.units.find((u) => u.playerId === 'l')!;
    target.x = 0;
    target.z = 0;
    const hpBefore = target.hp;
    expect(castGuildSpell(battle, a, 0, 0).ok).toBe(true);

    expect(target.hp).toBeLessThan(hpBefore);
    expect(target.stunTimer).toBeCloseTo(1.8, 2);
    expect(target.slowAmount).toBeCloseTo(0.35, 2);
    expect(target.armorDebuffAmount).toBeGreaterThan(25); // scaled by power!
    const frostZone = battle.zones.find((z) => z.kind === 'frost');
    expect(frostZone).toBeTruthy();
    expect(frostZone!.radius).toBe(SPELL_BY_FACTION.arcane.radius);
    expect(frostZone!.dps).toBeGreaterThan(18); // scaled by 1.2 Citadel bonus + Guild/Mage
    expect(frostZone!.slowFactor).toBeCloseTo(0.35, 2);
    expect(frostZone!.armorDebuff).toBeGreaterThan(25);

    // Zone tick refreshes slow & armorDebuff without causing NaN
    stepBattle(battle, engine.state.players, engine.state.map, rng, 0.5);
    expect(Number.isFinite(target.hp)).toBe(true);
    expect(target.armorDebuffTimer).toBeGreaterThan(0);
  });

  it('Mage (3) scales heal auras, burn auras, fire zones, summon cooldown, and armor penetration', () => {
    const engine = new MatchEngine(
      [
        { id: 'm', name: 'Mages', isBot: false, faction: 'arcane' },
        { id: 'f', name: 'Foe', isBot: false, faction: 'dark' },
      ],
      55,
    );
    const m = engine.getPlayer('m')!;
    const f = engine.getPlayer('f')!;

    // Baseline: 1 cleric + 1 warlock (2 mages total, NO Mage synergy on Dark citadel)
    m.citadelFaction = 'dark';
    m.heroes = [
      makeHero('c', 'light_cleric', 0),
      makeHero('w', 'dark_warlock', 1, { star: 3, tier2Branch: 'branchA', tier3Branch: 'branchA' }),
    ];
    f.heroes = [makeHero('t', 'light_paladin', 0)];
    const baseBattle = createBattleState(1, engine.state.players, engine.state.map, new SeededRng(55));
    const baseCleric = baseBattle.units.find((u) => u.heroUid === 'c')!;
    const baseWarlock = baseBattle.units.find((u) => u.heroUid === 'w')!;

    // With Arcane citadel => Mage (3) active via emblem (+30% spellPower, 25% armor pen, -15% cd)
    m.citadelFaction = 'arcane';
    m.heroes.push(makeHero('n', 'undead_necro', 2));
    // Also test baseline necro summonInterval without Mage (3)
    const necroSoloPlayer = { ...m, citadelFaction: 'dark' as const, heroes: [makeHero('n', 'undead_necro', 0)] };
    const necroSoloBattle = createBattleState(1, [necroSoloPlayer, f], engine.state.map, new SeededRng(55));
    const baseNecro = necroSoloBattle.units.find((u) => u.heroUid === 'n')!;

    const mageBattle = createBattleState(1, engine.state.players, engine.state.map, new SeededRng(55));
    const mageCleric = mageBattle.units.find((u) => u.heroUid === 'c')!;
    const mageWarlock = mageBattle.units.find((u) => u.heroUid === 'w')!;
    const mageNecro = mageBattle.units.find((u) => u.heroUid === 'n')!;

    expect(mageCleric.auraHealPerSec).toBeCloseTo(baseCleric.auraHealPerSec * 1.3, 2);
    expect(mageWarlock.auraEnemyBurnDps).toBeCloseTo(baseWarlock.auraEnemyBurnDps * 1.3, 2);
    expect(mageWarlock.fireZoneDps).toBeCloseTo(baseWarlock.fireZoneDps * 1.3, 2);
    expect(mageWarlock.damage).toBe(Math.round(baseWarlock.damage * 1.15));
    expect(mageWarlock.armorPen).toBeCloseTo(0.25, 3);
    expect(mageNecro.summonInterval).toBeCloseTo(baseNecro.summonInterval * 0.85, 2);
  });

  it('runs a deterministic 4-bot match across all 4 citadels without errors or NaN', () => {
    const engine = new MatchEngine(
      [
        { id: 'b0', name: 'LightBot', isBot: true, faction: 'light' },
        { id: 'b1', name: 'DarkBot', isBot: true, faction: 'dark' },
        { id: 'b2', name: 'UndeadBot', isBot: true, faction: 'undead' },
        { id: 'b3', name: 'ArcaneBot', isBot: true, faction: 'arcane' },
      ],
      7777,
    );
    for (let r = 0; r < 4 && engine.state.phase !== 'GAME_OVER'; r++) {
      engine.runBotsPlanning();
      engine.enterBattle();
      for (let t = 0; t < 300 && engine.state.phase === 'BATTLE'; t++) {
        engine.tickBattle(0.05);
      }
      if (engine.state.phase === 'ROUND_SUMMARY') {
        engine.startNextPlanningRound();
      }
    }
    for (const p of engine.state.players) {
      expect(Number.isFinite(p.hp)).toBe(true);
      expect(Number.isFinite(p.gold)).toBe(true);
    }
  });
});

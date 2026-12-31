import { describe, expect, it } from 'vitest';
import { BALANCE, HERO_MAP } from '@crown/data';
import { runBotBattleTick, runBotPlanning } from '../bot.js';
import { createBattleState } from '../combat.js';
import { MatchEngine } from '../match.js';
import { SeededRng } from '../rng.js';
import type { HeroInstance, PlayerState, PlanningCommand } from '../types.js';

function makeHero(uid: string, defId: string, opts: Partial<HeroInstance> = {}): HeroInstance {
  return {
    uid,
    defId,
    star: 1,
    slotIndex: 0,
    benchIndex: null,
    route: 'center',
    waypoints: [{ kind: 'obelisk' }],
    tier2Branch: null,
    tier3Branch: null,
    artifactId: null,
    investedGold: HERO_MAP[defId]?.cost ?? 1,
    purchasedThisRound: false,
    ...opts,
  };
}

function runLegacyNaivePlanning(state: MatchEngine['state'], bot: PlayerState, applyCmd: (id: string, cmd: PlanningCommand) => { ok: boolean }, rng: SeededRng): void {
  if (!bot.alive || bot.ready) return;
  if (bot.pendingDraft && bot.pendingDraft.options.length > 0) {
    applyCmd(bot.id, { type: 'pick_draft_artifact', artifactId: bot.pendingDraft.options[0] });
  }
  const desiredTH = Math.min(6, Math.floor((state.round + 1) / 2) + 1);
  if (bot.townHallLevel < desiredTH) {
    const cost = BALANCE.townHall.upgradeCosts[bot.townHallLevel + 1];
    if (cost !== undefined && bot.gold >= cost) applyCmd(bot.id, { type: 'upgrade_town_hall' });
  }
  const maxField = () => BALANCE.townHall.maxUnits[bot.townHallLevel] ?? 4;
  const fieldCount = () => bot.heroes.filter((h) => h.slotIndex !== null).length;
  for (let i = 0; i < bot.shop.length; i++) {
    const id = bot.shop[i];
    if (!id) continue;
    const def = HERO_MAP[id];
    if (!def || def.cost > bot.gold) continue;
    if (fieldCount() < maxField()) applyCmd(bot.id, { type: 'buy_hero', shopIndex: i });
  }
  for (const h of bot.heroes) {
    if (h.star >= 2 && h.tier2Branch === null) {
      applyCmd(bot.id, { type: 'choose_evolution', heroUid: h.uid, star: 2, branch: rng.next() < 0.5 ? 'branchA' : 'branchB' });
    }
    if (h.star >= 3 && h.tier3Branch === null) {
      applyCmd(bot.id, { type: 'choose_evolution', heroUid: h.uid, star: 3, branch: rng.next() < 0.5 ? 'branchA' : 'branchB' });
    }
  }
  applyCmd(bot.id, { type: 'set_ready', ready: true });
}

describe('Smart Bot AI', () => {
  it('respects elite_guard 6-unit cap even at Town Hall level 5', () => {
    const engine = new MatchEngine(
      [
        { id: 'bot', name: 'SmartBot', isBot: true },
        { id: 'foe', name: 'Foe', isBot: false },
      ],
      101,
    );
    const bot = engine.getPlayer('bot')!;
    bot.townHallLevel = 5; // maxUnits = 8
    bot.doctrines = ['elite_guard'];
    bot.gold = 0;
    bot.shop = [null, null, null, null, null];
    bot.heroes = [
      makeHero('h1', 'light_paladin', { slotIndex: 0, star: 2 }),
      makeHero('h2', 'light_archer', { slotIndex: 1, star: 2 }),
      makeHero('h3', 'light_cleric', { slotIndex: 2, star: 2 }),
      makeHero('h4', 'light_catapult', { slotIndex: 3, star: 2 }),
      makeHero('h5', 'light_griffin', { slotIndex: 4, star: 2 }),
      makeHero('h6', 'light_angel', { slotIndex: 5, star: 2 }),
      makeHero('h7', 'dark_orc', { slotIndex: 6, star: 1 }),
      makeHero('h8', 'undead_golem', { slotIndex: 7, star: 1 }),
    ];

    runBotPlanning(engine.state, bot, (id, cmd) => engine.applyPlanningCommand(id, cmd), new SeededRng(101));
    const deployed = bot.heroes.filter((h) => h.slotIndex !== null);
    expect(deployed.length).toBeLessThanOrEqual(6);
  });

  it('arranges tanks in front slots (slotIndex % 5 <= 1) and fragile ranged/mages in back slots (slotIndex % 5 >= 2)', () => {
    const engine = new MatchEngine(
      [
        { id: 'bot', name: 'FormationBot', isBot: true },
        { id: 'foe', name: 'Foe', isBot: false },
      ],
      202,
    );
    const bot = engine.getPlayer('bot')!;
    bot.townHallLevel = 4;
    bot.gold = 0;
    bot.shop = [null, null, null, null, null];
    bot.heroes = [
      makeHero('arch', 'light_archer', { slotIndex: 0 }),
      makeHero('cler', 'light_cleric', { slotIndex: 1 }),
      makeHero('cata', 'light_catapult', { slotIndex: 2 }),
      makeHero('tank1', 'light_paladin', { slotIndex: 10 }),
      makeHero('tank2', 'undead_golem', { slotIndex: 11 }),
    ];

    runBotPlanning(engine.state, bot, (id, cmd) => engine.applyPlanningCommand(id, cmd), new SeededRng(202));

    const tank1 = bot.heroes.find((h) => h.uid === 'tank1')!;
    const tank2 = bot.heroes.find((h) => h.uid === 'tank2')!;
    const arch = bot.heroes.find((h) => h.uid === 'arch')!;
    const cler = bot.heroes.find((h) => h.uid === 'cler')!;
    const cata = bot.heroes.find((h) => h.uid === 'cata')!;

    expect(tank1.slotIndex! % 5).toBeLessThanOrEqual(1);
    expect(tank2.slotIndex! % 5).toBeLessThanOrEqual(1);
    expect(arch.slotIndex! % 5).toBeGreaterThanOrEqual(2);
    expect(cler.slotIndex! % 5).toBeGreaterThanOrEqual(2);
    expect(cata.slotIndex! % 5).toBeGreaterThanOrEqual(2);
  });

  it('equips mirror_shield on tank and siege_ram on siege hero, redistributing when better hero arrives', () => {
    const engine = new MatchEngine(
      [
        { id: 'bot', name: 'ItemBot', isBot: true },
        { id: 'foe', name: 'Foe', isBot: false },
      ],
      303,
    );
    const bot = engine.getPlayer('bot')!;
    bot.townHallLevel = 4;
    bot.gold = 0;
    bot.shop = [null, null, null, null, null];
    bot.itemInventory = ['mirror_shield', 'siege_ram'];
    // Initially mis-equipped on wrong unit (plus items in inventory)
    bot.heroes = [
      makeHero('arch', 'light_archer', { slotIndex: 10, artifactId: 'mirror_shield' }),
      makeHero('tank', 'light_paladin', { slotIndex: 2, star: 2 }),
      makeHero('siege', 'light_catapult', { slotIndex: 12 }),
    ];
    bot.itemInventory = ['siege_ram'];

    runBotPlanning(engine.state, bot, (id, cmd) => engine.applyPlanningCommand(id, cmd), new SeededRng(303));

    const tank = bot.heroes.find((h) => h.uid === 'tank')!;
    const siege = bot.heroes.find((h) => h.uid === 'siege')!;
    expect(tank.artifactId).toBe('mirror_shield');
    expect(siege.artifactId).toBe('siege_ram');
  });

  it('picks contextual doctrines (avoids blood_contract at low HP, loves summoning_stone with summoners, royal_treasury on R1)', () => {
    // Low HP avoids blood_contract
    const engLow = new MatchEngine(
      [
        { id: 'bot', name: 'LowHp', isBot: true },
        { id: 'foe', name: 'Foe', isBot: false },
      ],
      401,
    );
    const bLow = engLow.getPlayer('bot')!;
    bLow.hp = 18;
    bLow.gold = 0;
    bLow.shop = [null, null, null, null, null];
    bLow.pendingDraft = { kind: 'doctrine', options: ['blood_contract', 'obelisk_seal', 'blood_tribute'] };
    runBotPlanning(engLow.state, bLow, (id, cmd) => engLow.applyPlanningCommand(id, cmd), new SeededRng(401));
    expect(bLow.doctrines).not.toContain('blood_contract');
    expect(bLow.doctrines).toContain('obelisk_seal');

    // Summoner army picks summoning_stone
    const engSum = new MatchEngine(
      [
        { id: 'bot', name: 'SummonBot', isBot: true },
        { id: 'foe', name: 'Foe', isBot: false },
      ],
      402,
    );
    engSum.state.round = 4;
    const bSum = engSum.getPlayer('bot')!;
    bSum.gold = 0;
    bSum.shop = [null, null, null, null, null];
    bSum.heroes = [
      makeHero('s1', 'dark_imp_master', { slotIndex: 0 }),
      makeHero('s2', 'undead_necro', { slotIndex: 1 }),
      makeHero('s3', 'undead_dragon', { slotIndex: 2 }),
    ];
    bSum.pendingDraft = { kind: 'doctrine', options: ['royal_treasury', 'summoning_stone', 'blood_tribute'] };
    runBotPlanning(engSum.state, bSum, (id, cmd) => engSum.applyPlanningCommand(id, cmd), new SeededRng(402));
    expect(bSum.doctrines).toContain('summoning_stone');

    // Round 1 prefers royal_treasury
    const engR1 = new MatchEngine(
      [
        { id: 'bot', name: 'R1Bot', isBot: true },
        { id: 'foe', name: 'Foe', isBot: false },
      ],
      403,
    );
    const bR1 = engR1.getPlayer('bot')!;
    bR1.gold = 0;
    bR1.shop = [null, null, null, null, null];
    bR1.pendingDraft = { kind: 'doctrine', options: ['blood_tribute', 'royal_treasury', 'fall_from_grace'] };
    runBotPlanning(engR1.state, bR1, (id, cmd) => engR1.applyPlanningCommand(id, cmd), new SeededRng(403));
    expect(bR1.doctrines).toContain('royal_treasury');
  });

  it('uses attack_unit order on castle threat, siege order on tower when holding Obelisk, and spaces Mage(5) multi-charge spells', () => {
    const engine = new MatchEngine(
      [
        { id: 'bot', name: 'TacticsBot', isBot: true },
        { id: 'foe', name: 'Foe', isBot: false },
      ],
      505,
    );
    const bot = engine.getPlayer('bot')!;
    const foe = engine.getPlayer('foe')!;
    bot.heroes = [
      makeHero('b1', 'light_paladin', { slotIndex: 0 }),
      makeHero('b2', 'light_cleric', { slotIndex: 1 }),
      makeHero('b3', 'dark_warlock', { slotIndex: 2 }),
      makeHero('b4', 'undead_lich', { slotIndex: 3 }),
      makeHero('b5', 'light_archangel', { slotIndex: 4 }),
      makeHero('b6', 'dark_dragon', { slotIndex: 5 }),
    ];
    foe.heroes = [
      makeHero('e1', 'dark_orc', { slotIndex: 0 }),
      makeHero('e2', 'dark_bomber', { slotIndex: 1 }),
      makeHero('e3', 'dark_warlock', { slotIndex: 2 }),
    ];

    // 1. Focus attack_unit order on castle threat
    const battle1 = createBattleState(2, engine.state.players, engine.state.map, new SeededRng(505));
    battle1.elapsedSec = 6.0; // tick 120 (divisible by 5)
    const ownCastle = battle1.castles.find((c) => c.playerId === 'bot')!;
    const enemyThreat = battle1.units.find((u) => u.heroUid === 'e1')!;
    enemyThreat.x = ownCastle.x - 10;
    enemyThreat.z = ownCastle.z;
    runBotBattleTick(battle1, bot);
    expect(battle1.controls['bot'].commandCharges).toBe(BALANCE.commandOrders.startingCharges - 1);
    const defenseSq = battle1.squads.find(
      (s) =>
        s.playerId === 'bot' &&
        s.order.kind === 'attack_unit' &&
        s.order.targetPlayerId === enemyThreat.playerId &&
        s.order.targetSquadId === enemyThreat.squadId &&
        s.order.targetUnitId === undefined,
    );
    expect(defenseSq).toBeTruthy();

    // 2. Siege order on enemy tower when owning Obelisk and squad is holding/idle
    const battle2 = createBattleState(2, engine.state.players, engine.state.map, new SeededRng(506));
    battle2.elapsedSec = 13.0;
    battle2.obelisk.ownerPlayerId = 'bot';
    const botSq1 = battle2.squads.find((s) => s.playerId === 'bot' && s.squadId === 1)!;
    botSq1.objectiveCompleted = true;
    botSq1.status = 'holding';
    const foeTower = battle2.towers.find((t) => t.playerId === 'foe' && t.alive)!;
    for (const u of battle2.units) {
      if (u.playerId === 'foe') {
        u.x = -35;
        u.z = 35;
      }
    }
    runBotBattleTick(battle2, bot);
    expect(battle2.controls['bot'].commandCharges).toBe(BALANCE.commandOrders.startingCharges - 1);
    const siegeSq = battle2.squads.find(
      (s) => s.playerId === 'bot' && s.order.kind === 'siege' && s.order.targetTowerId === foeTower.id,
    );
    expect(siegeSq).toBeTruthy();

    // 3. Multi-charge global spell spacing (Mage 5 gives 2 max charges, must NOT fire both in consecutive ticks)
    const battle3 = createBattleState(2, engine.state.players, engine.state.map, new SeededRng(507));
    expect(battle3.controls['bot'].spellMaxCharges).toBe(2);
    battle3.controls['bot'].spellChargesLeft = 2;
    battle3.controls['bot'].spellReady = true;
    battle3.controls['bot'].commandCharges = 0;
    battle3.elapsedSec = 8.0;
    // Cluster injured allies for Light Dawn Beam
    const myUnits = battle3.units.filter((u) => u.playerId === 'bot');
    myUnits.forEach((u, idx) => {
      u.x = idx * 1.0;
      u.z = 0;
      u.hp = Math.round(u.maxHp * 0.5);
    });
    runBotBattleTick(battle3, bot);
    expect(battle3.controls['bot'].spellChargesLeft).toBe(1);
    // Next throttled tick (0.25s later) still has armorBuffTimer > 2.5s — must NOT burn 2nd charge!
    battle3.elapsedSec = 8.25;
    runBotBattleTick(battle3, bot);
    expect(battle3.controls['bot'].spellChargesLeft).toBe(1);
  });

  it('consistently defeats a naive legacy-style bot across multiple deterministic seeds', () => {
    const seeds = [11, 22, 33, 44, 55, 66];
    let smartWins = 0;

    for (const seed of seeds) {
      const engine = new MatchEngine(
        [
          { id: 'smart', name: 'SmartBot', isBot: true },
          { id: 'naive', name: 'NaiveBot', isBot: false },
        ],
        seed,
      );
      const rng = new SeededRng(seed + 999);
      let maxRound = 0;
      while (engine.state.phase !== 'GAME_OVER' && maxRound < 30) {
        maxRound = Math.max(maxRound, engine.state.round);
        if (engine.state.phase === 'PLANNING') {
          engine.runBotsPlanning();
          runLegacyNaivePlanning(engine.state, engine.getPlayer('naive')!, (id, cmd) => engine.applyPlanningCommand(id, cmd), rng);
          engine.startBattleIfReady();
        } else if (engine.state.phase === 'BATTLE') {
          engine.tickBattle(0.05);
        } else if (engine.state.phase === 'ROUND_SUMMARY') {
          engine.startNextPlanningRound();
        }
      }
      if (engine.state.winnerId === 'smart') smartWins++;
    }

    expect(smartWins).toBeGreaterThanOrEqual(5);
  });
});

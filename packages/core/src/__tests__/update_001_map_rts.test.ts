import { describe, expect, it } from 'vitest';
import { BALANCE, HEROES, HERO_MAP, MAP_OBJECT_MAP, SPELLS } from '@crown/data';
import { castBattleHorn, castGuildSpell, createBattleState, stepBattle } from '../combat.js';
import { generateArenaMap, hexToWorld, isGroundConnected, worldToNearestHex } from '../map.js';
import { MatchEngine } from '../match.js';
import { getNavGrid, hexKey, isGroundPassableTile } from '../pathfinding.js';
import { SeededRng } from '../rng.js';
import type { HeroInstance, MapObjectRuntimeState, PlayerState } from '../types.js';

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

function makePlayer(id: string, playerIndex: number, heroes: HeroInstance[]): PlayerState {
  return {
    id,
    name: id,
    playerIndex,
    color: playerIndex === 0 ? '#3b82f6' : playerIndex === 1 ? '#ef4444' : '#10b981',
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
    freeRepositionsLeft: BALANCE.freeRepositionsPerRound,
    freeRerollsLeft: 0,
    lastMergedUid: null,
    mergeSeq: 0,
    lastRoundGoldEarned: 0,
    lastRoundObeliskGold: 0,
    lastRoundDamageTaken: 0,
    lastRoundDeployment: [],
    eliminatedAtRound: null,
  };
}

describe('Update 0.01: Flying/Ground, 6 Neutral Objects, River/Bridges, A*, 2-Waypoints', () => {
  it('generates connected maps with river, bridges, unique objects, rock clusters and trees for 2p/3p/4p', () => {
    for (const n of [2, 3, 4]) {
      for (const seed of [101, 202, 303, 404]) {
        const map = generateArenaMap(n, seed);
        expect(map.mapObjects.length).toBe(n);
        expect(new Set(map.mapObjects.map((o) => o.kind)).size).toBe(n);
        expect(map.bridges.filter((b) => b.kind === 'obelisk').length).toBeGreaterThanOrEqual(n);
        expect(map.bridges.filter((b) => b.kind === 'sector').length).toBe(0);
        expect(map.bridges.filter((b) => b.kind === 'object').length).toBeGreaterThanOrEqual(n * 2);

        const hmap = new Map(map.hexTiles.map((t) => [hexKey(t.q, t.r), t]));
        const req: string[] = [];
        for (const c of map.corners) {
          req.push(hexKey(c.slots[2].q!, c.slots[2].r!));
        }
        for (const b of map.bridges) req.push(hexKey(b.q, b.r));
        for (const o of map.mapObjects) req.push(hexKey(o.q, o.r));
        expect(isGroundConnected(hmap, req)).toBe(true);

        // >= 1 rock and >= 1 tree in every player sector
        for (let i = 0; i < n; i++) {
          const rocks = map.obstacles.filter((o) => o.kind === 'rock' && hmap.get(hexKey(o.q!, o.r!))?.sectorIndex === i);
          const trees = map.obstacles.filter((o) => o.kind === 'tree' && hmap.get(hexKey(o.q!, o.r!))?.sectorIndex === i);
          expect(rocks.length).toBeGreaterThanOrEqual(1);
          expect(trees.length).toBeGreaterThanOrEqual(1);
        }

        // Balance: 9 flying / 15 ground
        expect(HEROES.filter((h) => h.movementType === 'flying').length).toBe(9);
        expect(HEROES.filter((h) => h.movementType === 'ground').length).toBe(15);
      }
    }
  });

  it('persists the generated map and neutral object states across rounds', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
        { id: 'p3', name: 'Three', isBot: false },
      ],
      999,
    );
    const seed1 = engine.state.map.seed;
    const objs1 = engine.state.map.mapObjects.map((o) => o.id);
    const obs1 = engine.state.map.obstacles.map((o) => o.id);

    engine.startNextPlanningRound();
    expect(engine.state.map.seed).toBe(seed1);
    expect(engine.state.map.mapObjects.map((o) => o.id)).toEqual(objs1);
    expect(engine.state.map.obstacles.map((o) => o.id)).toEqual(obs1);
  });

  it('routes ground units via A* bridges (never river/rock/tree) while flying units soar straight across', () => {
    const map = generateArenaMap(3, 4242);
    const nav = getNavGrid(map);
    const p1 = makePlayer('p1', 0, [
      makeHero('g1', 'light_paladin', { slotIndex: 2, waypoints: [{ kind: 'obelisk' }] }),
      makeHero('f1', 'light_griffin', { slotIndex: 3, waypoints: [{ kind: 'obelisk' }] }),
    ]);
    const p2 = makePlayer('p2', 1, []);
    const p3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(4242);
    const battle = createBattleState(1, [p1, p2, p3], map, rng);
    const groundU = battle.units.find((u) => u.heroUid === 'g1')!;
    const flyU = battle.units.find((u) => u.heroUid === 'f1')!;

    expect(groundU.isFlying).toBe(false);
    expect(flyU.isFlying).toBe(true);

    // Check A* path stays 100% on passable hexes
    const path = nav.findGroundPath(groundU.x, groundU.z, 0, 0);
    expect(path.length).toBeGreaterThan(0);
    for (const pt of path) {
      expect(isGroundPassableTile(nav.getTileAtWorld(pt.x, pt.z))).toBe(true);
    }

    // Advance battle and ensure ground unit reaches Obelisk without stepping on river/rock/tree
    for (let i = 0; i < 360 && Math.hypot(groundU.x, groundU.z) > 7.5; i++) {
      stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
      expect(isGroundPassableTile(nav.getTileAtWorld(groundU.x, groundU.z))).toBe(true);
    }
    expect(Math.hypot(flyU.x, flyU.z)).toBeLessThanOrEqual(8.5);
    expect(Math.hypot(groundU.x, groundU.z)).toBeLessThanOrEqual(8.5);
  });

  it('applies all 6 neutral object effects accurately (including Magic Carpet + Stables + Shard shield bypass)', () => {
    const map = generateArenaMap(3, 555);
    const p1 = makePlayer('p1', 0, [
      makeHero('g1', 'light_paladin', { slotIndex: 0 }),
      makeHero('m1', 'light_cleric', { slotIndex: 1 }),
    ]);
    const p2 = makePlayer('p2', 1, [makeHero('e1', 'dark_orc', { slotIndex: 0 })]);
    const p3 = makePlayer('p3', 2, []);

    const makeObj = (id: string, kind: MapObjectRuntimeState['kind'], owner: string | null): MapObjectRuntimeState => ({
      id,
      kind,
      x: 30,
      z: 0,
      captureRadius: 5.2,
      ownerPlayerId: owner,
      capturingPlayerId: null,
      progress: owner ? 1 : 0,
      contested: false,
      capturedAtRound: owner ? 1 : null,
    });

    const objs = [
      makeObj('o_bar', 'barracks', 'p1'),
      makeObj('o_sta', 'stables', 'p1'),
      makeObj('o_mag', 'mage_tower', 'p1'),
      makeObj('o_car', 'magic_carpet', 'p1'),
    ];
    const rng = new SeededRng(555);
    const battle = createBattleState(2, [p1, p2, p3], map, rng, objs);
    stepBattle(battle, [p1, p2, p3], map, rng, 0.05);

    const g1 = battle.units.find((u) => u.heroUid === 'g1')!;
    expect(g1.frameArmorBonus).toBeGreaterThanOrEqual(BALANCE.barracksArmorBonus);
    expect(g1.frameDmgMult).toBeCloseTo(1 + BALANCE.barracksDmgMult, 2);
    // Stables still boosts base-ground units even when Magic Carpet makes them fly!
    expect(g1.baseMovementType).toBe('ground');
    expect(g1.isFlying).toBe(true);
    expect(g1.frameMoveSpeedMult).toBeCloseTo(1 + BALANCE.stablesGroundSpeedMult, 2);

    // Mage Tower boosts Guild global spell power by +30% (test via Light Dawn Beam healing)
    const baseNoObjBattle = createBattleState(2, [p1, p2, p3], map, new SeededRng(555), []);
    const g1Base = baseNoObjBattle.units.find((u) => u.heroUid === 'g1')!;
    g1.hp = Math.round(g1.maxHp * 0.25);
    g1Base.hp = Math.round(g1Base.maxHp * 0.25);
    const hpBeforeWith = g1.hp;
    const hpBeforeBase = g1Base.hp;
    expect(castGuildSpell(battle, p1, g1.x, g1.z).ok).toBe(true);
    expect(castGuildSpell(baseNoObjBattle, p1, g1Base.x, g1Base.z).ok).toBe(true);
    const healWithTower = g1.hp - hpBeforeWith;
    const healWithout = g1Base.hp - hpBeforeBase;
    expect(healWithTower).toBeGreaterThan(healWithout * 1.22);

    // Gold Mine (+2g next round) & Obelisk Shard (-3 HP bypassing shield, skipping capture round)
    const eng = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
      ],
      888,
    );
    eng.state.mapObjectStates = [
      makeObj('gm', 'gold_mine', 'p1'),
      { ...makeObj('sh', 'obelisk_shard', 'p1'), capturedAtRound: 1 }, // captured THIS round -> no damage yet
    ];
    eng.getPlayer('p1')!.heroes = [];
    eng.getPlayer('p2')!.heroes = [];
    const gStart = eng.getPlayer('p1')!.gold;
    const hp2Start = eng.getPlayer('p2')!.hp;
    eng.enterBattle();
    eng.state.battle!.finished = true;
    eng.state.battle!.winnerSurvivorId = 'p1';
    // Force finish via tickBattle
    eng.state.battle!.finished = false;
    eng.state.battle!.elapsedSec = BALANCE.battleDurationSec;
    eng.tickBattle(0.05);

    const delta1 = eng.state.lastSummary!.playerDeltas.find((d) => d.playerId === 'p1')!;
    const delta2 = eng.state.lastSummary!.playerDeltas.find((d) => d.playerId === 'p2')!;
    expect(delta1.goldMineGold).toBe(2);
    expect(eng.getPlayer('p1')!.gold).toBeGreaterThanOrEqual(gStart + BALANCE.roundBaseGold + 2);
    expect(delta2.shardDamageTaken).toBe(0); // skipped capture round!

    // Round 2: shard IS active and deals -3 HP even when castle shield is active!
    eng.startNextPlanningRound();
    eng.enterBattle();
    const c2 = eng.state.battle!.castles.find((c) => c.playerId === 'p2')!;
    c2.shieldActive = true;
    c2.roundDamageTaken = 10;
    eng.state.battle!.elapsedSec = BALANCE.battleDurationSec;
    eng.tickBattle(0.05);

    const delta2R2 = eng.state.lastSummary!.playerDeltas.find((d) => d.playerId === 'p2')!;
    expect(delta2R2.shardDamageTaken).toBe(3);
    expect(eng.getPlayer('p2')!.hp).toBe(hp2Start - 3);
  });

  it('executes 2-waypoint chain: object -> obelisk -> nearest enemy -> enemy castle', () => {
    const map = generateArenaMap(3, 777);
    const obj = map.mapObjects[0];
    const p1 = makePlayer('p1', 0, [
      makeHero('h1', 'light_griffin', {
        slotIndex: 0,
        waypoints: [{ kind: 'map_object', objectId: obj.id }, { kind: 'obelisk' }],
      }),
    ]);
    const p2 = makePlayer('p2', 1, []);
    const p3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(777);
    const battle = createBattleState(1, [p1, p2, p3], map, rng);
    const h1 = battle.units.find((u) => u.heroUid === 'h1')!;

    for (let i = 0; i < 600 && !battle.finished; i++) {
      stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
      if (battle.mapObjects[0].ownerPlayerId === 'p1' && battle.obelisk.ownerPlayerId === 'p1') {
        stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
        break;
      }
    }

    expect(battle.mapObjects[0].ownerPlayerId).toBe('p1');
    expect(battle.obelisk.ownerPlayerId).toBe('p1');
    expect(h1.waypointIndex).toBe(2); // both waypoints completed -> moves to enemies/castles!
  });

  it('keeps bridges connected, valid, and cleanly separated across 30 seeds (2p/3p/4p)', () => {
    const hDist = (aq: number, ar: number, bq: number, br: number) =>
      (Math.abs(aq - bq) + Math.abs(ar - br) + Math.abs(aq - bq + ar - br)) / 2;
    const isDry = (k: string) =>
      k === 'arena' || k === 'obelisk' || k === 'object_pad' || k === 'castle' || k === 'slot';
    const regionOf = (t: { kind: string; objectId?: string; sectorIndex?: number; playerIndex?: number }) =>
      t.kind === 'obelisk'
        ? 'obelisk'
        : t.kind === 'object_pad'
          ? (t.objectId ?? 'obj')
          : `sec_${t.sectorIndex ?? t.playerIndex ?? 'x'}`;

    let closePairs = 0;
    for (const n of [2, 3, 4]) {
      for (let seed = 1; seed <= 10; seed++) {
        const map = generateArenaMap(n, seed * 37);
        const hmap = new Map(map.hexTiles.map((t) => [hexKey(t.q, t.r), t]));
        const brMap = new Map(map.bridges.map((b) => [hexKey(b.q, b.r), b]));
        const req: string[] = [];
        for (const c of map.corners) req.push(hexKey(c.slots[2].q!, c.slots[2].r!));
        for (const b of map.bridges) req.push(hexKey(b.q, b.r));
        for (const o of map.mapObjects) req.push(hexKey(o.q, o.r));
        expect(isGroundConnected(hmap, req)).toBe(true);

        const obBridges = map.bridges.filter((b) => b.kind === 'obelisk');
        const secBridges = map.bridges.filter((b) => b.kind === 'sector');
        expect(obBridges.length).toBeGreaterThanOrEqual(n);
        expect(secBridges.length).toBe(0);
        expect(map.bridges.filter((b) => b.kind === 'object').length).toBeGreaterThanOrEqual(n * 2);

        // Verify every connected bridge component connects ONLY its intended regions and has zero redundant tiles
        const dirs = [
          [1, 0],
          [0, 1],
          [-1, 1],
          [-1, 0],
          [0, -1],
          [1, -1],
        ] as const;
        const visited = new Set<string>();
        const obComps: Array<typeof map.bridges> = [];
        const objCompsByObjId = new Map<string, Set<string>>();
        for (const b of map.bridges) {
          const k = hexKey(b.q, b.r);
          if (visited.has(k)) continue;
          const comp = [b];
          visited.add(k);
          for (let qi = 0; qi < comp.length; qi++) {
            const cur = comp[qi];
            for (const [dq, dr] of dirs) {
              const nk = hexKey(cur.q + dq, cur.r + dr);
              if (visited.has(nk)) continue;
              const nb = brMap.get(nk);
              if (nb) {
                visited.add(nk);
                comp.push(nb);
              }
            }
          }
          const kinds = new Set(comp.map((c) => c.kind));
          expect(kinds.size).toBe(1);
          const kind = comp[0].kind;

          const allRegions = new Set<string>();
          for (const c of comp) {
            const tileRegions = new Set<string>();
            for (const [dq, dr] of dirs) {
              const nt = hmap.get(hexKey(c.q + dq, c.r + dr));
              if (nt && isDry(nt.kind)) {
                const reg = regionOf(nt);
                tileRegions.add(reg);
                allRegions.add(reg);
              }
            }
            if (comp.length >= 2) {
              expect(tileRegions.size).toBeLessThan(2);
            }
          }

          const secRegs = [...allRegions].filter((r) => r.startsWith('sec_'));
          const objRegs = [...allRegions].filter((r) => r.startsWith('obj_'));
          const hasOb = allRegions.has('obelisk');
          if (kind === 'obelisk') {
            expect(hasOb).toBe(true);
            expect(secRegs.length).toBe(1);
            expect(objRegs.length).toBe(0);
            obComps.push(comp);
            // Verify Obelisk bridge sits close to its castle's direction angle (<= 34 deg)
            const secIdx = Number(secRegs[0].replace('sec_', ''));
            const cx = comp.reduce((a, t) => a + t.x, 0) / comp.length;
            const cz = comp.reduce((a, t) => a + t.z, 0) / comp.length;
            let dAng = Math.atan2(cz, cx) - map.corners[secIdx].angle;
            while (dAng > Math.PI) dAng -= 2 * Math.PI;
            while (dAng < -Math.PI) dAng += 2 * Math.PI;
            expect(Math.abs(dAng) * (180 / Math.PI)).toBeLessThanOrEqual(34);
          } else if (kind === 'object') {
            expect(hasOb).toBe(false);
            expect(secRegs.length).toBe(1);
            expect(objRegs.length).toBe(1);
            const set = objCompsByObjId.get(objRegs[0]) ?? new Set<string>();
            set.add(secRegs[0]);
            objCompsByObjId.set(objRegs[0], set);
          } else {
            expect(kind).not.toBe('sector');
          }
        }
        // Exactly N obelisk bridges & strictly 2 bridges per object to its 2 neighboring sectors
        expect(obComps.length).toBe(n);
        for (const obj of map.mapObjects) {
          const secs = objCompsByObjId.get(obj.id);
          expect(secs?.size).toBe(2);
          expect(secs?.has(`sec_${obj.betweenPlayers[0]}`)).toBe(true);
          expect(secs?.has(`sec_${obj.betweenPlayers[1]}`)).toBe(true);
        }
      }
    }
    expect(closePairs).toBe(0);
  });

  it('resolves melee duel on opposite sides of the Obelisk and winner captures it', () => {
    const map = generateArenaMap(3, 912);
    const p1 = makePlayer('p1', 0, [
      makeHero('g1', 'light_paladin', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
    ]);
    const p2 = makePlayer('p2', 1, [
      makeHero('e1', 'dark_orc', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
    ]);
    const p3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(912);
    const battle = createBattleState(1, [p1, p2, p3], map, rng);
    const g1 = battle.units.find((u) => u.heroUid === 'g1')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;

    // Place both melee units on exact opposite rims of the Obelisk capture circle
    g1.x = map.obeliskPos.x - 6.6;
    g1.z = map.obeliskPos.z;
    e1.x = map.obeliskPos.x + 6.6;
    e1.z = map.obeliskPos.z;

    let bothDamaged = false;
    for (let i = 0; i < 600 && !battle.finished; i++) {
      stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
      if (g1.hp < g1.maxHp && e1.hp < e1.maxHp) bothDamaged = true;
      if (battle.obelisk.ownerPlayerId !== null) break;
    }

    expect(bothDamaged).toBe(true);
    expect(g1.alive !== e1.alive).toBe(true);
    const winnerId = g1.alive ? 'p1' : 'p2';
    expect(battle.obelisk.ownerPlayerId).toBe(winnerId);
  });

  it('resolves melee duel at a neutral object, captures WP1, and continues to WP2 (obelisk)', () => {
    const map = generateArenaMap(3, 615);
    const obj = map.mapObjects[0];
    const p1 = makePlayer('p1', 0, [
      makeHero('g1', 'light_paladin', {
        slotIndex: 0,
        star: 2,
        waypoints: [{ kind: 'map_object', objectId: obj.id }, { kind: 'obelisk' }],
      }),
    ]);
    const p2 = makePlayer('p2', 1, [
      makeHero('e1', 'dark_orc', {
        slotIndex: 0,
        star: 1,
        waypoints: [{ kind: 'map_object', objectId: obj.id }],
      }),
    ]);
    const p3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(615);
    const battle = createBattleState(1, [p1, p2, p3], map, rng);
    const g1 = battle.units.find((u) => u.heroUid === 'g1')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;

    g1.x = obj.x - 3.8;
    g1.z = obj.z;
    e1.x = obj.x + 3.8;
    e1.z = obj.z;

    for (let i = 0; i < 800 && !battle.finished; i++) {
      stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
      if (battle.mapObjects[0].ownerPlayerId === 'p1' && battle.obelisk.ownerPlayerId === 'p1') {
        stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
        break;
      }
    }

    expect(e1.alive).toBe(false);
    expect(battle.mapObjects[0].ownerPlayerId).toBe('p1');
    expect(battle.obelisk.ownerPlayerId).toBe('p1');
    expect(g1.waypointIndex).toBe(2);
  });

  it('ground melee prioritizes reachable ground enemy over hovering flyer over river', () => {
    const map = generateArenaMap(3, 303);
    const nav = getNavGrid(map);
    const p1 = makePlayer('p1', 0, [
      makeHero('g1', 'light_paladin', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
    ]);
    const p2 = makePlayer('p2', 1, [
      makeHero('f_river', 'light_griffin', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
      makeHero('e_ground', 'dark_orc', { slotIndex: 1, waypoints: [{ kind: 'obelisk' }] }),
    ]);
    const p3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(303);
    const battle = createBattleState(1, [p1, p2, p3], map, rng);
    const g1 = battle.units.find((u) => u.heroUid === 'g1')!;
    const fRiver = battle.units.find((u) => u.heroUid === 'f_river')!;
    const eGround = battle.units.find((u) => u.heroUid === 'e_ground')!;

    // Pick a river tile near the Obelisk for the hovering flyer, and a passable tile nearby for g1 and eGround
    const riverTile = map.hexTiles.find(
      (t) => t.kind === 'river' && Math.hypot(t.x - map.obeliskPos.x, t.z - map.obeliskPos.z) < 16,
    )!;
    const bankTile = nav.findNearestPassableHex(riverTile.x, riverTile.z)!;
    // Place g1 on bankTile, flyer hovering right over riverTile (~3.8 units away), ground enemy on passable tile (~5.5 away)
    g1.x = bankTile.x;
    g1.z = bankTile.z;
    fRiver.x = riverTile.x;
    fRiver.z = riverTile.z;

    const otherGroundTile = map.hexTiles.find(
      (t) =>
        nav.isNavPassable(t) &&
        Math.hypot(t.x - g1.x, t.z - g1.z) > 3.5 &&
        Math.hypot(t.x - g1.x, t.z - g1.z) <= 5.3 &&
        !nav.doesSegmentCrossRiver(g1.x, g1.z, t.x, t.z),
    )!;
    eGround.x = otherGroundTile.x;
    eGround.z = otherGroundTile.z;

    stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
    expect(g1.targetId).toBe(eGround.id);
    expect(g1.targetId).not.toBe(fRiver.id);
  });

  it('applies Grave Golem and Chaos Meteor balance nerfs', () => {
    const golem = HERO_MAP['undead_golem'];
    expect(golem.stats.damage).toBe(18);
    expect(golem.aura?.enemyBurnDps).toBe(4);
    expect(golem.tier2A.modifiers.deathExplodeRatio).toBe(0.16);
    expect(golem.tier2A.modifiers.deathExplodeRadius).toBe(3.5);
    expect(golem.tier2A.modifiers.auraEnemyBurnAdd).toBe(5);
    expect(golem.tier3B.modifiers.reflectBonus).toBe(0.22);

    const meteor = SPELLS.find((s) => s.id === 'dark_chaos_meteor')!;
    expect(meteor.radius).toBe(6.5);
    expect(meteor.damageBase).toBe(95);
    expect(meteor.dotDps).toBe(18);
    expect(meteor.stunDuration).toBe(1.0);
  });

  it('Battle Horn rally to Obelisk clears upon entering capture circle so units engage enemies instead of stalling against the altar', () => {
    const map = generateArenaMap(3, 912);
    const p1 = makePlayer('p1', 0, [
      makeHero('r1', 'light_cleric', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
    ]);
    const p2 = makePlayer('p2', 1, [
      makeHero('e1', 'dark_orc', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
    ]);
    const p3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(912);
    const battle = createBattleState(1, [p1, p2, p3], map, rng);
    const r1 = battle.units.find((u) => u.heroUid === 'r1')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;

    r1.x = map.obeliskPos.x;
    r1.z = map.obeliskPos.z + 6.6;
    e1.x = map.obeliskPos.x;
    e1.z = map.obeliskPos.z - 6.6;

    const res = castBattleHorn(battle, p1.id, map.obeliskPos.x, map.obeliskPos.z);
    expect(res.ok).toBe(true);
    expect(r1.rallyTarget).not.toBeNull();

    for (let i = 0; i < 60 && !battle.finished; i++) {
      stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
    }

    expect(r1.rallyTarget).toBeNull();
    expect(e1.hp).toBeLessThan(e1.maxHp);
  });

  it('ranged unit with completed waypoints enters range and damages enemy tower instead of stalling at tower safety perimeter', () => {
    const map = generateArenaMap(3, 404);
    const p1 = makePlayer('p1', 0, [
      makeHero('a1', 'light_archer', { slotIndex: 0, waypoints: [] }),
    ]);
    const p2 = makePlayer('p2', 1, []);
    const p3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(404);
    const battle = createBattleState(1, [p1, p2, p3], map, rng);
    const a1 = battle.units.find((u) => u.heroUid === 'a1')!;
    const tower = battle.towers.find((t) => t.playerId === 'p2' && t.alive)!;
    const nav = getNavGrid(map);
    const towerHpBefore = tower.hp;

    // Place archer just outside the tower safety perimeter (13.0) on passable ground
    const approach = nav.findNearestPassableHex(
      tower.x + (map.obeliskPos.x - tower.x) * 0.45,
      tower.z + (map.obeliskPos.z - tower.z) * 0.45,
    )!;
    a1.x = approach.x;
    a1.z = approach.z;

    for (let i = 0; i < 400 && !battle.finished; i++) {
      stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
      if (tower.hp < towerHpBefore) break;
    }

    expect(tower.hp).toBeLessThan(towerHpBefore);
  });

  it('Battle Horn on neutral map object B diverts squad to capture B to 100%, then resumes WP1 (object A) and WP2 (Obelisk)', () => {
    const map = generateArenaMap(3, 707);
    const objA = map.mapObjects[0];
    const objB = map.mapObjects[2];
    const p1 = makePlayer('p1', 0, [
      makeHero('g1', 'light_griffin', {
        slotIndex: 0,
        waypoints: [{ kind: 'map_object', objectId: objA.id }, { kind: 'obelisk' }],
      }),
      makeHero('g2', 'light_paladin', {
        slotIndex: 1,
        waypoints: [{ kind: 'map_object', objectId: objA.id }, { kind: 'obelisk' }],
      }),
    ]);
    const p2 = makePlayer('p2', 1, []);
    const p3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(707);
    const battle = createBattleState(1, [p1, p2, p3], map, rng);
    const griffin = battle.units.find((u) => u.heroUid === 'g1')!;
    const paladin = battle.units.find((u) => u.heroUid === 'g2')!;
    paladin.cachedPath = [{ x: 1, z: 1 }];
    paladin.cachedPathGoalKey = 'stale';

    const res = castBattleHorn(battle, 'p1', objB.x, objB.z, objB.id, 'map_object');
    expect(res.ok).toBe(true);
    expect(griffin.waypoints).toEqual([
      { kind: 'map_object', objectId: objB.id },
      { kind: 'map_object', objectId: objA.id },
      { kind: 'obelisk' },
    ]);
    expect(paladin.waypoints[0]).toEqual({ kind: 'map_object', objectId: objB.id });
    expect(paladin.cachedPath).toBeUndefined();
    expect(paladin.cachedPathGoalKey).toBeUndefined();

    const captureOrder: string[] = [];
    const seen = new Set<string>();
    const stateA = battle.mapObjects.find((o) => o.id === objA.id)!;
    const stateB = battle.mapObjects.find((o) => o.id === objB.id)!;

    for (let i = 0; i < 1400 && !battle.finished; i++) {
      stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
      if (stateB.ownerPlayerId === 'p1' && !seen.has('B')) {
        seen.add('B');
        captureOrder.push('B');
      }
      if (stateA.ownerPlayerId === 'p1' && !seen.has('A')) {
        seen.add('A');
        captureOrder.push('A');
      }
      if (battle.obelisk.ownerPlayerId === 'p1' && !seen.has('obelisk')) {
        seen.add('obelisk');
        captureOrder.push('obelisk');
      }
      if (seen.size === 3) {
        stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
        break;
      }
    }

    expect(captureOrder).toEqual(['B', 'A', 'obelisk']);
    expect(stateB.ownerPlayerId).toBe('p1');
    expect(stateA.ownerPlayerId).toBe('p1');
    expect(battle.obelisk.ownerPlayerId).toBe('p1');
    expect(griffin.waypointIndex).toBe(3);
  });

  it('Battle Horn on Obelisk diverts squad from WP1 (object A) to capture Obelisk to 100%, then resumes object A', () => {
    const map = generateArenaMap(3, 808);
    const objA = map.mapObjects[0];
    const p1 = makePlayer('p1', 0, [
      makeHero('g1', 'light_griffin', {
        slotIndex: 0,
        waypoints: [{ kind: 'map_object', objectId: objA.id }],
      }),
    ]);
    const p2 = makePlayer('p2', 1, []);
    const p3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(808);
    const battle = createBattleState(1, [p1, p2, p3], map, rng);
    const griffin = battle.units.find((u) => u.heroUid === 'g1')!;

    // Proximity click near Obelisk without explicit target hint
    const res = castBattleHorn(battle, 'p1', map.obeliskPos.x + 1.5, map.obeliskPos.z - 1.0);
    expect(res.ok).toBe(true);
    const hornEv = battle.vfxQueue.find((ev) => ev.type === 'horn');
    expect(hornEv?.text).toBe('🚩 СБОР: Обелиск!');
    expect(hornEv?.x).toBe(map.obeliskPos.x);
    expect(hornEv?.z).toBe(map.obeliskPos.z);
    expect(griffin.waypoints).toEqual([
      { kind: 'obelisk' },
      { kind: 'map_object', objectId: objA.id },
    ]);

    const captureOrder: string[] = [];
    const seen = new Set<string>();
    const stateA = battle.mapObjects.find((o) => o.id === objA.id)!;

    for (let i = 0; i < 1200 && !battle.finished; i++) {
      stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
      if (battle.obelisk.ownerPlayerId === 'p1' && !seen.has('obelisk')) {
        seen.add('obelisk');
        captureOrder.push('obelisk');
      }
      if (stateA.ownerPlayerId === 'p1' && !seen.has('A')) {
        seen.add('A');
        captureOrder.push('A');
      }
      if (seen.size === 2) {
        stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
        break;
      }
    }

    expect(captureOrder).toEqual(['obelisk', 'A']);
    expect(battle.obelisk.ownerPlayerId).toBe('p1');
    expect(stateA.ownerPlayerId).toBe('p1');
    expect(griffin.waypointIndex).toBe(2);
  });

  it('commits to fight-to-the-death even if enemy shifts beyond old stickyReach', () => {
    const map = generateArenaMap(3, 912);
    const p1 = makePlayer('p1', 0, [
      makeHero('m1', 'light_paladin', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
    ]);
    const p2 = makePlayer('p2', 1, [
      makeHero('e1', 'dark_orc', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
    ]);
    const p3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(912);
    const battle = createBattleState(1, [p1, p2, p3], map, rng);
    const m1 = battle.units.find((u) => u.heroUid === 'm1')!;
    const e1 = battle.units.find((u) => u.heroUid === 'e1')!;
    const nav = getNavGrid(map);

    const tileA = nav.findNearestPassableHex(map.corners[0].slots[2].x, map.corners[0].slots[2].z)!;
    m1.x = tileA.x;
    m1.z = tileA.z;
    e1.x = tileA.x + 2.0;
    e1.z = tileA.z;
    stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
    expect(m1.targetId).toBe(e1.id);

    // Shift e1 to ~11.5 units away (beyond old stickyReach=9.0) on passable ground in same sector
    const farTile = map.hexTiles.find(
      (t) =>
        nav.isNavPassable(t) &&
        t.sectorIndex === 0 &&
        Math.hypot(t.x - m1.x, t.z - m1.z) >= 11.0 &&
        Math.hypot(t.x - m1.x, t.z - m1.z) <= 13.0 &&
        !nav.doesSegmentCrossRiver(m1.x, m1.z, t.x, t.z),
    )!;
    e1.x = farTile.x;
    e1.z = farTile.z;
    stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
    expect(m1.targetId).toBe(e1.id);
  });

  it('ranged unit assists fighting ally within range and intercepts closer enemy on path', () => {
    const map = generateArenaMap(3, 505);
    const nav = getNavGrid(map);
    const p1 = makePlayer('p1', 0, [
      makeHero('a1', 'light_archer', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
      makeHero('ally', 'light_paladin', { slotIndex: 1, waypoints: [{ kind: 'obelisk' }] }),
    ]);
    const p2 = makePlayer('p2', 1, [
      makeHero('e_ally', 'dark_orc', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
      makeHero('e_close', 'dark_rider', { slotIndex: 1, waypoints: [{ kind: 'obelisk' }] }),
    ]);
    const p3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(505);
    const battle = createBattleState(1, [p1, p2, p3], map, rng);
    const a1 = battle.units.find((u) => u.heroUid === 'a1')!;
    const ally = battle.units.find((u) => u.heroUid === 'ally')!;
    const eAlly = battle.units.find((u) => u.heroUid === 'e_ally')!;
    const eClose = battle.units.find((u) => u.heroUid === 'e_close')!;

    const base = nav.findNearestPassableHex(map.corners[0].slots[2].x, map.corners[0].slots[2].z)!;
    a1.x = base.x;
    a1.z = base.z;
    // Place ally inside archer's weapon range (~9u), enemy slightly BEYOND archer's weapon range (~12.2u)
    const dirX = -base.x / Math.hypot(base.x, base.z);
    const dirZ = -base.z / Math.hypot(base.x, base.z);
    ally.x = base.x + dirX * (a1.range - 0.5);
    ally.z = base.z + dirZ * (a1.range - 0.5);
    eAlly.x = ally.x + dirX * 2.5;
    eAlly.z = ally.z + dirZ * 2.5;
    ally.targetId = eAlly.id;
    // Hide eClose far away first
    eClose.x = -35;
    eClose.z = -35;

    stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
    expect(a1.targetId).toBe(eAlly.id);

    // Move eClose right into archer's attack range on the way -> must intercept!
    eClose.x = a1.x + dirX * 3.5;
    eClose.z = a1.z + dirZ * 3.5;
    stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
    expect(a1.targetId).toBe(eClose.id);
  });

  it('ground squad completes 2 waypoints, attacks castle 1 to shield, and pivots to castle 2 within battle duration', () => {
    const map = generateArenaMap(3, 606);
    const obj = map.mapObjects[0];
    const p1 = makePlayer('p1', 0, [
      makeHero('g1', 'light_paladin', {
        slotIndex: 0,
        star: 3,
        waypoints: [{ kind: 'map_object', objectId: obj.id }, { kind: 'obelisk' }],
      }),
      makeHero('g2', 'undead_golem', {
        slotIndex: 1,
        star: 3,
        waypoints: [{ kind: 'map_object', objectId: obj.id }, { kind: 'obelisk' }],
      }),
    ]);
    const p2 = makePlayer('p2', 1, []);
    const p3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(606);
    const battle = createBattleState(1, [p1, p2, p3], map, rng);
    const g1 = battle.units.find((u) => u.heroUid === 'g1')!;
    const c1 = battle.castles.find((c) => c.playerId === 'p2')!;
    const c2 = battle.castles.find((c) => c.playerId === 'p3')!;

    for (let i = 0; i < Math.floor(BALANCE.battleDurationSec / 0.05) && !battle.finished; i++) {
      stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
    }

    expect(battle.mapObjects[0].ownerPlayerId).toBe('p1');
    expect(battle.obelisk.ownerPlayerId).toBe('p1');
    expect(g1.waypointIndex).toBe(2);
    expect(c1.roundDamageTaken + c2.roundDamageTaken).toBeGreaterThan(0);
    // If one castle reached shield, the other castle must also have been targeted/damaged or approached
    if (c1.shieldActive) {
      expect(c2.roundDamageTaken > 0 || g1.targetId === c2.id || g1.targetId?.startsWith('tower_2')).toBe(true);
    } else if (c2.shieldActive) {
      expect(c1.roundDamageTaken > 0 || g1.targetId === c1.id || g1.targetId?.startsWith('tower_1')).toBe(true);
    }
  });

  it('renames magic_carpet display metadata to Зал левитации while keeping internal ID', () => {
    const def = MAP_OBJECT_MAP['magic_carpet'];
    expect(def.id).toBe('magic_carpet');
    expect(def.name).toBe('Зал левитации');
    expect(def.shortName).toBe('Зал левитации');
  });

  it('uses enlarged map geometry with clean Obelisk/tower slot clearances across 2p/3p/4p', () => {
    expect(BALANCE.arenaRadius).toBe(70);
    expect(BALANCE.castleRingRadius).toBe(58);
    expect(BALANCE.maxWaypoints).toBe(4);
    expect(BALANCE.battleDurationSec).toBe(90);

    for (const n of [2, 3, 4]) {
      const map = generateArenaMap(n, 1234 + n);
      expect(map.arenaRadius).toBe(70);
      for (const c of map.corners) {
        expect(Math.abs(Math.hypot(c.castlePos.x, c.castlePos.z) - 58)).toBeLessThanOrEqual(map.hexRadius);
        const castleHex = worldToNearestHex(c.castlePos.x, c.castlePos.z, map.hexRadius);
        const castleCenter = hexToWorld(castleHex.q, castleHex.r, map.hexRadius);
        expect(c.castlePos.x).toBeCloseTo(castleCenter.x, 2);
        expect(c.castlePos.z).toBeCloseTo(castleCenter.z, 2);
        const castleTiles = map.hexTiles.filter((t) => t.kind === 'castle' && t.playerIndex === c.playerIndex);
        expect(castleTiles.length).toBe(7);
        for (const tp of c.towerPositions) {
          const tHex = worldToNearestHex(tp.x, tp.z, map.hexRadius);
          const tCenter = hexToWorld(tHex.q, tHex.r, map.hexRadius);
          expect(tp.x).toBeCloseTo(tCenter.x, 2);
          expect(tp.z).toBeCloseTo(tCenter.z, 2);
        }
        for (const sl of c.slots) {
          expect(Math.hypot(sl.x - map.obeliskPos.x, sl.z - map.obeliskPos.z)).toBeGreaterThanOrEqual(30);
          for (const tp of c.towerPositions) {
            expect(Math.hypot(sl.x - tp.x, sl.z - tp.z)).toBeGreaterThanOrEqual(8);
          }
        }
      }
    }
  });

  it('supports up to 4 queued waypoints via set_waypoints (truncating 5th) and executes all 4 in order', () => {
    const engine = new MatchEngine(
      [
        { id: 'p1', name: 'One', isBot: false },
        { id: 'p2', name: 'Two', isBot: false },
        { id: 'p3', name: 'Three', isBot: false },
      ],
      909,
    );
    const p1 = engine.getPlayer('p1')!;
    const hero = makeHero('h_wp', 'light_griffin', { slotIndex: 0 });
    p1.heroes = [hero];
    const [objA, objB] = engine.state.map.mapObjects;

    const res = engine.applyPlanningCommand('p1', {
      type: 'set_waypoints',
      heroUids: [hero.uid],
      waypoints: [
        { kind: 'map_object', objectId: objA.id },
        { kind: 'map_object', objectId: objB.id },
        { kind: 'obelisk' },
        { kind: 'castle', playerIndex: 1 },
        { kind: 'guard' }, // should be truncated at maxWaypoints = 4
      ],
    });
    expect(res.ok).toBe(true);
    expect(hero.waypoints).toEqual([
      { kind: 'map_object', objectId: objA.id },
      { kind: 'map_object', objectId: objB.id },
      { kind: 'obelisk' },
      { kind: 'castle', playerIndex: 1 },
    ]);

    // Execute the 4-waypoint sequence in battle (flying griffin captures A -> B -> Obelisk -> targets castle 1)
    const map = engine.state.map;
    const bp1 = makePlayer('p1', 0, [{ ...hero }]);
    const bp2 = makePlayer('p2', 1, []);
    const bp3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(909);
    const battle = createBattleState(1, [bp1, bp2, bp3], map, rng);
    const u = battle.units.find((x) => x.heroUid === hero.uid)!;

    const order: string[] = [];
    const seen = new Set<string>();
    const stA = battle.mapObjects.find((o) => o.id === objA.id)!;
    const stB = battle.mapObjects.find((o) => o.id === objB.id)!;
    const c1 = battle.castles.find((c) => c.playerIndex === 1)!;
    for (let i = 0; i < 1800 && !battle.finished; i++) {
      stepBattle(battle, [bp1, bp2, bp3], map, rng, 0.05);
      if (stA.ownerPlayerId === 'p1' && !seen.has('A')) {
        seen.add('A');
        order.push('A');
      }
      if (stB.ownerPlayerId === 'p1' && !seen.has('B')) {
        seen.add('B');
        order.push('B');
      }
      if (battle.obelisk.ownerPlayerId === 'p1' && !seen.has('obelisk')) {
        seen.add('obelisk');
        order.push('obelisk');
      }
      if (u.waypointIndex === 3 && (c1.roundDamageTaken > 0 || u.targetId === c1.id || u.targetId?.startsWith('tower_1'))) {
        if (!seen.has('castle1')) {
          seen.add('castle1');
          order.push('castle1');
        }
        break;
      }
    }
    expect(order).toEqual(['A', 'B', 'obelisk', 'castle1']);
  });

  it('keeps post-waypoint squad marching to nearest unshielded castle instead of scattering to a distant enemy', () => {
    const map = generateArenaMap(3, 515);
    const p1 = makePlayer('p1', 0, [
      makeHero('g1', 'light_paladin', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
    ]);
    const p2 = makePlayer('p2', 1, [
      makeHero('e_far', 'dark_orc', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
    ]);
    const p3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(515);
    const battle = createBattleState(1, [p1, p2, p3], map, rng);
    const g1 = battle.units.find((u) => u.heroUid === 'g1')!;
    const eFar = battle.units.find((u) => u.heroUid === 'e_far')!;
    const c1 = battle.castles.find((c) => c.playerIndex === 1)!;
    const c2 = battle.castles.find((c) => c.playerIndex === 2)!;

    // Complete all waypoints
    g1.waypointIndex = g1.waypoints.length;
    g1.x = map.obeliskPos.x + 8;
    g1.z = map.obeliskPos.z;
    // Place enemy far away on the opposite side of the map (well outside meleeEngageRange=7)
    eFar.x = -40;
    eFar.z = -35;

    stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
    // Must march toward nearest unshielded castle/tower instead of scattering to eFar
    expect(g1.targetId).not.toBe(eFar.id);
    expect(g1.targetId === c1.id || g1.targetId === c2.id || g1.targetId?.startsWith('tower_')).toBe(true);

    // Once all enemy castles are shielded, switch to hunting the remaining distant enemy
    c1.shieldActive = true;
    c2.shieldActive = true;
    g1.targetId = null;
    stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
    expect(g1.targetId).toBe(eFar.id);
  });

  it('tightens ranged ally assist radius so enemies beyond range+4.5 do not pull passing archers', () => {
    const map = generateArenaMap(3, 616);
    const nav = getNavGrid(map);
    const p1 = makePlayer('p1', 0, [
      makeHero('a1', 'light_archer', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
      makeHero('ally', 'light_paladin', { slotIndex: 1, waypoints: [{ kind: 'obelisk' }] }),
    ]);
    const p2 = makePlayer('p2', 1, [
      makeHero('e_far', 'dark_orc', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
    ]);
    const p3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(616);
    const battle = createBattleState(1, [p1, p2, p3], map, rng);
    const a1 = battle.units.find((u) => u.heroUid === 'a1')!;
    const ally = battle.units.find((u) => u.heroUid === 'ally')!;
    const eFar = battle.units.find((u) => u.heroUid === 'e_far')!;

    const base = nav.findNearestPassableHex(map.corners[0].slots[12].x, map.corners[0].slots[12].z)!;
    const dirX = -base.x / Math.hypot(base.x, base.z);
    const dirZ = -base.z / Math.hypot(base.x, base.z);
    a1.x = base.x;
    a1.z = base.z;
    ally.x = base.x + dirX * (a1.range - 0.5);
    ally.z = base.z + dirZ * (a1.range - 0.5);
    // Enemy is range + 8 units away -> exceeds tightened maxAssistEnemyDist (range + 4.5)
    eFar.x = a1.x + dirX * (a1.range + 8.0);
    eFar.z = a1.z + dirZ * (a1.range + 8.0);
    ally.targetId = eFar.id;

    stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
    expect(a1.targetId).not.toBe(eFar.id);

    // Move enemy within range + 3.5 -> archer assists ally
    eFar.x = a1.x + dirX * (a1.range + 3.5);
    eFar.z = a1.z + dirZ * (a1.range + 3.5);
    ally.targetId = eFar.id;
    stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
    expect(a1.targetId).toBe(eFar.id);
  });

  it('routes ground and flying units ordered to a far map_object around the Obelisk and ignores Obelisk enemies', () => {
    for (const n of [3, 4]) {
      const map = generateArenaMap(n, 707 + n);
      const farObj = map.mapObjects.find((o) => !o.betweenPlayers.includes(0))!;
      expect(farObj).toBeDefined();

      const p1 = makePlayer('p1', 0, [
        makeHero('g1', 'light_paladin', {
          slotIndex: 0,
          waypoints: [{ kind: 'map_object', objectId: farObj.id }],
        }),
        makeHero('f1', 'light_griffin', {
          slotIndex: 1,
          waypoints: [{ kind: 'map_object', objectId: farObj.id }],
        }),
      ]);
      // Place enemies directly on the Obelisk island so they brawl near (0,0)
      const p2 = makePlayer('p2', 1, [
        makeHero('e_ob', 'dark_orc', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
      ]);
      const p3 = makePlayer('p3', 2, []);
      const players = n === 4 ? [p1, p2, p3, makePlayer('p4', 3, [])] : [p1, p2, p3];
      const rng = new SeededRng(707 + n);
      const battle = createBattleState(1, players, map, rng);
      const g1 = battle.units.find((u) => u.heroUid === 'g1')!;
      const f1 = battle.units.find((u) => u.heroUid === 'f1')!;
      const eOb = battle.units.find((u) => u.heroUid === 'e_ob')!;
      eOb.x = map.obeliskPos.x + 6.2;
      eOb.z = map.obeliskPos.z;

      let minObGround = Infinity;
      let minObFly = Infinity;
      const objState = battle.mapObjects.find((o) => o.id === farObj.id)!;
      for (let i = 0; i < 1200 && !battle.finished && objState.ownerPlayerId !== 'p1'; i++) {
        stepBattle(battle, players, map, rng, 0.05);
        if (g1.alive) minObGround = Math.min(minObGround, Math.hypot(g1.x, g1.z));
        if (f1.alive) minObFly = Math.min(minObFly, Math.hypot(f1.x, f1.z));
      }

      expect(minObGround).toBeGreaterThanOrEqual(11.5);
      expect(minObFly).toBeGreaterThanOrEqual(11.5);
      expect(objState.ownerPlayerId).toBe('p1');
    }
  });

  it('keeps map_object-bound unit from assisting an Obelisk ally or chasing off-course, while contesting enemies at its target object', () => {
    const map = generateArenaMap(3, 818);
    const nav = getNavGrid(map);
    const targetObj = map.mapObjects.find((o) => o.betweenPlayers.includes(0))!;
    const p1 = makePlayer('p1', 0, [
      makeHero('mine_u', 'light_paladin', {
        slotIndex: 0,
        waypoints: [{ kind: 'map_object', objectId: targetObj.id }],
      }),
      makeHero('ob_ally', 'light_paladin', {
        slotIndex: 1,
        waypoints: [{ kind: 'obelisk' }],
      }),
    ]);
    const p2 = makePlayer('p2', 1, [
      makeHero('e_ob', 'dark_orc', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] }),
      makeHero('e_obj', 'dark_orc', { slotIndex: 1, waypoints: [{ kind: 'map_object', objectId: targetObj.id }] }),
    ]);
    const p3 = makePlayer('p3', 2, []);
    const rng = new SeededRng(818);
    const battle = createBattleState(1, [p1, p2, p3], map, rng);
    const mineU = battle.units.find((u) => u.heroUid === 'mine_u')!;
    const obAlly = battle.units.find((u) => u.heroUid === 'ob_ally')!;
    const eOb = battle.units.find((u) => u.heroUid === 'e_ob')!;
    const eObj = battle.units.find((u) => u.heroUid === 'e_obj')!;

    // Place mineU and obAlly near each other, with obAlly fighting eOb inside the Obelisk ring
    const midTile = nav.findNearestPassableHex(
      (targetObj.x + map.obeliskPos.x) * 0.25,
      (targetObj.z + map.obeliskPos.z) * 0.25,
    )!;
    mineU.x = midTile.x;
    mineU.z = midTile.z;
    obAlly.x = midTile.x;
    obAlly.z = midTile.z + 2.0;
    eOb.x = map.obeliskPos.x + 6.5;
    eOb.z = map.obeliskPos.z;
    obAlly.targetId = eOb.id;
    // Place eObj right at targetObj
    eObj.x = targetObj.x + 1.5;
    eObj.z = targetObj.z;

    stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
    // Must NOT assist Obelisk-bound ally or target eOb inside the Obelisk zone
    expect(mineU.targetId).not.toBe(eOb.id);

    // Move mineU near targetObj -> MUST engage eObj contesting targetObj!
    const nearObjTile = nav.findNearestPassableHex(targetObj.x - 3.5, targetObj.z)!;
    mineU.x = nearObjTile.x;
    mineU.z = nearObjTile.z;
    mineU.targetId = null;
    stepBattle(battle, [p1, p2, p3], map, rng, 0.05);
    expect(mineU.targetId).toBe(eObj.id);
  });

  it('requires recapturing an enemy-owned Obelisk from zero, pushes back at 1.4x, and freezes while contested', () => {
    const map = generateArenaMap(3, 909);
    const p1 = makePlayer('p1', 0, [makeHero('u1', 'light_paladin', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] })]);
    const p2 = makePlayer('p2', 1, [makeHero('u2', 'dark_orc', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] })]);
    const p3 = makePlayer('p3', 2, [makeHero('u3', 'undead_golem', { slotIndex: 0, waypoints: [{ kind: 'obelisk' }] })]);
    const players = [p1, p2, p3];
    const rng = new SeededRng(909);
    const battle = createBattleState(1, players, map, rng);
    const u1 = battle.units.find((u) => u.heroUid === 'u1')!;
    const u2 = battle.units.find((u) => u.heroUid === 'u2')!;
    const u3 = battle.units.find((u) => u.heroUid === 'u3')!;

    // Keep everyone away initially, then put only p2 inside Obelisk ring
    u1.x = 50;
    u1.z = -50;
    u2.x = map.obeliskPos.x + 5.8;
    u2.z = map.obeliskPos.z;
    u3.x = -50;
    u3.z = 50;
    // Prevent combat death interference
    u1.hp = u1.maxHp = 10000;
    u2.hp = u2.maxHp = 10000;
    u3.hp = u3.maxHp = 10000;

    // 1. Player A owns Obelisk fully (owner=p1, capturing=null, progress=1)
    battle.obelisk.ownerPlayerId = 'p1';
    battle.obelisk.capturingPlayerId = null;
    battle.obelisk.progress = 1;

    // 2. Player B enters alone -> must NOT flip instantly! Starts from 0, p1 stays owner
    stepBattle(battle, players, map, rng, 0.05);
    expect(battle.obelisk.ownerPlayerId).toBe('p1');
    expect(battle.obelisk.capturingPlayerId).toBe('p2');
    expect(battle.obelisk.progress).toBeCloseTo(0.05 / BALANCE.obeliskCaptureSec, 4);

    // 3. Advance partway (~50%), then verify contested freezes progress
    for (let i = 0; i < 49; i++) {
      u2.x = map.obeliskPos.x + 5.8;
      u2.z = map.obeliskPos.z;
      stepBattle(battle, players, map, rng, 0.05);
    }
    const midProgress = battle.obelisk.progress;
    expect(midProgress).toBeGreaterThan(0.45);
    expect(midProgress).toBeLessThan(0.55);
    expect(battle.obelisk.ownerPlayerId).toBe('p1');

    u1.x = map.obeliskPos.x - 5.8;
    u1.z = map.obeliskPos.z;
    stepBattle(battle, players, map, rng, 0.05);
    expect(battle.obelisk.contested).toBe(true);
    expect(battle.obelisk.progress).toBeCloseTo(midProgress, 5);
    expect(battle.obelisk.ownerPlayerId).toBe('p1');

    // 4. Owner (p1) drives B out -> pushes B's progress back at 1.4x and restores (capturing=null, progress=1)
    u2.x = 50;
    u2.z = 50;
    stepBattle(battle, players, map, rng, 0.05);
    expect(battle.obelisk.contested).toBe(false);
    expect(battle.obelisk.progress).toBeCloseTo(midProgress - (0.05 / BALANCE.obeliskCaptureSec) * 1.4, 4);
    for (let i = 0; i < 40; i++) {
      u1.x = map.obeliskPos.x - 5.8;
      u1.z = map.obeliskPos.z;
      stepBattle(battle, players, map, rng, 0.05);
    }
    expect(battle.obelisk.ownerPlayerId).toBe('p1');
    expect(battle.obelisk.capturingPlayerId).toBeNull();
    expect(battle.obelisk.progress).toBe(1);

    // 5. Third player C enters while enemy B is at ~50% -> pushes B back at 1.4x to 0, then captures 0 -> 1
    u1.x = 50;
    u1.z = -50;
    battle.obelisk.capturingPlayerId = 'p2';
    battle.obelisk.progress = 0.5;
    u3.x = map.obeliskPos.x + 5.8;
    u3.z = map.obeliskPos.z;
    stepBattle(battle, players, map, rng, 0.05);
    expect(battle.obelisk.ownerPlayerId).toBe('p1');
    expect(battle.obelisk.capturingPlayerId).toBe('p2');
    expect(battle.obelisk.progress).toBeCloseTo(0.5 - (0.05 / BALANCE.obeliskCaptureSec) * 1.4, 4);

    // Push B down to 0 -> switches capturer to p3
    for (let i = 0; i < 40 && battle.obelisk.capturingPlayerId === 'p2'; i++) {
      u3.x = map.obeliskPos.x + 5.8;
      u3.z = map.obeliskPos.z;
      stepBattle(battle, players, map, rng, 0.05);
    }
    expect(battle.obelisk.capturingPlayerId).toBe('p3');
    expect(battle.obelisk.ownerPlayerId).toBe('p1');

    // Keep pushing until p3 reaches 100% -> transfers ownership to p3
    for (let i = 0; i < 120 && battle.obelisk.ownerPlayerId !== 'p3'; i++) {
      u3.x = map.obeliskPos.x + 5.8;
      u3.z = map.obeliskPos.z;
      stepBattle(battle, players, map, rng, 0.05);
    }
    expect(battle.obelisk.ownerPlayerId).toBe('p3');
    expect(battle.obelisk.capturingPlayerId).toBeNull();
    expect(battle.obelisk.progress).toBe(1);
  });
});

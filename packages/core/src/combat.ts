import { ARTIFACT_MAP, BALANCE, CITADEL_MAP, HERO_MAP, MAP_OBJECT_MAP, SPELL_BY_FACTION } from '@crown/data';
import type { BranchModifiers, CitadelFactionId, FactionId, HeroDef, WaypointTarget } from '@crown/data';
import { getCitadelStartingHp, routeToWaypoints } from './economy.js';
import { getNeighborIndices, slotIndexToSquadId } from './map.js';
import { getNavGrid, isGroundPassableTile } from './pathfinding.js';
import type { HexNavGrid } from './pathfinding.js';
import type { SeededRng } from './rng.js';
import { computePlayerSynergies, getHeroEffectiveFactions } from './synergies.js';
import type {
  ArenaMap,
  BattleFrame,
  BattlePlayerControls,
  BattleState,
  CastleEntity,
  CommandResult,
  CompactSquadFrame,
  HeroInstance,
  MapObjectRuntimeState,
  PlayerState,
  ProjectileEntity,
  SquadBattleOrder,
  SquadBattleState,
  SquadId,
  SquadOrderKind,
  SquadStatus,
  TowerEntity,
  UnitEntity,
  Vec2,
} from './types.js';

export const BATTLE_DT = 0.05; // 20 Hz
export const SUDDEN_DEATH_START_RADIUS = 30;

export function getRoundCastleDamageCap(round: number): number {
  if (round <= 2) return 10;
  if (round <= 4) return 14;
  if (round <= 6) return 18;
  if (round <= 8) return 22;
  return BALANCE.maxRoundCastleDamage;
}

export function getTowerRoundScale(round: number): number {
  const start = BALANCE.fortifications.towerRoundScaleStart;
  const perRound = BALANCE.fortifications.towerRoundScalePerRound;
  const maxScale = BALANCE.fortifications.towerRoundScaleMax;
  return Math.min(maxScale, 1 + Math.max(0, round - (start - 1)) * perRound);
}

export function createBattleState(
  round: number,
  players: PlayerState[],
  map: ArenaMap,
  rng?: SeededRng,
  persistentMapObjects?: MapObjectRuntimeState[],
): BattleState {
  const units: UnitEntity[] = [];
  const squads: SquadBattleState[] = [];
  const towers: TowerEntity[] = [];
  const castles: CastleEntity[] = [];
  const controls: Record<string, BattlePlayerControls> = {};
  const damageByHero: BattleState['damageByHero'] = {};
  const vfxQueue: BattleState['vfxQueue'] = [];

  const mapObjects: MapObjectRuntimeState[] = persistentMapObjects
    ? persistentMapObjects.map((o) => ({
        ...o,
        capturingPlayerId: null,
        contested: false,
        progress: o.ownerPlayerId ? 1 : 0,
      }))
    : (map.mapObjects ?? []).map((o) => ({
        id: o.id,
        kind: o.kind,
        x: o.x,
        z: o.z,
        captureRadius: o.captureRadius,
        ownerPlayerId: null,
        capturingPlayerId: null,
        progress: 0,
        contested: false,
        capturedAtRound: null,
      }));

  const carpetOwners = new Set<string>();
  for (const mo of mapObjects) {
    if (mo.kind === 'magic_carpet' && mo.ownerPlayerId) carpetOwners.add(mo.ownerPlayerId);
  }

  let entityCounter = 0;
  const nextId = (prefix: string) => `${prefix}_${++entityCounter}`;

  for (const player of players) {
    if (!player.alive) continue;
    const corner = map.corners[player.playerIndex];
    const syn = computePlayerSynergies(player);

    const citadelFaction: CitadelFactionId = player.citadelFaction ?? player.cosmeticFaction ?? 'light';
    const citadel = CITADEL_MAP[citadelFaction];
    const spell = SPELL_BY_FACTION[citadelFaction];
    const spellMaxCharges = 1 + syn.extraSpellCharges;
    const spellCdTotal =
      BALANCE.citadelMagic.cooldownSec * (syn.extraSpellCharges > 0 ? 1 - BALANCE.citadelMagic.mageSynergyCdr : 1);
    controls[player.id] = {
      commandCharges: BALANCE.commandOrders.startingCharges,
      maxCommandCharges: BALANCE.commandOrders.maxCharges,
      commandRechargeTimer: 0,
      commandRechargeDuration: BALANCE.commandOrders.rechargeSec,
      spellReady: false,
      spellCooldownRemaining: BALANCE.citadelMagic.initialCooldownSec,
      spellCooldownTotal: spellCdTotal,
      spellChargesLeft: 0,
      spellMaxCharges,
      spellId: spell.id,
      spellFaction: citadelFaction,
      fallenHeroSkeletonsRemaining: citadel?.fallenHeroSkeletonCount ?? 0,
      canEndRoundEarly: false,
    };

    castles.push({
      id: `castle_${player.playerIndex}`,
      playerId: player.id,
      playerIndex: player.playerIndex,
      x: corner.castlePos.x,
      z: corner.castlePos.z,
      hp: player.hp,
      maxHp: getCitadelStartingHp(citadelFaction),
      roundDamageTaken: 0,
      shieldActive: false,
      alive: true,
    });

    const fortLv = player.fortificationsLevel;
    const towerRoundScale = getTowerRoundScale(round);
    const towerCount = BALANCE.fortifications.towerCount[fortLv] ?? 1;
    const towerHp = Math.round((BALANCE.fortifications.towerHp[fortLv] ?? 950) * towerRoundScale);
    const towerDmg = Math.round((BALANCE.fortifications.towerDamage[fortLv] ?? 70) * towerRoundScale);
    const towerArmor = BALANCE.fortifications.towerArmor[fortLv] ?? 20;
    const towerSlowFactor = BALANCE.fortifications.towerSlowFactor[fortLv] ?? 0;
    const towerSplashRadius = BALANCE.fortifications.towerSplashRadius[fortLv] ?? 0;
    for (let t = 0; t < towerCount; t++) {
      const pos = corner.towerPositions[t];
      towers.push({
        id: `tower_${player.playerIndex}_${t}`,
        playerId: player.id,
        playerIndex: player.playerIndex,
        level: fortLv,
        x: pos.x,
        z: pos.z,
        hp: towerHp,
        maxHp: towerHp,
        armor: towerArmor,
        damage: towerDmg,
        range: BALANCE.fortifications.towerRange,
        atkCooldown: BALANCE.fortifications.towerAtkCooldown,
        atkTimer: 0.2 * t,
        slowFactor: towerSlowFactor,
        splashRadius: towerSplashRadius,
        splashRatio: BALANCE.fortifications.towerSplashRatio,
        alive: true,
      });
    }

    // Global doctrine modifiers
    let docDeathExplodeRatio = 0;
    let docDeathExplodeRadius = 0;
    let docLifesteal = 0;
    let eliteHpMult = 1;
    let eliteDmgMult = 1;
    const deployed = player.heroes.filter((h) => h.slotIndex !== null);

    for (const dId of player.doctrines) {
      const d = ARTIFACT_MAP[dId];
      if (!d) continue;
      if (d.effects.deathExplodeRatio) {
        docDeathExplodeRatio = Math.max(docDeathExplodeRatio, d.effects.deathExplodeRatio);
        docDeathExplodeRadius = Math.max(docDeathExplodeRadius, d.effects.deathExplodeRadius ?? 4.0);
      }
      if (d.effects.allLifesteal) docLifesteal += d.effects.allLifesteal;
      if (d.effects.eliteMaxBoardSize && deployed.length <= d.effects.eliteMaxBoardSize) {
        eliteHpMult *= 1 + (d.effects.eliteHpMult ?? 0);
        eliteDmgMult *= 1 + (d.effects.eliteDmgMult ?? 0);
      }
    }

    for (const h of deployed) {
      const def = HERO_MAP[h.defId];
      if (!def) continue;
      const slot = corner.slots[h.slotIndex!];
      if (!slot) continue;

      const sqId = slotIndexToSquadId(h.slotIndex!);
      const sqOrder = player.squadOrders?.[sqId] ?? { kind: 'obelisk' as const };
      const unit = spawnHeroUnit(
        { ...h, squadId: sqId, waypoints: [{ ...sqOrder }] },
        def,
        player,
        syn,
        map.playerCount,
        carpetOwners.has(player.id),
        slot.x,
        slot.z,
        Math.atan2(-slot.x, -slot.z),
        docDeathExplodeRatio,
        docDeathExplodeRadius,
        docLifesteal,
        eliteHpMult,
        eliteDmgMult,
        nextId,
        rng,
      );
      units.push(unit);
      damageByHero[h.uid] = {
        heroUid: h.uid,
        defId: h.defId,
        star: h.star,
        playerId: player.id,
        playerIndex: player.playerIndex,
        damage: 0,
        healing: 0,
        kills: 0,
      };
    }

    // Create live SquadBattleState for each occupied squad (1..3)
    for (const sqId of [1, 2, 3] as SquadId[]) {
      const sqUnits = units.filter((u) => u.playerId === player.id && u.role === 'hero' && u.squadId === sqId);
      if (sqUnits.length === 0) continue;
      const startWp = player.squadOrders?.[sqId] ?? { kind: 'obelisk' as const };
      const order = buildInitialSquadOrder(startWp, player, map, mapObjects, players);
      const cx = sqUnits.reduce((a, u) => a + u.x, 0) / sqUnits.length;
      const cz = sqUnits.reduce((a, u) => a + u.z, 0) / sqUnits.length;
      const hp = sqUnits.reduce((a, u) => a + u.hp, 0);
      const maxHp = sqUnits.reduce((a, u) => a + u.maxHp, 0);
      squads.push({
        id: `${player.id}_sq${sqId}`,
        playerId: player.id,
        playerIndex: player.playerIndex,
        squadId: sqId,
        initialHeroCount: sqUnits.length,
        aliveHeroCount: sqUnits.length,
        aliveUnitCount: sqUnits.length,
        hp,
        maxHp,
        centroidX: cx,
        centroidZ: cz,
        order,
        status: order.kind === 'retreat' ? 'retreating' : 'marching',
        objectiveCompleted: false,
        holdAnchor: null,
        holdRadius:
          order.kind === 'retreat'
            ? BALANCE.commandOrders.guardLeashRadius
            : BALANCE.commandOrders.patrolRadius,
        leashRadius:
          order.kind === 'retreat'
            ? BALANCE.commandOrders.guardLeashRadius + 6
            : BALANCE.commandOrders.patrolLeashRadius,
        label: describeSquadOrder(order, mapObjects, players),
      });
    }

    if (citadel && citadel.openingRushSec > 0) {
      const pHeroes = units.filter((u) => u.playerId === player.id && u.role === 'hero');
      if (pHeroes.length > 0) {
        const cx = pHeroes.reduce((acc, u) => acc + u.x, 0) / pHeroes.length;
        const cz = pHeroes.reduce((acc, u) => acc + u.z, 0) / pHeroes.length;
        vfxQueue.push({
          type: 'explosion',
          playerId: player.id,
          playerIndex: player.playerIndex,
          x: cx,
          z: cz,
          radius: 6.5,
          color: '#ef5350',
          text: `🔥 ${player.name}: Натиск Хаоса (${citadel.openingRushSec}с)!`,
        });
      }
    }
  }

  return {
    round,
    elapsedSec: 0,
    suddenDeathRadius: 999,
    suddenDeathActive: false,
    suddenDeathVfxTimer: 0,
    siegeRushTimer: null,
    obeliskFinishingCapture: false,
    soleSurvivorRefilledPlayerId: null,
    soleSurvivorDeadlineSec: null,
    units,
    squads,
    towers,
    castles,
    obelisk: {
      x: map.obeliskPos.x,
      z: map.obeliskPos.z,
      captureRadius: map.obeliskCaptureRadius,
      ownerPlayerId: null,
      capturingPlayerId: null,
      progress: 0,
      contested: false,
      strikeTimer: BALANCE.obeliskStrikeIntervalSec,
      goldEarnedThisRound: {},
    },
    mapObjects,
    projectiles: [],
    zones: [],
    controls,
    damageByHero,
    vfxQueue,
    finished: false,
    winnerSurvivorId: null,
  };
}

function applyBranchMods(
  acc: {
    hpMult: number;
    dmgMult: number;
    armorBonus: number;
    rangeBonus: number;
    speedMult: number;
    atkSpeedMult: number;
    aoeMult: number;
    aoeMin: number;
    aoeSecondaryRatio?: number;
    lifestealAdd: number;
    reflectAdd: number;
    siegeAdd: number;
    siegeSet?: number;
    heroBonusAdd: number;
    prioritizeBackline: boolean;
    healMult: number;
    healAdd: number;
    healCdMult: number;
    auraRadiusAdd: number;
    poisonDpsAdd: number;
    poisonDpsMult: number;
    poisonDurAdd: number;
    slowAdd: number;
    antiHealAdd: number;
    stunDur: number;
    knockback: number;
    summonInterval?: number;
    summonIntervalMult: number;
    summonCountAdd: number;
    summonCount?: number;
    summonKind?: 'imp' | 'skeleton';
    summonHp?: number;
    summonDamage?: number;
    summonStatMult: number;
    fireZoneDps?: number;
    fireZoneRadius?: number;
    fireZoneDuration?: number;
    deathExplodeRatio: number;
    deathExplodeRadius: number;
    auraArmorAdd: number;
    auraArmorSet?: number;
    auraDamageMultAdd: number;
    auraAtkSpeedAdd: number;
    auraLifestealAdd: number;
    auraEnemyBurnAdd: number;
    auraEnemySlowAdd: number;
    auraHealPerSecAdd: number;
    auraHealPerSecSet?: number;
    auraRadiusSet?: number;
    auraFactionOnly?: FactionId;
    auraHeroesOnly: boolean;
    auraNonStackingKey?: string;
    reviveAllyOnce: boolean;
    cleaveRatio: number;
    cleaveRadiusSet?: number;
    cleaveBurnDps: number;
    cleaveBurnDuration: number;
    armorShredSet?: number;
    armorShredDurationSet?: number;
    factionDamageAuraMultSet?: number;
    skeletonSummonBonusSet?: number;
    skeletonStatHpMultAdd: number;
    skeletonStatDmgMultAdd: number;
    doubleStrikeChance: number;
    critChanceAdd: number;
    critMultAdd: number;
  },
  m: BranchModifiers | null | undefined,
): void {
  if (!m) return;
  if (m.hpMult) acc.hpMult *= m.hpMult;
  if (m.damageMult) acc.dmgMult *= m.damageMult;
  if (m.armorBonus) acc.armorBonus += m.armorBonus;
  if (m.rangeBonus) acc.rangeBonus += m.rangeBonus;
  if (m.speedMult) acc.speedMult *= m.speedMult;
  if (m.atkSpeedMult) acc.atkSpeedMult *= m.atkSpeedMult;
  if (m.aoeRadiusMult) acc.aoeMult *= m.aoeRadiusMult;
  if (m.aoeRadiusMin) acc.aoeMin = Math.max(acc.aoeMin, m.aoeRadiusMin);
  if (m.aoeSecondaryRatio !== undefined) acc.aoeSecondaryRatio = m.aoeSecondaryRatio;
  if (m.lifestealBonus) acc.lifestealAdd += m.lifestealBonus;
  if (m.reflectBonus) acc.reflectAdd += m.reflectBonus;
  if (m.siegeBonusAdd) acc.siegeAdd += m.siegeBonusAdd;
  if (m.siegeBonusSet !== undefined) acc.siegeSet = m.siegeBonusSet;
  if (m.heroBonusAdd) acc.heroBonusAdd += m.heroBonusAdd;
  if (m.prioritizeBackline) acc.prioritizeBackline = true;
  if (m.healMult) acc.healMult *= m.healMult;
  if (m.healAmountAdd) acc.healAdd += m.healAmountAdd;
  if (m.healCooldownMult) acc.healCdMult *= m.healCooldownMult;
  if (m.auraRadiusAdd) acc.auraRadiusAdd += m.auraRadiusAdd;
  if (m.poisonDpsAdd) acc.poisonDpsAdd += m.poisonDpsAdd;
  if (m.poisonDpsMult) acc.poisonDpsMult *= m.poisonDpsMult;
  if (m.poisonDurationAdd) acc.poisonDurAdd += m.poisonDurationAdd;
  if (m.slowFactorAdd) acc.slowAdd += m.slowFactorAdd;
  if (m.antiHealAdd) acc.antiHealAdd += m.antiHealAdd;
  if (m.stunDuration) acc.stunDur = Math.max(acc.stunDur, m.stunDuration);
  if (m.knockback) acc.knockback = Math.max(acc.knockback, m.knockback);
  if (m.summonInterval) acc.summonInterval = m.summonInterval;
  if (m.summonIntervalMult) acc.summonIntervalMult *= m.summonIntervalMult;
  if (m.summonCount) acc.summonCount = m.summonCount;
  if (m.summonCountAdd) acc.summonCountAdd += m.summonCountAdd;
  if (m.summonKind) acc.summonKind = m.summonKind;
  if (m.summonHp) acc.summonHp = m.summonHp;
  if (m.summonDamage) acc.summonDamage = m.summonDamage;
  if (m.summonStatMult) acc.summonStatMult *= m.summonStatMult;
  if (m.fireZoneDps) acc.fireZoneDps = m.fireZoneDps;
  if (m.fireZoneRadius) acc.fireZoneRadius = m.fireZoneRadius;
  if (m.fireZoneDuration) acc.fireZoneDuration = m.fireZoneDuration;
  if (m.deathExplodeRatio) acc.deathExplodeRatio = Math.max(acc.deathExplodeRatio, m.deathExplodeRatio);
  if (m.deathExplodeRadius) acc.deathExplodeRadius = Math.max(acc.deathExplodeRadius, m.deathExplodeRadius);
  if (m.auraArmorAdd) acc.auraArmorAdd += m.auraArmorAdd;
  if (m.auraArmorSet !== undefined) acc.auraArmorSet = m.auraArmorSet;
  if (m.auraDamageMultAdd) acc.auraDamageMultAdd += m.auraDamageMultAdd;
  if (m.auraAtkSpeedAdd) acc.auraAtkSpeedAdd += m.auraAtkSpeedAdd;
  if (m.auraLifestealAdd) acc.auraLifestealAdd += m.auraLifestealAdd;
  if (m.auraEnemyBurnAdd) acc.auraEnemyBurnAdd += m.auraEnemyBurnAdd;
  if (m.auraEnemySlowAdd) acc.auraEnemySlowAdd += m.auraEnemySlowAdd;
  if (m.auraHealPerSecAdd) acc.auraHealPerSecAdd += m.auraHealPerSecAdd;
  if (m.auraHealPerSecSet !== undefined) acc.auraHealPerSecSet = m.auraHealPerSecSet;
  if (m.auraRadiusSet !== undefined) acc.auraRadiusSet = m.auraRadiusSet;
  if (m.auraFactionOnly !== undefined) acc.auraFactionOnly = m.auraFactionOnly;
  if (m.auraHeroesOnly) acc.auraHeroesOnly = true;
  if (m.auraNonStackingKey !== undefined) acc.auraNonStackingKey = m.auraNonStackingKey;
  if (m.reviveAllyOnce) acc.reviveAllyOnce = true;
  if (m.cleaveRatio) acc.cleaveRatio = Math.max(acc.cleaveRatio, m.cleaveRatio);
  if (m.cleaveRadiusSet !== undefined) acc.cleaveRadiusSet = m.cleaveRadiusSet;
  if (m.cleaveBurnDps !== undefined) acc.cleaveBurnDps = Math.max(acc.cleaveBurnDps, m.cleaveBurnDps);
  if (m.cleaveBurnDuration !== undefined) acc.cleaveBurnDuration = Math.max(acc.cleaveBurnDuration, m.cleaveBurnDuration);
  if (m.armorShredSet !== undefined) acc.armorShredSet = m.armorShredSet;
  if (m.armorShredDurationSet !== undefined) acc.armorShredDurationSet = m.armorShredDurationSet;
  if (m.factionDamageAuraMultSet !== undefined) acc.factionDamageAuraMultSet = m.factionDamageAuraMultSet;
  if (m.skeletonSummonBonusSet !== undefined) acc.skeletonSummonBonusSet = m.skeletonSummonBonusSet;
  if (m.skeletonStatHpMultAdd !== undefined) acc.skeletonStatHpMultAdd += m.skeletonStatHpMultAdd;
  if (m.skeletonStatDmgMultAdd !== undefined) acc.skeletonStatDmgMultAdd += m.skeletonStatDmgMultAdd;
  if (m.doubleStrikeChance) acc.doubleStrikeChance = Math.max(acc.doubleStrikeChance, m.doubleStrikeChance);
  if (m.critChanceAdd) acc.critChanceAdd += m.critChanceAdd;
  if (m.critMultAdd) acc.critMultAdd += m.critMultAdd;
}

function spawnHeroUnit(
  h: HeroInstance,
  def: HeroDef,
  player: PlayerState,
  syn: ReturnType<typeof computePlayerSynergies>,
  playerCount: number,
  hasMagicCarpet: boolean,
  x: number,
  z: number,
  facing: number,
  docDeathExplodeRatio: number,
  docDeathExplodeRadius: number,
  docLifesteal: number,
  eliteHpMult: number,
  eliteDmgMult: number,
  nextId: (prefix: string) => string,
  rng?: SeededRng,
): UnitEntity {
  const acc = {
    hpMult: 1,
    dmgMult: 1,
    armorBonus: 0,
    rangeBonus: 0,
    speedMult: 1,
    atkSpeedMult: 1,
    aoeMult: 1,
    aoeMin: 0,
    aoeSecondaryRatio: undefined as number | undefined,
    lifestealAdd: 0,
    reflectAdd: 0,
    siegeAdd: 0,
    siegeSet: undefined as number | undefined,
    heroBonusAdd: 0,
    prioritizeBackline: false,
    healMult: 1,
    healAdd: 0,
    healCdMult: 1,
    auraRadiusAdd: 0,
    poisonDpsAdd: 0,
    poisonDpsMult: 1,
    poisonDurAdd: 0,
    slowAdd: 0,
    antiHealAdd: 0,
    stunDur: 0,
    knockback: 0,
    summonInterval: undefined as number | undefined,
    summonIntervalMult: 1,
    summonCountAdd: 0,
    summonCount: undefined as number | undefined,
    summonKind: undefined as 'imp' | 'skeleton' | undefined,
    summonHp: undefined as number | undefined,
    summonDamage: undefined as number | undefined,
    summonStatMult: 1,
    fireZoneDps: undefined as number | undefined,
    fireZoneRadius: undefined as number | undefined,
    fireZoneDuration: undefined as number | undefined,
    deathExplodeRatio: 0,
    deathExplodeRadius: 0,
    auraArmorAdd: 0,
    auraArmorSet: undefined as number | undefined,
    auraDamageMultAdd: 0,
    auraAtkSpeedAdd: 0,
    auraLifestealAdd: 0,
    auraEnemyBurnAdd: 0,
    auraEnemySlowAdd: 0,
    auraHealPerSecAdd: 0,
    auraHealPerSecSet: undefined as number | undefined,
    auraRadiusSet: undefined as number | undefined,
    auraFactionOnly: undefined as FactionId | undefined,
    auraHeroesOnly: false,
    auraNonStackingKey: undefined as string | undefined,
    reviveAllyOnce: false,
    cleaveRatio: 0,
    cleaveRadiusSet: undefined as number | undefined,
    cleaveBurnDps: 0,
    cleaveBurnDuration: 0,
    armorShredSet: undefined as number | undefined,
    armorShredDurationSet: undefined as number | undefined,
    factionDamageAuraMultSet: undefined as number | undefined,
    skeletonSummonBonusSet: undefined as number | undefined,
    skeletonStatHpMultAdd: 0,
    skeletonStatDmgMultAdd: 0,
    doubleStrikeChance: 0,
    critChanceAdd: 0,
    critMultAdd: 0,
  };

  // Stack 2★ and 3★ evolutions!
  if (h.star >= 2 && h.tier2Branch) {
    applyBranchMods(acc, h.tier2Branch === 'branchA' ? def.tier2A.modifiers : def.tier2B.modifiers);
  }
  if (h.star >= 3 && h.tier3Branch) {
    applyBranchMods(acc, h.tier3Branch === 'branchA' ? def.tier3A.modifiers : def.tier3B.modifiers);
  }

  const item = h.artifactId ? ARTIFACT_MAP[h.artifactId]?.effects : null;
  const isTank = def.classes.includes('tank');
  const isRanged = def.classes.includes('ranged');
  const isMage = def.classes.includes('mage');
  const isAssassin = def.classes.includes('assassin');
  const isSiege = def.classes.includes('siege');

  const starHp = BALANCE.starHpMult[h.star] ?? 1;
  const starDmg = BALANCE.starDmgMult[h.star] ?? 1;
  const effFactions = getHeroEffectiveFactions(def.faction, player.doctrines);
  let fbArmor = 0;
  let fbHealMult = 0;
  let fbDamageMult = 0;
  let fbAtkSpeedMult = 0;
  let fbLifesteal = 0;
  let fbHpMult = 0;
  for (const f of effFactions) {
    const fb = syn.factionBonuses[f];
    fbArmor += fb.armor;
    fbHealMult += fb.healMult;
    fbDamageMult += fb.damageMult;
    fbAtkSpeedMult += fb.atkSpeedMult;
    fbLifesteal += fb.lifesteal;
    fbHpMult += fb.hpMult;
  }

  const maxHp = Math.round(
    def.stats.hp *
      starHp *
      acc.hpMult *
      (syn.allHpMult + fbHpMult) *
      (isTank ? syn.tankHpMult : 1) *
      eliteHpMult *
      (1 + (item?.heroHpMult ?? 0)),
  );
  const damage = Math.round(
    def.stats.damage *
      starDmg *
      acc.dmgMult *
      (syn.allDamageMult + fbDamageMult) *
      (isMage ? syn.mageDamageMult : 1) *
      eliteDmgMult,
  );
  const armor = def.stats.armor + acc.armorBonus + syn.allArmor + fbArmor + (isTank ? syn.tankArmor : 0);
  const range = def.stats.range + acc.rangeBonus + (isRanged ? syn.rangedRangeBonus : 0);
  const speed = def.stats.speed * acc.speedMult * (isAssassin ? syn.assassinMoveSpeedMult : 1);
  const atkSpeed =
    acc.atkSpeedMult * (syn.allAtkSpeedMult + fbAtkSpeedMult) * (isRanged ? syn.rangedAtkSpeedMult : 1);
  const baseAoe = (def.stats.aoeRadius ?? 0) + (isSiege ? syn.siegeAoeBonus : 0);
  const aoeRadius = Math.max(baseAoe * acc.aoeMult, acc.aoeMin);

  const auraDef = def.aura;
  const baseAuraRadius = acc.auraRadiusSet ?? auraDef?.radius ?? 0;
  const auraRadius = Math.max(
    baseAuraRadius > 0 ? baseAuraRadius + acc.auraRadiusAdd : 0,
    item?.auraRadius ?? 0,
    acc.auraEnemyBurnAdd > 0 || acc.auraEnemySlowAdd > 0 || acc.auraHealPerSecAdd > 0 || acc.auraHealPerSecSet !== undefined || acc.auraArmorSet !== undefined ? 6.5 : 0,
  );
  const baseAuraArmor = acc.auraArmorSet ?? auraDef?.armor ?? 0;
  const baseAuraHealPerSec = acc.auraHealPerSecSet ?? auraDef?.healPerSec ?? 0;
  const baseSiegeBonus = acc.siegeSet ?? def.stats.siegeBonus ?? 0;

  const baseSummonInterval = acc.summonInterval ?? def.stats.summonInterval ?? 0;
  const baseSummonCount = (acc.summonCount ?? def.stats.summonCount ?? 0) + acc.summonCountAdd;
  const starSummonMult = h.star === 3 ? 1.55 : h.star === 2 ? 1.25 : 1.0;

  const resolvedWaypoints: WaypointTarget[] =
    h.waypoints && h.waypoints.length > 0
      ? h.waypoints.slice(0, BALANCE.maxWaypoints).map((w) => ({ ...w }))
      : routeToWaypoints(h.route, player.playerIndex, playerCount);

  return {
    id: nextId('u'),
    playerId: player.id,
    playerIndex: player.playerIndex,
    heroUid: h.uid,
    heroDefId: def.id,
    star: h.star,
    tier2Branch: h.tier2Branch,
    tier3Branch: h.tier3Branch,
    artifactId: h.artifactId,
    faction: def.faction,
    effectiveFactions: effFactions,
    primaryClass: def.classes[0],
    classes: def.classes,
    role: 'hero',
    route: h.route,
    squadId: h.squadId ?? null,
    baseMovementType: def.movementType,
    isFlying: def.movementType === 'flying' || hasMagicCarpet,
    waypoints: resolvedWaypoints,
    waypointIndex: 0,
    x,
    z,
    vx: 0,
    vz: 0,
    facing,
    hp: maxHp,
    maxHp,
    baseMaxHp: maxHp,
    damage,
    armor,
    range,
    speed,
    atkCooldown: Math.max(0.28, def.stats.atkCooldown / atkSpeed),
    atkTimer: 0.12 + (rng ? rng.next() : 0.5) * 0.22,
    aoeRadius,
    aoeSecondaryRatio: acc.aoeSecondaryRatio,
    cleaveRatio: Math.max(def.stats.cleaveRatio ?? 0, acc.cleaveRatio),
    cleaveRadius: acc.cleaveRadiusSet ?? def.stats.cleaveRadius ?? 2.6,
    cleaveBurnDps: acc.cleaveBurnDps > 0 ? acc.cleaveBurnDps : (def.stats.cleaveBurnDps ?? 0),
    cleaveBurnDuration: acc.cleaveBurnDuration > 0 ? acc.cleaveBurnDuration : (def.stats.cleaveBurnDuration ?? 0),
    armorShred: acc.armorShredSet ?? def.stats.armorShred ?? 0,
    armorShredDuration: acc.armorShredDurationSet ?? def.stats.armorShredDuration ?? 3.0,
    lifesteal: (def.stats.lifesteal ?? 0) + acc.lifestealAdd + syn.allLifesteal + fbLifesteal + docLifesteal,
    reflect: (def.stats.reflect ?? 0) + acc.reflectAdd + (isTank ? syn.tankReflect : 0) + (item?.reflect ?? 0),
    siegeBonus:
      baseSiegeBonus +
      acc.siegeAdd +
      (item?.siegeBonus ?? 0) +
      (isSiege ? syn.siegeBonus : 0) +
      (isAssassin ? syn.assassinSiegeBonus : 0),
    heroBonus: (def.stats.heroBonus ?? 0) + acc.heroBonusAdd + (isAssassin ? syn.assassinHeroBonus : 0),
    prioritizeBackline: Boolean(def.stats.prioritizeBackline || acc.prioritizeBackline),
    doubleStrikeChance: Math.max(def.stats.doubleStrikeChance ?? 0, acc.doubleStrikeChance),
    reviveAllyOnce: Boolean(def.stats.reviveAllyOnce || acc.reviveAllyOnce),
    revivedUsed: false,
    healAmount:
      ((def.stats.healAmount ?? 0) + acc.healAdd) *
      starDmg *
      acc.healMult *
      (isMage ? syn.spellPowerMult : 1) *
      (syn.allHealMult + fbHealMult),
    healRadius: def.stats.healRadius ?? 8.5,
    healCooldown: Math.max(
      1.2,
      (def.stats.healCooldown ?? 3.2) * acc.healCdMult * (isMage ? 1 - syn.cooldownReduction : 1),
    ),
    healTimer: 1.4,
    poisonDps: ((def.stats.poisonDps ?? 0) + acc.poisonDpsAdd) * acc.poisonDpsMult,
    poisonDuration: (def.stats.poisonDuration ?? 0) + acc.poisonDurAdd,
    slowFactor: (def.stats.slowFactor ?? 0) + acc.slowAdd,
    antiHeal: (def.stats.antiHeal ?? 0) + acc.antiHealAdd,
    stunDurationOnHit: Math.max(def.stats.stunDuration ?? 0, acc.stunDur),
    knockbackOnHit: Math.max(def.stats.knockback ?? 0, acc.knockback),
    fireZoneDps: (acc.fireZoneDps ?? def.stats.fireZoneDps ?? 0) * (isMage ? syn.spellPowerMult : 1),
    fireZoneRadius: acc.fireZoneRadius ?? def.stats.fireZoneRadius ?? 2.6,
    fireZoneDuration: acc.fireZoneDuration ?? def.stats.fireZoneDuration ?? 0,
    deathExplodeRatio: Math.max(def.stats.deathExplodeRatio ?? 0, acc.deathExplodeRatio, docDeathExplodeRatio),
    deathExplodeRadius: Math.max(def.stats.deathExplodeRadius ?? 0, acc.deathExplodeRadius, docDeathExplodeRadius, 3.8),
    towerDmgTakenMult: item?.towerDmgTakenMult ?? 1,
    auraRadius,
    auraArmor: baseAuraArmor + acc.auraArmorAdd + (item?.auraArmor ?? 0),
    auraDamageMult: (auraDef?.damageMult ?? 0) + acc.auraDamageMultAdd,
    auraAtkSpeedMult: (auraDef?.atkSpeedMult ?? 0) + acc.auraAtkSpeedAdd + (item?.auraAtkSpeedMult ?? 0),
    auraMoveSpeedMult: (auraDef?.moveSpeedMult ?? 0) + (item?.auraMoveSpeedMult ?? 0),
    auraLifesteal: (auraDef?.lifesteal ?? 0) + acc.auraLifestealAdd + (item?.auraLifesteal ?? 0),
    auraAoeRadiusMult: auraDef?.aoeRadiusMult ?? 0,
    auraHealPerSec:
      (baseAuraHealPerSec + acc.auraHealPerSecAdd) *
      (isMage ? syn.spellPowerMult : 1) *
      (syn.allHealMult + fbHealMult),
    auraEnemyBurnDps:
      ((auraDef?.enemyBurnDps ?? 0) + acc.auraEnemyBurnAdd) * (isMage ? syn.spellPowerMult : 1) +
      (item?.auraBurnDps ?? 0),
    auraEnemySlow: Math.min(0.6, (auraDef?.enemySlow ?? 0) + acc.auraEnemySlowAdd),
    auraEnemyAntiHeal: Math.max(auraDef?.enemyAntiHeal ?? 0, item?.auraAntiHeal ?? 0),
    auraHpMult: item?.auraHpMult ?? 0,
    auraFactionOnly: acc.auraFactionOnly ?? auraDef?.factionOnly,
    auraHeroesOnly: Boolean(acc.auraHeroesOnly || auraDef?.heroesOnly),
    auraNonStackingKey: acc.auraNonStackingKey ?? auraDef?.nonStackingKey,
    factionDamageAuraMinUnique: def.stats.factionDamageAuraMinUnique ?? 0,
    factionDamageAuraFaction: def.stats.factionDamageAuraFaction,
    factionDamageAuraMult: acc.factionDamageAuraMultSet ?? def.stats.factionDamageAuraMult ?? 0,
    skeletonSummonBonus: acc.skeletonSummonBonusSet ?? def.stats.skeletonSummonBonus ?? 0,
    skeletonStatHpMult: (def.stats.skeletonStatHpMult ?? 1) + acc.skeletonStatHpMultAdd,
    skeletonStatDmgMult: (def.stats.skeletonStatDmgMult ?? 1) + acc.skeletonStatDmgMultAdd,
    summonInterval:
      baseSummonInterval > 0
        ? Math.max(2.5, baseSummonInterval * acc.summonIntervalMult * (isMage ? 1 - syn.cooldownReduction : 1))
        : 0,
    summonTimer: baseSummonInterval > 0 ? baseSummonInterval * 0.55 : 0,
    summonCount: baseSummonCount,
    summonKindSpawn: acc.summonKind ?? def.stats.summonKind,
    summonHp: Math.round((acc.summonHp ?? def.stats.summonHp ?? 120) * acc.summonStatMult * starSummonMult),
    summonDamage: Math.round((acc.summonDamage ?? def.stats.summonDamage ?? 18) * acc.summonStatMult * starSummonMult),
    stunTimer: 0,
    poisonTimer: 0,
    poisonDotDps: 0,
    burnTimer: 0,
    burnDotDps: 0,
    armorDebuffTimer: 0,
    armorDebuffAmount: 0,
    slowTimer: 0,
    slowAmount: 0,
    antiHealTimer: 0,
    antiHealAmount: 0,
    armorBuffTimer: 0,
    armorBuffAmount: 0,
    alive: true,
    attackSeq: 0,
    orderBurstTimer: 0,
    armorPen: isMage ? syn.mageArmorPen : 0,
    targetId: null,
    frameArmorBonus: 0,
    frameDmgMult: 1,
    frameAtkSpeedMult: 1,
    frameMoveSpeedMult: 1,
    frameLifestealBonus: 0,
    frameAoeMult: 1,
    frameHpMultBonus: 0,
    frameAntiHeal: 0,
    frameSlow: 0,
    radius: h.star === 3 ? 1.05 : h.star === 2 ? 0.9 : 0.78,
    critChance: (isRanged ? syn.rangedCritChance : 0) + acc.critChanceAdd,
    critMult: Math.max(isRanged ? syn.rangedCritMult : 1.5, 1.5 + acc.critMultAdd),
  };
}

function buildInitialSquadOrder(
  wp: WaypointTarget,
  player: PlayerState,
  map: ArenaMap,
  mapObjects: MapObjectRuntimeState[],
  players: PlayerState[],
): SquadBattleOrder {
  const base = {
    issuedAtSec: 0,
    burstUntilSec: 0,
    disengageUntilSec: 0,
  };
  if (wp.kind === 'guard') {
    const own = map.corners[player.playerIndex];
    return {
      ...base,
      kind: 'retreat',
      x: own.castlePos.x * 0.72,
      z: own.castlePos.z * 0.72,
    };
  }
  if (wp.kind === 'map_object') {
    const obj = mapObjects.find((o) => o.id === wp.objectId);
    if (obj) {
      return {
        ...base,
        kind: 'map_object',
        x: obj.x,
        z: obj.z,
        objectId: obj.id,
      };
    }
  }
  if (wp.kind === 'castle') {
    const target = players.find((p) => p.playerIndex === wp.playerIndex && p.alive);
    const corner = map.corners[wp.playerIndex];
    if (target && corner) {
      return {
        ...base,
        kind: 'siege',
        x: corner.castlePos.x,
        z: corner.castlePos.z,
        targetPlayerId: target.id,
        targetPlayerIndex: target.playerIndex,
      };
    }
  }
  if (wp.kind === 'position') {
    const clamped = clampToArena(wp.x, wp.z, map.arenaRadius - 3);
    return {
      ...base,
      kind: 'patrol',
      x: clamped.x,
      z: clamped.z,
    };
  }
  return {
    ...base,
    kind: 'obelisk',
    x: map.obeliskPos.x,
    z: map.obeliskPos.z,
  };
}

function describeSquadOrder(
  order: SquadBattleOrder,
  mapObjects: MapObjectRuntimeState[],
  players: PlayerState[],
): string {
  switch (order.kind) {
    case 'obelisk':
      return 'Обелиск';
    case 'map_object': {
      const obj = order.objectId ? mapObjects.find((o) => o.id === order.objectId) : undefined;
      return obj ? (MAP_OBJECT_MAP[obj.kind]?.shortName ?? 'Объект') : 'Объект';
    }
    case 'patrol':
      return 'Патруль';
    case 'attack_unit':
      return 'Атака';
    case 'assist_squad':
      return order.targetSquadId ? `Помощь Отр. ${order.targetSquadId}` : 'Подкрепление';
    case 'siege': {
      const target = order.targetPlayerId ? players.find((p) => p.id === order.targetPlayerId) : undefined;
      return target ? `Штурм: ${target.name}` : 'Штурм';
    }
    case 'retreat':
      return 'Охрана базы';
  }
}

function getSquadState(
  battle: BattleState,
  playerId: string,
  squadId: SquadId | null,
): SquadBattleState | undefined {
  if (squadId === null) return undefined;
  return battle.squads.find((s) => s.playerId === playerId && s.squadId === squadId);
}

export function issueSquadOrder(
  battle: BattleState,
  playerId: string,
  squadId: SquadId,
  targetX: number,
  targetZ: number,
  hintTargetId?: string,
  hintTargetKind?: 'unit' | 'ally_squad' | 'tower' | 'castle' | 'map_object' | 'obelisk' | 'own_castle' | 'ground',
  hintTargetSquadId?: SquadId,
): CommandResult {
  const ctrl = battle.controls[playerId];
  if (!ctrl) return { ok: false, error: 'Игрок не участвует в бою.' };
  const sq = getSquadState(battle, playerId, squadId);
  if (!sq) return { ok: false, error: 'Отряд не найден.' };
  const squadUnits = battle.units.filter((u) => u.alive && u.playerId === playerId && u.squadId === squadId);
  if (squadUnits.length === 0) return { ok: false, error: 'В отряде нет живых юнитов.' };
  if (ctrl.commandCharges < 1) return { ok: false, error: 'Нет зарядов приказов.' };

  const clamped = clampToArena(targetX, targetZ, BALANCE.arenaRadius - 3);
  const ownCastle = battle.castles.find((c) => c.playerId === playerId);
  const guardPos: Vec2 = ownCastle
    ? { x: ownCastle.x * 0.72, z: ownCastle.z * 0.72 }
    : { x: 0, z: 0 };

  let kind: SquadOrderKind = 'patrol';
  let anchor: Vec2 = clamped;
  let objectId: string | undefined;
  let targetUnitId: string | undefined;
  let targetTowerId: string | undefined;
  let targetPlayerId: string | undefined;
  let targetPlayerIndex: number | undefined;
  let targetSquadId: SquadId | undefined;
  let vfxColor = '#38bdf8';
  let vfxRadius = BALANCE.commandOrders.patrolRadius;
  let vfxText = `📍 Отряд ${squadId}: Патруль`;
  let resolved = false;

  const setRetreat = () => {
    kind = 'retreat';
    anchor = guardPos;
    vfxColor = '#60a5fa';
    vfxRadius = 6.5;
    vfxText = `↩ Отряд ${squadId}: Отход домой`;
    resolved = true;
  };
  const setAssist = (allySqId: SquadId) => {
    const allySq = getSquadState(battle, playerId, allySqId);
    if (!allySq || allySqId === squadId || allySq.aliveUnitCount <= 0) return false;
    kind = 'assist_squad';
    targetSquadId = allySqId;
    anchor = { x: allySq.centroidX, z: allySq.centroidZ };
    vfxColor = '#34d399';
    vfxRadius = 4.5;
    vfxText = `🤝 Отряд ${squadId}: На помощь Отр. ${allySqId}`;
    resolved = true;
    return true;
  };
  const setAttackSquad = (e: UnitEntity) => {
    kind = 'attack_unit';
    targetPlayerId = e.playerId;
    targetSquadId = e.squadId ?? undefined;
    targetUnitId = e.squadId ? undefined : e.id;
    const enemySq = targetSquadId ? getSquadState(battle, e.playerId, targetSquadId) : undefined;
    anchor = enemySq ? { x: enemySq.centroidX, z: enemySq.centroidZ } : { x: e.x, z: e.z };
    vfxColor = '#ef4444';
    vfxRadius = 4.2;
    vfxText = targetSquadId ? `⚔ Отряд ${squadId}: Атака Отр. ${targetSquadId}` : `⚔ Отряд ${squadId}: Атака врага`;
    resolved = true;
  };
  const setSiegeTower = (t: TowerEntity) => {
    kind = 'siege';
    targetTowerId = t.id;
    targetPlayerId = t.playerId;
    targetPlayerIndex = t.playerIndex;
    anchor = { x: t.x, z: t.z };
    vfxColor = '#f97316';
    vfxRadius = 4.2;
    vfxText = `🏰 Отряд ${squadId}: Штурм башни`;
    resolved = true;
  };
  const setSiegeCastle = (c: CastleEntity) => {
    if (hasAliveTowerForPlayer(battle.towers, c.playerId)) {
      const nt = findNearestAliveTowerForPlayer(battle.towers, c.playerId, sq.centroidX, sq.centroidZ);
      if (nt) {
        setSiegeTower(nt);
        return;
      }
    }
    kind = 'siege';
    targetPlayerId = c.playerId;
    targetPlayerIndex = c.playerIndex;
    anchor = { x: c.x, z: c.z };
    vfxColor = '#f97316';
    vfxRadius = 6.5;
    vfxText = `🏰 Отряд ${squadId}: Штурм замка`;
    resolved = true;
  };
  const setMapObj = (mo: MapObjectRuntimeState) => {
    kind = 'map_object';
    objectId = mo.id;
    anchor = { x: mo.x, z: mo.z };
    vfxColor = '#fbbf24';
    vfxRadius = mo.captureRadius;
    vfxText = `🚩 Отряд ${squadId}: ${MAP_OBJECT_MAP[mo.kind]?.shortName ?? 'Объект'}`;
    resolved = true;
  };
  const setObelisk = () => {
    kind = 'obelisk';
    anchor = { x: battle.obelisk.x, z: battle.obelisk.z };
    vfxColor = '#38bdf8';
    vfxRadius = battle.obelisk.captureRadius;
    vfxText = `🔷 Отряд ${squadId}: Обелиск`;
    resolved = true;
  };

  // 1) Explicit target hint (authoritatively validated)
  if (hintTargetKind) {
    if (hintTargetKind === 'own_castle') {
      setRetreat();
    } else if (hintTargetKind === 'ally_squad' && hintTargetSquadId) {
      setAssist(hintTargetSquadId);
    } else if (hintTargetKind === 'unit' && hintTargetId) {
      const e = battle.units.find(
        (it) => it.alive && it.id === hintTargetId && it.playerId !== playerId && dist(it.x, it.z, clamped.x, clamped.z) <= 18,
      );
      if (e) setAttackSquad(e);
    } else if (hintTargetKind === 'tower' && hintTargetId) {
      const t = battle.towers.find(
        (it) => it.alive && it.id === hintTargetId && it.playerId !== playerId && dist(it.x, it.z, clamped.x, clamped.z) <= 18,
      );
      if (t) setSiegeTower(t);
    } else if (hintTargetKind === 'castle' && hintTargetId) {
      const c = battle.castles.find(
        (it) => it.alive && it.id === hintTargetId && it.playerId !== playerId && dist(it.x, it.z, clamped.x, clamped.z) <= 18,
      );
      if (c && (!c.shieldActive || hasAliveTowerForPlayer(battle.towers, c.playerId))) {
        setSiegeCastle(c);
      }
    } else if (hintTargetKind === 'map_object' && hintTargetId) {
      const mo = battle.mapObjects.find((o) => o.id === hintTargetId);
      if (mo) setMapObj(mo);
    } else if (hintTargetKind === 'obelisk') {
      setObelisk();
    } else if (hintTargetKind === 'ground') {
      resolved = true;
    }
  }

  // 2) Proximity auto-detection if no explicit hint matched
  if (!resolved) {
    if (ownCastle && ownCastle.alive && dist(ownCastle.x, ownCastle.z, clamped.x, clamped.z) <= 9.0) {
      setRetreat();
    } else {
      const nearAlly = battle.units
        .filter(
          (u) =>
            u.alive &&
            u.playerId === playerId &&
            u.squadId !== null &&
            u.squadId !== squadId &&
            dist(u.x, u.z, clamped.x, clamped.z) <= 3.2,
        )
        .sort((a, b) => dist(a.x, a.z, clamped.x, clamped.z) - dist(b.x, b.z, clamped.x, clamped.z))[0];
      if (nearAlly && nearAlly.squadId && setAssist(nearAlly.squadId)) {
        // resolved as assist
      } else {
        const nearEnemyHero = battle.units
          .filter((u) => u.alive && u.playerId !== playerId && u.role === 'hero' && dist(u.x, u.z, clamped.x, clamped.z) <= 3.2)
          .sort((a, b) => dist(a.x, a.z, clamped.x, clamped.z) - dist(b.x, b.z, clamped.x, clamped.z))[0];
        const nearEnemySummon = !nearEnemyHero
          ? battle.units
              .filter((u) => u.alive && u.playerId !== playerId && u.role === 'summon' && dist(u.x, u.z, clamped.x, clamped.z) <= 2.4)
              .sort((a, b) => dist(a.x, a.z, clamped.x, clamped.z) - dist(b.x, b.z, clamped.x, clamped.z))[0]
          : undefined;
        if (nearEnemyHero) {
          setAttackSquad(nearEnemyHero);
        } else if (nearEnemySummon) {
          setAttackSquad(nearEnemySummon);
        } else {
          const nearTower = battle.towers
            .filter((t) => t.alive && t.playerId !== playerId && dist(t.x, t.z, clamped.x, clamped.z) <= 4.8)
            .sort((a, b) => dist(a.x, a.z, clamped.x, clamped.z) - dist(b.x, b.z, clamped.x, clamped.z))[0];
          if (nearTower) {
            setSiegeTower(nearTower);
          } else {
            const nearCastle = battle.castles
              .filter(
                (c) =>
                  c.alive &&
                  c.playerId !== playerId &&
                  (!c.shieldActive || hasAliveTowerForPlayer(battle.towers, c.playerId)) &&
                  dist(c.x, c.z, clamped.x, clamped.z) <= 8.0,
              )
              .sort((a, b) => dist(a.x, a.z, clamped.x, clamped.z) - dist(b.x, b.z, clamped.x, clamped.z))[0];
            if (nearCastle) {
              setSiegeCastle(nearCastle);
            } else {
              const nearObj = battle.mapObjects
                .filter((o) => dist(o.x, o.z, clamped.x, clamped.z) <= o.captureRadius + 1.0)
                .sort((a, b) => dist(a.x, a.z, clamped.x, clamped.z) - dist(b.x, b.z, clamped.x, clamped.z))[0];
              if (nearObj) {
                setMapObj(nearObj);
              } else if (dist(battle.obelisk.x, battle.obelisk.z, clamped.x, clamped.z) <= battle.obelisk.captureRadius + 1.0) {
                setObelisk();
              }
            }
          }
        }
      }
    }
  }

  // Spend 1 shared command charge
  ctrl.commandCharges -= 1;
  if (ctrl.commandRechargeTimer <= 0) {
    ctrl.commandRechargeTimer = ctrl.commandRechargeDuration;
  }

  const resolvedKind = kind as SquadOrderKind;
  const noDisengageGrace = resolvedKind === 'attack_unit' || resolvedKind === 'siege';
  sq.order = {
    kind: resolvedKind,
    x: anchor.x,
    z: anchor.z,
    objectId,
    targetUnitId,
    targetTowerId,
    targetPlayerId,
    targetPlayerIndex,
    targetSquadId,
    issuedAtSec: battle.elapsedSec,
    burstUntilSec: battle.elapsedSec + BALANCE.commandOrders.marchBurstSec,
    disengageUntilSec: noDisengageGrace ? battle.elapsedSec : battle.elapsedSec + BALANCE.commandOrders.disengageGraceSec,
  };
  sq.objectiveCompleted = false;
  sq.holdAnchor = null;
  sq.holdRadius =
    resolvedKind === 'retreat'
      ? BALANCE.commandOrders.guardLeashRadius
      : BALANCE.commandOrders.patrolRadius;
  sq.leashRadius =
    resolvedKind === 'retreat'
      ? BALANCE.commandOrders.guardLeashRadius + 6
      : BALANCE.commandOrders.patrolLeashRadius;
  sq.status = resolvedKind === 'retreat' ? 'retreating' : resolvedKind === 'assist_squad' ? 'assisting' : 'marching';
  sq.label =
    resolvedKind === 'map_object' && objectId
      ? (MAP_OBJECT_MAP[battle.mapObjects.find((o) => o.id === objectId)?.kind ?? 'gold_mine']?.shortName ?? 'Объект')
      : resolvedKind === 'obelisk'
        ? 'Обелиск'
        : resolvedKind === 'patrol'
          ? 'Патруль'
          : resolvedKind === 'attack_unit'
            ? 'Атака'
            : resolvedKind === 'assist_squad'
              ? `Помощь Отр. ${targetSquadId}`
              : resolvedKind === 'siege'
                ? 'Штурм'
                : 'Охрана базы';

  // Immediately clear stale target & path on all living units of this squad so response feels instant!
  for (const u of squadUnits) {
    u.targetId = null;
    u.cachedPath = undefined;
    u.cachedPathGoalKey = undefined;
    u.orderBurstTimer = BALANCE.commandOrders.marchBurstSec;
    if (resolvedKind === 'obelisk') u.waypoints = [{ kind: 'obelisk' }];
    else if (resolvedKind === 'map_object' && objectId) u.waypoints = [{ kind: 'map_object', objectId }];
    else if (resolvedKind === 'retreat') u.waypoints = [{ kind: 'guard' }];
    else if (resolvedKind === 'patrol') u.waypoints = [{ kind: 'position', x: anchor.x, z: anchor.z }];
    else if (resolvedKind === 'siege' && targetPlayerIndex !== undefined) u.waypoints = [{ kind: 'castle', playerIndex: targetPlayerIndex }];
    u.waypointIndex = 0;
  }

  battle.vfxQueue.push({
    type: 'squad_order',
    playerId,
    playerIndex: sq.playerIndex,
    squadId,
    orderKind: resolvedKind,
    x: anchor.x,
    z: anchor.z,
    radius: vfxRadius,
    color: vfxColor,
    text: vfxText,
  });
  return { ok: true };
}

export function endBattleEarly(battle: BattleState, playerId: string): CommandResult {
  const aliveUnitPlayers = new Set<string>();
  for (const u of battle.units) {
    if (u.alive) aliveUnitPlayers.add(u.playerId);
  }
  if (aliveUnitPlayers.size !== 1 || !aliveUnitPlayers.has(playerId)) {
    return { ok: false, error: 'Нельзя завершить раунд, пока живы вражеские отряды.' };
  }
  battle.finished = true;
  battle.winnerSurvivorId = playerId;
  return { ok: true };
}

export function castGuildSpell(
  battle: BattleState,
  player: PlayerState,
  targetX: number,
  targetZ: number,
): CommandResult {
  const ctrl = battle.controls[player.id];
  if (!ctrl) return { ok: false, error: 'Игрок не участвует в бою.' };
  if (ctrl.spellChargesLeft <= 0) return { ok: false, error: 'Нет зарядов Глобальной магии.' };

  const spell = SPELL_BY_FACTION[ctrl.spellFaction];
  if (!spell) return { ok: false, error: 'Заклинание не найдено.' };

  const syn = computePlayerSynergies(player);
  const ownsMageTower = battle.mapObjects.some((o) => o.kind === 'mage_tower' && o.ownerPlayerId === player.id);
  const citadelSpellMult = 1 + (CITADEL_MAP[ctrl.spellFaction]?.globalSpellPowerBonus ?? 0);
  const power =
    (BALANCE.guild.spellPowerMult[player.guildLevel] ?? 1) *
    syn.spellPowerMult *
    citadelSpellMult *
    (ownsMageTower ? 1 + BALANCE.mageTowerGlobalSpellMult : 1);
  const clamped = clampToArena(targetX, targetZ, BALANCE.arenaRadius - 2);

  ctrl.spellChargesLeft -= 1;
  ctrl.spellReady = ctrl.spellChargesLeft > 0;
  if (ctrl.spellCooldownRemaining <= 0) {
    ctrl.spellCooldownRemaining = ctrl.spellCooldownTotal;
  }

  battle.vfxQueue.push({
    type: 'spell_cast',
    playerId: player.id,
    playerIndex: player.playerIndex,
    spellId: spell.id,
    x: clamped.x,
    z: clamped.z,
    radius: spell.radius,
    color: spell.color,
    text: `✨ ${player.name}: ${spell.name}`,
  });

  for (const u of battle.units) {
    if (!u.alive) continue;
    if (dist(u.x, u.z, clamped.x, clamped.z) > spell.radius) continue;

    if (u.playerId === player.id) {
      if (spell.healBase > 0) healUnit(u, spell.healBase * power * syn.allHealMult);
      if (spell.armorBuff > 0) {
        u.armorBuffAmount = Math.max(u.armorBuffAmount, spell.armorBuff * power);
        u.armorBuffTimer = Math.max(u.armorBuffTimer, spell.buffDuration);
      }
    } else {
      if (spell.damageBase > 0) {
        applyDamageToUnit(battle, u, spell.damageBase * power, null, false, false, [], new Map(), null, false, 0);
      }
      if (spell.stunDuration > 0) u.stunTimer = Math.max(u.stunTimer, spell.stunDuration);
      if (spell.slowFactor > 0) {
        u.slowAmount = u.slowTimer > 0 ? Math.max(u.slowAmount, spell.slowFactor) : spell.slowFactor;
        u.slowTimer = Math.max(u.slowTimer, spell.dotDuration);
      }
      if (spell.antiHeal > 0) {
        u.antiHealAmount = Math.max(u.antiHealAmount, spell.antiHeal);
        u.antiHealTimer = Math.max(u.antiHealTimer, spell.dotDuration);
      }
      if (spell.armorDebuff && spell.armorDebuff > 0) {
        const shred = spell.armorDebuff * power;
        u.armorDebuffAmount = u.armorDebuffTimer > 0 ? Math.max(u.armorDebuffAmount, shred) : shred;
        u.armorDebuffTimer = Math.max(u.armorDebuffTimer, spell.buffDuration || spell.dotDuration || 4.5);
      }
    }
  }

  if (spell.dotDuration > 0 && (spell.dotDps > 0 || spell.slowFactor > 0 || (spell.armorDebuff ?? 0) > 0)) {
    battle.zones.push({
      id: `zone_${battle.zones.length}_${Math.round(battle.elapsedSec * 20)}`,
      playerId: player.id,
      playerIndex: player.playerIndex,
      kind: spell.faction === 'dark' ? 'meteor_burn' : spell.faction === 'arcane' ? 'frost' : 'plague',
      x: clamped.x,
      z: clamped.z,
      radius: spell.radius,
      remainingSec: spell.dotDuration,
      durationSec: spell.dotDuration,
      dps: spell.dotDps * power,
      slowFactor: spell.slowFactor,
      antiHeal: spell.antiHeal,
      armorDebuff: (spell.armorDebuff ?? 0) * power,
      color: spell.color,
      tickTimer: 0.4,
    });
  }

  return { ok: true };
}

export function stepBattle(
  battle: BattleState,
  players: PlayerState[],
  map: ArenaMap,
  rng: SeededRng,
  dt: number = BATTLE_DT,
): void {
  if (battle.finished) return;
  battle.elapsedSec += dt;

  const playerMap = new Map(players.map((p) => [p.id, p]));
  const synMap = new Map(players.map((p) => [p.id, computePlayerSynergies(p)]));
  const navGrid = getNavGrid(map);

  // Active neutral object bonuses per owner
  const barracksOwners = new Set<string>();
  const stablesOwners = new Set<string>();
  const mageTowerOwners = new Set<string>();
  const magicCarpetOwners = new Set<string>();
  for (const mo of battle.mapObjects) {
    if (!mo.ownerPlayerId) continue;
    if (mo.kind === 'barracks') barracksOwners.add(mo.ownerPlayerId);
    else if (mo.kind === 'stables') stablesOwners.add(mo.ownerPlayerId);
    else if (mo.kind === 'mage_tower') mageTowerOwners.add(mo.ownerPlayerId);
    else if (mo.kind === 'magic_carpet') magicCarpetOwners.add(mo.ownerPlayerId);
  }

  const unitById = new Map<string, UnitEntity>();
  const livingUnits: UnitEntity[] = [];
  const livingAuras: UnitEntity[] = [];
  const alivePlayerSet = new Set<string>();
  const initialUnitCount = battle.units.length;

  for (const u of battle.units) {
    if (!u.alive) continue;
    unitById.set(u.id, u);
    livingUnits.push(u);
    alivePlayerSet.add(u.playerId);
    if (u.role === 'hero' && (u.auraRadius > 0 || u.summonInterval > 0 || u.reviveAllyOnce || u.factionDamageAuraMult > 0)) {
      livingAuras.push(u);
    }
  }

  const soleSurvivorId = alivePlayerSet.size === 1 ? [...alivePlayerSet][0] : null;
  if (alivePlayerSet.size >= 2) {
    battle.soleSurvivorRefilledPlayerId = null;
    battle.soleSurvivorDeadlineSec = null;
  } else if (soleSurvivorId !== null && battle.soleSurvivorRefilledPlayerId !== soleSurvivorId) {
    const survivorCtrl = battle.controls[soleSurvivorId];
    if (survivorCtrl) {
      survivorCtrl.commandCharges = survivorCtrl.maxCommandCharges;
      survivorCtrl.commandRechargeTimer = 0;
    }
    battle.soleSurvivorRefilledPlayerId = soleSurvivorId;
  }

  // Recharge shared command charges & cooldown-based Citadel Magic for all participating players
  for (const [pid, ctrl] of Object.entries(battle.controls)) {
    const isSole = pid === soleSurvivorId;
    ctrl.canEndRoundEarly = isSole;
    ctrl.commandRechargeDuration = isSole
      ? BALANCE.commandOrders.soleSurvivorRechargeSec
      : BALANCE.commandOrders.rechargeSec;

    if (ctrl.commandCharges < ctrl.maxCommandCharges) {
      if (ctrl.commandRechargeTimer <= 0) {
        ctrl.commandRechargeTimer = ctrl.commandRechargeDuration;
      } else {
        ctrl.commandRechargeTimer = Math.min(ctrl.commandRechargeTimer, ctrl.commandRechargeDuration) - dt;
        if (ctrl.commandRechargeTimer <= 0) {
          ctrl.commandCharges += 1;
          ctrl.commandRechargeTimer =
            ctrl.commandCharges < ctrl.maxCommandCharges ? ctrl.commandRechargeDuration : 0;
        }
      }
    } else {
      ctrl.commandRechargeTimer = 0;
    }

    if (ctrl.spellChargesLeft < ctrl.spellMaxCharges) {
      if (ctrl.spellCooldownRemaining <= 0) {
        ctrl.spellCooldownRemaining = ctrl.spellCooldownTotal;
      } else {
        ctrl.spellCooldownRemaining = Math.max(0, ctrl.spellCooldownRemaining - dt);
        if (ctrl.spellCooldownRemaining <= 0) {
          ctrl.spellChargesLeft += 1;
          ctrl.spellCooldownRemaining =
            ctrl.spellChargesLeft < ctrl.spellMaxCharges ? ctrl.spellCooldownTotal : 0;
        }
      }
    } else {
      ctrl.spellCooldownRemaining = 0;
    }
    ctrl.spellReady = ctrl.spellChargesLeft > 0;
  }

  // Update live squad states (centroids, completion transitions, hold anchors, statuses)
  updateSquadStates(battle, livingUnits, map, navGrid, players);

  const needsObjectiveCapture =
    soleSurvivorId !== null &&
    battle.squads.some((sq) => {
      if (sq.playerId !== soleSurvivorId || sq.aliveUnitCount <= 0) return false;
      if (sq.order.kind === 'obelisk' && battle.obelisk.ownerPlayerId !== soleSurvivorId) return true;
      if (sq.order.kind === 'map_object' && sq.order.objectId) {
        const obj = battle.mapObjects.find((o) => o.id === sq.order.objectId);
        if (obj && obj.ownerPlayerId !== soleSurvivorId) return true;
      }
      return false;
    });
  const isSiegeRush = soleSurvivorId !== null && !needsObjectiveCapture;
  battle.obeliskFinishingCapture = needsObjectiveCapture;

  const squadByKey = new Map<string, SquadBattleState>();
  for (const sq of battle.squads) squadByKey.set(`${sq.playerId}:${sq.squadId}`, sq);

  // Sudden Death zone disabled — battles resolve via Obelisk pressure, live orders & battleDurationSec
  const sdActive = false;

  // Reset per-frame aura bonuses & tick status timers
  for (const u of livingUnits) {
    if (u.lifespanTimer !== undefined) {
      u.lifespanTimer -= dt;
      if (u.lifespanTimer <= 0) {
        handleUnitDeath(battle, u, players, playerMap, rng);
        continue;
      }
    }

    u.frameArmorBonus = u.armorBuffTimer > 0 ? u.armorBuffAmount : 0;
    u.frameDmgMult = 1;
    u.frameAtkSpeedMult = 1;
    u.frameMoveSpeedMult = 1;
    u.frameLifestealBonus = 0;
    u.frameAoeMult = 1;
    u.frameHpMultBonus = 0;
    u.frameAntiHeal = u.antiHealTimer > 0 ? u.antiHealAmount : 0;
    u.frameSlow = u.slowTimer > 0 ? u.slowAmount : 0;

    void sdActive;

    // Order burst speed boost (short sprint after issuing an order)
    if (u.orderBurstTimer > 0) u.orderBurstTimer = Math.max(0, u.orderBurstTimer - dt);
    const uSq = u.squadId !== null ? squadByKey.get(`${u.playerId}:${u.squadId}`) : undefined;
    if (uSq && battle.elapsedSec < uSq.order.burstUntilSec) {
      u.frameMoveSpeedMult +=
        uSq.order.kind === 'retreat'
          ? BALANCE.commandOrders.retreatSpeedBonus
          : BALANCE.commandOrders.marchSpeedBonus;
    }

    // Dynamic flying state from Magic Carpet neutral object (takes effect immediately mid-battle!)
    const shouldFly = u.baseMovementType === 'flying' || magicCarpetOwners.has(u.playerId);
    if (shouldFly !== u.isFlying) {
      u.isFlying = shouldFly;
      u.cachedPath = undefined;
      u.cachedPathGoalKey = undefined;
      if (!u.isFlying) {
        // Safely land on nearest passable ground hex if Carpet ownership was just lost over water/rock
        resolveObstaclesAndBounds(u, map, battle.towers, battle.castles, navGrid);
      }
    }

    // Barracks: +10 armor & +12% damage to all army units
    if (barracksOwners.has(u.playerId)) {
      u.frameArmorBonus += BALANCE.barracksArmorBonus;
      u.frameDmgMult += BALANCE.barracksDmgMult;
    }
    // Stables: +25% move speed to base-ground units (even if boosted by Magic Carpet!)
    if (stablesOwners.has(u.playerId) && u.baseMovementType === 'ground') {
      u.frameMoveSpeedMult += BALANCE.stablesGroundSpeedMult;
    }

    // Dark Citadel passive ("Натиск Хаоса"): opening move speed, attack speed & armor rush
    const ownerCitadel = CITADEL_MAP[battle.controls[u.playerId]?.spellFaction ?? 'light'];
    if (ownerCitadel && ownerCitadel.openingRushSec > 0 && battle.elapsedSec <= ownerCitadel.openingRushSec) {
      u.frameMoveSpeedMult += ownerCitadel.openingRushMoveSpeedMult;
      u.frameAtkSpeedMult += ownerCitadel.openingRushAtkSpeedMult;
      u.frameArmorBonus += ownerCitadel.openingRushArmorBonus;
      const rushTick = Math.round(battle.elapsedSec / BATTLE_DT);
      if (u.role === 'hero' && rushTick > 0 && rushTick % 40 === 0) {
        battle.vfxQueue.push({
          type: 'summon',
          playerId: u.playerId,
          playerIndex: u.playerIndex,
          x: u.x,
          z: u.z,
          radius: 1.9,
          color: '#ef5350',
        });
      }
    }

    // Obelisk Army Blessing (rebalanced: +15% dmg, +15% move speed; +20% siege dmg on tower/castle hits)
    if (battle.obelisk.ownerPlayerId === u.playerId) {
      u.frameDmgMult += BALANCE.obeliskDmgBonus;
      u.frameMoveSpeedMult += BALANCE.obeliskSpeedBonus;
    }
    // Siege Rush speed boost once sole survivor finishes capturing objectives
    if (isSiegeRush && u.playerId === soleSurvivorId) {
      u.frameMoveSpeedMult += 0.35;
    }

    if (u.stunTimer > 0) u.stunTimer = Math.max(0, u.stunTimer - dt);
    if (u.slowTimer > 0) {
      u.slowTimer = Math.max(0, u.slowTimer - dt);
      if (u.slowTimer === 0) u.slowAmount = 0;
    }
    if (u.antiHealTimer > 0) u.antiHealTimer = Math.max(0, u.antiHealTimer - dt);
    if (u.armorBuffTimer > 0) u.armorBuffTimer = Math.max(0, u.armorBuffTimer - dt);

    const syn = synMap.get(u.playerId);
    if (syn) {
      let regenPct = syn.allRegenPct;
      for (const f of u.effectiveFactions) regenPct += syn.factionBonuses[f].regenPct;
      if (regenPct > 0) healUnit(u, u.maxHp * regenPct * dt);
    }

    if (u.poisonTimer > 0) {
      u.poisonTimer = Math.max(0, u.poisonTimer - dt);
      applyDamageToUnit(battle, u, u.poisonDotDps * dt, null, true, false, players, playerMap, rng);
    }
    if (u.burnTimer > 0) {
      u.burnTimer = Math.max(0, u.burnTimer - dt);
      if (u.burnDotDps > 0) {
        applyDamageToUnit(battle, u, u.burnDotDps * dt, null, true, false, players, playerMap, rng);
      }
      if (u.burnTimer === 0) u.burnDotDps = 0;
    }
    if (u.armorDebuffTimer > 0) {
      u.armorDebuffTimer = Math.max(0, u.armorDebuffTimer - dt);
      if (u.armorDebuffTimer === 0) u.armorDebuffAmount = 0;
    }

    const p = playerMap.get(u.playerId);
    if (p?.doctrines.includes('obelisk_seal')) {
      if (dist(u.x, u.z, map.obeliskPos.x, map.obeliskPos.z) <= map.obeliskCaptureRadius + 2) {
        u.frameDmgMult += 0.25;
        u.frameArmorBonus += 20;
      }
    }
  }

  // Conditional faction damage passives (e.g. Dark Devil "Проклятие Падших" — non-stacking max per player/faction)
  const factionDmgAuraByPlayer = new Map<string, Partial<Record<FactionId, number>>>();
  for (const src of livingAuras) {
    if (!src.alive || src.factionDamageAuraMult <= 0 || !src.factionDamageAuraFaction) continue;
    const syn = synMap.get(src.playerId);
    const uniqueCount = syn?.factionCounts[src.factionDamageAuraFaction] ?? 0;
    if (uniqueCount < src.factionDamageAuraMinUnique) continue;
    let perFaction = factionDmgAuraByPlayer.get(src.playerId);
    if (!perFaction) {
      perFaction = {};
      factionDmgAuraByPlayer.set(src.playerId, perFaction);
    }
    const prev = perFaction[src.factionDamageAuraFaction] ?? 0;
    if (src.factionDamageAuraMult > prev) {
      perFaction[src.factionDamageAuraFaction] = src.factionDamageAuraMult;
    }
  }
  if (factionDmgAuraByPlayer.size > 0) {
    for (const u of livingUnits) {
      if (!u.alive || u.role !== 'hero') continue;
      const perFaction = factionDmgAuraByPlayer.get(u.playerId);
      if (!perFaction) continue;
      for (const f of u.effectiveFactions) {
        const bonus = perFaction[f];
        if (bonus && bonus > 0) u.frameDmgMult += bonus;
      }
    }
  }

  // Track non-stacking auras per target unit + key (take strongest instance only)
  const nonStackingAuras = new Map<string, Map<string, { armor: number; healPerSec: number }>>();

  // Active Hero Auras, Summons & Archangel Revive
  for (const src of livingAuras) {
    if (!src.alive) continue;
    if (src.auraRadius > 0) {
      const r2 = src.auraRadius * src.auraRadius;
      for (const u of livingUnits) {
        if (!u.alive) continue;
        const dx = u.x - src.x;
        const dz = u.z - src.z;
        if (dx * dx + dz * dz > r2) continue;

        if (u.playerId === src.playerId) {
          if (src.auraHeroesOnly && u.role !== 'hero') continue;
          if (src.auraFactionOnly && !u.effectiveFactions.includes(src.auraFactionOnly)) continue;
          if (src.auraNonStackingKey) {
            let perKey = nonStackingAuras.get(u.id);
            if (!perKey) {
              perKey = new Map();
              nonStackingAuras.set(u.id, perKey);
            }
            const cur = perKey.get(src.auraNonStackingKey);
            if (cur) {
              cur.armor = Math.max(cur.armor, src.auraArmor);
              cur.healPerSec = Math.max(cur.healPerSec, src.auraHealPerSec);
            } else {
              perKey.set(src.auraNonStackingKey, { armor: src.auraArmor, healPerSec: src.auraHealPerSec });
            }
          } else {
            u.frameArmorBonus += src.auraArmor;
            if (src.auraHealPerSec > 0) {
              const mageHealMult =
                src.classes.includes('mage') && mageTowerOwners.has(src.playerId)
                  ? 1 + BALANCE.mageTowerMageHealMult
                  : 1;
              healUnit(u, src.auraHealPerSec * mageHealMult * dt);
            }
          }
          u.frameDmgMult += src.auraDamageMult;
          u.frameAtkSpeedMult += src.auraAtkSpeedMult;
          u.frameMoveSpeedMult += src.auraMoveSpeedMult;
          u.frameLifestealBonus += src.auraLifesteal;
          u.frameAoeMult += src.auraAoeRadiusMult;
          u.frameHpMultBonus += src.auraHpMult;
        } else {
          if (src.auraEnemyBurnDps > 0) {
            applyDamageToUnit(battle, u, src.auraEnemyBurnDps * dt, src, true, false, players, playerMap, rng);
          }
          if (src.auraEnemySlow > 0) u.frameSlow = Math.max(u.frameSlow, src.auraEnemySlow);
          if (src.auraEnemyAntiHeal > 0) u.frameAntiHeal = Math.max(u.frameAntiHeal, src.auraEnemyAntiHeal);
        }
      }
    }

    // Periodic summon
    if (src.summonInterval > 0 && src.summonCount > 0 && src.summonKindSpawn) {
      src.summonTimer -= dt;
      if (src.summonTimer <= 0) {
        src.summonTimer = src.summonInterval;
        const p = playerMap.get(src.playerId);
        const syn = synMap.get(src.playerId);
        const hasStone = p?.doctrines.includes('summoning_stone') ?? false;
        const hpMult = (hasStone ? 1.55 : 1) * (syn?.summonerHpMult ?? 1);
        const dmgMult = (hasStone ? 1.45 : 1) * (syn?.summonerDmgMult ?? 1);
        const isSkel = src.summonKindSpawn === 'skeleton';
        const wb = isSkel ? getWraithSkeletonBonus(battle, src.playerId) : null;
        const sHp = Math.round(src.summonHp * hpMult * (wb ? wb.hpMult : 1));
        const sDmg = Math.round(src.summonDamage * dmgMult * (wb ? wb.dmgMult : 1));
        const totalSummons = src.summonCount + (wb ? wb.extraCount : 0);
        for (let i = 0; i < totalSummons; i++) {
          spawnSummon(battle, src, src.summonKindSpawn, sHp, sDmg, rng, map);
        }
        battle.vfxQueue.push({
          type: 'summon',
          playerId: src.playerId,
          playerIndex: src.playerIndex,
          x: src.x,
          z: src.z,
          radius: 2.2,
          color: src.summonKindSpawn === 'imp' ? '#ff7043' : '#80cbc4',
        });
      }
    }

    // Archangel once-per-battle ally resurrection!
    if (src.reviveAllyOnce && !src.revivedUsed) {
      const deadAlly = battle.units.find(
        (u) => !u.alive && u.role === 'hero' && u.playerId === src.playerId && u.id !== src.id,
      );
      if (deadAlly) {
        src.revivedUsed = true;
        deadAlly.alive = true;
        deadAlly.hp = Math.round(deadAlly.maxHp * 0.65);
        deadAlly.stunTimer = 0;
        battle.vfxQueue.push({
          type: 'revive',
          playerId: src.playerId,
          playerIndex: src.playerIndex,
          x: deadAlly.x,
          z: deadAlly.z,
          radius: 3.2,
          color: '#fde047',
          text: 'ВОСКРЕШЁН!',
        });
      }
    }
  }

  // Apply strongest instance of each non-stacking aura
  for (const [unitId, perKey] of nonStackingAuras.entries()) {
    const u = unitById.get(unitId);
    if (!u || !u.alive) continue;
    for (const val of perKey.values()) {
      if (val.armor > 0) u.frameArmorBonus += val.armor;
      if (val.healPerSec > 0) healUnit(u, val.healPerSec * dt);
    }
  }

  // Reflect Banner of Fortitude HP aura
  for (const u of livingUnits) {
    if (!u.alive) continue;
    const targetMax = Math.round(u.baseMaxHp * (1 + u.frameHpMultBonus));
    if (targetMax !== u.maxHp) {
      const ratio = u.maxHp > 0 ? u.hp / u.maxHp : 1;
      u.maxHp = targetMax;
      u.hp = Math.min(u.maxHp, Math.max(1, Math.round(u.maxHp * ratio)));
    }
  }

  // Sudden Death shrinking ring disabled
  battle.suddenDeathActive = false;
  battle.suddenDeathRadius = 999;

  // Persistent zones
  for (let i = battle.zones.length - 1; i >= 0; i--) {
    const z = battle.zones[i];
    z.remainingSec -= dt;
    z.tickTimer -= dt;
    if (z.tickTimer <= 0) {
      z.tickTimer = 0.5;
      for (const u of livingUnits) {
        if (!u.alive || u.playerId === z.playerId) continue;
        if (dist(u.x, u.z, z.x, z.z) <= z.radius) {
          if (z.dps > 0) {
            applyDamageToUnit(battle, u, z.dps * 0.5, null, true, false, players, playerMap, rng);
          }
          if (z.slowFactor > 0) {
            u.slowAmount = u.slowTimer > 0 ? Math.max(u.slowAmount, z.slowFactor) : z.slowFactor;
            u.slowTimer = Math.max(u.slowTimer, 0.8);
          }
          if (z.antiHeal > 0) {
            u.antiHealAmount = Math.max(u.antiHealAmount, z.antiHeal);
            u.antiHealTimer = Math.max(u.antiHealTimer, 0.8);
          }
          if (z.armorDebuff && z.armorDebuff > 0) {
            u.armorDebuffAmount = u.armorDebuffTimer > 0 ? Math.max(u.armorDebuffAmount, z.armorDebuff) : z.armorDebuff;
            u.armorDebuffTimer = Math.max(u.armorDebuffTimer, 0.8);
          }
        }
      }
    }
    if (z.remainingSec <= 0) battle.zones.splice(i, 1);
  }

  // Unit AI, movement, heals & attacks
  for (const u of livingUnits) {
    if (!u.alive || u.stunTimer > 0) continue;

    if (u.healAmount > 0) {
      u.healTimer -= dt;
      if (u.healTimer <= 0) {
        const ally = findLowestHpAlly(livingUnits, u, u.healRadius);
        if (ally && ally.hp < ally.maxHp * 0.94) {
          u.healTimer = u.healCooldown;
          const healAmt =
            u.healAmount *
            (u.classes.includes('mage') && mageTowerOwners.has(u.playerId)
              ? 1 + BALANCE.mageTowerMageHealMult
              : 1);
          healUnit(ally, healAmt);
          const ds = battle.damageByHero[u.heroUid];
          if (ds) ds.healing += Math.round(healAmt);
          battle.vfxQueue.push({
            type: 'heal_pulse',
            playerId: u.playerId,
            x: ally.x,
            z: ally.z,
            radius: 1.6,
            amount: Math.round(healAmt),
            color: '#4ade80',
          });
        } else {
          u.healTimer = 0.4;
        }
      }
    }

    const effSpeed = u.speed * u.frameMoveSpeedMult * (1 - Math.min(0.6, u.frameSlow));
    u.atkTimer = Math.max(0, u.atkTimer - dt * u.frameAtkSpeedMult);

    const ownSq = u.squadId !== null ? squadByKey.get(`${u.playerId}:${u.squadId}`) : undefined;
    const effGoal = ownSq
      ? resolveEffectiveSquadGoal(ownSq, battle, map, players, livingUnits)
      : {
          kind: 'obelisk' as SquadOrderKind,
          x: map.obeliskPos.x,
          z: map.obeliskPos.z,
          isHolding: false,
          holdAnchor: null as Vec2 | null,
          holdRadius: BALANCE.commandOrders.patrolRadius,
          leashRadius: BALANCE.commandOrders.patrolLeashRadius,
          disengageActive: false,
          targetPlayerId: undefined as string | undefined,
          targetPlayerIndex: undefined as number | undefined,
          targetTowerId: undefined as string | undefined,
          targetUnitId: undefined as string | undefined,
          targetSquadId: undefined as SquadId | undefined,
          objectId: undefined as string | undefined,
        };

    const unitSiegeRush = isSiegeRush && u.playerId === soleSurvivorId;
    const target = selectSquadUnitTarget(
      u,
      ownSq,
      effGoal,
      livingUnits,
      unitById,
      battle.towers,
      battle.castles,
      battle.mapObjects,
      map,
      navGrid,
    );
    let desiredX = 0;
    let desiredZ = 0;
    let shouldMove = true;
    let isAttacking = false;
    const activeTarget: SelectedTarget | null = target;

    if (activeTarget) {
      u.targetId = activeTarget.id;
      if (dist(u.x, u.z, activeTarget.x, activeTarget.z) <= u.range + activeTarget.extraRadius) {
        shouldMove = false;
        isAttacking = true;
        u.facing = Math.atan2(activeTarget.x - u.x, activeTarget.z - u.z);
      } else {
        desiredX = activeTarget.x;
        desiredZ = activeTarget.z;
      }
    } else {
      u.targetId = null;
      const combatMate =
        !effGoal.disengageActive && effGoal.kind !== 'retreat'
          ? findCombatSquadHeroMate(u, livingUnits)
          : null;
      if (combatMate && (!effGoal.holdAnchor || dist(combatMate.x, combatMate.z, effGoal.holdAnchor.x, effGoal.holdAnchor.z) <= effGoal.leashRadius)) {
        if (dist(u.x, u.z, combatMate.x, combatMate.z) > 3.2) {
          desiredX = combatMate.x;
          desiredZ = combatMate.z;
        } else {
          shouldMove = false;
        }
      } else if (effGoal.kind === 'obelisk' && dist(u.x, u.z, map.obeliskPos.x, map.obeliskPos.z) <= map.obeliskCaptureRadius - 0.6) {
        shouldMove = false;
      } else if (effGoal.kind === 'map_object' && effGoal.objectId) {
        const obj = battle.mapObjects.find((o) => o.id === effGoal.objectId);
        if (obj && dist(u.x, u.z, obj.x, obj.z) <= obj.captureRadius - 0.7) {
          shouldMove = false;
        } else if (obj) {
          desiredX = obj.x;
          desiredZ = obj.z;
        } else {
          shouldMove = false;
        }
      } else if (effGoal.isHolding) {
        const anchor = effGoal.holdAnchor ?? { x: effGoal.x, z: effGoal.z };
        const standDist = effGoal.kind === 'retreat' ? 3.2 : 2.6;
        if (dist(u.x, u.z, anchor.x, anchor.z) > standDist) {
          desiredX = anchor.x;
          desiredZ = anchor.z;
        } else {
          shouldMove = false;
        }
      } else {
        const stopDist = effGoal.kind === 'patrol' ? 2.4 : 2.2;
        if (dist(u.x, u.z, effGoal.x, effGoal.z) > stopDist) {
          desiredX = effGoal.x;
          desiredZ = effGoal.z;
        } else {
          shouldMove = false;
        }
      }
    }

    let stepSpeed = effSpeed;
    if (shouldMove) {
      const isSiegeMove = effGoal.kind === 'siege' || unitSiegeRush;
      const escort = isSquishyRanged(u) && isSiegeMove ? findFlankMeleeEscort(u, livingUnits, false) : null;

      // Escort formation throttling: ranged units stay behind a MOVING tank so the tank takes tower fire first!
      if (escort && Math.hypot(escort.vx, escort.vz) > 0.5) {
        const uToGoal = dist(u.x, u.z, desiredX, desiredZ);
        const eToGoal = dist(escort.x, escort.z, desiredX, desiredZ);
        if (uToGoal < eToGoal + 2.8) {
          const gdx = desiredX - escort.x;
          const gdz = desiredZ - escort.z;
          const gd = Math.hypot(gdx, gdz) || 1;
          desiredX = escort.x - (gdx / gd) * 3.2;
          desiredZ = escort.z - (gdz / gd) * 3.2;
          stepSpeed = Math.min(effSpeed, escort.speed * escort.frameMoveSpeedMult * 0.95);
          if (dist(u.x, u.z, desiredX, desiredZ) < 1.2) {
            shouldMove = false;
          }
        }
      }

      // Squad march cohesion: fast/flying heroes throttle so they stay grouped with slower squadmates
      if (
        shouldMove &&
        u.role === 'hero' &&
        u.squadId !== null &&
        !activeTarget &&
        effGoal.kind !== 'retreat' &&
        !effGoal.isHolding
      ) {
        const uToGoal = dist(u.x, u.z, desiredX, desiredZ);
        let laggard: UnitEntity | null = null;
        let laggardToGoal = uToGoal;
        for (const m of livingUnits) {
          if (
            !m.alive ||
            m.role !== 'hero' ||
            m.playerId !== u.playerId ||
            m.squadId !== u.squadId ||
            m.id === u.id ||
            m.targetId !== null
          ) {
            continue;
          }
          if (dist(u.x, u.z, m.x, m.z) > 34.0) continue;
          const mToGoal = dist(m.x, m.z, desiredX, desiredZ);
          if (mToGoal > laggardToGoal) {
            laggardToGoal = mToGoal;
            laggard = m;
          }
        }
        if (laggard) {
          const leadGap = laggardToGoal - uToGoal;
          const spread = dist(u.x, u.z, laggard.x, laggard.z);
          if (leadGap > 4.5 && spread > 5.5) {
            if (leadGap > 9.5) {
              stepSpeed = Math.min(stepSpeed, effSpeed * 0.2);
            } else {
              const laggardSpeed =
                laggard.speed * laggard.frameMoveSpeedMult * (1 - Math.min(0.6, laggard.frameSlow));
              stepSpeed = Math.min(stepSpeed, Math.max(1.2, laggardSpeed * 0.75));
            }
          }
        }
      }
    }

    if (shouldMove) {
      // Ground units use Hex A* across bridges & around rocks/trees (and Obelisk island when targeting non-Obelisk goals).
      // Flying units curve cleanly around the Obelisk ring when ordered elsewhere so they don't fly into the center brawl.
      const avoidObelisk =
        effGoal.kind !== 'obelisk' &&
        !activeTarget &&
        dist(u.x, u.z, map.obeliskPos.x, map.obeliskPos.z) > map.obeliskCaptureRadius + 4.0 &&
        dist(desiredX, desiredZ, map.obeliskPos.x, map.obeliskPos.z) > map.obeliskCaptureRadius + 4.0;
      let steerX = desiredX;
      let steerZ = desiredZ;
      if (!u.isFlying) {
        const goalDist = dist(u.x, u.z, desiredX, desiredZ);
        const needsPath =
          goalDist > 1.6 &&
          (navGrid.doesSegmentCrossRiver(u.x, u.z, desiredX, desiredZ) ||
            !navGrid.isSegmentClearForGround(u.x, u.z, desiredX, desiredZ, 0.65, avoidObelisk));
        if (needsPath) {
          const goalTile = navGrid.findNearestPassableHex(desiredX, desiredZ);
          const goalKey = `${goalTile ? `${goalTile.q},${goalTile.r}` : `${Math.round(desiredX)},${Math.round(desiredZ)}`}|${avoidObelisk ? 1 : 0}`;
          u.cachedPathRepathTimer = (u.cachedPathRepathTimer ?? 0) - dt;
          if (!u.cachedPath || u.cachedPath.length === 0 || u.cachedPathGoalKey !== goalKey || u.cachedPathRepathTimer <= 0) {
            u.cachedPath = navGrid.findGroundPath(u.x, u.z, desiredX, desiredZ, avoidObelisk);
            u.cachedPathGoalKey = goalKey;
            u.cachedPathRepathTimer = 0.35;
          }
          while (u.cachedPath.length > 1 && dist(u.x, u.z, u.cachedPath[0].x, u.cachedPath[0].z) <= 1.8) {
            u.cachedPath.shift();
          }
          if (u.cachedPath.length > 0) {
            steerX = u.cachedPath[0].x;
            steerZ = u.cachedPath[0].z;
          }
        } else {
          u.cachedPath = undefined;
          u.cachedPathGoalKey = undefined;
        }
      } else if (avoidObelisk) {
        const segX = desiredX - u.x;
        const segZ = desiredZ - u.z;
        const segLen2 = segX * segX + segZ * segZ;
        const obX = map.obeliskPos.x;
        const obZ = map.obeliskPos.z;
        const obAvoidR = map.obeliskCaptureRadius + 5.5;
        if (
          segLen2 > 4 &&
          dist(u.x, u.z, obX, obZ) > obAvoidR &&
          dist(desiredX, desiredZ, obX, obZ) > obAvoidR
        ) {
          const tProj = ((obX - u.x) * segX + (obZ - u.z) * segZ) / segLen2;
          if (tProj > 0.05 && tProj < 0.95) {
            const cx = u.x + segX * tProj;
            const cz = u.z + segZ * tProj;
            const perpD = Math.hypot(cx - obX, cz - obZ);
            if (perpD < obAvoidR) {
              const segLen = Math.sqrt(segLen2);
              let nx = -segZ / segLen;
              let nz = segX / segLen;
              const cross = (cx - obX) * nx + (cz - obZ) * nz;
              if (cross < -0.25 || (Math.abs(cross) <= 0.25 && u.playerIndex % 2 === 1)) {
                nx = -nx;
                nz = -nz;
              }
              const orbitR = obAvoidR + 3.5;
              steerX = obX + nx * orbitR;
              steerZ = obZ + nz * orbitR;
            }
          }
        }
      }

      const dx = steerX - u.x;
      const dz = steerZ - u.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.01) {
        let dirX = dx / d;
        let dirZ = dz / d;
        let sepX = 0;
        let sepZ = 0;
        for (const other of livingUnits) {
          if (!other.alive || other === u || other.isFlying !== u.isFlying) continue;
          const ox = u.x - other.x;
          const oz = u.z - other.z;
          const od2 = ox * ox + oz * oz;
          const minDist = u.radius + other.radius + 0.18;
          if (od2 > 0.0001 && od2 < minDist * minDist) {
            const od = Math.sqrt(od2);
            const push = (minDist - od) / minDist;
            const friendlyScale = other.playerId === u.playerId ? 0.55 : 1.0;
            sepX += (ox / od) * push * 1.45 * friendlyScale;
            sepZ += (oz / od) * push * 1.45 * friendlyScale;
          }
        }
        dirX += sepX;
        dirZ += sepZ;

        // Tangential obstacle-avoidance steering for buildings (and ground rocks/trees)
        const steerBlockers: Array<{ x: number; z: number; r: number }> = [
          { x: map.obeliskPos.x, z: map.obeliskPos.z, r: 4.5 + u.radius },
        ];
        for (const c of battle.castles) {
          if (c.alive) steerBlockers.push({ x: c.x, z: c.z, r: 5.4 + u.radius });
        }
        for (const t of battle.towers) {
          if (t.alive) steerBlockers.push({ x: t.x, z: t.z, r: 2.55 + u.radius });
        }
        if (!u.isFlying) {
          for (const obs of map.obstacles) {
            steerBlockers.push({ x: obs.x, z: obs.z, r: obs.radius + u.radius + 0.45 });
          }
        }

        const bLen = Math.hypot(dirX, dirZ) || 1;
        const baseX = dirX / bLen;
        const baseZ = dirZ / bLen;

        for (const bl of steerBlockers) {
          const ox = u.x - bl.x;
          const oz = u.z - bl.z;
          const od = Math.hypot(ox, oz) || 0.001;
          const trigger = bl.r + 1.4;
          if (od >= trigger) continue;
          const nx = ox / od;
          const nz = oz / od;
          const toward = -(baseX * nx + baseZ * nz);
          if (toward <= 0.05) continue;
          const strength = Math.min(1.5, ((trigger - od) / 1.4) * (0.65 + toward * 1.0));
          let tx = -nz;
          let tz = nx;
          const tDot = tx * baseX + tz * baseZ;
          if (Math.abs(tDot) < 0.15) {
            const sign = (u.id.charCodeAt(u.id.length - 1) & 1) === 0 ? 1 : -1;
            tx = -nz * sign;
            tz = nx * sign;
          } else if (tDot < 0) {
            tx = nz;
            tz = -nx;
          }
          dirX += (nx * 0.8 + tx * 1.2) * strength;
          dirZ += (nz * 0.8 + tz * 1.2) * strength;
        }

        const norm = Math.hypot(dirX, dirZ) || 1;
        u.vx = (dirX / norm) * stepSpeed;
        u.vz = (dirZ / norm) * stepSpeed;
        u.x += u.vx * dt;
        u.z += u.vz * dt;

        u.facing = Math.atan2(u.vx, u.vz);
        resolveObstaclesAndBounds(u, map, battle.towers, battle.castles, navGrid);
      }
    } else {
      u.vx = 0;
      u.vz = 0;
    }

    if (isAttacking && activeTarget && u.atkTimer <= 0) {
      u.atkTimer = u.atkCooldown;
      u.attackSeq += 1;
      performUnitAttack(battle, u, activeTarget, livingUnits, players, playerMap, rng, map, navGrid);
      if (u.doubleStrikeChance > 0 && rng.next() < u.doubleStrikeChance) {
        performUnitAttack(battle, u, activeTarget, livingUnits, players, playerMap, rng, map, navGrid);
      }
    }
  }

  // 2 passes of hard unit-vs-unit overlap separation on SAME movement layer (flyers soar over ground jams!)
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < livingUnits.length; i++) {
      const a = livingUnits[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < livingUnits.length; j++) {
        const b = livingUnits[j];
        if (!b.alive || a.isFlying !== b.isFlying) continue;
        const dx = a.x - b.x;
        const dz = a.z - b.z;
        const minDist = (a.radius + b.radius) * (a.playerId === b.playerId ? 0.62 : 0.98);
        const d2 = dx * dx + dz * dz;
        if (d2 < minDist * minDist) {
          const d = Math.sqrt(d2) || 0.001;
          const nx = d2 > 0.0001 ? dx / d : Math.cos(i * 1.7 + j);
          const nz = d2 > 0.0001 ? dz / d : Math.sin(i * 1.7 + j);
          const overlap = (minDist - d) * 0.5;
          a.x += nx * overlap;
          a.z += nz * overlap;
          b.x -= nx * overlap;
          b.z -= nz * overlap;
        }
      }
      resolveObstaclesAndBounds(a, map, battle.towers, battle.castles, navGrid);
    }
  }

  // Towers prioritize nearest enemy hero in range; fallback to nearest summon
  for (const tower of battle.towers) {
    if (!tower.alive) continue;
    tower.atkTimer = Math.max(0, tower.atkTimer - dt);
    if (tower.atkTimer > 0) continue;

    const ownCastleId = `castle_${tower.playerIndex}`;
    let nearestHero: UnitEntity | null = null;
    let bestHeroD = Infinity;
    let nearestSummon: UnitEntity | null = null;
    let bestSummonD = Infinity;
    for (const u of livingUnits) {
      if (!u.alive || u.playerId === tower.playerId) continue;
      const d = dist(tower.x, tower.z, u.x, u.z);
      const inNormalRange = d <= tower.range + u.radius;
      const attackingOwnTower = u.targetId !== null && u.targetId.startsWith(`tower_${tower.playerIndex}_`);
      const shootingOwnDefense =
        (u.targetId === tower.id && d <= u.range + 2.55 + 0.5) ||
        ((attackingOwnTower || u.targetId === ownCastleId) && d <= Math.max(tower.range + 5.0, u.range + 3.5));
      if (!inNormalRange && !shootingOwnDefense) continue;
      if (u.role === 'hero') {
        if (d < bestHeroD) {
          bestHeroD = d;
          nearestHero = u;
        }
      } else if (d < bestSummonD) {
        bestSummonD = d;
        nearestSummon = u;
      }
    }

    const nearest = nearestHero ?? nearestSummon;
    if (nearest) {
      tower.atkTimer = tower.atkCooldown;
      const tdx = nearest.x - tower.x;
      const tdz = nearest.z - tower.z;
      const td = Math.hypot(tdx, tdz) || 1;
      battle.projectiles.push({
        id: `pt_${battle.projectiles.length}_${Math.round(battle.elapsedSec * 20)}_${tower.playerIndex}`,
        playerId: tower.playerId,
        playerIndex: tower.playerIndex,
        sourceUnitId: tower.id,
        kind: 'tower',
        x: tower.x,
        z: tower.z,
        startX: tower.x,
        startZ: tower.z,
        vx: (tdx / td) * 24,
        vz: (tdz / td) * 24,
        targetX: nearest.x,
        targetZ: nearest.z,
        targetId: nearest.id,
        targetKind: 'unit',
        speed: 24,
        damage: tower.damage,
        aoeRadius: tower.splashRadius,
        aoeSecondaryRatio: tower.splashRadius > 0 ? tower.splashRatio : undefined,
        isCrit: false,
        color: tower.splashRadius > 0 ? '#38bdf8' : tower.slowFactor > 0 ? '#93c5fd' : '#fde047',
        poisonDps: 0,
        poisonDuration: 0,
        slowFactor: tower.slowFactor,
        slowDuration: tower.slowFactor > 0 ? BALANCE.fortifications.towerSlowDuration : undefined,
        antiHeal: 0,
        stunDuration: 0,
        fireZoneDps: 0,
        fireZoneRadius: 0,
        fireZoneDuration: 0,
        siegeBonus: 0,
        heroBonus: 0,
        lifesteal: 0,
        fromTower: true,
      });
    }
  }

  // Move & resolve projectiles
  for (let i = battle.projectiles.length - 1; i >= 0; i--) {
    const p = battle.projectiles[i];
    if (p.targetId && p.targetKind === 'unit') {
      const tu = unitById.get(p.targetId);
      if (tu && tu.alive) {
        p.targetX = tu.x;
        p.targetZ = tu.z;
      }
    }
    const dx = p.targetX - p.x;
    const dz = p.targetZ - p.z;
    const d = Math.hypot(dx, dz);
    const step = p.speed * dt;
    if (d <= step + 0.35) {
      resolveProjectileImpact(battle, p, livingUnits, unitById, players, playerMap, rng);
      battle.projectiles.splice(i, 1);
    } else {
      p.vx = (dx / d) * p.speed;
      p.vz = (dz / d) * p.speed;
      p.x += (dx / d) * step;
      p.z += (dz / d) * step;
    }
  }

  updateObelisk(battle, livingUnits, players, playerMap, dt, soleSurvivorId !== null);
  updateMapObjects(battle, livingUnits, players, dt, soleSurvivorId !== null);

  // Ensure units spawned mid-tick (e.g. death-triggered skeletons) respect structure/obstacle bounds immediately
  for (let i = initialUnitCount; i < battle.units.length; i++) {
    const spawned = battle.units[i];
    if (spawned.alive) {
      resolveObstaclesAndBounds(spawned, map, battle.towers, battle.castles, navGrid);
    }
  }

  // Round termination check: finish when <=1 castle alive, all units dead,
  // sole survivor has captured Obelisk + all active objectives and all enemy castles are shielded, or timer expires.
  const aliveUnitPlayers = new Set<string>();
  for (const u of battle.units) if (u.alive) aliveUnitPlayers.add(u.playerId);
  const aliveCastles = battle.castles.filter((c) => c.alive);
  const unshieldedOtherCastles = (survivorId: string) =>
    battle.castles.filter((c) => c.alive && c.playerId !== survivorId && !c.shieldActive);

  if (aliveCastles.length <= 1) {
    battle.finished = true;
    battle.winnerSurvivorId = aliveCastles[0]?.playerId ?? null;
  } else if (aliveUnitPlayers.size === 0) {
    battle.finished = true;
    battle.winnerSurvivorId = battle.obelisk.ownerPlayerId;
  } else if (aliveUnitPlayers.size === 1) {
    const survivor = [...aliveUnitPlayers][0];
    const survivorNeedsCapture = battle.squads.some((sq) => {
      if (sq.playerId !== survivor || sq.aliveUnitCount <= 0) return false;
      if (sq.order.kind === 'obelisk' && battle.obelisk.ownerPlayerId !== survivor) return true;
      if (sq.order.kind === 'map_object' && sq.order.objectId) {
        const obj = battle.mapObjects.find((o) => o.id === sq.order.objectId);
        if (obj && obj.ownerPlayerId !== survivor) return true;
      }
      return false;
    });
    const allObjectivesOwned =
      battle.obelisk.ownerPlayerId === survivor &&
      battle.mapObjects.every((o) => o.ownerPlayerId === survivor);
    battle.obeliskFinishingCapture = survivorNeedsCapture;

    if (unshieldedOtherCastles(survivor).length === 0 && allObjectivesOwned) {
      battle.finished = true;
      battle.winnerSurvivorId = survivor;
    } else if (!survivorNeedsCapture) {
      if (battle.soleSurvivorDeadlineSec == null) {
        battle.soleSurvivorDeadlineSec = Math.min(
          BALANCE.battleDurationSec,
          battle.elapsedSec + BALANCE.commandOrders.soleSurvivorCleanupSec,
        );
      }
      battle.siegeRushTimer = Math.max(0, battle.soleSurvivorDeadlineSec - battle.elapsedSec);
      if (battle.elapsedSec >= battle.soleSurvivorDeadlineSec) {
        battle.finished = true;
        battle.winnerSurvivorId = survivor;
      }
    } else {
      battle.siegeRushTimer = null;
    }
  } else {
    battle.siegeRushTimer = null;
    battle.obeliskFinishingCapture = false;
    battle.soleSurvivorDeadlineSec = null;
  }

  if (battle.elapsedSec >= BALANCE.battleDurationSec) {
    battle.finished = true;
    battle.winnerSurvivorId =
      aliveUnitPlayers.size === 1 ? [...aliveUnitPlayers][0] : battle.obelisk.ownerPlayerId;
  }
}

function grantCaptureCommandCharge(battle: BattleState, playerId: string, x: number, z: number): void {
  const ctrl = battle.controls[playerId];
  const bonus = BALANCE.commandOrders.captureBonusCharge;
  if (!ctrl || bonus <= 0) return;
  const prev = ctrl.commandCharges;
  ctrl.commandCharges = Math.min(ctrl.maxCommandCharges, prev + bonus);
  if (ctrl.commandCharges >= ctrl.maxCommandCharges) {
    ctrl.commandRechargeTimer = 0;
  }
  if (ctrl.commandCharges > prev) {
    battle.vfxQueue.push({
      type: 'charge_gain',
      playerId,
      x,
      z,
      amount: ctrl.commandCharges - prev,
      color: '#fde047',
      text: `+${ctrl.commandCharges - prev}⚡ Приказ`,
    });
  }
}

function updateMapObjects(
  battle: BattleState,
  livingUnits: UnitEntity[],
  players: PlayerState[],
  dt: number,
  uncontestedFastCapture: boolean,
): void {
  const speedMult = uncontestedFastCapture ? 1.75 : 1.0;

  for (const obj of battle.mapObjects) {
    const r2 = obj.captureRadius * obj.captureRadius;
    const present = new Set<string>();
    for (const u of livingUnits) {
      if (!u.alive) continue;
      const dx = u.x - obj.x;
      const dz = u.z - obj.z;
      if (dx * dx + dz * dz <= r2) present.add(u.playerId);
    }

    if (present.size >= 2) {
      obj.contested = true;
      continue;
    }
    obj.contested = false;
    if (present.size === 0) continue;

    const pid = [...present][0];
    if (obj.ownerPlayerId === pid) {
      obj.capturingPlayerId = null;
      obj.progress = 1;
      continue;
    }

    if (obj.ownerPlayerId !== null && obj.ownerPlayerId !== pid) {
      // Neutralize enemy-held object first at 1.4x speed
      obj.progress = Math.max(0, obj.progress - (dt / BALANCE.mapObjectCaptureSec) * speedMult * 1.4);
      obj.capturingPlayerId = pid;
      if (obj.progress <= 0) {
        obj.ownerPlayerId = null;
        obj.capturedAtRound = null;
      }
      continue;
    }

    if (obj.capturingPlayerId === pid || obj.capturingPlayerId === null) {
      obj.capturingPlayerId = pid;
      obj.progress = Math.min(1, obj.progress + (dt / BALANCE.mapObjectCaptureSec) * speedMult);
      if (obj.progress >= 1) {
        obj.ownerPlayerId = pid;
        obj.capturingPlayerId = null;
        obj.capturedAtRound = battle.round;
        grantCaptureCommandCharge(battle, pid, obj.x, obj.z);
        const owner = players.find((p) => p.id === pid);
        const def = MAP_OBJECT_MAP[obj.kind];
        battle.vfxQueue.push({
          type: 'object_captured',
          playerId: pid,
          playerIndex: owner?.playerIndex,
          x: obj.x,
          z: obj.z,
          radius: obj.captureRadius,
          color: owner?.color ?? def?.color ?? '#fbbf24',
          text: `${def?.icon ?? '⚑'} ${def?.shortName ?? 'Объект'} захвачен!`,
        });
      }
    } else {
      obj.progress = Math.max(0, obj.progress - (dt / BALANCE.mapObjectCaptureSec) * speedMult * 1.4);
      if (obj.progress <= 0) obj.capturingPlayerId = pid;
    }
  }
}

function updateObelisk(
  battle: BattleState,
  livingUnits: UnitEntity[],
  players: PlayerState[],
  playerMap: Map<string, PlayerState>,
  dt: number,
  uncontestedFastCapture: boolean,
): void {
  const ob = battle.obelisk;
  const r2 = ob.captureRadius * ob.captureRadius;
  const counts = new Map<string, number>();

  for (const u of livingUnits) {
    if (!u.alive) continue;
    const dx = u.x - ob.x;
    const dz = u.z - ob.z;
    if (dx * dx + dz * dz <= r2) {
      counts.set(u.playerId, (counts.get(u.playerId) ?? 0) + 1);
    }
  }

  if (counts.size >= 2) {
    ob.contested = true;
  } else if (counts.size === 1) {
    ob.contested = false;
    const pid = [...counts.keys()][0];
    const player = playerMap.get(pid);
    const captureMult =
      (player?.doctrines.includes('obelisk_seal') ? 1.35 : 1.0) *
      (uncontestedFastCapture ? 1.75 : 1.0);

    const completeCapture = (): void => {
      ob.ownerPlayerId = pid;
      ob.capturingPlayerId = null;
      ob.progress = 1;
      ob.strikeTimer = BALANCE.obeliskStrikeIntervalSec;
      grantCaptureCommandCharge(battle, pid, ob.x, ob.z);
      // Award immediate +2g on capture completion (respecting max cap per round)
      const owner = players.find((p) => p.id === pid);
      const earned = ob.goldEarnedThisRound[pid] ?? 0;
      if (earned < BALANCE.obeliskMaxGoldPerRound) {
        const delta = Math.min(BALANCE.obeliskStrikeGold, BALANCE.obeliskMaxGoldPerRound - earned);
        ob.goldEarnedThisRound[pid] = earned + delta;
        battle.vfxQueue.push({
          type: 'gold_gain',
          playerId: pid,
          playerIndex: owner?.playerIndex,
          x: ob.x,
          z: ob.z,
          amount: delta,
          color: '#fbbf24',
          text: `+${delta}g`,
        });
      }
    };

    if (ob.ownerPlayerId === pid) {
      if (ob.capturingPlayerId !== null && ob.capturingPlayerId !== pid) {
        ob.progress = Math.max(0, ob.progress - (dt / BALANCE.obeliskCaptureSec) * captureMult * 1.4);
        if (ob.progress <= 0) {
          ob.capturingPlayerId = null;
          ob.progress = 1;
        }
      } else {
        ob.capturingPlayerId = null;
        ob.progress = 1;
      }
    } else if (ob.capturingPlayerId === null) {
      // Starting capture or recapture of an enemy-owned Obelisk from zero
      ob.capturingPlayerId = pid;
      ob.progress = 0;
      ob.progress = Math.min(1, ob.progress + (dt / BALANCE.obeliskCaptureSec) * captureMult);
      if (ob.progress >= 1) completeCapture();
    } else if (ob.capturingPlayerId === pid) {
      ob.progress = Math.min(1, ob.progress + (dt / BALANCE.obeliskCaptureSec) * captureMult);
      if (ob.progress >= 1) completeCapture();
    } else {
      ob.progress = Math.max(0, ob.progress - (dt / BALANCE.obeliskCaptureSec) * captureMult * 1.4);
      if (ob.progress <= 0) ob.capturingPlayerId = pid;
    }
  } else {
    ob.contested = false;
  }

  if (ob.ownerPlayerId) {
    ob.strikeTimer -= dt;
    if (ob.strikeTimer <= 0) {
      ob.strikeTimer = BALANCE.obeliskStrikeIntervalSec;
      const owner = players.find((p) => p.id === ob.ownerPlayerId);
      const earned = ob.goldEarnedThisRound[ob.ownerPlayerId] ?? 0;
      if (earned < BALANCE.obeliskMaxGoldPerRound) {
        const delta = Math.min(BALANCE.obeliskStrikeGold, BALANCE.obeliskMaxGoldPerRound - earned);
        ob.goldEarnedThisRound[ob.ownerPlayerId] = earned + delta;
        battle.vfxQueue.push({
          type: 'gold_gain',
          playerId: ob.ownerPlayerId,
          playerIndex: owner?.playerIndex,
          x: ob.x,
          z: ob.z,
          amount: delta,
          color: '#fbbf24',
          text: `+${delta}g`,
        });
      }

      for (const c of battle.castles) {
        if (!c.alive || c.playerId === ob.ownerPlayerId) continue;
        const dmg = applyDamageToCastle(battle, c, BALANCE.obeliskStrikeDamage);
        battle.vfxQueue.push({
          type: 'obelisk_lightning',
          playerId: ob.ownerPlayerId,
          playerIndex: owner?.playerIndex,
          x: ob.x,
          z: ob.z,
          targetX: c.x,
          targetZ: c.z,
          amount: dmg,
          color: owner?.color ?? '#38bdf8',
        });
      }
    }
  }
}

interface SelectedTarget {
  kind: 'unit' | 'tower' | 'castle';
  id: string;
  x: number;
  z: number;
  extraRadius: number;
  unit?: UnitEntity;
  tower?: TowerEntity;
  castle?: CastleEntity;
}

function isSquishyRanged(u: UnitEntity): boolean {
  return u.range > 3.5 && !u.classes.includes('siege') && !u.classes.includes('tank');
}

function findFlankMeleeEscort(
  u: UnitEntity,
  livingUnits: UnitEntity[],
  anyRoute: boolean,
): UnitEntity | null {
  let best: UnitEntity | null = null;
  let bestD = 18.0;
  for (const a of livingUnits) {
    if (!a.alive || a === u || a.playerId !== u.playerId) continue;
    if (!anyRoute) {
      if (u.squadId !== null) {
        if (a.squadId !== u.squadId) continue;
      } else if (a.route !== u.route) {
        continue;
      }
    }
    if (a.range > 3.5 && !a.classes.includes('tank')) continue;
    const d = dist(u.x, u.z, a.x, a.z);
    if (d <= bestD) {
      bestD = d;
      best = a;
    }
  }
  return best;
}

function isEnemyThreateningUnit(e: UnitEntity, mate: UnitEntity): boolean {
  return (
    mate.targetId === e.id ||
    (e.targetId === mate.id && dist(e.x, e.z, mate.x, mate.z) <= Math.max(e.range + mate.radius + 4.0, 12.0))
  );
}

function findSquadCombatEnemy(
  u: UnitEntity,
  livingUnits: UnitEntity[],
  navGrid: HexNavGrid,
): UnitEntity | null {
  if (u.squadId === null) return null;
  const mates = livingUnits.filter(
    (m) =>
      m.alive &&
      m.playerId === u.playerId &&
      m.squadId === u.squadId &&
      m.id !== u.id &&
      dist(u.x, u.z, m.x, m.z) <= 34.0,
  );
  if (mates.length === 0) return null;

  let bestBack: UnitEntity | null = null;
  let bestBackD = Infinity;
  let bestThreat: UnitEntity | null = null;
  let bestThreatD = Infinity;

  for (const e of livingUnits) {
    if (!e.alive || e.playerId === u.playerId) continue;
    if (!mates.some((m) => isEnemyThreateningUnit(e, m))) continue;
    const d = dist(u.x, u.z, e.x, e.z);
    const reachable =
      u.isFlying ||
      u.range > 3.5 ||
      d <= u.range + e.radius + 0.6 ||
      isGroundPassableTile(navGrid.getTileAtWorld(e.x, e.z));
    if (!reachable) continue;
    if (
      u.prioritizeBackline &&
      (e.classes.includes('ranged') || e.classes.includes('mage')) &&
      d <= Math.max(u.range + 6.0, 16.0) &&
      d < bestBackD
    ) {
      bestBackD = d;
      bestBack = e;
    }
    if (d < bestThreatD) {
      bestThreatD = d;
      bestThreat = e;
    }
  }

  return bestBack ?? bestThreat;
}

function findCombatSquadHeroMate(
  u: UnitEntity,
  livingUnits: UnitEntity[],
): UnitEntity | null {
  if (u.squadId === null) return null;
  let best: UnitEntity | null = null;
  let bestD = 34.0;
  for (const m of livingUnits) {
    if (
      !m.alive ||
      m.role !== 'hero' ||
      m.playerId !== u.playerId ||
      m.squadId !== u.squadId ||
      m.id === u.id
    ) {
      continue;
    }
    const d = dist(u.x, u.z, m.x, m.z);
    if (d > bestD) continue;
    if (livingUnits.some((e) => e.alive && e.playerId !== u.playerId && isEnemyThreateningUnit(e, m))) {
      bestD = d;
      best = m;
    }
  }
  return best;
}

interface EffectiveSquadGoal {
  kind: SquadOrderKind;
  x: number;
  z: number;
  isHolding: boolean;
  holdAnchor: Vec2 | null;
  holdRadius: number;
  leashRadius: number;
  disengageActive: boolean;
  targetPlayerId?: string;
  targetPlayerIndex?: number;
  targetTowerId?: string;
  targetUnitId?: string;
  targetSquadId?: SquadId;
  objectId?: string;
}

function updateSquadStates(
  battle: BattleState,
  livingUnits: UnitEntity[],
  map: ArenaMap,
  navGrid: HexNavGrid,
  players: PlayerState[],
): void {
  const bySquad = new Map<string, UnitEntity[]>();
  for (const u of livingUnits) {
    if (!u.alive || u.squadId === null) continue;
    const key = `${u.playerId}:${u.squadId}`;
    const list = bySquad.get(key);
    if (list) list.push(u);
    else bySquad.set(key, [u]);
  }

  for (const sq of battle.squads) {
    const members = bySquad.get(`${sq.playerId}:${sq.squadId}`) ?? [];
    const heroes = members.filter((u) => u.role === 'hero');
    sq.aliveUnitCount = members.length;
    sq.aliveHeroCount = heroes.length;
    const hpRef = heroes.length > 0 ? heroes : members;
    sq.hp = hpRef.reduce((a, u) => a + Math.max(0, u.hp), 0);
    sq.maxHp = Math.max(sq.maxHp, hpRef.reduce((a, u) => a + u.maxHp, 0));

    if (members.length === 0) {
      sq.status = 'wiped';
      sq.label = 'Погиб';
      continue;
    }

    sq.centroidX = hpRef.reduce((a, u) => a + u.x, 0) / hpRef.length;
    sq.centroidZ = hpRef.reduce((a, u) => a + u.z, 0) / hpRef.length;

    const anyFighting = members.some((u) => u.targetId !== null);
    const o = sq.order;

    // Live completion & tracking transitions per order kind
    if (o.kind === 'obelisk') {
      o.x = map.obeliskPos.x;
      o.z = map.obeliskPos.z;
      const inCircle = dist(sq.centroidX, sq.centroidZ, map.obeliskPos.x, map.obeliskPos.z) <= map.obeliskCaptureRadius + 2.0;
      if (battle.obelisk.ownerPlayerId === sq.playerId) {
        sq.objectiveCompleted = true;
        sq.holdAnchor = { x: map.obeliskPos.x, z: map.obeliskPos.z };
        sq.holdRadius = map.obeliskCaptureRadius + 2.5;
        sq.leashRadius = BALANCE.commandOrders.guardLeashRadius;
        sq.status = anyFighting ? 'fighting' : 'holding';
      } else if (inCircle) {
        sq.objectiveCompleted = false;
        sq.holdAnchor = null;
        sq.status = anyFighting ? 'fighting' : 'capturing';
      } else {
        sq.objectiveCompleted = false;
        sq.holdAnchor = null;
        sq.status = anyFighting ? 'fighting' : 'marching';
      }
      sq.label = 'Обелиск';
    } else if (o.kind === 'map_object') {
      const obj = o.objectId ? battle.mapObjects.find((m) => m.id === o.objectId) : undefined;
      if (!obj) {
        convertSquadToIdleHold(sq, 'Свободен');
      } else {
        o.x = obj.x;
        o.z = obj.z;
        const inCircle = dist(sq.centroidX, sq.centroidZ, obj.x, obj.z) <= obj.captureRadius + 2.0;
        if (obj.ownerPlayerId === sq.playerId) {
          sq.objectiveCompleted = true;
          sq.holdAnchor = { x: obj.x, z: obj.z };
          sq.holdRadius = obj.captureRadius + 2.5;
          sq.leashRadius = BALANCE.commandOrders.guardLeashRadius;
          sq.status = anyFighting ? 'fighting' : 'holding';
        } else if (inCircle) {
          sq.objectiveCompleted = false;
          sq.holdAnchor = null;
          sq.status = anyFighting ? 'fighting' : 'capturing';
        } else {
          sq.objectiveCompleted = false;
          sq.holdAnchor = null;
          sq.status = anyFighting ? 'fighting' : 'marching';
        }
        sq.label = MAP_OBJECT_MAP[obj.kind]?.shortName ?? 'Объект';
      }
    } else if (o.kind === 'patrol') {
      if (members.some((u) => !u.isFlying) && !isGroundPassableTile(navGrid.getTileAtWorld(o.x, o.z))) {
        const safe = navGrid.findNearestPassableHex(o.x, o.z);
        if (safe) {
          o.x = safe.x;
          o.z = safe.z;
          if (sq.holdAnchor) {
            sq.holdAnchor = { x: safe.x, z: safe.z };
          }
        }
      }
      const arrived = dist(sq.centroidX, sq.centroidZ, o.x, o.z) <= 3.5;
      if (arrived || sq.holdAnchor !== null) {
        sq.holdAnchor = { x: o.x, z: o.z };
        sq.holdRadius = BALANCE.commandOrders.patrolRadius;
        sq.leashRadius = BALANCE.commandOrders.patrolLeashRadius;
        sq.status = anyFighting ? 'fighting' : sq.objectiveCompleted ? 'idle' : 'holding';
      } else {
        sq.status = anyFighting ? 'fighting' : 'marching';
      }
      if (!sq.label) sq.label = sq.objectiveCompleted ? 'Свободен' : 'Патруль';
    } else if (o.kind === 'retreat') {
      const ownCastle = battle.castles.find((c) => c.playerId === sq.playerId);
      if (ownCastle) {
        o.x = ownCastle.x * 0.72;
        o.z = ownCastle.z * 0.72;
      }
      const arrived = dist(sq.centroidX, sq.centroidZ, o.x, o.z) <= 5.5;
      if (arrived || sq.objectiveCompleted) {
        sq.objectiveCompleted = true;
        sq.holdAnchor = { x: o.x, z: o.z };
        sq.holdRadius = BALANCE.commandOrders.guardLeashRadius;
        sq.leashRadius = BALANCE.commandOrders.guardLeashRadius + 6.0;
        sq.status = anyFighting ? 'fighting' : 'holding';
        sq.label = 'Охрана базы';
      } else {
        sq.status = 'retreating';
        sq.label = 'Отход домой';
      }
    } else if (o.kind === 'attack_unit') {
      let targetUnits: UnitEntity[] = [];
      if (o.targetPlayerId && o.targetSquadId) {
        targetUnits = livingUnits.filter(
          (e) => e.alive && e.playerId === o.targetPlayerId && e.squadId === o.targetSquadId,
        );
      }
      if (targetUnits.length === 0 && o.targetUnitId) {
        targetUnits = livingUnits.filter((e) => e.alive && e.id === o.targetUnitId);
      }
      if (targetUnits.length === 0) {
        convertSquadToIdleHold(sq, 'Свободен');
      } else {
        o.x = targetUnits.reduce((a, e) => a + e.x, 0) / targetUnits.length;
        o.z = targetUnits.reduce((a, e) => a + e.z, 0) / targetUnits.length;
        sq.status = anyFighting ? 'fighting' : 'marching';
        sq.label = o.targetSquadId ? `Атака Отр. ${o.targetSquadId}` : 'Атака';
      }
    } else if (o.kind === 'assist_squad') {
      const allySq = o.targetSquadId ? getSquadState(battle, sq.playerId, o.targetSquadId) : undefined;
      if (!allySq || allySq.aliveUnitCount <= 0) {
        convertSquadToIdleHold(sq, 'Свободен');
      } else {
        o.x = allySq.centroidX;
        o.z = allySq.centroidZ;
        sq.status = anyFighting ? 'fighting' : 'assisting';
        sq.label = `Помощь Отр. ${allySq.squadId}`;
      }
    } else if (o.kind === 'siege') {
      const targetCastle = battle.castles.find(
        (c) =>
          (o.targetPlayerId && c.playerId === o.targetPlayerId) ||
          (o.targetPlayerIndex !== undefined && c.playerIndex === o.targetPlayerIndex),
      );
      if (!targetCastle || !targetCastle.alive || targetCastle.shieldActive) {
        convertSquadToIdleHold(sq, 'Свободен');
      } else {
        if (hasAliveTowerForPlayer(battle.towers, targetCastle.playerId)) {
          const preferredTower = o.targetTowerId
            ? battle.towers.find((t) => t.id === o.targetTowerId && t.alive)
            : undefined;
          const nt =
            preferredTower ??
            findNearestAliveTowerForPlayer(battle.towers, targetCastle.playerId, sq.centroidX, sq.centroidZ);
          if (nt) {
            o.targetTowerId = nt.id;
            o.x = nt.x;
            o.z = nt.z;
          }
        } else {
          o.targetTowerId = undefined;
          o.x = targetCastle.x;
          o.z = targetCastle.z;
        }
        const targetPlayer = players.find((p) => p.id === targetCastle.playerId);
        sq.status = anyFighting ? 'fighting' : 'marching';
        sq.label = targetPlayer ? `Штурм: ${targetPlayer.name}` : 'Штурм';
      }
    }
  }
}

function convertSquadToIdleHold(sq: SquadBattleState, label: string): void {
  sq.order = {
    kind: 'patrol',
    x: sq.centroidX,
    z: sq.centroidZ,
    issuedAtSec: sq.order.issuedAtSec,
    burstUntilSec: 0,
    disengageUntilSec: 0,
  };
  sq.objectiveCompleted = true;
  sq.holdAnchor = { x: sq.centroidX, z: sq.centroidZ };
  sq.holdRadius = BALANCE.commandOrders.patrolRadius;
  sq.leashRadius = BALANCE.commandOrders.patrolLeashRadius;
  sq.status = 'idle';
  sq.label = label;
}

function resolveEffectiveSquadGoal(
  sq: SquadBattleState,
  battle: BattleState,
  map: ArenaMap,
  players: PlayerState[],
  livingUnits: UnitEntity[],
  depth = 0,
): EffectiveSquadGoal {
  const disengageActive = battle.elapsedSec < sq.order.disengageUntilSec;
  if (sq.order.kind === 'assist_squad' && sq.order.targetSquadId && depth < 3) {
    const allySq = getSquadState(battle, sq.playerId, sq.order.targetSquadId);
    if (allySq && allySq.aliveUnitCount > 0) {
      // If ally is currently in combat, converge on ally's fight; otherwise share ally's current goal!
      const allyFighting = livingUnits.some(
        (m) => m.alive && m.playerId === allySq.playerId && m.squadId === allySq.squadId && m.targetId !== null,
      );
      if (allyFighting) {
        return {
          kind: 'assist_squad',
          x: allySq.centroidX,
          z: allySq.centroidZ,
          isHolding: false,
          holdAnchor: null,
          holdRadius: BALANCE.commandOrders.patrolRadius,
          leashRadius: BALANCE.commandOrders.guardLeashRadius,
          disengageActive,
          targetSquadId: allySq.squadId,
        };
      }
      const sub = resolveEffectiveSquadGoal(allySq, battle, map, players, livingUnits, depth + 1);
      return { ...sub, disengageActive: disengageActive || sub.disengageActive };
    }
  }
  const isHolding = sq.holdAnchor !== null;
  return {
    kind: sq.order.kind,
    x: sq.order.x,
    z: sq.order.z,
    isHolding,
    holdAnchor: sq.holdAnchor,
    holdRadius: sq.holdRadius,
    leashRadius: sq.leashRadius,
    disengageActive,
    targetPlayerId: sq.order.targetPlayerId,
    targetPlayerIndex: sq.order.targetPlayerIndex,
    targetTowerId: sq.order.targetTowerId,
    targetUnitId: sq.order.targetUnitId,
    targetSquadId: sq.order.targetSquadId,
    objectId: sq.order.objectId,
  };
}

function selectSquadUnitTarget(
  u: UnitEntity,
  ownSq: SquadBattleState | undefined,
  goal: EffectiveSquadGoal,
  livingUnits: UnitEntity[],
  unitById: Map<string, UnitEntity>,
  towers: TowerEntity[],
  castles: CastleEntity[],
  mapObjects: MapObjectRuntimeState[],
  map: ArenaMap,
  navGrid: HexNavGrid,
): SelectedTarget | null {
  // Law 3a: Retreat ALWAYS ignores enemies and runs straight home under friendly towers!
  if (goal.kind === 'retreat' && !goal.isHolding) {
    return null;
  }

  const isMeleeGround = !u.isFlying && u.range <= 3.5;
  const canReach = (e: UnitEntity, d: number): boolean => {
    if (!isMeleeGround) return true;
    if (d <= u.range + e.radius + 0.6) return true;
    return isGroundPassableTile(navGrid.getTileAtWorld(e.x, e.z)) && !navGrid.doesSegmentCrossRiver(u.x, u.z, e.x, e.z);
  };

  // Explicit siege target check (tower first, then castle)
  const resolveSiegeStructure = (): SelectedTarget | null => {
    if (goal.kind !== 'siege') return null;
    const tc = castles.find(
      (c) =>
        c.alive &&
        c.playerId !== u.playerId &&
        ((goal.targetPlayerId && c.playerId === goal.targetPlayerId) ||
          (goal.targetPlayerIndex !== undefined && c.playerIndex === goal.targetPlayerIndex)),
    );
    if (!tc || tc.shieldActive) return null;
    if (hasAliveTowerForPlayer(towers, tc.playerId)) {
      const tw =
        (goal.targetTowerId ? towers.find((t) => t.id === goal.targetTowerId && t.alive) : undefined) ??
        findNearestAliveTowerForPlayer(towers, tc.playerId, u.x, u.z);
      return tw ? { kind: 'tower', id: tw.id, x: tw.x, z: tw.z, extraRadius: 2.55, tower: tw } : null;
    }
    return { kind: 'castle', id: tc.id, x: tc.x, z: tc.z, extraRadius: 5.45, castle: tc };
  };

  // Law 3b: Fresh-order disengage grace lets squads break out of brawls smoothly!
  if (goal.disengageActive) {
    if (goal.kind === 'obelisk' && dist(u.x, u.z, map.obeliskPos.x, map.obeliskPos.z) <= map.obeliskCaptureRadius + 1.5) {
      // already in obelisk circle -> fight normally
    } else if (goal.kind === 'map_object' && goal.objectId) {
      const mo = mapObjects.find((o) => o.id === goal.objectId);
      if (!mo || dist(u.x, u.z, mo.x, mo.z) > mo.captureRadius + 1.5) return null;
    } else {
      return null;
    }
  }

  // Law 2: Hold / Patrol / Guard Anchor leash
  const holdAnchor = goal.isHolding ? (goal.holdAnchor ?? { x: goal.x, z: goal.z }) : null;
  const inCaptureCircle =
    (goal.kind === 'obelisk' && dist(u.x, u.z, map.obeliskPos.x, map.obeliskPos.z) <= map.obeliskCaptureRadius + 2.0) ||
    (goal.kind === 'map_object' &&
      goal.objectId !== undefined &&
      mapObjects.some((o) => o.id === goal.objectId && dist(u.x, u.z, o.x, o.z) <= o.captureRadius + 2.0));
  const captureCenter: Vec2 | null =
    !holdAnchor && inCaptureCircle
      ? goal.kind === 'obelisk'
        ? map.obeliskPos
        : { x: goal.x, z: goal.z }
      : null;
  const captureLeashRadius =
    (goal.kind === 'obelisk' ? map.obeliskCaptureRadius : BALANCE.mapObjectCaptureRadius) + 3.5;
  const withinCaptureLeash = (e: UnitEntity): boolean =>
    !captureCenter || dist(e.x, e.z, captureCenter.x, captureCenter.z) <= captureLeashRadius;

  const withinHoldLeash = (e: UnitEntity): boolean => {
    if (!holdAnchor) return true;
    return dist(e.x, e.z, holdAnchor.x, holdAnchor.z) <= goal.leashRadius;
  };
  const withinHoldAggro = (e: UnitEntity): boolean => {
    if (!holdAnchor) return true;
    return dist(e.x, e.z, holdAnchor.x, holdAnchor.z) <= goal.holdRadius;
  };

  void ownSq;
  // Explicit `attack_unit`: targets the entire enemy squad (no single-unit sniping past frontline tanks).
  // Frontline fights nearest reachable enemy in that squad; assassins prioritize its backline.
  // On long approach, road interceptors are fought first via Law 1.
  let attackFallback: SelectedTarget | null = null;
  if (goal.kind === 'attack_unit') {
    const matchesTargetSquad = (e: UnitEntity): boolean =>
      goal.targetPlayerId && goal.targetSquadId
        ? e.playerId === goal.targetPlayerId && e.squadId === goal.targetSquadId
        : Boolean(goal.targetUnitId && e.id === goal.targetUnitId);

    let bestReachBack: UnitEntity | null = null;
    let bestReachBackD = Infinity;
    let bestReachSq: UnitEntity | null = null;
    let bestReachSqD = Infinity;
    let bestAnySq: UnitEntity | null = null;
    let bestAnySqD = Infinity;
    for (const e of livingUnits) {
      if (!e.alive || e.playerId === u.playerId || !matchesTargetSquad(e)) continue;
      const d = dist(u.x, u.z, e.x, e.z);
      if (d < bestAnySqD) {
        bestAnySqD = d;
        bestAnySq = e;
      }
      if (canReach(e, d)) {
        if (u.prioritizeBackline && (e.classes.includes('ranged') || e.classes.includes('mage')) && d < bestReachBackD) {
          bestReachBackD = d;
          bestReachBack = e;
        }
        if (d < bestReachSqD) {
          bestReachSqD = d;
          bestReachSq = e;
        }
      }
    }
    const bestE = bestReachBack ?? bestReachSq ?? bestAnySq;
    const bestD = bestReachBack ? bestReachBackD : bestReachSq ? bestReachSqD : bestAnySqD;
    if (bestE) {
      const closeEnough = bestD <= Math.max(BALANCE.commandOrders.interceptRadius, u.range + bestE.radius);
      if (closeEnough) {
        // Avoid target jitter if already hitting a valid member of the target enemy squad in range
        if (u.targetId) {
          const existing = unitById.get(u.targetId);
          if (
            existing &&
            existing.alive &&
            existing.playerId !== u.playerId &&
            matchesTargetSquad(existing) &&
            dist(u.x, u.z, existing.x, existing.z) <= u.range + existing.radius + 0.6 &&
            (!u.prioritizeBackline || existing.classes.includes('ranged') || existing.classes.includes('mage'))
          ) {
            return { kind: 'unit', id: existing.id, x: existing.x, z: existing.z, extraRadius: existing.radius, unit: existing };
          }
        }
        // Only fall back to a closer reachable blocker if the target cannot be reached directly
        if (!canReach(bestE, bestD)) {
          const blocker = livingUnits
            .filter((e) => e.alive && e.playerId !== u.playerId && e.id !== bestE.id)
            .map((e) => ({ e, d: dist(u.x, u.z, e.x, e.z) }))
            .filter(({ e, d }) => d <= u.range + e.radius + 0.5 && canReach(e, d))
            .sort((a, b) => a.d - b.d)[0];
          if (blocker) return { kind: 'unit', id: blocker.e.id, x: blocker.e.x, z: blocker.e.z, extraRadius: blocker.e.radius, unit: blocker.e };
        }
        return { kind: 'unit', id: bestE.id, x: bestE.x, z: bestE.z, extraRadius: bestE.radius, unit: bestE };
      }
      attackFallback = { kind: 'unit', id: bestE.id, x: bestE.x, z: bestE.z, extraRadius: bestE.radius, unit: bestE };
    }
  }

  // Explicit `assist_squad`: fight enemies threatening ally squad once close; on long approach, fight interceptors first!
  let assistFallback: SelectedTarget | null = null;
  if (goal.kind === 'assist_squad' && goal.targetSquadId) {
    const allyMates = livingUnits.filter(
      (m) => m.alive && m.playerId === u.playerId && m.squadId === goal.targetSquadId,
    );
    let bestE: UnitEntity | null = null;
    let bestD = Infinity;
    for (const e of livingUnits) {
      if (!e.alive || e.playerId === u.playerId) continue;
      const threatensAlly = allyMates.some((m) => isEnemyThreateningUnit(e, m));
      if (!threatensAlly) continue;
      const d = dist(u.x, u.z, e.x, e.z);
      if (canReach(e, d) && d < bestD) {
        bestD = d;
        bestE = e;
      }
    }
    if (bestE) {
      const target: SelectedTarget = { kind: 'unit', id: bestE.id, x: bestE.x, z: bestE.z, extraRadius: bestE.radius, unit: bestE };
      if (bestD <= Math.max(BALANCE.commandOrders.interceptRadius, u.range + bestE.radius)) {
        return target;
      }
      assistFallback = target;
    }
  }

  // Keep current living target if still valid and within leash!
  if (u.targetId) {
    const existing = unitById.get(u.targetId);
    if (existing && existing.alive && existing.playerId !== u.playerId) {
      const ed = dist(u.x, u.z, existing.x, existing.z);
      const inRange = ed <= u.range + existing.radius + 0.6;
      const leashOk = holdAnchor
        ? withinHoldLeash(existing)
        : captureCenter
          ? withinCaptureLeash(existing)
          : ed <= BALANCE.commandOrders.interceptRadius + 4.5;
      if ((inRange || (leashOk && canReach(existing, ed)))) {
        return { kind: 'unit', id: existing.id, x: existing.x, z: existing.z, extraRadius: existing.radius, unit: existing };
      }
    }
  }

  // Law 1: Contact intercept radius on march / hold radius on guard/patrol / capture circle
  const contactRange = holdAnchor
    ? goal.holdRadius
    : inCaptureCircle
      ? (goal.kind === 'obelisk' ? map.obeliskCaptureRadius + 3.5 : BALANCE.mapObjectCaptureRadius + 3.5)
      : BALANCE.commandOrders.interceptRadius;

  let bestBack: UnitEntity | null = null;
  let bestBackD = Infinity;
  let bestUnit: UnitEntity | null = null;
  let bestUnitD = Infinity;

  for (const e of livingUnits) {
    if (!e.alive || e.playerId === u.playerId) continue;
    const d = dist(u.x, u.z, e.x, e.z);
    if (holdAnchor) {
      if (!withinHoldAggro(e) && !(e.targetId === u.id && withinHoldLeash(e))) continue;
    } else if (inCaptureCircle) {
      const cx = goal.kind === 'obelisk' ? map.obeliskPos.x : goal.x;
      const cz = goal.kind === 'obelisk' ? map.obeliskPos.z : goal.z;
      if (dist(e.x, e.z, cx, cz) > contactRange && d > u.range + e.radius + 0.6) continue;
    } else {
      // Skip enemies inside the Obelisk ring when marching to a neutral map object
      if (
        goal.kind === 'map_object' &&
        dist(e.x, e.z, map.obeliskPos.x, map.obeliskPos.z) <= map.obeliskCaptureRadius + 3.0 &&
        dist(e.x, e.z, goal.x, goal.z) > BALANCE.mapObjectCaptureRadius + 7.5
      ) {
        continue;
      }
      const rangeCap = u.range > 3.5 ? Math.max(contactRange, u.range + e.radius) : contactRange;
      if (d > rangeCap) continue;
    }
    if (!canReach(e, d)) continue;
    if (u.prioritizeBackline && (e.classes.includes('ranged') || e.classes.includes('mage')) && d < bestBackD) {
      bestBackD = d;
      bestBack = e;
    }
    if (d < bestUnitD) {
      bestUnitD = d;
      bestUnit = e;
    }
  }

  if (bestBack) return { kind: 'unit', id: bestBack.id, x: bestBack.x, z: bestBack.z, extraRadius: bestBack.radius, unit: bestBack };
  if (bestUnit) return { kind: 'unit', id: bestUnit.id, x: bestUnit.x, z: bestUnit.z, extraRadius: bestUnit.radius, unit: bestUnit };

  // Help own squadmates fighting nearby (respecting hold leash!)
  if (u.squadId !== null) {
    const sqThreat = findSquadCombatEnemy(u, livingUnits, navGrid);
    if (sqThreat) {
      const sd = dist(u.x, u.z, sqThreat.x, sqThreat.z);
      if (sd <= 18.0 && (!holdAnchor || withinHoldLeash(sqThreat)) && withinCaptureLeash(sqThreat)) {
        return { kind: 'unit', id: sqThreat.id, x: sqThreat.x, z: sqThreat.z, extraRadius: sqThreat.radius, unit: sqThreat };
      }
    }
  }

  if (attackFallback) return attackFallback;
  if (assistFallback) return assistFallback;
  if (goal.kind === 'siege') {
    const st = resolveSiegeStructure();
    if (st) return st;
  }

  return null;
}

function performUnitAttack(
  battle: BattleState,
  u: UnitEntity,
  target: SelectedTarget,
  livingUnits: UnitEntity[],
  players: PlayerState[],
  playerMap: Map<string, PlayerState>,
  rng: SeededRng,
  map?: ArenaMap,
  navGrid?: HexNavGrid,
): void {
  const isCrit = u.critChance > 0 && rng.next() < u.critChance;
  const uSq = getSquadState(battle, u.playerId, u.squadId);
  const orderSiegeBonus =
    uSq && uSq.order.kind === 'siege' ? BALANCE.commandOrders.siegeDmgBonus : 0;
  const orderAttackMult =
    uSq &&
    uSq.order.kind === 'attack_unit' &&
    target.kind === 'unit' &&
    target.unit &&
    ((uSq.order.targetUnitId && target.unit.id === uSq.order.targetUnitId) ||
      (uSq.order.targetPlayerId &&
        uSq.order.targetSquadId &&
        target.unit.playerId === uSq.order.targetPlayerId &&
        target.unit.squadId === uSq.order.targetSquadId))
      ? 1 + BALANCE.commandOrders.attackDmgBonus
      : 1;
  const dmg = u.damage * u.frameDmgMult * (isCrit ? u.critMult : 1) * orderAttackMult;
  const aoe = u.aoeRadius * u.frameAoeMult;
  const ls = u.lifesteal + u.frameLifestealBonus;

  if (u.range > 3.5) {
    const kind: ProjectileEntity['kind'] =
      u.heroDefId === 'light_catapult'
        ? 'boulder'
        : u.heroDefId === 'dark_bomber'
          ? 'bomb'
          : u.heroDefId === 'dark_warlock' || u.heroDefId === 'dark_dragon' || u.heroDefId === 'undead_lich'
            ? 'fireball'
            : u.heroDefId === 'light_cleric' || u.heroDefId === 'light_titan'
              ? 'light'
              : u.heroDefId === 'undead_crossbow'
                ? 'bolt'
                : 'arrow';
    const color =
      u.heroDefId === 'light_titan'
        ? '#38bdf8'
        : u.faction === 'light'
          ? '#fde047'
          : u.faction === 'dark'
            ? '#fb7185'
            : '#4ade80';
    const pSpeed = kind === 'bomb' || kind === 'boulder' ? 14 : 21;
    const pdx = target.x - u.x;
    const pdz = target.z - u.z;
    const pd = Math.hypot(pdx, pdz) || 1;
    battle.projectiles.push({
      id: `pu_${battle.projectiles.length}_${Math.round(battle.elapsedSec * 20)}_${u.attackSeq}`,
      playerId: u.playerId,
      playerIndex: u.playerIndex,
      sourceUnitId: u.id,
      kind,
      x: u.x,
      z: u.z,
      startX: u.x,
      startZ: u.z,
      vx: (pdx / pd) * pSpeed,
      vz: (pdz / pd) * pSpeed,
      targetX: target.x,
      targetZ: target.z,
      targetId: target.id,
      targetKind: target.kind,
      speed: pSpeed,
      damage: dmg,
      aoeRadius: aoe,
      aoeSecondaryRatio: u.aoeSecondaryRatio,
      isCrit,
      color,
      poisonDps: u.poisonDps,
      poisonDuration: u.poisonDuration,
      slowFactor: u.slowFactor,
      antiHeal: u.antiHeal,
      stunDuration: u.stunDurationOnHit > 0 && rng.next() < BALANCE.onHitStunChance ? u.stunDurationOnHit : 0,
      fireZoneDps: u.fireZoneDps,
      fireZoneRadius: u.fireZoneRadius,
      fireZoneDuration: u.fireZoneDuration,
      siegeBonus: u.siegeBonus + orderSiegeBonus,
      towerArmorIgnore: getTowerArmorIgnore(u),
      armorPen: u.armorPen,
      heroBonus: u.heroBonus,
      lifesteal: ls,
      fromTower: false,
      fromSummon: u.role === 'summon',
    });
    return;
  }

  if (target.kind === 'unit' && target.unit && target.unit.alive) {
    const tu = target.unit;
    const totalDmg = dmg * (tu.role === 'hero' ? 1 + u.heroBonus : 1);
    const dealt = applyDamageToUnit(battle, tu, totalDmg, u, false, false, players, playerMap, rng, isCrit);
    if (ls > 0 && dealt > 0) healUnit(u, dealt * ls);
    if (u.stunDurationOnHit > 0 && tu.alive && rng.next() < BALANCE.onHitStunChance) {
      tu.stunTimer = Math.max(tu.stunTimer, u.stunDurationOnHit);
    }
    if (u.knockbackOnHit > 0 && tu.alive) {
      const dx = tu.x - u.x;
      const dz = tu.z - u.z;
      const d = Math.hypot(dx, dz) || 1;
      tu.x += (dx / d) * u.knockbackOnHit;
      tu.z += (dz / d) * u.knockbackOnHit;
      if (map) resolveObstaclesAndBounds(tu, map, battle.towers, battle.castles, navGrid);
    }
    if (u.poisonDps > 0 && tu.alive) {
      tu.poisonDotDps = Math.max(tu.poisonDotDps, u.poisonDps);
      tu.poisonTimer = Math.max(tu.poisonTimer, u.poisonDuration || 3.0);
    }
    if (u.armorShred > 0 && tu.alive) {
      tu.armorDebuffAmount = tu.armorDebuffTimer > 0 ? Math.max(tu.armorDebuffAmount, u.armorShred) : u.armorShred;
      tu.armorDebuffTimer = Math.max(tu.armorDebuffTimer, u.armorShredDuration || 3.0);
    }
    if (u.cleaveBurnDps > 0 && tu.alive) {
      tu.burnDotDps = tu.burnTimer > 0 ? Math.max(tu.burnDotDps, u.cleaveBurnDps) : u.cleaveBurnDps;
      tu.burnTimer = Math.max(tu.burnTimer, u.cleaveBurnDuration || 3.0);
    }
    const splashR = Math.max(aoe, u.cleaveRatio > 0 ? (u.cleaveRadius || 2.6) : 0);
    const splashRatio = u.cleaveRatio > 0 ? u.cleaveRatio : 0.55;
    if (splashR > 0) {
      for (const other of livingUnits) {
        if (!other.alive || other.playerId === u.playerId || other.id === tu.id) continue;
        if (dist(other.x, other.z, tu.x, tu.z) <= splashR) {
          applyDamageToUnit(battle, other, totalDmg * splashRatio, u, false, false, players, playerMap, rng, false);
          if (u.cleaveBurnDps > 0 && other.alive) {
            other.burnDotDps = other.burnTimer > 0 ? Math.max(other.burnDotDps, u.cleaveBurnDps) : u.cleaveBurnDps;
            other.burnTimer = Math.max(other.burnTimer, u.cleaveBurnDuration || 3.0);
          }
        }
      }
    }
  } else if (target.kind === 'tower' && target.tower && target.tower.alive) {
    const obSiege = battle.obelisk.ownerPlayerId === u.playerId ? BALANCE.obeliskSiegeBonus : 0;
    const summonMult = u.role === 'summon' ? 0.35 : 1.0;
    const effTowerArmor = Math.max(0, target.tower.armor) * (1 - getTowerArmorIgnore(u));
    const armorMult = 100 / (100 + effTowerArmor);
    target.tower.hp = Math.max(0, target.tower.hp - dmg * (1 + u.siegeBonus + orderSiegeBonus + obSiege) * summonMult * armorMult);
    if (target.tower.hp <= 0) {
      target.tower.alive = false;
      battle.vfxQueue.push({ type: 'explosion', x: target.tower.x, z: target.tower.z, radius: 3.5, color: '#f97316' });
    }
  } else if (target.kind === 'castle' && target.castle && target.castle.alive) {
    const obSiege = battle.obelisk.ownerPlayerId === u.playerId ? BALANCE.obeliskSiegeBonus : 0;
    const summonMult = u.role === 'summon' ? 0.35 : 1.0;
    applyDamageToCastle(battle, target.castle, dmg * (1 + u.siegeBonus + orderSiegeBonus + obSiege) * 0.06 * summonMult, true);
  }
}

function getTowerArmorIgnore(u: UnitEntity): number {
  if (u.role !== 'hero') return 0;
  return u.classes.includes('siege') || u.siegeBonus > 0
    ? BALANCE.fortifications.siegeTowerArmorIgnore
    : 0;
}

function resolveProjectileImpact(
  battle: BattleState,
  p: ProjectileEntity,
  livingUnits: UnitEntity[],
  unitById: Map<string, UnitEntity>,
  players: PlayerState[],
  playerMap: Map<string, PlayerState>,
  rng: SeededRng,
): void {
  const source = unitById.get(p.sourceUnitId) ?? null;

  if (p.targetKind === 'tower') {
    const t = battle.towers.find((tw) => tw.id === p.targetId);
    if (t && t.alive) {
      const obSiege = battle.obelisk.ownerPlayerId === p.playerId ? BALANCE.obeliskSiegeBonus : 0;
      const summonMult = p.fromSummon || source?.role === 'summon' ? 0.35 : 1.0;
      const armorIgnore = p.towerArmorIgnore ?? (source ? getTowerArmorIgnore(source) : 0);
      const effTowerArmor = Math.max(0, t.armor) * (1 - armorIgnore);
      const armorMult = 100 / (100 + effTowerArmor);
      t.hp = Math.max(0, t.hp - p.damage * (1 + p.siegeBonus + obSiege) * summonMult * armorMult);
      if (t.hp <= 0) {
        t.alive = false;
        battle.vfxQueue.push({ type: 'explosion', x: t.x, z: t.z, radius: 3.5, color: '#f97316' });
      }
    }
    return;
  }

  if (p.targetKind === 'castle') {
    const c = battle.castles.find((ca) => ca.id === p.targetId);
    const obSiege = battle.obelisk.ownerPlayerId === p.playerId ? BALANCE.obeliskSiegeBonus : 0;
    const summonMult = p.fromSummon || source?.role === 'summon' ? 0.35 : 1.0;
    if (c && c.alive) {
      applyDamageToCastle(battle, c, p.damage * (1 + p.siegeBonus + obSiege) * 0.06 * summonMult, true);
    }
    return;
  }

  if (p.aoeRadius > 0) {
    for (const u of livingUnits) {
      if (!u.alive || u.playerId === p.playerId) continue;
      if (dist(u.x, u.z, p.targetX, p.targetZ) <= p.aoeRadius) {
        const splashMult =
          p.aoeSecondaryRatio !== undefined && p.targetId !== null && u.id !== p.targetId
            ? p.aoeSecondaryRatio
            : 1.0;
        const dmg = p.damage * splashMult * (u.role === 'hero' ? 1 + p.heroBonus : 1);
        const dealt = applyDamageToUnit(battle, u, dmg, source, p.fromTower, p.fromTower, players, playerMap, rng, p.isCrit, p.armorPen);
        if (source && p.lifesteal > 0 && dealt > 0) healUnit(source, dealt * p.lifesteal);
        applyOnHitDebuffs(u, p);
      }
    }
    if (p.fireZoneDps > 0 && p.fireZoneDuration > 0) {
      battle.zones.push({
        id: `fz_${battle.zones.length}_${Math.round(battle.elapsedSec * 20)}`,
        playerId: p.playerId,
        playerIndex: p.playerIndex,
        kind: 'fire',
        x: p.targetX,
        z: p.targetZ,
        radius: p.fireZoneRadius,
        remainingSec: p.fireZoneDuration,
        durationSec: p.fireZoneDuration,
        dps: p.fireZoneDps,
        slowFactor: 0,
        antiHeal: 0,
        color: '#ff6d00',
        tickTimer: 0.4,
      });
    }
    battle.vfxQueue.push({ type: 'explosion', x: p.targetX, z: p.targetZ, radius: p.aoeRadius, color: p.color });
    return;
  }

  const target = p.targetId ? unitById.get(p.targetId) : undefined;
  if (target && target.alive) {
    const dmg = p.damage * (target.role === 'hero' ? 1 + p.heroBonus : 1);
    const dealt = applyDamageToUnit(battle, target, dmg, source, p.fromTower, p.fromTower, players, playerMap, rng, p.isCrit, p.armorPen);
    if (source && p.lifesteal > 0 && dealt > 0) healUnit(source, dealt * p.lifesteal);
    applyOnHitDebuffs(target, p);
  }
}

function applyOnHitDebuffs(u: UnitEntity, p: ProjectileEntity): void {
  if (!u.alive) return;
  if (p.stunDuration > 0) u.stunTimer = Math.max(u.stunTimer, p.stunDuration);
  if (p.poisonDps > 0) {
    u.poisonDotDps = Math.max(u.poisonDotDps, p.poisonDps);
    u.poisonTimer = Math.max(u.poisonTimer, p.poisonDuration || 3.5);
  }
  if (p.slowFactor > 0) {
    u.slowAmount = Math.max(u.slowAmount, p.slowFactor);
    u.slowTimer = Math.max(u.slowTimer, p.slowDuration ?? 2.5);
  }
  if (p.antiHeal > 0) {
    u.antiHealAmount = Math.max(u.antiHealAmount, p.antiHeal);
    u.antiHealTimer = Math.max(u.antiHealTimer, 3.0);
  }
}

function applyDamageToUnit(
  battle: BattleState,
  target: UnitEntity,
  rawDamage: number,
  attacker: UnitEntity | null,
  isDotOrTower: boolean,
  isTowerHit: boolean,
  players: PlayerState[],
  playerMap: Map<string, PlayerState>,
  rng: SeededRng | null,
  isCrit = false,
  armorPenOverride?: number,
): number {
  if (!target.alive || rawDamage <= 0) return 0;

  let dmg = rawDamage;
  if (isTowerHit && target.towerDmgTakenMult !== 1) dmg *= target.towerDmgTakenMult;
  if (isTowerHit && target.role === 'summon') dmg *= 2.5;
  const armorShred = target.armorDebuffTimer > 0 ? target.armorDebuffAmount : 0;
  const rawEffArmor = Math.max(0, target.armor + target.frameArmorBonus - armorShred);
  const pen = !isDotOrTower ? Math.min(0.9, Math.max(0, armorPenOverride ?? attacker?.armorPen ?? 0)) : 0;
  const effectiveArmor = rawEffArmor * (1 - pen);
  dmg *= 100 / (100 + effectiveArmor);
  target.hp -= dmg;

  if (attacker) {
    const stat = battle.damageByHero[attacker.heroUid];
    if (stat) stat.damage += dmg;
  }

  if (!isDotOrTower && (isCrit || dmg >= 36)) {
    battle.vfxQueue.push({
      type: 'damage_num',
      playerId: target.playerId,
      playerIndex: target.playerIndex,
      x: target.x,
      z: target.z,
      amount: Math.round(dmg),
      isCrit,
      color: isCrit ? '#fbbf24' : '#f8fafc',
    });
  }

  if (attacker && attacker.alive && !isDotOrTower && target.reflect > 0) {
    const refDmg = dmg * target.reflect;
    attacker.hp -= refDmg;
    const tStat = battle.damageByHero[target.heroUid];
    if (tStat) tStat.damage += refDmg;
    if (attacker.hp <= 0) handleUnitDeath(battle, attacker, players, playerMap, rng);
  }

  if (target.hp <= 0) {
    if (attacker) {
      const aStat = battle.damageByHero[attacker.heroUid];
      if (aStat) aStat.kills += 1;
    }
    handleUnitDeath(battle, target, players, playerMap, rng);
  }

  return dmg;
}

function handleUnitDeath(
  battle: BattleState,
  unit: UnitEntity,
  players: PlayerState[],
  playerMap: Map<string, PlayerState>,
  rng: SeededRng | null,
): void {
  if (!unit.alive) return;
  unit.alive = false;
  unit.hp = 0;

  if (unit.role === 'hero') {
    battle.vfxQueue.push({
      type: 'hero_died',
      playerId: unit.playerId,
      playerIndex: unit.playerIndex,
      x: unit.x,
      z: unit.z,
      radius: 2.8,
      color: '#f87171',
    });
  }

  if (unit.deathExplodeRatio > 0 && unit.deathExplodeRadius > 0) {
    const boom = unit.maxHp * unit.deathExplodeRatio;
    for (const e of battle.units) {
      if (!e.alive || e.playerId === unit.playerId) continue;
      if (dist(e.x, e.z, unit.x, unit.z) <= unit.deathExplodeRadius) {
        e.hp -= boom;
        if (e.hp <= 0) handleUnitDeath(battle, e, players, playerMap, rng);
      }
    }
    battle.vfxQueue.push({
      type: 'explosion',
      playerId: unit.playerId,
      x: unit.x,
      z: unit.z,
      radius: unit.deathExplodeRadius,
      color: '#a3e635',
    });
  }

  if (unit.role === 'hero') {
    const ctrl = battle.controls[unit.playerId];
    if (ctrl && ctrl.fallenHeroSkeletonsRemaining > 0) {
      ctrl.fallenHeroSkeletonsRemaining -= 1;
      const wb = getWraithSkeletonBonus(battle, unit.playerId);
      const sHp = Math.round(135 * wb.hpMult);
      const sDmg = Math.round(20 * wb.dmgMult);
      const totalCount = 1 + wb.extraCount;
      for (let i = 0; i < totalCount; i++) {
        spawnSummon(battle, unit, 'skeleton', sHp, sDmg, rng);
      }
      battle.vfxQueue.push({
        type: 'summon',
        playerId: unit.playerId,
        playerIndex: unit.playerIndex,
        x: unit.x,
        z: unit.z,
        radius: 2.2,
        color: '#80cbc4',
      });
    } else {
      const p = playerMap.get(unit.playerId);
      if (p) {
        const syn = computePlayerSynergies(p);
        let skelChance = syn.skeletonOnDeathChance;
        for (const f of unit.effectiveFactions) {
          skelChance = Math.max(skelChance, syn.factionBonuses[f].skeletonOnDeathChance);
        }
        if (skelChance > 0 && rng && rng.next() < skelChance) {
          const wb = getWraithSkeletonBonus(battle, unit.playerId);
          const sHp = Math.round(135 * wb.hpMult);
          const sDmg = Math.round(20 * wb.dmgMult);
          const totalCount = 1 + wb.extraCount;
          for (let i = 0; i < totalCount; i++) {
            spawnSummon(battle, unit, 'skeleton', sHp, sDmg, rng);
          }
        }
      }
    }
  }
}

function hasAliveTowerForPlayer(towers: TowerEntity[], playerId: string): boolean {
  return towers.some((t) => t.alive && t.playerId === playerId);
}

function findNearestAliveTowerForPlayer(
  towers: TowerEntity[],
  playerId: string,
  x: number,
  z: number,
): TowerEntity | null {
  let best: TowerEntity | null = null;
  let bestD = Infinity;
  for (const t of towers) {
    if (!t.alive || t.playerId !== playerId) continue;
    const d = dist(x, z, t.x, t.z);
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  return best;
}

function applyDamageToCastle(
  battle: BattleState,
  castle: CastleEntity,
  amount: number,
  requireNoAliveTowers = false,
): number {
  if (!castle.alive || castle.shieldActive || amount <= 0) return 0;
  if (requireNoAliveTowers && hasAliveTowerForPlayer(battle.towers, castle.playerId)) return 0;
  const roundCap = getRoundCastleDamageCap(battle.round);
  const remainingCap = Math.max(0, roundCap - castle.roundDamageTaken);
  const actual = Math.min(remainingCap, amount);
  if (actual <= 0) return 0;

  castle.roundDamageTaken += actual;
  castle.hp = Math.max(0, castle.hp - actual);

  battle.vfxQueue.push({
    type: 'castle_hit',
    playerId: castle.playerId,
    playerIndex: castle.playerIndex,
    x: castle.x,
    z: castle.z,
    amount: Math.round(actual * 10) / 10,
    color: '#ef4444',
  });

  if (castle.roundDamageTaken >= roundCap - 0.001) {
    castle.shieldActive = true;
    battle.vfxQueue.push({
      type: 'castle_shield',
      playerId: castle.playerId,
      playerIndex: castle.playerIndex,
      x: castle.x,
      z: castle.z,
      radius: 5.5,
      color: '#60a5fa',
      text: `ЩИТ (лимит -${roundCap})`,
    });
  }

  if (castle.hp <= 0) {
    castle.alive = false;
    battle.vfxQueue.push({
      type: 'player_eliminated',
      playerId: castle.playerId,
      playerIndex: castle.playerIndex,
      x: castle.x,
      z: castle.z,
      radius: 7,
      color: '#ef4444',
      text: 'ЗАМОК ПАЛ!',
    });
  }

  return actual;
}

function healUnit(u: UnitEntity, amount: number): void {
  if (!u.alive || amount <= 0) return;
  const anti = Math.min(0.85, Math.max(u.frameAntiHeal, u.antiHealTimer > 0 ? u.antiHealAmount : 0));
  u.hp = Math.min(u.maxHp, u.hp + amount * (1 - anti));
}

function getWraithSkeletonBonus(
  battle: BattleState,
  playerId: string,
): { extraCount: number; hpMult: number; dmgMult: number } {
  let extraCount = 0;
  let hpMult = 1;
  let dmgMult = 1;
  for (const u of battle.units) {
    if (!u.alive || u.role !== 'hero' || u.playerId !== playerId) continue;
    if (u.skeletonSummonBonus > extraCount) extraCount = u.skeletonSummonBonus;
    if (u.skeletonStatHpMult > hpMult) hpMult = u.skeletonStatHpMult;
    if (u.skeletonStatDmgMult > dmgMult) dmgMult = u.skeletonStatDmgMult;
  }
  return { extraCount, hpMult, dmgMult };
}

function spawnSummon(
  battle: BattleState,
  source: UnitEntity,
  kind: 'imp' | 'skeleton',
  hp: number,
  damage: number,
  rng: SeededRng | null,
  map?: ArenaMap,
): void {
  let livingSummons = 0;
  for (const u of battle.units) {
    if (u.alive && u.role === 'summon' && u.playerId === source.playerId) livingSummons++;
  }
  const citadelSummonBonus =
    CITADEL_MAP[battle.controls[source.playerId]?.spellFaction ?? 'light']?.maxSummonsBonus ?? 0;
  const extraCap = kind === 'skeleton' ? getWraithSkeletonBonus(battle, source.playerId).extraCount : 0;
  if (livingSummons >= BALANCE.maxSummonsPerPlayer + citadelSummonBonus + extraCap) return;

  const ox = rng ? rng.range(-1.8, 1.8) : 0.9;
  const oz = rng ? rng.range(-1.8, 1.8) : -0.9;
  const hasCarpet = battle.mapObjects.some((o) => o.kind === 'magic_carpet' && o.ownerPlayerId === source.playerId);
  const summonBaseMove = kind === 'imp' ? 'flying' : 'ground';
  const unit: UnitEntity = {
    ...source,
    id: `sum_${battle.units.length}_${Math.round(battle.elapsedSec * 20)}`,
    role: 'summon',
    summonKind: kind,
    baseMovementType: summonBaseMove,
    isFlying: summonBaseMove === 'flying' || hasCarpet,
    waypoints: source.waypoints.map((w) => ({ ...w })),
    waypointIndex: source.waypointIndex,
    cachedPath: undefined,
    cachedPathGoalKey: undefined,
    cachedPathRepathTimer: 0,
    star: 1,
    x: source.x + ox,
    z: source.z + oz,
    hp,
    maxHp: hp,
    baseMaxHp: hp,
    damage,
    armor: kind === 'skeleton' ? 10 : 5,
    range: 1.8,
    speed: kind === 'imp' ? 5.8 : 4.6,
    atkCooldown: 0.92,
    atkTimer: 0.25,
    aoeRadius: 0,
    aoeSecondaryRatio: undefined,
    cleaveRatio: 0,
    cleaveRadius: 0,
    cleaveBurnDps: 0,
    cleaveBurnDuration: 0,
    armorShred: 0,
    armorShredDuration: 0,
    siegeBonus: 0,
    heroBonus: 0,
    lifesteal: 0,
    reflect: 0,
    towerDmgTakenMult: 1,
    poisonDps: 0,
    poisonDuration: 0,
    slowFactor: 0,
    antiHeal: 0,
    stunDurationOnHit: 0,
    knockbackOnHit: 0,
    fireZoneDps: 0,
    fireZoneDuration: 0,
    healAmount: 0,
    reviveAllyOnce: false,
    doubleStrikeChance: 0,
    auraRadius: 0,
    auraArmor: 0,
    auraDamageMult: 0,
    auraAtkSpeedMult: 0,
    auraMoveSpeedMult: 0,
    auraLifesteal: 0,
    auraAoeRadiusMult: 0,
    auraHealPerSec: 0,
    auraEnemyBurnDps: 0,
    auraEnemySlow: 0,
    auraEnemyAntiHeal: 0,
    auraHpMult: 0,
    auraFactionOnly: undefined,
    auraHeroesOnly: false,
    auraNonStackingKey: undefined,
    factionDamageAuraMinUnique: 0,
    factionDamageAuraFaction: undefined,
    factionDamageAuraMult: 0,
    skeletonSummonBonus: 0,
    skeletonStatHpMult: 1,
    skeletonStatDmgMult: 1,
    summonInterval: 0,
    summonTimer: 0,
    summonCount: 0,
    deathExplodeRatio: 0,
    deathExplodeRadius: 0,
    stunTimer: 0,
    poisonTimer: 0,
    burnTimer: 0,
    burnDotDps: 0,
    armorDebuffTimer: 0,
    armorDebuffAmount: 0,
    slowTimer: 0,
    antiHealTimer: 0,
    armorBuffTimer: 0,
    alive: true,
    orderBurstTimer: 0,
    armorPen: 0,
    radius: 0.55,
    critChance: 0,
    critMult: 1,
    lifespanTimer: 16.0,
  };
  if (map) resolveObstaclesAndBounds(unit, map, battle.towers, battle.castles, getNavGrid(map));
  battle.units.push(unit);
}

function findLowestHpAlly(livingUnits: UnitEntity[], healer: UnitEntity, radius: number): UnitEntity | null {
  let best: UnitEntity | null = null;
  let bestRatio = 1;
  for (const u of livingUnits) {
    if (!u.alive || u.playerId !== healer.playerId) continue;
    if (dist(u.x, u.z, healer.x, healer.z) > radius) continue;
    const ratio = u.hp / u.maxHp;
    if (ratio < bestRatio) {
      bestRatio = ratio;
      best = u;
    }
  }
  return best;
}

function resolveObstaclesAndBounds(
  u: UnitEntity,
  map: ArenaMap,
  towers: TowerEntity[] = [],
  castles: CastleEntity[] = [],
  navGrid?: HexNavGrid,
): void {
  // Keep units outside the central stone Obelisk altar (step1 radius 3.85 + stele corners)
  {
    const dx = u.x - map.obeliskPos.x;
    const dz = u.z - map.obeliskPos.z;
    const minDist = 4.35 + u.radius;
    const d2 = dx * dx + dz * dz;
    if (d2 < minDist * minDist) {
      const d = Math.sqrt(d2) || 0.001;
      const nx = d2 > 0.0001 ? dx / d : 1;
      const nz = d2 > 0.0001 ? dz / d : 0;
      u.x = map.obeliskPos.x + nx * minDist;
      u.z = map.obeliskPos.z + nz * minDist;
    }
  }

  // Keep units outside ALIVE Castles only
  for (const c of castles) {
    if (!c.alive) continue;
    const cdx = u.x - c.x;
    const cdz = u.z - c.z;
    const cMin = 5.1 + u.radius;
    const cd2 = cdx * cdx + cdz * cdz;
    if (cd2 < cMin * cMin) {
      const d = Math.sqrt(cd2) || 0.001;
      const corner = map.corners[c.playerIndex];
      const nx = cd2 > 0.0001 ? cdx / d : corner ? -Math.sin(corner.angle) : 0;
      const nz = cd2 > 0.0001 ? cdz / d : corner ? -Math.cos(corner.angle) : -1;
      u.x = c.x + nx * cMin;
      u.z = c.z + nz * cMin;
    }
  }

  // Keep units outside ALIVE Defensive Towers only
  for (const t of towers) {
    if (!t.alive) continue;
    const tdx = u.x - t.x;
    const tdz = u.z - t.z;
    const tMin = 2.25 + u.radius;
    const td2 = tdx * tdx + tdz * tdz;
    if (td2 < tMin * tMin) {
      const d = Math.sqrt(td2) || 0.001;
      const nx = td2 > 0.0001 ? tdx / d : 1;
      const nz = td2 > 0.0001 ? tdz / d : 0;
      u.x = t.x + nx * tMin;
      u.z = t.z + nz * tMin;
    }
  }

  // Flying units ignore rivers, rocks, and trees! Ground units stay on passable land/bridges.
  if (!u.isFlying) {
    for (const obs of map.obstacles) {
      const dx = u.x - obs.x;
      const dz = u.z - obs.z;
      const minDist = obs.radius + u.radius + 0.15;
      const d2 = dx * dx + dz * dz;
      if (d2 > 0.0001 && d2 < minDist * minDist) {
        const d = Math.sqrt(d2);
        u.x = obs.x + (dx / d) * minDist;
        u.z = obs.z + (dz / d) * minDist;
      }
    }

    const grid = navGrid ?? getNavGrid(map);
    const tile = grid.getTileAtWorld(u.x, u.z);
    if (!isGroundPassableTile(tile)) {
      const safe = grid.findNearestPassableHex(u.x, u.z);
      if (safe) {
        const dx = safe.x - u.x;
        const dz = safe.z - u.z;
        const d = Math.hypot(dx, dz) || 1;
        // Pull briskly onto the safe passable bank/bridge hex
        const step = Math.min(d, Math.max(0.35, d * 0.65));
        u.x += (dx / d) * step;
        u.z += (dz / d) * step;
        if (!isGroundPassableTile(grid.getTileAtWorld(u.x, u.z))) {
          u.x = safe.x;
          u.z = safe.z;
        }
      }
    }
  }

  const r = Math.hypot(u.x, u.z);
  const maxR = map.arenaRadius - 2.2;
  if (r > maxR) {
    u.x = (u.x / r) * maxR;
    u.z = (u.z / r) * maxR;
  }
}

function clampToArena(x: number, z: number, maxR: number): Vec2 {
  const r = Math.hypot(x, z);
  if (r <= maxR) return { x, z };
  return { x: (x / r) * maxR, z: (z / r) * maxR };
}

function dist(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(bx - ax, bz - az);
}

export function buildBattleFrame(battle: BattleState): BattleFrame {
  const events = battle.vfxQueue;
  battle.vfxQueue = [];

  return {
    elapsedSec: Math.round(battle.elapsedSec * 10) / 10,
    suddenDeathRadius: Math.round(battle.suddenDeathRadius * 10) / 10,
    suddenDeathActive: battle.suddenDeathActive,
    siegeRushActive: battle.siegeRushTimer !== null && !battle.obeliskFinishingCapture,
    siegeRushSec: battle.siegeRushTimer !== null ? Math.max(0, Math.ceil(battle.siegeRushTimer)) : null,
    obeliskFinishingCapture: battle.obeliskFinishingCapture,
    obelisk: {
      ownerPlayerId: battle.obelisk.ownerPlayerId,
      capturingPlayerId: battle.obelisk.capturingPlayerId,
      progress: Math.round(battle.obelisk.progress * 100) / 100,
      contested: battle.obelisk.contested,
      strikeTimer: Math.max(0, Math.round(battle.obelisk.strikeTimer * 10) / 10),
    },
    squads: battle.squads.map<CompactSquadFrame>((sq) => ({
      squadId: sq.squadId,
      playerId: sq.playerId,
      playerIndex: sq.playerIndex,
      initialHeroCount: sq.initialHeroCount,
      aliveHeroCount: sq.aliveHeroCount,
      aliveUnitCount: sq.aliveUnitCount,
      hp: Math.round(sq.hp),
      maxHp: Math.round(sq.maxHp),
      x: Math.round(sq.centroidX * 100) / 100,
      z: Math.round(sq.centroidZ * 100) / 100,
      status: sq.status,
      orderKind: sq.order.kind,
      targetX: Math.round(sq.order.x * 100) / 100,
      targetZ: Math.round(sq.order.z * 100) / 100,
      objectId: sq.order.objectId,
      targetSquadId: sq.order.targetSquadId,
      targetPlayerIndex: sq.order.targetPlayerIndex,
      holdX: sq.holdAnchor ? Math.round(sq.holdAnchor.x * 100) / 100 : undefined,
      holdZ: sq.holdAnchor ? Math.round(sq.holdAnchor.z * 100) / 100 : undefined,
      holdRadius: sq.holdAnchor ? sq.holdRadius : undefined,
      objectiveCompleted: sq.objectiveCompleted,
      label: sq.label,
      heroDefIds: battle.units
        .filter((u) => u.alive && u.playerId === sq.playerId && u.squadId === sq.squadId && u.role === 'hero')
        .map((u) => u.heroDefId),
    })),
    mapObjects: battle.mapObjects.map((o) => ({
      id: o.id,
      kind: o.kind,
      ownerPlayerId: o.ownerPlayerId,
      capturingPlayerId: o.capturingPlayerId,
      progress: Math.round(o.progress * 100) / 100,
      contested: o.contested,
      capturedAtRound: o.capturedAtRound,
    })),
    units: battle.units
      .filter((u) => u.alive)
      .map((u) => ({
        id: u.id,
        playerId: u.playerId,
        playerIndex: u.playerIndex,
        heroUid: u.heroUid,
        heroDefId: u.heroDefId,
        star: u.star,
        tier2Branch: u.tier2Branch,
        tier3Branch: u.tier3Branch,
        artifactId: u.artifactId,
        faction: u.faction,
        classId: u.primaryClass,
        role: u.role,
        summonKind: u.summonKind,
        squadId: u.squadId,
        isFlying: u.isFlying,
        x: Math.round(u.x * 100) / 100,
        z: Math.round(u.z * 100) / 100,
        facing: Math.round(u.facing * 100) / 100,
        hp: Math.round(u.hp),
        maxHp: Math.round(u.maxHp),
        alive: u.alive,
        auraRadius: u.auraRadius,
        stunned: u.stunTimer > 0,
        attackSeq: u.attackSeq,
      })),
    towers: battle.towers.map((t) => ({
      id: t.id,
      playerIndex: t.playerIndex,
      x: t.x,
      z: t.z,
      hp: Math.round(t.hp),
      maxHp: Math.round(t.maxHp),
      alive: t.alive,
    })),
    castles: battle.castles.map((c) => ({
      id: c.id,
      playerIndex: c.playerIndex,
      x: c.x,
      z: c.z,
      hp: Math.round(c.hp),
      maxHp: Math.round(c.maxHp),
      roundDamageTaken: Math.round(c.roundDamageTaken),
      shieldActive: c.shieldActive,
      alive: c.alive,
    })),
    projectiles: battle.projectiles.map((p) => {
      const totalD = Math.hypot(p.targetX - p.startX, p.targetZ - p.startZ) || 1;
      const doneD = Math.hypot(p.x - p.startX, p.z - p.startZ);
      return {
        id: p.id,
        kind: p.kind,
        x: Math.round(p.x * 100) / 100,
        z: Math.round(p.z * 100) / 100,
        vx: Math.round(p.vx * 10) / 10,
        vz: Math.round(p.vz * 10) / 10,
        progress: Math.max(0, Math.min(1, Math.round((doneD / totalD) * 100) / 100)),
        color: p.color,
        aoeRadius: p.aoeRadius,
      };
    }),
    zones: battle.zones.map((z) => ({
      id: z.id,
      kind: z.kind,
      x: z.x,
      z: z.z,
      radius: z.radius,
      color: z.color,
      alpha: Math.max(0.15, z.remainingSec / Math.max(1, z.durationSec)),
    })),
    damageStats: Object.values(battle.damageByHero)
      .map((s) => ({ ...s, damage: Math.round(s.damage), healing: Math.round(s.healing) }))
      .sort((a, b) => b.damage - a.damage)
      .slice(0, 10),
    controls: Object.fromEntries(
      Object.entries(battle.controls).map(([pid, c]) => [pid, { ...c }]),
    ),
    events,
  };
}

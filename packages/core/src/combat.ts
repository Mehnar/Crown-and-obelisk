import { ARTIFACT_MAP, BALANCE, SPELL_BY_FACTION, SQUAD_MAP } from '@crown/data';
import type { SquadDef } from '@crown/data';
import { getNeighborIndices } from './map.js';
import type { SeededRng } from './rng.js';
import { computePlayerSynergies } from './synergies.js';
import type {
  ArenaMap,
  BattleFrame,
  BattlePlayerControls,
  BattleState,
  CastleEntity,
  CommandResult,
  PlayerState,
  ProjectileEntity,
  SquadInstance,
  TowerEntity,
  UnitEntity,
  Vec2,
  ZoneEffect,
} from './types.js';

export const BATTLE_DT = 0.05; // 20 Hz

export function createBattleState(
  round: number,
  players: PlayerState[],
  map: ArenaMap,
  rng?: SeededRng,
): BattleState {
  const units: UnitEntity[] = [];
  const towers: TowerEntity[] = [];
  const castles: CastleEntity[] = [];
  const controls: Record<string, BattlePlayerControls> = {};
  const damageBySquad: BattleState['damageBySquad'] = {};

  let entityCounter = 0;
  const nextId = (prefix: string) => `${prefix}_${++entityCounter}`;

  for (const player of players) {
    if (!player.alive) continue;
    const corner = map.corners[player.playerIndex];
    const syn = computePlayerSynergies(player);

    const spell = SPELL_BY_FACTION[syn.dominantFaction];
    controls[player.id] = {
      hornUsed: false,
      spellChargesLeft: 1 + syn.extraSpellCharges,
      spellId: spell.id,
      spellFaction: syn.dominantFaction,
    };

    // Castle
    castles.push({
      id: `castle_${player.playerIndex}`,
      playerId: player.id,
      playerIndex: player.playerIndex,
      x: corner.castlePos.x,
      z: corner.castlePos.z,
      hp: player.hp,
      maxHp: BALANCE.startingHp,
      roundDamageTaken: 0,
      shieldActive: false,
      alive: true,
    });

    // Towers based on Fortifications level
    const towerCount = BALANCE.fortifications.towerCount[player.fortificationsLevel] ?? 1;
    const towerHp = BALANCE.fortifications.towerHp[player.fortificationsLevel] ?? 350;
    const towerDmg = BALANCE.fortifications.towerDamage[player.fortificationsLevel] ?? 28;
    for (let t = 0; t < towerCount; t++) {
      const pos = corner.towerPositions[t];
      towers.push({
        id: `tower_${player.playerIndex}_${t}`,
        playerId: player.id,
        playerIndex: player.playerIndex,
        x: pos.x,
        z: pos.z,
        hp: towerHp,
        maxHp: towerHp,
        damage: towerDmg,
        range: BALANCE.fortifications.towerRange,
        atkCooldown: BALANCE.fortifications.towerAtkCooldown,
        atkTimer: 0.2 * t,
        alive: true,
      });
    }

    // Relics affecting units
    let relicDeathExplodeRatio = 0;
    let relicDeathExplodeRadius = 0;
    for (const rId of player.globalRelics) {
      const r = ARTIFACT_MAP[rId];
      if (!r) continue;
      if (r.effects.deathExplodeRatio) {
        relicDeathExplodeRatio = Math.max(relicDeathExplodeRatio, r.effects.deathExplodeRatio);
        relicDeathExplodeRadius = Math.max(relicDeathExplodeRadius, r.effects.deathExplodeRadius ?? 3.5);
      }
    }

    // Deploy squads
    const deployed = player.squads.filter((s) => s.slotIndex !== null);
    for (const sq of deployed) {
      const def = SQUAD_MAP[sq.defId];
      if (!def) continue;
      const slot = corner.slots[sq.slotIndex!];
      if (!slot) continue;

      const spawned = spawnSquadUnits(
        sq,
        def,
        player,
        syn,
        slot.x,
        slot.z,
        Math.atan2(-slot.x, -slot.z),
        relicDeathExplodeRatio,
        relicDeathExplodeRadius,
        nextId,
        rng,
      );
      units.push(...spawned);
      damageBySquad[sq.uid] = {
        squadUid: sq.uid,
        defId: sq.defId,
        playerId: player.id,
        playerIndex: player.playerIndex,
        damage: 0,
        healing: 0,
        kills: 0,
      };
    }
  }

  return {
    round,
    elapsedSec: 0,
    suddenDeathRadius: BALANCE.arenaRadius + 2,
    suddenDeathActive: false,
    siegeRushTimer: null,
    units,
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
    projectiles: [],
    zones: [],
    controls,
    damageBySquad,
    vfxQueue: [],
    finished: false,
    winnerSurvivorId: null,
  };
}

function spawnSquadUnits(
  sq: SquadInstance,
  def: SquadDef,
  player: PlayerState,
  syn: ReturnType<typeof computePlayerSynergies>,
  centerX: number,
  centerZ: number,
  facing: number,
  relicDeathExplodeRatio: number,
  relicDeathExplodeRadius: number,
  nextId: (prefix: string) => string,
  rng?: SeededRng,
): UnitEntity[] {
  const result: UnitEntity[] = [];
  const branch = sq.branch ? def[sq.branch] : null;
  const bm = branch?.modifiers ?? {};
  const cmdArt = sq.artifactId ? ARTIFACT_MAP[sq.artifactId]?.effects : null;

  const isTank = def.classId === 'tank';
  const isRanged = def.classId === 'ranged';
  const isMage = def.classId === 'mage';
  const isAssassin = def.classId === 'assassin';

  const masteryHp = sq.mastery ? BALANCE.masteryHpMult : 1;
  const masteryDmg = sq.mastery ? BALANCE.masteryDamageMult : 1;

  const soldierCount = def.soldierCount + (bm.extraSoldiers ?? 0);

  // Base unit multipliers
  const hpMult =
    masteryHp *
    (bm.hpMult ?? 1) *
    syn.allHpMult *
    (isTank ? syn.tankHpMult : 1);
  const dmgMult =
    masteryDmg *
    (bm.damageMult ?? 1) *
    syn.allDamageMult;
  const speedMult = (bm.speedMult ?? 1) * (isAssassin ? syn.assassinMoveSpeedMult : 1);
  const atkSpeedMult =
    (bm.atkSpeedMult ?? 1) *
    syn.allAtkSpeedMult *
    (isRanged ? syn.rangedAtkSpeedMult : 1);
  const baseArmor =
    def.soldier.armor +
    (bm.armorBonus ?? 0) +
    syn.allArmor +
    (isTank ? syn.tankArmor : 0);
  const baseRange =
    def.soldier.range +
    (bm.rangeBonus ?? 0) +
    (isRanged ? syn.rangedRangeBonus : 0);
  const baseAoe = Math.max(
    (def.soldier.aoeRadius ?? 0) * (bm.aoeRadiusMult ?? 1),
    bm.aoeRadiusMin ?? 0,
  );
  const baseLifesteal = (def.soldier.lifesteal ?? 0) + (bm.lifestealBonus ?? 0) + syn.allLifesteal;
  const baseReflect = (def.soldier.reflect ?? 0) + (bm.reflectBonus ?? 0) + (isTank ? syn.tankReflect : 0);
  const baseSiege =
    (def.soldier.siegeBonus ?? 0) +
    (bm.siegeBonusAdd ?? 0) +
    (cmdArt?.siegeBonus ?? 0) +
    (isAssassin ? syn.assassinSiegeBonus : 0);
  const baseCommanderBonus =
    (def.soldier.commanderBonus ?? 0) +
    (bm.commanderBonusAdd ?? 0) +
    (isAssassin ? syn.assassinCommanderBonus : 0);
  const baseHealAmount =
    (def.soldier.healAmount ?? 0) *
    (bm.healMult ?? 1) *
    (isMage ? syn.spellPowerMult : 1) *
    syn.allHealMult;
  const baseHealCooldown =
    (def.soldier.healCooldown ?? 3.5) * (isMage ? 1 - syn.cooldownReduction : 1);
  const deathExplodeRatio = Math.max(
    def.soldier.deathExplodeRatio ?? 0,
    bm.deathExplodeRatio ?? 0,
    relicDeathExplodeRatio,
  );
  const deathExplodeRadius = Math.max(
    def.soldier.deathExplodeRadius ?? 0,
    bm.deathExplodeRadius ?? 0,
    relicDeathExplodeRadius,
    3.5,
  );

  // Formation offsets (commander in middle/rear, soldiers around)
  const cos = Math.cos(facing);
  const sin = Math.sin(facing);
  const tanX = -sin;
  const tanZ = cos;

  const makeUnit = (role: 'soldier' | 'commander', localFwd: number, localSide: number): UnitEntity => {
    const isCmd = role === 'commander';
    const x = centerX + cos * localFwd + tanX * localSide;
    const z = centerZ + sin * localFwd + tanZ * localSide;

    const unitMaxHp = Math.round(
      def.soldier.hp *
        hpMult *
        (isCmd ? def.commanderHpMult * (1 + (cmdArt?.commanderHpMult ?? 0)) : 1),
    );
    const unitDmg = Math.round(def.soldier.damage * dmgMult * (isCmd ? def.commanderDmgMult : 1));
    const unitArmor = baseArmor + (isCmd ? def.commanderArmorBonus : 0);
    const unitReflect = baseReflect + (isCmd && cmdArt?.reflect ? cmdArt.reflect : 0);

    const auraRadius = isCmd
      ? Math.max(def.aura.radius + (bm.auraRadiusAdd ?? 0), cmdArt?.auraRadius ?? 0)
      : 0;

    return {
      id: nextId('u'),
      playerId: player.id,
      playerIndex: player.playerIndex,
      squadUid: sq.uid,
      squadDefId: def.id,
      branch: sq.branch,
      mastery: sq.mastery,
      artifactId: sq.artifactId,
      faction: def.faction,
      classId: def.classId,
      role,
      route: sq.route,
      x,
      z,
      vx: 0,
      vz: 0,
      facing,
      hp: unitMaxHp,
      maxHp: unitMaxHp,
      baseMaxHp: unitMaxHp,
      damage: unitDmg,
      armor: unitArmor,
      range: baseRange,
      speed: def.soldier.speed * speedMult,
      atkCooldown: Math.max(0.28, def.soldier.atkCooldown / atkSpeedMult),
      atkTimer: 0.15 + (rng ? rng.next() : 0.5) * 0.2,
      aoeRadius: baseAoe,
      lifesteal: baseLifesteal,
      reflect: unitReflect,
      siegeBonus: baseSiege,
      commanderBonus: baseCommanderBonus,
      prioritizeCommander: Boolean(def.soldier.prioritizeCommander || bm.prioritizeCommander),
      healAmount: baseHealAmount * (isCmd ? 1.3 : 1),
      healRadius: def.soldier.healRadius ?? 7.5,
      healCooldown: baseHealCooldown,
      healTimer: 1.5,
      poisonDps: (def.soldier.poisonDps ?? 0) * (bm.poisonDpsMult ?? 1) + (bm.poisonDurationAdd && !(def.soldier.poisonDps) ? 7 : 0),
      poisonDuration: (def.soldier.poisonDuration ?? 0) + (bm.poisonDurationAdd ?? 0),
      slowFactor: (def.soldier.slowFactor ?? 0) + (bm.slowFactorAdd ?? 0),
      antiHeal: (def.soldier.antiHeal ?? 0) + (bm.antiHealAdd ?? 0),
      stunDurationOnHit: def.soldier.stunDuration ?? bm.stunDuration ?? 0,
      knockbackOnHit: def.soldier.knockback ?? bm.knockback ?? 0,
      fireZoneDps: bm.fireZoneDps ?? def.soldier.fireZoneDps ?? 0,
      fireZoneRadius: bm.fireZoneRadius ?? def.soldier.fireZoneRadius ?? 2.2,
      fireZoneDuration: bm.fireZoneDuration ?? def.soldier.fireZoneDuration ?? 0,
      deathExplodeRatio,
      deathExplodeRadius,
      towerDmgTakenMult: cmdArt?.towerDmgTakenMult ?? 1,
      auraRadius,
      auraArmor: isCmd ? (def.aura.armor ?? 0) + (bm.auraArmorAdd ?? 0) + (cmdArt?.auraArmor ?? 0) : 0,
      auraDamageMult: isCmd ? (def.aura.damageMult ?? 0) + (bm.auraDamageMultAdd ?? 0) : 0,
      auraAtkSpeedMult: isCmd ? (def.aura.atkSpeedMult ?? 0) + (bm.auraAtkSpeedAdd ?? 0) + (cmdArt?.auraAtkSpeedMult ?? 0) : 0,
      auraMoveSpeedMult: isCmd ? (def.aura.moveSpeedMult ?? 0) + (cmdArt?.auraMoveSpeedMult ?? 0) : 0,
      auraLifesteal: isCmd ? (def.aura.lifesteal ?? 0) + (bm.auraLifestealAdd ?? 0) + (cmdArt?.auraLifesteal ?? 0) : 0,
      auraAoeRadiusMult: isCmd ? def.aura.aoeRadiusMult ?? 0 : 0,
      auraCommanderBonus: isCmd ? def.aura.commanderBonus ?? 0 : 0,
      auraHealPerSec: isCmd ? (def.aura.healPerSec ?? 0) * (bm.healMult ?? 1) * syn.allHealMult : 0,
      auraEnemyBurnDps: isCmd
        ? (def.aura.enemyBurnDps ?? 0) * (bm.poisonDpsMult ?? 1) + (cmdArt?.auraBurnDps ?? 0)
        : 0,
      auraEnemySlow: isCmd ? def.aura.enemySlow ?? 0 : 0,
      auraEnemyAntiHeal: isCmd ? Math.max(def.aura.enemyAntiHeal ?? 0, cmdArt?.auraAntiHeal ?? 0) : 0,
      auraHpMult: isCmd ? cmdArt?.auraHpMult ?? 0 : 0,
      summonInterval: isCmd ? bm.summonInterval ?? 0 : 0,
      summonTimer: isCmd && bm.summonInterval ? bm.summonInterval * 0.65 : 0,
      summonCount: isCmd ? bm.summonCount ?? 0 : 0,
      summonKindSpawn: isCmd ? bm.summonKind : undefined,
      summonHp: isCmd ? bm.summonHp ?? 90 : 0,
      summonDamage: isCmd ? bm.summonDamage ?? 15 : 0,
      stunTimer: 0,
      poisonTimer: 0,
      poisonDotDps: 0,
      slowTimer: 0,
      slowAmount: 0,
      antiHealTimer: 0,
      antiHealAmount: 0,
      armorBuffTimer: 0,
      armorBuffAmount: 0,
      alive: true,
      commanderAlive: true,
      attackSeq: 0,
      rallyTarget: null,
      rallyTimer: 0,
      targetId: null,
      frameArmorBonus: 0,
      frameDmgMult: 1,
      frameAtkSpeedMult: 1,
      frameMoveSpeedMult: 1,
      frameLifestealBonus: 0,
      frameAoeMult: 1,
      frameCommanderBonus: 0,
      frameHpMultBonus: 0,
      frameAntiHeal: 0,
      frameSlow: 0,
      radius: isCmd ? 0.72 : 0.5,
      critChance: isRanged ? syn.rangedCritChance : 0,
      critMult: isRanged ? syn.rangedCritMult : 1,
    };
  };

  result.push(makeUnit('commander', -0.9, 0));

  for (let i = 0; i < soldierCount; i++) {
    const row = Math.floor(i / 2);
    const col = i % 2 === 0 ? -1 : 1;
    const fwd = 0.85 - row * 1.15;
    const side = col * (1.0 + row * 0.25);
    result.push(makeUnit('soldier', fwd, side));
  }

  return result;
}

export function castBattleHorn(
  battle: BattleState,
  playerId: string,
  targetX: number,
  targetZ: number,
): CommandResult {
  const ctrl = battle.controls[playerId];
  if (!ctrl) return { ok: false, error: 'Игрок не участвует в бою.' };
  if (ctrl.hornUsed) return { ok: false, error: 'Боевой рог уже использован в этом раунде.' };

  const clamped = clampToArena(targetX, targetZ, BALANCE.arenaRadius - 2);
  ctrl.hornUsed = true;

  // Group living units by squad and pick up to 2 squads closest to target point
  const squads = new Map<string, { sumX: number; sumZ: number; count: number; units: UnitEntity[] }>();
  for (const u of battle.units) {
    if (!u.alive || u.playerId !== playerId) continue;
    let g = squads.get(u.squadUid);
    if (!g) {
      g = { sumX: 0, sumZ: 0, count: 0, units: [] };
      squads.set(u.squadUid, g);
    }
    g.sumX += u.x;
    g.sumZ += u.z;
    g.count += 1;
    g.units.push(u);
  }

  const ordered = [...squads.values()]
    .map((g) => ({
      units: g.units,
      dist: dist(g.sumX / g.count, g.sumZ / g.count, clamped.x, clamped.z),
    }))
    .sort((a, b) => a.dist - b.dist)
    .slice(0, BALANCE.hornMaxSquads);

  for (const entry of ordered) {
    for (const u of entry.units) {
      u.rallyTarget = { x: clamped.x, z: clamped.z };
      u.rallyTimer = BALANCE.hornDurationSec;
    }
  }

  battle.vfxQueue.push({
    type: 'horn',
    playerId,
    x: clamped.x,
    z: clamped.z,
    radius: 6,
    color: '#fbbf24',
  });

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
  const power = (BALANCE.guild.spellPowerMult[player.guildLevel] ?? 1) * syn.spellPowerMult;
  const clamped = clampToArena(targetX, targetZ, BALANCE.arenaRadius - 2);

  ctrl.spellChargesLeft -= 1;

  battle.vfxQueue.push({
    type: 'spell_cast',
    playerId: player.id,
    playerIndex: player.playerIndex,
    spellId: spell.id,
    x: clamped.x,
    z: clamped.z,
    radius: spell.radius,
    color: spell.color,
  });

  // Immediate hit/heal effects
  for (const u of battle.units) {
    if (!u.alive) continue;
    if (dist(u.x, u.z, clamped.x, clamped.z) > spell.radius) continue;

    if (u.playerId === player.id) {
      if (spell.healBase > 0) {
        healUnit(u, spell.healBase * power * syn.allHealMult);
      }
      if (spell.armorBuff > 0) {
        u.armorBuffAmount = Math.max(u.armorBuffAmount, spell.armorBuff * power);
        u.armorBuffTimer = Math.max(u.armorBuffTimer, spell.buffDuration);
      }
    } else {
      if (spell.damageBase > 0) {
        applyDamageToUnit(battle, u, spell.damageBase * power, null, false, false, [], new Map(), null);
      }
      if (spell.stunDuration > 0) {
        u.stunTimer = Math.max(u.stunTimer, spell.stunDuration);
      }
      if (spell.slowFactor > 0) {
        u.slowAmount = Math.max(u.slowAmount, spell.slowFactor);
        u.slowTimer = Math.max(u.slowTimer, spell.dotDuration);
      }
      if (spell.antiHeal > 0) {
        u.antiHealAmount = Math.max(u.antiHealAmount, spell.antiHeal);
        u.antiHealTimer = Math.max(u.antiHealTimer, spell.dotDuration);
      }
    }
  }

  // Persistent zone effect
  if (spell.dotDps > 0 && spell.dotDuration > 0) {
    battle.zones.push({
      id: `zone_${battle.zones.length}_${Math.round(battle.elapsedSec * 20)}`,
      playerId: player.id,
      playerIndex: player.playerIndex,
      kind: spell.faction === 'dark' ? 'meteor_burn' : 'plague',
      x: clamped.x,
      z: clamped.z,
      radius: spell.radius,
      remainingSec: spell.dotDuration,
      durationSec: spell.dotDuration,
      dps: spell.dotDps * power,
      slowFactor: spell.slowFactor,
      antiHeal: spell.antiHeal,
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

  // Quick unit/tower/castle lookups
  const unitById = new Map<string, UnitEntity>();
  const livingUnits: UnitEntity[] = [];
  const livingCommanders: UnitEntity[] = [];
  const squadsAlivePlayers = new Set<string>();

  for (const u of battle.units) {
    if (!u.alive) continue;
    unitById.set(u.id, u);
    livingUnits.push(u);
    squadsAlivePlayers.add(u.playerId);
    if (u.role === 'commander') livingCommanders.push(u);
  }

  // Reset per-frame aura bonuses
  for (const u of livingUnits) {
    u.frameArmorBonus = u.armorBuffTimer > 0 ? u.armorBuffAmount : 0;
    u.frameDmgMult = 1;
    u.frameAtkSpeedMult = 1;
    u.frameMoveSpeedMult = 1;
    u.frameLifestealBonus = 0;
    u.frameAoeMult = 1;
    u.frameCommanderBonus = 0;
    u.frameHpMultBonus = 0;
    u.frameAntiHeal = u.antiHealTimer > 0 ? u.antiHealAmount : 0;
    u.frameSlow = u.slowTimer > 0 ? u.slowAmount : 0;

    // Tick status timers
    if (u.stunTimer > 0) u.stunTimer = Math.max(0, u.stunTimer - dt);
    if (u.slowTimer > 0) u.slowTimer = Math.max(0, u.slowTimer - dt);
    if (u.antiHealTimer > 0) u.antiHealTimer = Math.max(0, u.antiHealTimer - dt);
    if (u.armorBuffTimer > 0) u.armorBuffTimer = Math.max(0, u.armorBuffTimer - dt);
    if (u.rallyTimer > 0) {
      u.rallyTimer = Math.max(0, u.rallyTimer - dt);
      if (u.rallyTimer === 0) u.rallyTarget = null;
    }

    // Light 4-synergy passive regen
    const syn = synMap.get(u.playerId);
    if (syn && syn.allRegenPct > 0) {
      healUnit(u, u.maxHp * syn.allRegenPct * dt);
    }

    // Poison DoT
    if (u.poisonTimer > 0) {
      u.poisonTimer = Math.max(0, u.poisonTimer - dt);
      applyDamageToUnit(battle, u, u.poisonDotDps * dt, null, true, false, players, playerMap, rng);
    }
  }

  // Apply Obelisk Seal relic bonuses near Obelisk
  for (const u of livingUnits) {
    const p = playerMap.get(u.playerId);
    if (!p || !p.globalRelics.includes('obelisk_seal')) continue;
    if (dist(u.x, u.z, map.obeliskPos.x, map.obeliskPos.z) <= map.obeliskCaptureRadius + 2) {
      u.frameDmgMult += 0.25;
      u.frameArmorBonus += 20;
    }
  }

  // Apply active Commander Auras (disabled automatically when commander is dead!)
  for (const cmd of livingCommanders) {
    if (!cmd.alive || cmd.auraRadius <= 0) continue;
    const r = cmd.auraRadius;
    const r2 = r * r;

    for (const u of livingUnits) {
      if (!u.alive) continue;
      const dx = u.x - cmd.x;
      const dz = u.z - cmd.z;
      if (dx * dx + dz * dz > r2) continue;

      if (u.playerId === cmd.playerId) {
        u.frameArmorBonus += cmd.auraArmor;
        u.frameDmgMult += cmd.auraDamageMult;
        u.frameAtkSpeedMult += cmd.auraAtkSpeedMult;
        u.frameMoveSpeedMult += cmd.auraMoveSpeedMult;
        u.frameLifestealBonus += cmd.auraLifesteal;
        u.frameAoeMult += cmd.auraAoeRadiusMult;
        u.frameCommanderBonus += cmd.auraCommanderBonus;
        u.frameHpMultBonus += cmd.auraHpMult;
        if (cmd.auraHealPerSec > 0) {
          healUnit(u, cmd.auraHealPerSec * dt);
        }
      } else {
        if (cmd.auraEnemyBurnDps > 0) {
          applyDamageToUnit(battle, u, cmd.auraEnemyBurnDps * dt, cmd, true, false, players, playerMap, rng);
        }
        if (cmd.auraEnemySlow > 0) {
          u.frameSlow = Math.max(u.frameSlow, cmd.auraEnemySlow);
        }
        if (cmd.auraEnemyAntiHeal > 0) {
          u.frameAntiHeal = Math.max(u.frameAntiHeal, cmd.auraEnemyAntiHeal);
        }
      }
    }

    // Commander periodic summon (Warlock branchB / Lich branchA)
    if (cmd.summonInterval > 0 && cmd.summonCount > 0 && cmd.summonKindSpawn) {
      cmd.summonTimer -= dt;
      if (cmd.summonTimer <= 0) {
        cmd.summonTimer = cmd.summonInterval;
        const p = playerMap.get(cmd.playerId);
        const hasStone = p?.globalRelics.includes('summoning_stone') ?? false;
        const sHp = Math.round(cmd.summonHp * (hasStone ? 1.5 : 1));
        const sDmg = Math.round(cmd.summonDamage * (hasStone ? 1.4 : 1));
        for (let i = 0; i < cmd.summonCount; i++) {
          spawnSummon(battle, cmd, cmd.summonKindSpawn, sHp, sDmg, rng);
        }
        battle.vfxQueue.push({
          type: 'summon',
          playerId: cmd.playerId,
          playerIndex: cmd.playerIndex,
          x: cmd.x,
          z: cmd.z,
          radius: 2.2,
          color: cmd.summonKindSpawn === 'imp' ? '#ff7043' : '#80cbc4',
        });
      }
    }

    // Sync minor aura maxHp boost gently
    if (cmd.auraHpMult > 0) {
      // handled in unit tick below
    }
  }

  // Smoothly reflect banner_of_fortitude HP aura
  for (const u of livingUnits) {
    if (!u.alive) continue;
    const targetMax = Math.round(u.baseMaxHp * (1 + u.frameHpMultBonus));
    if (targetMax !== u.maxHp) {
      const ratio = u.maxHp > 0 ? u.hp / u.maxHp : 1;
      u.maxHp = targetMax;
      u.hp = Math.min(u.maxHp, Math.max(1, Math.round(u.maxHp * ratio)));
    }
  }

  // Update Sudden Death shrinking ring
  if (battle.elapsedSec >= BALANCE.suddenDeathStartSec) {
    battle.suddenDeathActive = true;
    const progress = Math.min(
      1,
      (battle.elapsedSec - BALANCE.suddenDeathStartSec) /
        Math.max(1, BALANCE.battleDurationSec - BALANCE.suddenDeathStartSec),
    );
    battle.suddenDeathRadius =
      BALANCE.arenaRadius + 2 - progress * (BALANCE.arenaRadius + 2 - BALANCE.suddenDeathMinRadius);

    for (const u of livingUnits) {
      if (!u.alive) continue;
      if (Math.hypot(u.x, u.z) > battle.suddenDeathRadius) {
        applyDamageToUnit(battle, u, BALANCE.suddenDeathDps * dt, null, true, false, players, playerMap, rng);
      }
    }
  }

  // Update zones (fire / plague / meteor burn)
  for (let i = battle.zones.length - 1; i >= 0; i--) {
    const z = battle.zones[i];
    z.remainingSec -= dt;
    z.tickTimer -= dt;
    if (z.tickTimer <= 0) {
      z.tickTimer = 0.5;
      for (const u of livingUnits) {
        if (!u.alive || u.playerId === z.playerId) continue;
        if (dist(u.x, u.z, z.x, z.z) <= z.radius) {
          applyDamageToUnit(battle, u, z.dps * 0.5, null, true, false, players, playerMap, rng);
          if (z.slowFactor > 0) {
            u.slowAmount = Math.max(u.slowAmount, z.slowFactor);
            u.slowTimer = Math.max(u.slowTimer, 0.8);
          }
          if (z.antiHeal > 0) {
            u.antiHealAmount = Math.max(u.antiHealAmount, z.antiHeal);
            u.antiHealTimer = Math.max(u.antiHealTimer, 0.8);
          }
        }
      }
    }
    if (z.remainingSec <= 0) {
      battle.zones.splice(i, 1);
    }
  }

  // Update unit AI, movement, heals & attacks
  for (const u of livingUnits) {
    if (!u.alive) continue;
    if (u.stunTimer > 0) continue;

    // Cleric healing pulse
    if (u.healAmount > 0) {
      u.healTimer -= dt;
      if (u.healTimer <= 0) {
        const ally = findLowestHpAlly(livingUnits, u, u.healRadius);
        if (ally && ally.hp < ally.maxHp * 0.94) {
          u.healTimer = u.healCooldown;
          healUnit(ally, u.healAmount);
          const ds = battle.damageBySquad[u.squadUid];
          if (ds) ds.healing += Math.round(u.healAmount);
          battle.vfxQueue.push({
            type: 'heal_pulse',
            playerId: u.playerId,
            x: ally.x,
            z: ally.z,
            radius: 1.5,
            amount: Math.round(u.healAmount),
            color: '#4ade80',
          });
        } else {
          u.healTimer = 0.4;
        }
      }
    }

    const effSpeed = u.speed * u.frameMoveSpeedMult * (1 - Math.min(0.6, u.frameSlow));
    u.atkTimer = Math.max(0, u.atkTimer - dt * u.frameAtkSpeedMult);

    // Target acquisition
    const target = selectTarget(u, livingUnits, battle.towers, battle.castles, battle.suddenDeathActive, map);
    let desiredX = 0;
    let desiredZ = 0;
    let shouldMove = true;
    let isAttacking = false;

    if (u.rallyTarget && u.rallyTimer > 0) {
      // Battle Horn override — push strongly toward rally point unless already in melee attack range of an enemy
      const distRally = dist(u.x, u.z, u.rallyTarget.x, u.rallyTarget.z);
      if (distRally > 3.5) {
        desiredX = u.rallyTarget.x;
        desiredZ = u.rallyTarget.z;
      } else if (target) {
        const d = dist(u.x, u.z, target.x, target.z);
        if (d <= u.range + target.extraRadius) {
          shouldMove = false;
          isAttacking = true;
        } else {
          desiredX = target.x;
          desiredZ = target.z;
        }
      } else {
        shouldMove = false;
      }
    } else if (target) {
      u.targetId = target.id;
      const d = dist(u.x, u.z, target.x, target.z);
      if (d <= u.range + target.extraRadius) {
        shouldMove = false;
        isAttacking = true;
        u.facing = Math.atan2(target.x - u.x, target.z - u.z);
      } else {
        desiredX = target.x;
        desiredZ = target.z;
      }
    } else {
      const wp = getRouteWaypoint(u, map, battle.castles, battle.suddenDeathActive);
      const d = dist(u.x, u.z, wp.x, wp.z);
      if (d > 2.2) {
        desiredX = wp.x;
        desiredZ = wp.z;
      } else {
        shouldMove = false;
      }
    }

    if (shouldMove) {
      const dx = desiredX - u.x;
      const dz = desiredZ - u.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.01) {
        let dirX = dx / d;
        let dirZ = dz / d;

        // Soft separation from nearby units
        let sepX = 0;
        let sepZ = 0;
        for (const other of livingUnits) {
          if (!other.alive || other === u) continue;
          const ox = u.x - other.x;
          const oz = u.z - other.z;
          const od2 = ox * ox + oz * oz;
          const minDist = u.radius + other.radius + 0.15;
          if (od2 > 0.0001 && od2 < minDist * minDist) {
            const od = Math.sqrt(od2);
            const push = (minDist - od) / minDist;
            sepX += (ox / od) * push * 1.4;
            sepZ += (oz / od) * push * 1.4;
          }
        }

        dirX += sepX;
        dirZ += sepZ;
        const norm = Math.hypot(dirX, dirZ) || 1;
        u.vx = (dirX / norm) * effSpeed;
        u.vz = (dirZ / norm) * effSpeed;
        u.x += u.vx * dt;
        u.z += u.vz * dt;
        u.facing = Math.atan2(u.vx, u.vz);

        // Push outside obstacles and arena edge
        resolveObstaclesAndBounds(u, map);
      }
    } else {
      u.vx = 0;
      u.vz = 0;
    }

    if (isAttacking && target && u.atkTimer <= 0) {
      u.atkTimer = u.atkCooldown;
      u.attackSeq += 1;
      performUnitAttack(battle, u, target, livingUnits, players, playerMap, rng);
    }
  }

  // Towers shoot nearest enemy in range
  for (const tower of battle.towers) {
    if (!tower.alive) continue;
    tower.atkTimer = Math.max(0, tower.atkTimer - dt);
    if (tower.atkTimer > 0) continue;

    let nearest: UnitEntity | null = null;
    let bestD = tower.range;
    for (const u of livingUnits) {
      if (!u.alive || u.playerId === tower.playerId) continue;
      const d = dist(tower.x, tower.z, u.x, u.z);
      if (d <= bestD) {
        bestD = d;
        nearest = u;
      }
    }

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
        aoeRadius: 0,
        isCrit: false,
        color: '#fde047',
        poisonDps: 0,
        poisonDuration: 0,
        slowFactor: 0,
        antiHeal: 0,
        fireZoneDps: 0,
        fireZoneRadius: 0,
        fireZoneDuration: 0,
        siegeBonus: 0,
        commanderBonus: 0,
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

  // Update Center Obelisk capture & lightning strikes
  updateObelisk(battle, livingUnits, players, playerMap, dt);

  // Check round termination
  const aliveUnitPlayers = new Set<string>();
  for (const u of battle.units) {
    if (u.alive) aliveUnitPlayers.add(u.playerId);
  }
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
    if (unshieldedOtherCastles(survivor).length === 0) {
      battle.finished = true;
      battle.winnerSurvivorId = survivor;
    } else {
      if (battle.siegeRushTimer === null) battle.siegeRushTimer = 12.0;
      battle.siegeRushTimer -= dt;
      if (battle.siegeRushTimer <= 0) {
        battle.finished = true;
        battle.winnerSurvivorId = survivor;
      }
    }
  } else {
    battle.siegeRushTimer = null;
  }

  if (battle.elapsedSec >= BALANCE.battleDurationSec) {
    battle.finished = true;
    battle.winnerSurvivorId =
      aliveUnitPlayers.size === 1
        ? [...aliveUnitPlayers][0]
        : battle.obelisk.ownerPlayerId;
  }
}

function updateObelisk(
  battle: BattleState,
  livingUnits: UnitEntity[],
  players: PlayerState[],
  playerMap: Map<string, PlayerState>,
  dt: number,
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
    const captureMult = player?.globalRelics.includes('obelisk_seal') ? 1.35 : 1.0;

    if (ob.ownerPlayerId === pid) {
      ob.capturingPlayerId = null;
      ob.progress = 1;
    } else if (ob.capturingPlayerId === pid || ob.capturingPlayerId === null) {
      ob.capturingPlayerId = pid;
      ob.progress = Math.min(1, ob.progress + (dt / BALANCE.obeliskCaptureSec) * captureMult);
      if (ob.progress >= 1) {
        ob.ownerPlayerId = pid;
        ob.capturingPlayerId = null;
        ob.strikeTimer = 2.5; // quick first pulse reward for capturing!
      }
    } else {
      // Push back previous capturer
      ob.progress = Math.max(0, ob.progress - (dt / BALANCE.obeliskCaptureSec) * captureMult * 1.4);
      if (ob.progress <= 0) {
        ob.capturingPlayerId = pid;
      }
    }
  } else {
    ob.contested = false;
  }

  // Owned Obelisk periodically zaps all other alive castles and grants owner +2g
  if (ob.ownerPlayerId) {
    ob.strikeTimer -= dt;
    if (ob.strikeTimer <= 0) {
      ob.strikeTimer = BALANCE.obeliskStrikeIntervalSec;
      const owner = players.find((p) => p.id === ob.ownerPlayerId);

      // Award +2g up to round cap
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

function selectTarget(
  u: UnitEntity,
  livingUnits: UnitEntity[],
  towers: TowerEntity[],
  castles: CastleEntity[],
  suddenDeathActive: boolean,
  map: ArenaMap,
): SelectedTarget | null {
  const aggroRange = u.route === 'guard' && !suddenDeathActive ? 14.0 : 19.0;

  let bestCmd: UnitEntity | null = null;
  let bestCmdD = aggroRange;
  let bestUnit: UnitEntity | null = null;
  let bestUnitD = aggroRange;

  for (const e of livingUnits) {
    if (!e.alive || e.playerId === u.playerId) continue;
    const d = dist(u.x, u.z, e.x, e.z);
    if (u.prioritizeCommander && (e.role === 'commander' || e.classId === 'ranged') && d <= bestCmdD) {
      bestCmdD = d;
      bestCmd = e;
    }
    if (d <= bestUnitD) {
      bestUnitD = d;
      bestUnit = e;
    }
  }

  if (bestCmd) {
    return { kind: 'unit', id: bestCmd.id, x: bestCmd.x, z: bestCmd.z, extraRadius: bestCmd.radius, unit: bestCmd };
  }

  // If unit has a castle siege route and is already very close to enemy tower/castle, prioritize fighting defenders/structures
  if (bestUnit) {
    return { kind: 'unit', id: bestUnit.id, x: bestUnit.x, z: bestUnit.z, extraRadius: bestUnit.radius, unit: bestUnit };
  }

  // Otherwise check enemy structures in range (or any if on siege route / late rush)
  const structureAggro = u.route === 'guard' && !suddenDeathActive ? 0 : u.route === 'center' && !suddenDeathActive ? 10 : 80;
  let bestTower: TowerEntity | null = null;
  let bestTowerD = structureAggro;
  for (const t of towers) {
    if (!t.alive || t.playerId === u.playerId) continue;
    const d = dist(u.x, u.z, t.x, t.z);
    if (d <= bestTowerD) {
      bestTowerD = d;
      bestTower = t;
    }
  }

  let bestCastle: CastleEntity | null = null;
  let bestCastleD = structureAggro;
  for (const c of castles) {
    if (!c.alive || c.playerId === u.playerId || c.shieldActive) continue;
    const d = dist(u.x, u.z, c.x, c.z);
    if (d <= bestCastleD) {
      bestCastleD = d;
      bestCastle = c;
    }
  }

  // Prefer nearest tower on the way before castle
  if (bestTower && bestTowerD < bestCastleD + 5) {
    return { kind: 'tower', id: bestTower.id, x: bestTower.x, z: bestTower.z, extraRadius: 1.8, tower: bestTower };
  }
  if (bestCastle) {
    return { kind: 'castle', id: bestCastle.id, x: bestCastle.x, z: bestCastle.z, extraRadius: 3.0, castle: bestCastle };
  }

  // Fallback for center route units when Obelisk is already owned by someone else and no units around: push nearest unshielded enemy
  if (u.route === 'center' && dist(u.x, u.z, map.obeliskPos.x, map.obeliskPos.z) < map.obeliskCaptureRadius) {
    return null;
  }

  return null;
}

function getRouteWaypoint(u: UnitEntity, map: ArenaMap, castles: CastleEntity[], suddenDeathActive: boolean): Vec2 {
  if (suddenDeathActive) {
    return map.obeliskPos;
  }
  if (u.route === 'center') {
    return map.obeliskPos;
  }
  if (u.route === 'guard') {
    const own = map.corners[u.playerIndex];
    return { x: own.castlePos.x * 0.72, z: own.castlePos.z * 0.72 };
  }
  const { left, right } = getNeighborIndices(u.playerIndex, map.playerCount);
  const targetIdx = u.route === 'left' ? left : right;
  const targetCastle = castles.find((c) => c.playerIndex === targetIdx && c.alive && !c.shieldActive);
  if (targetCastle) {
    return { x: targetCastle.x, z: targetCastle.z };
  }
  return map.obeliskPos;
}

function performUnitAttack(
  battle: BattleState,
  u: UnitEntity,
  target: SelectedTarget,
  livingUnits: UnitEntity[],
  players: PlayerState[],
  playerMap: Map<string, PlayerState>,
  rng: SeededRng,
): void {
  const isCrit = u.critChance > 0 && rng.next() < u.critChance;
  const dmg = u.damage * u.frameDmgMult * (isCrit ? u.critMult : 1);
  const aoe = u.aoeRadius * u.frameAoeMult;
  const cmdBonus = u.commanderBonus + u.frameCommanderBonus;
  const ls = u.lifesteal + u.frameLifestealBonus;

  if (u.range > 3.2) {
    // Ranged projectile
    const kind: ProjectileEntity['kind'] =
      u.squadDefId === 'dark_bomber'
        ? 'bomb'
        : u.squadDefId === 'dark_warlock'
          ? 'fireball'
          : u.squadDefId === 'light_cleric'
            ? 'light'
            : u.squadDefId === 'undead_lich'
              ? 'fireball'
              : u.squadDefId === 'undead_crossbow'
                ? 'bolt'
                : 'arrow';
    const color =
      u.faction === 'light' ? '#fde047' : u.faction === 'dark' ? '#fb7185' : '#4ade80';

    const pSpeed = kind === 'bomb' ? 14 : 21;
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
      isCrit,
      color,
      poisonDps: u.poisonDps,
      poisonDuration: u.poisonDuration,
      slowFactor: u.slowFactor,
      antiHeal: u.antiHeal,
      fireZoneDps: u.fireZoneDps,
      fireZoneRadius: u.fireZoneRadius,
      fireZoneDuration: u.fireZoneDuration,
      siegeBonus: u.siegeBonus,
      commanderBonus: cmdBonus,
      lifesteal: ls,
      fromTower: false,
    });
    return;
  }

  // Melee instant impact
  if (target.kind === 'unit' && target.unit && target.unit.alive) {
    const tu = target.unit;
    const totalDmg = dmg * (tu.role === 'commander' ? 1 + cmdBonus : 1);
    const dealt = applyDamageToUnit(battle, tu, totalDmg, u, false, false, players, playerMap, rng, isCrit);
    if (ls > 0 && dealt > 0) healUnit(u, dealt * ls);
    if (u.stunDurationOnHit > 0 && tu.alive) {
      tu.stunTimer = Math.max(tu.stunTimer, u.stunDurationOnHit);
    }
    if (u.knockbackOnHit > 0 && tu.alive) {
      const dx = tu.x - u.x;
      const dz = tu.z - u.z;
      const d = Math.hypot(dx, dz) || 1;
      tu.x += (dx / d) * u.knockbackOnHit;
      tu.z += (dz / d) * u.knockbackOnHit;
    }
    if (u.poisonDps > 0 && tu.alive) {
      tu.poisonDotDps = Math.max(tu.poisonDotDps, u.poisonDps);
      tu.poisonTimer = Math.max(tu.poisonTimer, u.poisonDuration || 3.0);
    }
    if (aoe > 0) {
      for (const other of livingUnits) {
        if (!other.alive || other.playerId === u.playerId || other.id === tu.id) continue;
        if (dist(other.x, other.z, tu.x, tu.z) <= aoe) {
          applyDamageToUnit(battle, other, totalDmg * 0.55, u, false, false, players, playerMap, rng);
        }
      }
    }
  } else if (target.kind === 'tower' && target.tower && target.tower.alive) {
    target.tower.hp = Math.max(0, target.tower.hp - dmg * (1 + u.siegeBonus));
    if (target.tower.hp <= 0) {
      target.tower.alive = false;
      battle.vfxQueue.push({
        type: 'explosion',
        x: target.tower.x,
        z: target.tower.z,
        radius: 3.5,
        color: '#f97316',
      });
    }
  } else if (target.kind === 'castle' && target.castle && target.castle.alive) {
    applyDamageToCastle(battle, target.castle, dmg * (1 + u.siegeBonus) * 0.085);
  }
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
      t.hp = Math.max(0, t.hp - p.damage * (1 + p.siegeBonus));
      if (t.hp <= 0) {
        t.alive = false;
        battle.vfxQueue.push({ type: 'explosion', x: t.x, z: t.z, radius: 3.5, color: '#f97316' });
      }
    }
    return;
  }

  if (p.targetKind === 'castle') {
    const c = battle.castles.find((ca) => ca.id === p.targetId);
    if (c && c.alive) {
      applyDamageToCastle(battle, c, p.damage * (1 + p.siegeBonus) * 0.085);
    }
    return;
  }

  if (p.aoeRadius > 0) {
    for (const u of livingUnits) {
      if (!u.alive || u.playerId === p.playerId) continue;
      if (dist(u.x, u.z, p.targetX, p.targetZ) <= p.aoeRadius) {
        const dmg = p.damage * (u.role === 'commander' ? 1 + p.commanderBonus : 1);
        const dealt = applyDamageToUnit(battle, u, dmg, source, p.fromTower, p.fromTower, players, playerMap, rng, p.isCrit);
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
    const dmg = p.damage * (target.role === 'commander' ? 1 + p.commanderBonus : 1);
    const dealt = applyDamageToUnit(battle, target, dmg, source, p.fromTower, p.fromTower, players, playerMap, rng, p.isCrit);
    if (source && p.lifesteal > 0 && dealt > 0) healUnit(source, dealt * p.lifesteal);
    applyOnHitDebuffs(target, p);
  }
}

function applyOnHitDebuffs(u: UnitEntity, p: ProjectileEntity): void {
  if (!u.alive) return;
  if (p.poisonDps > 0) {
    u.poisonDotDps = Math.max(u.poisonDotDps, p.poisonDps);
    u.poisonTimer = Math.max(u.poisonTimer, p.poisonDuration || 3.5);
  }
  if (p.slowFactor > 0) {
    u.slowAmount = Math.max(u.slowAmount, p.slowFactor);
    u.slowTimer = Math.max(u.slowTimer, 2.5);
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
  isCrit: boolean = false,
): number {
  if (!target.alive || rawDamage <= 0) return 0;

  let dmg = rawDamage;
  if (isTowerHit && target.towerDmgTakenMult !== 1) {
    dmg *= target.towerDmgTakenMult;
  }
  const effectiveArmor = Math.max(0, target.armor + target.frameArmorBonus);
  const armorFactor = 100 / (100 + effectiveArmor);
  dmg *= armorFactor;

  target.hp -= dmg;

  if (attacker) {
    const stat = battle.damageBySquad[attacker.squadUid];
    if (stat) stat.damage += dmg;
  }

  // Emit crisp floating damage numbers for crits, commander hits, and impactful blows
  if (!isDotOrTower && (isCrit || target.role === 'commander' || dmg >= 28)) {
    battle.vfxQueue.push({
      type: 'damage_num',
      playerId: target.playerId,
      playerIndex: target.playerIndex,
      x: target.x,
      z: target.z,
      amount: Math.round(dmg),
      isCrit,
      color: isCrit ? '#fbbf24' : target.role === 'commander' ? '#fca5a5' : '#f8fafc',
    });
  }

  // Reflect melee/direct attack damage
  if (attacker && attacker.alive && !isDotOrTower && target.reflect > 0) {
    const refDmg = dmg * target.reflect;
    attacker.hp -= refDmg;
    const tStat = battle.damageBySquad[target.squadUid];
    if (tStat) tStat.damage += refDmg;
    if (attacker.hp <= 0) {
      handleUnitDeath(battle, attacker, players, playerMap, rng);
    }
  }

  if (target.hp <= 0) {
    if (attacker) {
      const aStat = battle.damageBySquad[attacker.squadUid];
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

  // Commander death rule: disable aura, branch, and commander artifact aura for entire squad!
  if (unit.role === 'commander') {
    for (const mate of battle.units) {
      if (mate.squadUid === unit.squadUid) {
        mate.commanderAlive = false;
      }
    }
    battle.vfxQueue.push({
      type: 'commander_died',
      playerId: unit.playerId,
      playerIndex: unit.playerIndex,
      x: unit.x,
      z: unit.z,
      radius: 3.0,
      color: '#f87171',
      text: 'Командир пал!',
    });
  }

  // Death explosion (Blood Tribute / Plague Shell)
  if (unit.deathExplodeRatio > 0 && unit.deathExplodeRadius > 0) {
    const boom = unit.maxHp * unit.deathExplodeRatio;
    for (const e of battle.units) {
      if (!e.alive || e.playerId === unit.playerId) continue;
      if (dist(e.x, e.z, unit.x, unit.z) <= unit.deathExplodeRadius) {
        e.hp -= boom;
        if (e.hp <= 0) {
          handleUnitDeath(battle, e, players, playerMap, rng);
        }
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

  // Undead 4-synergy: spawn skeleton on death
  if (unit.role !== 'summon') {
    const p = playerMap.get(unit.playerId);
    if (p) {
      const syn = computePlayerSynergies(p);
      if (syn.skeletonOnCommanderDeath > 0 && unit.role === 'commander') {
        spawnSummon(battle, unit, 'skeleton', 110, 17, rng);
      } else if (
        syn.skeletonOnSoldierDeathChance > 0 &&
        rng &&
        rng.next() < syn.skeletonOnSoldierDeathChance
      ) {
        spawnSummon(battle, unit, 'skeleton', 90, 14, rng);
      }
    }
  }
}

function applyDamageToCastle(battle: BattleState, castle: CastleEntity, amount: number): number {
  if (!castle.alive || castle.shieldActive || amount <= 0) return 0;

  const remainingCap = Math.max(0, BALANCE.maxRoundCastleDamage - castle.roundDamageTaken);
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

  if (castle.roundDamageTaken >= BALANCE.maxRoundCastleDamage - 0.001) {
    castle.shieldActive = true;
    battle.vfxQueue.push({
      type: 'castle_shield',
      playerId: castle.playerId,
      playerIndex: castle.playerIndex,
      x: castle.x,
      z: castle.z,
      radius: 5.5,
      color: '#60a5fa',
      text: 'ЩИТ (лимит -25)',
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

function spawnSummon(
  battle: BattleState,
  source: UnitEntity,
  kind: 'imp' | 'skeleton',
  hp: number,
  damage: number,
  rng: SeededRng | null,
): void {
  // Cap living summons per player to prevent unbounded O(N^2) late-round lag
  let livingSummons = 0;
  for (const u of battle.units) {
    if (u.alive && u.role === 'summon' && u.playerId === source.playerId) livingSummons++;
  }
  if (livingSummons >= 12) return;

  const ox = rng ? rng.range(-1.6, 1.6) : 0.8;
  const oz = rng ? rng.range(-1.6, 1.6) : -0.8;
  const unit: UnitEntity = {
    ...source,
    id: `sum_${battle.units.length}_${Math.round(battle.elapsedSec * 20)}`,
    role: 'summon',
    summonKind: kind,
    x: source.x + ox,
    z: source.z + oz,
    hp,
    maxHp: hp,
    baseMaxHp: hp,
    damage,
    armor: kind === 'skeleton' ? 8 : 4,
    range: 1.7,
    speed: kind === 'imp' ? 5.6 : 4.5,
    atkCooldown: 0.95,
    atkTimer: 0.3,
    aoeRadius: 0,
    healAmount: 0,
    auraRadius: 0,
    auraArmor: 0,
    auraDamageMult: 0,
    auraAtkSpeedMult: 0,
    auraMoveSpeedMult: 0,
    auraLifesteal: 0,
    auraAoeRadiusMult: 0,
    auraCommanderBonus: 0,
    auraHealPerSec: 0,
    auraEnemyBurnDps: 0,
    auraEnemySlow: 0,
    auraEnemyAntiHeal: 0,
    auraHpMult: 0,
    summonInterval: 0,
    summonTimer: 0,
    summonCount: 0,
    deathExplodeRatio: 0,
    deathExplodeRadius: 0,
    stunTimer: 0,
    poisonTimer: 0,
    slowTimer: 0,
    antiHealTimer: 0,
    armorBuffTimer: 0,
    alive: true,
    commanderAlive: true,
    radius: 0.42,
    critChance: 0,
    critMult: 1,
  };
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

function resolveObstaclesAndBounds(u: UnitEntity, map: ArenaMap): void {
  for (const obs of map.obstacles) {
    const dx = u.x - obs.x;
    const dz = u.z - obs.z;
    const minDist = obs.radius + u.radius;
    const d2 = dx * dx + dz * dz;
    if (d2 > 0.0001 && d2 < minDist * minDist) {
      const d = Math.sqrt(d2);
      u.x = obs.x + (dx / d) * minDist;
      u.z = obs.z + (dz / d) * minDist;
    }
  }
  const r = Math.hypot(u.x, u.z);
  const maxR = map.arenaRadius - 1.5;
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
    obelisk: {
      ownerPlayerId: battle.obelisk.ownerPlayerId,
      capturingPlayerId: battle.obelisk.capturingPlayerId,
      progress: Math.round(battle.obelisk.progress * 100) / 100,
      contested: battle.obelisk.contested,
    },
    units: battle.units
      .filter((u) => u.alive)
      .map((u) => ({
      id: u.id,
      playerId: u.playerId,
      playerIndex: u.playerIndex,
      squadUid: u.squadUid,
      squadDefId: u.squadDefId,
      branch: u.branch,
      mastery: u.mastery,
      artifactId: u.artifactId,
      faction: u.faction,
      classId: u.classId,
      role: u.role,
      summonKind: u.summonKind,
      x: Math.round(u.x * 100) / 100,
      z: Math.round(u.z * 100) / 100,
      facing: Math.round(u.facing * 100) / 100,
      hp: Math.round(u.hp),
      maxHp: Math.round(u.maxHp),
      alive: u.alive,
      commanderAlive: u.commanderAlive,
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
    damageStats: Object.values(battle.damageBySquad)
      .map((s) => ({ ...s, damage: Math.round(s.damage), healing: Math.round(s.healing) }))
      .sort((a, b) => b.damage - a.damage)
      .slice(0, 10),
    controls: Object.fromEntries(
      Object.entries(battle.controls).map(([pid, c]) => [pid, { ...c }]),
    ),
    events,
  };
}

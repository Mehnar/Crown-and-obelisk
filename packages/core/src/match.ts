import { BALANCE, PLAYER_COLORS } from '@crown/data';
import type { FactionId } from '@crown/data';
import {
  equipItemOnHero,
  generateDoctrineDraft,
  generateItemDraft,
  pickDraftArtifact,
  unequipItemFromHero,
} from './artifacts.js';
import { runBotBattleTick, runBotPlanning } from './bot.js';
import {
  BATTLE_DT,
  buildBattleFrame,
  castBattleHorn,
  castGuildSpell,
  createBattleState,
  stepBattle,
} from './combat.js';
import {
  calculateRoundIncome,
  chooseHeroEvolution,
  getFreeRepositionsMax,
  getFreeRerollsMax,
  moveHeroToBench,
  placeHeroOnSlot,
  setHeroRoute,
  upgradeFortifications,
  upgradeGuild,
  upgradeTownHall,
} from './economy.js';
import { generateArenaMap } from './map.js';
import { SeededRng } from './rng.js';
import {
  buyHeroFromShop,
  createInitialPool,
  rerollPlayerShop,
  returnShopToPool,
  rollShopSlots,
  sellPlayerHero,
} from './shop.js';
import { computePlayerSynergies } from './synergies.js';
import type {
  BattleCommand,
  BattleFrame,
  ClientSnapshot,
  CommandResult,
  GhostHeroSnapshot,
  MatchState,
  PlanningCommand,
  PlayerState,
  PublicEnemyView,
  RoundSummary,
} from './types.js';

export interface PlayerJoinConfig {
  id: string;
  name: string;
  isBot: boolean;
  faction?: FactionId;
}

const DEFAULT_FACTIONS: FactionId[] = ['light', 'dark', 'undead', 'light'];

export class MatchEngine {
  public state: MatchState;
  private rng: SeededRng;

  constructor(players: PlayerJoinConfig[], seed: number = Date.now()) {
    this.rng = new SeededRng(seed);
    const pool = createInitialPool();
    const map = generateArenaMap(players.length, 1);

    const playerStates: PlayerState[] = players.map((p, idx) => ({
      id: p.id,
      name: p.name,
      playerIndex: idx,
      color: PLAYER_COLORS[idx % PLAYER_COLORS.length],
      cosmeticFaction: p.faction ?? DEFAULT_FACTIONS[idx % DEFAULT_FACTIONS.length],
      isBot: p.isBot,
      connected: true,
      alive: true,
      hp: BALANCE.startingHp,
      gold: BALANCE.startingGold,
      townHallLevel: 1,
      fortificationsLevel: 1,
      guildLevel: 1,
      loseStreak: 0,
      ready: false,
      shop: rollShopSlots(pool, 1, this.rng),
      heroes: [],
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
    }));

    // Round 1 starts with a Doctrine Draft (1 of 3)!
    if (BALANCE.doctrineDraftRounds.includes(1)) {
      for (const p of playerStates) {
        p.pendingDraft = generateDoctrineDraft(p, this.rng);
      }
    }

    this.state = {
      seed,
      round: 1,
      phase: 'PLANNING',
      phaseTimerSec: BALANCE.planningDurationSec,
      playerCount: playerStates.length,
      players: playerStates,
      pool,
      map,
      battle: null,
      lastSummary: null,
      winnerId: null,
      uidCounter: 0,
    };
  }

  public getPlayer(playerId: string): PlayerState | undefined {
    return this.state.players.find((p) => p.id === playerId);
  }

  public applyPlanningCommand(playerId: string, cmd: PlanningCommand): CommandResult {
    if (this.state.phase !== 'PLANNING') {
      return { ok: false, error: 'Сейчас не фаза планирования.' };
    }
    const player = this.getPlayer(playerId);
    if (!player || !player.alive) {
      return { ok: false, error: 'Игрок не найден или выбыл.' };
    }

    switch (cmd.type) {
      case 'reroll_shop':
        return rerollPlayerShop(this.state, player, this.rng);
      case 'buy_hero':
        return buyHeroFromShop(this.state, player, cmd.shopIndex);
      case 'sell_hero':
        return sellPlayerHero(this.state, player, cmd.heroUid);
      case 'place_hero':
        return placeHeroOnSlot(player, cmd.heroUid, cmd.slotIndex);
      case 'move_to_bench':
        return moveHeroToBench(player, cmd.heroUid);
      case 'set_route':
        return setHeroRoute(player, cmd.heroUid, cmd.route);
      case 'choose_evolution':
        return chooseHeroEvolution(player, cmd.heroUid, cmd.star, cmd.branch);
      case 'upgrade_town_hall':
        return upgradeTownHall(player);
      case 'upgrade_fortifications':
        return upgradeFortifications(player);
      case 'upgrade_guild':
        return upgradeGuild(player);
      case 'pick_draft_artifact':
        return pickDraftArtifact(player, cmd.artifactId);
      case 'equip_item':
        return equipItemOnHero(player, cmd.heroUid, cmd.artifactId);
      case 'unequip_item':
        return unequipItemFromHero(player, cmd.heroUid);
      case 'set_ready':
        player.ready = cmd.ready;
        return { ok: true };
    }
  }

  public applyBattleCommand(playerId: string, cmd: BattleCommand): CommandResult {
    if (this.state.phase !== 'BATTLE' || !this.state.battle) {
      return { ok: false, error: 'Сейчас не фаза боя.' };
    }
    const player = this.getPlayer(playerId);
    if (!player || !player.alive) {
      return { ok: false, error: 'Игрок не найден или выбыл.' };
    }
    if (cmd.type === 'cast_horn') {
      return castBattleHorn(this.state.battle, playerId, cmd.x, cmd.z, cmd.targetId, cmd.targetKind);
    }
    return castGuildSpell(this.state.battle, player, cmd.x, cmd.z);
  }

  public runBotsPlanning(): void {
    if (this.state.phase !== 'PLANNING') return;
    for (const p of this.state.players) {
      if (p.isBot && p.alive && !p.ready) {
        runBotPlanning(this.state, p, (id, cmd) => this.applyPlanningCommand(id, cmd), this.rng);
      }
    }
  }

  public startBattleIfReady(): boolean {
    if (this.state.phase !== 'PLANNING') return false;
    const alive = this.state.players.filter((p) => p.alive);
    if (alive.length > 0 && alive.every((p) => p.ready)) {
      this.enterBattle();
      return true;
    }
    return false;
  }

  public tickPlanning(dt: number): boolean {
    if (this.state.phase !== 'PLANNING') return false;
    this.state.phaseTimerSec = Math.max(0, this.state.phaseTimerSec - dt);
    if (this.state.phaseTimerSec <= 0 || this.startBattleIfReady()) {
      if (this.state.phase === 'PLANNING') this.enterBattle();
      return true;
    }
    return false;
  }

  public enterBattle(): void {
    for (const p of this.state.players) {
      if (!p.alive) continue;
      if (p.pendingDraft && p.pendingDraft.options.length > 0) {
        pickDraftArtifact(p, p.pendingDraft.options[0]);
      }
      p.ready = false;
      for (const h of p.heroes) h.purchasedThisRound = false;
    }
    this.state.battle = createBattleState(this.state.round, this.state.players, this.state.map, this.rng);
    this.state.phase = 'BATTLE';
    this.state.phaseTimerSec = BALANCE.battleDurationSec;
  }

  public tickBattle(dt: number = BATTLE_DT): BattleFrame | null {
    if (this.state.phase !== 'BATTLE' || !this.state.battle) return null;

    for (const p of this.state.players) {
      if (p.isBot && p.alive) runBotBattleTick(this.state.battle, p);
    }

    stepBattle(this.state.battle, this.state.players, this.state.map, this.rng, dt);
    this.state.phaseTimerSec = Math.max(0, BALANCE.battleDurationSec - this.state.battle.elapsedSec);

    const frame = buildBattleFrame(this.state.battle);
    if (this.state.battle.finished) this.finishBattle();
    return frame;
  }

  private finishBattle(): void {
    const battle = this.state.battle!;
    const summary: RoundSummary = {
      round: this.state.round,
      survivorPlayerId: battle.winnerSurvivorId,
      obeliskOwnerId: battle.obelisk.ownerPlayerId,
      damageStats: Object.values(battle.damageByHero)
        .map((s) => ({ ...s, damage: Math.round(s.damage), healing: Math.round(s.healing) }))
        .sort((a, b) => b.damage - a.damage)
        .slice(0, 10),
      playerDeltas: [],
    };

    for (const p of this.state.players) {
      if (!p.alive) continue;

      p.lastRoundDeployment = p.heroes
        .filter((h) => h.slotIndex !== null)
        .map<GhostHeroSnapshot>((h) => ({
          uid: h.uid,
          defId: h.defId,
          star: h.star,
          slotIndex: h.slotIndex!,
          route: h.route,
          tier2Branch: h.tier2Branch,
          tier3Branch: h.tier3Branch,
          artifactId: h.artifactId,
        }));

      const castle = battle.castles.find((c) => c.playerId === p.id);
      const hpBefore = p.hp;
      const hpAfter = castle ? Math.max(0, Math.round(castle.hp)) : p.hp;
      const dmgTaken = Math.max(0, hpBefore - hpAfter);
      const obeliskGold = battle.obelisk.goldEarnedThisRound[p.id] ?? 0;

      p.hp = hpAfter;
      p.lastRoundDamageTaken = dmgTaken;
      p.lastRoundObeliskGold = obeliskGold;

      if (battle.winnerSurvivorId === p.id) p.loseStreak = 0;
      else p.loseStreak += 1;

      const income = calculateRoundIncome(p, obeliskGold);
      p.gold += income;
      p.lastRoundGoldEarned = income;

      const activeSynergies = computePlayerSynergies(p).activeList.filter(
        (s) => s.activeTierCount !== null,
      );

      let eliminated = false;
      if (p.hp <= 0) {
        p.alive = false;
        p.eliminatedAtRound = this.state.round;
        eliminated = true;
        returnShopToPool(this.state.pool, p.shop);
        for (const h of p.heroes) {
          const copies = Math.pow(BALANCE.mergeCount, h.star - 1);
          if (this.state.pool[h.defId] !== undefined) this.state.pool[h.defId] += copies;
        }
        p.heroes = [];
      }

      summary.playerDeltas.push({
        playerId: p.id,
        playerIndex: p.playerIndex,
        color: p.color,
        name: p.name,
        hpBefore,
        hpAfter,
        damageTaken: dmgTaken,
        goldEarned: income,
        obeliskGold,
        eliminated,
        activeSynergies,
      });
    }

    this.state.lastSummary = summary;
    this.state.battle = null;

    const alive = this.state.players.filter((p) => p.alive);
    if (alive.length <= 1) {
      this.state.phase = 'GAME_OVER';
      this.state.winnerId = alive[0]?.id ?? summary.survivorPlayerId ?? null;
      this.state.phaseTimerSec = 0;
    } else {
      this.state.phase = 'ROUND_SUMMARY';
      this.state.phaseTimerSec = BALANCE.roundSummarySec;
    }
  }

  public tickSummary(dt: number): boolean {
    if (this.state.phase !== 'ROUND_SUMMARY') return false;
    this.state.phaseTimerSec = Math.max(0, this.state.phaseTimerSec - dt);
    if (this.state.phaseTimerSec <= 0) {
      this.startNextPlanningRound();
      return true;
    }
    return false;
  }

  public startNextPlanningRound(): void {
    this.state.round += 1;
    this.state.map = generateArenaMap(this.state.playerCount, this.state.round);
    this.state.phase = 'PLANNING';
    this.state.phaseTimerSec = BALANCE.planningDurationSec;

    const isDoctrineRound = BALANCE.doctrineDraftRounds.includes(this.state.round);
    const isItemRound = BALANCE.itemDraftRounds.includes(this.state.round);

    for (const p of this.state.players) {
      if (!p.alive) continue;
      p.ready = false;
      p.freeRepositionsLeft = getFreeRepositionsMax(p);
      p.freeRerollsLeft = getFreeRerollsMax(p);
      returnShopToPool(this.state.pool, p.shop);
      p.shop = rollShopSlots(this.state.pool, p.townHallLevel, this.rng);
      if (isDoctrineRound) {
        p.pendingDraft = generateDoctrineDraft(p, this.rng);
      } else if (isItemRound) {
        p.pendingDraft = generateItemDraft(this.rng);
      }
    }
  }

  public getClientSnapshot(playerId: string): ClientSnapshot {
    const selfPlayer = this.getPlayer(playerId) ?? this.state.players[0];
    const selfSynergies = computePlayerSynergies(selfPlayer);

    const players: PublicEnemyView[] = this.state.players.map((p) => {
      const syn = computePlayerSynergies(p);
      return {
        id: p.id,
        name: p.name,
        playerIndex: p.playerIndex,
        color: p.color,
        cosmeticFaction: p.cosmeticFaction,
        isBot: p.isBot,
        connected: p.connected,
        alive: p.alive,
        hp: p.hp,
        gold: p.gold,
        townHallLevel: p.townHallLevel,
        fortificationsLevel: p.fortificationsLevel,
        guildLevel: p.guildLevel,
        ready: p.ready,
        heroCountOnField: p.heroes.filter((h) => h.slotIndex !== null).length,
        doctrines: p.doctrines,
        synergies: syn.activeList,
        lastRoundDeployment: p.lastRoundDeployment,
        eliminatedAtRound: p.eliminatedAtRound,
      };
    });

    return {
      round: this.state.round,
      phase: this.state.phase,
      phaseTimerSec: Math.ceil(this.state.phaseTimerSec),
      playerCount: this.state.playerCount,
      map: this.state.map,
      self: {
        ...selfPlayer,
        synergies: selfSynergies,
      },
      players,
      lastSummary: this.state.lastSummary,
      winnerId: this.state.winnerId,
      battleControls: this.state.battle
        ? Object.fromEntries(
            Object.entries(this.state.battle.controls).map(([pid, c]) => [pid, { ...c }]),
          )
        : null,
    };
  }
}

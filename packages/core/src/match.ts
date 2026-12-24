import { BALANCE, PLAYER_COLORS } from '@crown/data';
import {
  equipArtifactOnSquad,
  generateArtifactDraft,
  pickDraftArtifact,
  unequipArtifactFromSquad,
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
  chooseSquadBranch,
  getFreeRepositionsMax,
  moveSquadToBench,
  placeSquadOnSlot,
  setSquadRoute,
  upgradeFortifications,
  upgradeGuild,
  upgradeSquadMastery,
  upgradeTownHall,
} from './economy.js';
import { generateArenaMap } from './map.js';
import { SeededRng } from './rng.js';
import {
  buySquadFromShop,
  createInitialPool,
  rerollPlayerShop,
  returnShopToPool,
  rollShopSlots,
  sellPlayerSquad,
} from './shop.js';
import { computePlayerSynergies } from './synergies.js';
import type {
  BattleCommand,
  BattleFrame,
  ClientSnapshot,
  CommandResult,
  GhostSquadSnapshot,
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
}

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
      squads: [],
      globalRelics: [],
      artifactInventory: [],
      pendingDraft: null,
      freeRepositionsLeft: BALANCE.freeRepositionsPerRound,
      lastRoundGoldEarned: 0,
      lastRoundObeliskGold: 0,
      lastRoundDamageTaken: 0,
      lastRoundDeployment: [],
      eliminatedAtRound: null,
    }));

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

    // Give bots initial actions cleanly when ticked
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
      case 'buy_squad':
        return buySquadFromShop(this.state, player, cmd.shopIndex);
      case 'sell_squad':
        return sellPlayerSquad(this.state, player, cmd.squadUid);
      case 'place_squad':
        return placeSquadOnSlot(player, cmd.squadUid, cmd.slotIndex);
      case 'move_to_bench':
        return moveSquadToBench(player, cmd.squadUid);
      case 'set_route':
        return setSquadRoute(player, cmd.squadUid, cmd.route);
      case 'choose_branch':
        return chooseSquadBranch(player, cmd.squadUid, cmd.branch);
      case 'upgrade_mastery':
        return upgradeSquadMastery(player, cmd.squadUid);
      case 'upgrade_town_hall':
        return upgradeTownHall(player);
      case 'upgrade_fortifications':
        return upgradeFortifications(player);
      case 'upgrade_guild':
        return upgradeGuild(player);
      case 'pick_draft_artifact':
        return pickDraftArtifact(player, cmd.artifactId);
      case 'equip_artifact':
        return equipArtifactOnSquad(player, cmd.squadUid, cmd.artifactId);
      case 'unequip_artifact':
        return unequipArtifactFromSquad(player, cmd.squadUid);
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
      return castBattleHorn(this.state.battle, playerId, cmd.x, cmd.z);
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
      if (this.state.phase === 'PLANNING') {
        this.enterBattle();
      }
      return true;
    }
    return false;
  }

  public enterBattle(): void {
    // Auto-pick any unpicked artifact drafts so players don't lose a relic
    for (const p of this.state.players) {
      if (!p.alive) continue;
      if (p.pendingDraft && p.pendingDraft.length > 0) {
        pickDraftArtifact(p, p.pendingDraft[0]);
      }
      p.ready = false;
      // Clear purchasedThisRound flags after snapshots are locked
      for (const sq of p.squads) {
        sq.purchasedThisRound = false;
      }
    }

    this.state.battle = createBattleState(this.state.round, this.state.players, this.state.map, this.rng);
    this.state.phase = 'BATTLE';
    this.state.phaseTimerSec = BALANCE.battleDurationSec;
  }

  public tickBattle(dt: number = BATTLE_DT): BattleFrame | null {
    if (this.state.phase !== 'BATTLE' || !this.state.battle) return null;

    for (const p of this.state.players) {
      if (p.isBot && p.alive) {
        runBotBattleTick(this.state.battle, p);
      }
    }

    stepBattle(this.state.battle, this.state.players, this.state.map, this.rng, dt);
    this.state.phaseTimerSec = Math.max(0, BALANCE.battleDurationSec - this.state.battle.elapsedSec);

    const frame = buildBattleFrame(this.state.battle);

    if (this.state.battle.finished) {
      this.finishBattle();
    }

    return frame;
  }

  private finishBattle(): void {
    const battle = this.state.battle!;
    const summary: RoundSummary = {
      round: this.state.round,
      survivorPlayerId: battle.winnerSurvivorId,
      obeliskOwnerId: battle.obelisk.ownerPlayerId,
      damageStats: Object.values(battle.damageBySquad)
        .map((s) => ({ ...s, damage: Math.round(s.damage), healing: Math.round(s.healing) }))
        .sort((a, b) => b.damage - a.damage)
        .slice(0, 10),
      playerDeltas: [],
    };

    for (const p of this.state.players) {
      if (!p.alive) continue;

      // Save current deployment as public ghost snapshot for next round's planning
      p.lastRoundDeployment = p.squads
        .filter((s) => s.slotIndex !== null)
        .map<GhostSquadSnapshot>((s) => ({
          uid: s.uid,
          defId: s.defId,
          slotIndex: s.slotIndex!,
          route: s.route,
          branch: s.branch,
          mastery: s.mastery,
          artifactId: s.artifactId,
        }));

      const castle = battle.castles.find((c) => c.playerId === p.id);
      const hpBefore = p.hp;
      const hpAfter = castle ? Math.max(0, Math.round(castle.hp)) : p.hp;
      const dmgTaken = Math.max(0, hpBefore - hpAfter);
      const obeliskGold = battle.obelisk.goldEarnedThisRound[p.id] ?? 0;

      p.hp = hpAfter;
      p.lastRoundDamageTaken = dmgTaken;
      p.lastRoundObeliskGold = obeliskGold;

      // Update lose streak (if took damage or wasn't survivor)
      if (battle.winnerSurvivorId === p.id) {
        p.loseStreak = 0;
      } else {
        p.loseStreak += 1;
      }

      const income = calculateRoundIncome(p, obeliskGold);
      p.gold += income;
      p.lastRoundGoldEarned = income;

      let eliminated = false;
      if (p.hp <= 0) {
        p.alive = false;
        p.eliminatedAtRound = this.state.round;
        eliminated = true;
        // Return squads and shop back to shared pool
        returnShopToPool(this.state.pool, p.shop);
        for (const sq of p.squads) {
          if (this.state.pool[sq.defId] !== undefined) {
            this.state.pool[sq.defId] += 1;
          }
        }
        p.squads = [];
      }

      summary.playerDeltas.push({
        playerId: p.id,
        name: p.name,
        hpBefore,
        hpAfter,
        damageTaken: dmgTaken,
        goldEarned: income,
        obeliskGold,
        eliminated,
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

    const isDraftRound = BALANCE.artifactDraftRounds.includes(this.state.round);

    for (const p of this.state.players) {
      if (!p.alive) continue;
      p.ready = false;
      p.freeRepositionsLeft = getFreeRepositionsMax(p);
      returnShopToPool(this.state.pool, p.shop);
      p.shop = rollShopSlots(this.state.pool, p.townHallLevel, this.rng);
      if (isDraftRound) {
        p.pendingDraft = generateArtifactDraft(p, this.rng);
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
        isBot: p.isBot,
        connected: p.connected,
        alive: p.alive,
        hp: p.hp,
        gold: p.gold,
        townHallLevel: p.townHallLevel,
        fortificationsLevel: p.fortificationsLevel,
        guildLevel: p.guildLevel,
        ready: p.ready,
        squadCountOnField: p.squads.filter((s) => s.slotIndex !== null).length,
        globalRelics: p.globalRelics,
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

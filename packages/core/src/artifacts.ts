import { ARTIFACTS, ARTIFACT_MAP, CITADEL_MAP } from '@crown/data';
import type { SeededRng } from './rng.js';
import type { CommandResult, PendingDraft, PlayerState } from './types.js';

function getDraftCount(player?: PlayerState): number {
  const cf = player?.citadelFaction ?? 'light';
  return CITADEL_MAP[cf]?.draftOptionsCount ?? 3;
}

export function generateDoctrineDraft(player: PlayerState, rng: SeededRng): PendingDraft | null {
  const owned = new Set(player.doctrines);
  const avail = ARTIFACTS.filter((a) => a.kind === 'doctrine' && !owned.has(a.id));
  if (avail.length === 0) return generateItemDraft(rng, player);
  const options = rng.shuffle([...avail]).slice(0, getDraftCount(player)).map((a) => a.id);
  return { kind: 'doctrine', options };
}

export function generateItemDraft(rng: SeededRng, player?: PlayerState): PendingDraft {
  const avail = ARTIFACTS.filter((a) => a.kind === 'item');
  const options = rng.shuffle([...avail]).slice(0, getDraftCount(player)).map((a) => a.id);
  return { kind: 'item', options };
}

export function pickDraftArtifact(player: PlayerState, artifactId: string): CommandResult {
  if (!player.pendingDraft) {
    return { ok: false, error: 'Сейчас нет активного выбора.' };
  }
  if (!player.pendingDraft.options.includes(artifactId)) {
    return { ok: false, error: 'Этот вариант не входит в текущий выбор.' };
  }
  const def = ARTIFACT_MAP[artifactId];
  if (!def) {
    return { ok: false, error: 'Описание не найдено.' };
  }

  if (def.kind === 'doctrine') {
    if (!player.doctrines.includes(artifactId)) {
      player.doctrines.push(artifactId);
    }
    if (def.effects.freeRepositionBonus) {
      player.freeRepositionsLeft += def.effects.freeRepositionBonus;
    }
    if (def.effects.freeRerollsPerRound) {
      player.freeRerollsLeft += def.effects.freeRerollsPerRound;
    }
    if (def.effects.castleHpDelta) {
      player.hp = Math.max(1, player.hp + def.effects.castleHpDelta);
    }
    if (def.effects.instantGoldBonus) {
      player.gold += def.effects.instantGoldBonus;
    }
  } else {
    player.itemInventory.push(artifactId);
  }

  player.pendingDraft = null;
  return { ok: true };
}

export function equipItemOnHero(
  player: PlayerState,
  heroUid: string,
  artifactId: string,
): CommandResult {
  const hero = player.heroes.find((h) => h.uid === heroUid);
  if (!hero) return { ok: false, error: 'Герой не найден.' };

  const def = ARTIFACT_MAP[artifactId];
  if (!def || def.kind !== 'item') {
    return { ok: false, error: 'Можно надеть только предмет для героя.' };
  }

  const invIndex = player.itemInventory.indexOf(artifactId);
  if (invIndex === -1) {
    return { ok: false, error: 'Предмета нет в сумке.' };
  }

  if (hero.artifactId) {
    player.itemInventory.push(hero.artifactId);
  }
  player.itemInventory.splice(invIndex, 1);
  hero.artifactId = artifactId;
  return { ok: true };
}

export function unequipItemFromHero(player: PlayerState, heroUid: string): CommandResult {
  const hero = player.heroes.find((h) => h.uid === heroUid);
  if (!hero) return { ok: false, error: 'Герой не найден.' };
  if (!hero.artifactId) return { ok: true };

  player.itemInventory.push(hero.artifactId);
  hero.artifactId = null;
  return { ok: true };
}

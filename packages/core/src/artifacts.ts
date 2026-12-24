import { ARTIFACTS, ARTIFACT_MAP } from '@crown/data';
import type { SeededRng } from './rng.js';
import type { CommandResult, PlayerState } from './types.js';

export function generateArtifactDraft(player: PlayerState, rng: SeededRng): string[] {
  const ownedGlobals = new Set(player.globalRelics);
  const availableGlobals = ARTIFACTS.filter((a) => a.kind === 'global' && !ownedGlobals.has(a.id));
  const availableCommanders = ARTIFACTS.filter((a) => a.kind === 'commander');

  const draft: string[] = [];
  const shuffledGlobals = rng.shuffle([...availableGlobals]);
  const shuffledCommanders = rng.shuffle([...availableCommanders]);

  // Prefer a healthy mix: up to 2 globals + 1 commander (or reverse)
  const wantGlobals = rng.next() < 0.5 ? 2 : 1;
  for (let i = 0; i < wantGlobals && i < shuffledGlobals.length; i++) {
    draft.push(shuffledGlobals[i].id);
  }
  for (let i = 0; draft.length < 3 && i < shuffledCommanders.length; i++) {
    draft.push(shuffledCommanders[i].id);
  }
  // Fill any remainder from globals
  for (let i = wantGlobals; draft.length < 3 && i < shuffledGlobals.length; i++) {
    draft.push(shuffledGlobals[i].id);
  }

  return draft;
}

export function pickDraftArtifact(player: PlayerState, artifactId: string): CommandResult {
  if (!player.pendingDraft) {
    return { ok: false, error: 'Сейчас нет активного выбора артефакта.' };
  }
  if (!player.pendingDraft.includes(artifactId)) {
    return { ok: false, error: 'Этот артефакт не входит в текущий выбор.' };
  }
  const def = ARTIFACT_MAP[artifactId];
  if (!def) {
    return { ok: false, error: 'Артефакт не найден.' };
  }

  if (def.kind === 'global') {
    if (!player.globalRelics.includes(artifactId)) {
      player.globalRelics.push(artifactId);
    }
    if (def.effects.freeRepositionBonus) {
      player.freeRepositionsLeft += def.effects.freeRepositionBonus;
    }
  } else {
    player.artifactInventory.push(artifactId);
  }

  player.pendingDraft = null;
  return { ok: true };
}

export function equipArtifactOnSquad(
  player: PlayerState,
  squadUid: string,
  artifactId: string,
): CommandResult {
  const squad = player.squads.find((s) => s.uid === squadUid);
  if (!squad) return { ok: false, error: 'Отряд не найден.' };

  const def = ARTIFACT_MAP[artifactId];
  if (!def || def.kind !== 'commander') {
    return { ok: false, error: 'Можно экипировать только артефакт-ауру на Командира.' };
  }

  const invIndex = player.artifactInventory.indexOf(artifactId);
  if (invIndex === -1) {
    return { ok: false, error: 'Артефакта нет в инвентаре.' };
  }

  // Return currently equipped artifact back to inventory
  if (squad.artifactId) {
    player.artifactInventory.push(squad.artifactId);
  }
  player.artifactInventory.splice(invIndex, 1);
  squad.artifactId = artifactId;
  return { ok: true };
}

export function unequipArtifactFromSquad(player: PlayerState, squadUid: string): CommandResult {
  const squad = player.squads.find((s) => s.uid === squadUid);
  if (!squad) return { ok: false, error: 'Отряд не найден.' };
  if (!squad.artifactId) return { ok: true };

  player.artifactInventory.push(squad.artifactId);
  squad.artifactId = null;
  return { ok: true };
}

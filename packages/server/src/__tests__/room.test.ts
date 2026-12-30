import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { WebSocket } from 'ws';
import { GameRoom } from '../room.js';
import type { S2CMessage } from '../protocol.js';

function createMockSocket() {
  const messages: S2CMessage[] = [];
  const ws = {
    OPEN: 1,
    readyState: 1,
    send(raw: string) {
      messages.push(JSON.parse(raw) as S2CMessage);
    },
  } as unknown as WebSocket;
  return { ws, messages };
}

function createRoomWithHost(playerCount = 2, faction: 'light' | 'dark' | 'undead' | 'arcane' = 'light') {
  const hostId = 'p_host';
  const room = new GameRoom('ABCD', playerCount, hostId, 'Host', 'tok_host', faction);
  const hostSock = createMockSocket();
  room.attachClient({ ws: hostSock.ws, playerId: hostId, roomCode: 'ABCD', sessionToken: 'tok_host' });
  return { room, hostId, hostSock };
}

function addGuest(room: GameRoom, name = 'Guest', token = 'tok_guest', faction: 'light' | 'dark' | 'undead' | 'arcane' = 'dark') {
  const added = room.addHuman(name, token, faction);
  assert.ok(added, 'guest should be added');
  const sock = createMockSocket();
  room.attachClient({ ws: sock.ws, playerId: added.playerId, roomCode: 'ABCD', sessionToken: token });
  return { guestId: added.playerId, slotIndex: added.slotIndex, sock };
}

function finishMatch(room: GameRoom) {
  assert.ok(room.engine, 'engine should exist');
  room.stopLoop();
  room.engine.state.phase = 'GAME_OVER';
}

describe('GameRoom lobby ready & rematch flow', () => {
  it('blocks host start until guest is ready, then starts cleanly', () => {
    const { room, hostId } = createRoomWithHost(2, 'light');
    const { guestId } = addGuest(room, 'Alice', 'tok_alice', 'dark');

    const blockedErr = room.startMatch(hostId);
    assert.ok(blockedErr, 'startMatch should fail while guest is not ready');
    assert.match(blockedErr, /Не все игроки готовы/);
    assert.equal(room.engine, null);

    assert.equal(room.setLobbyReady(guestId, true), null);
    assert.equal(room.getLobbyState().slots[1].ready, true);

    assert.equal(room.startMatch(hostId), null);
    assert.ok(room.engine);
    room.stopLoop();

    const lobbyAfterStart = room.getLobbyState();
    assert.equal(lobbyAfterStart.started, true);
    assert.equal(lobbyAfterStart.slots[0].inLobby, false);
    assert.equal(lobbyAfterStart.slots[1].inLobby, false);
    assert.equal(lobbyAfterStart.slots[1].ready, false);
  });

  it('resets guest ready when changing faction, preserves ready for same faction', () => {
    const { room } = createRoomWithHost(2, 'light');
    const { guestId } = addGuest(room, 'Alice', 'tok_alice', 'dark');

    assert.equal(room.setLobbyReady(guestId, true), null);
    assert.equal(room.getLobbyState().slots[1].ready, true);

    // Picking the same faction keeps ready=true
    assert.equal(room.setFaction(guestId, 'dark'), null);
    assert.equal(room.getLobbyState().slots[1].ready, true);

    // Changing faction resets ready=false
    assert.equal(room.setFaction(guestId, 'undead'), null);
    const slot = room.getLobbyState().slots[1];
    assert.equal(slot.faction, 'undead');
    assert.equal(slot.ready, false);
  });

  it('rejects returnToLobby mid-match and allows it on GAME_OVER', () => {
    const { room, hostId } = createRoomWithHost(2, 'light');
    const { guestId } = addGuest(room, 'Alice', 'tok_alice', 'dark');
    assert.equal(room.setLobbyReady(guestId, true), null);
    assert.equal(room.startMatch(hostId), null);
    room.stopLoop();

    assert.equal(room.engine?.state.phase, 'PLANNING');
    const err = room.returnToLobby(guestId);
    assert.ok(err);
    assert.ok(room.engine);

    finishMatch(room);
    assert.equal(room.returnToLobby(guestId), null);
    assert.equal(room.engine, null);
    const lobby = room.getLobbyState();
    assert.equal(lobby.started, false);
    assert.equal(lobby.slots[0].inLobby, false);
    assert.equal(lobby.slots[1].inLobby, true);
    assert.equal(lobby.slots[1].ready, false);
  });

  it('guest returning first, changing faction and readying up is preserved when host returns', () => {
    const { room, hostId } = createRoomWithHost(2, 'light');
    const { guestId } = addGuest(room, 'Alice', 'tok_alice', 'dark');
    assert.equal(room.setLobbyReady(guestId, true), null);
    assert.equal(room.startMatch(hostId), null);
    finishMatch(room);

    // Guest returns first, switches faction, clicks ready
    assert.equal(room.returnToLobby(guestId), null);
    assert.equal(room.setFaction(guestId, 'arcane'), null);
    assert.equal(room.setLobbyReady(guestId, true), null);

    // Host returns afterward — guest's faction and ready state must stay intact
    assert.equal(room.returnToLobby(hostId), null);
    const lobby = room.getLobbyState();
    assert.equal(lobby.slots[0].inLobby, true);
    assert.equal(lobby.slots[1].inLobby, true);
    assert.equal(lobby.slots[1].faction, 'arcane');
    assert.equal(lobby.slots[1].ready, true);

    assert.equal(room.startMatch(hostId), null);
    room.stopLoop();
    const guestInNewMatch = room.engine?.getPlayer(guestId);
    assert.equal(guestInNewMatch?.citadelFaction, 'arcane');
  });

  it('host returning first cannot start until guest returns to lobby and readies up', () => {
    const { room, hostId } = createRoomWithHost(2, 'light');
    const { guestId } = addGuest(room, 'Alice', 'tok_alice', 'dark');
    assert.equal(room.setLobbyReady(guestId, true), null);
    assert.equal(room.startMatch(hostId), null);
    finishMatch(room);

    assert.equal(room.returnToLobby(hostId), null);
    const notInLobbyErr = room.startMatch(hostId);
    assert.ok(notInLobbyErr);
    assert.match(notInLobbyErr, /ещё не вернулся в лобби/);

    assert.equal(room.returnToLobby(guestId), null);
    const notReadyErr = room.startMatch(hostId);
    assert.ok(notReadyErr);
    assert.match(notReadyErr, /Не все игроки готовы/);

    assert.equal(room.setLobbyReady(guestId, true), null);
    assert.equal(room.startMatch(hostId), null);
    room.stopLoop();
  });

  it('disconnecting a ready guest clears ready and blocks start until removed or reconnected', () => {
    const { room, hostId } = createRoomWithHost(3, 'light');
    const { guestId, slotIndex, sock } = addGuest(room, 'Alice', 'tok_alice', 'dark');
    assert.equal(room.addBot(hostId), null);
    assert.equal(room.setLobbyReady(guestId, true), null);
    assert.equal(room.getLobbyState().slots[slotIndex].ready, true);

    room.detachSocket(sock.ws);
    const afterDisconnect = room.getLobbyState().slots[slotIndex];
    assert.equal(afterDisconnect.connected, false);
    assert.equal(afterDisconnect.ready, false);

    const offlineErr = room.startMatch(hostId);
    assert.ok(offlineErr);
    assert.match(offlineErr, /не в сети/);

    // Host can remove the disconnected player slot so the room isn't deadlocked
    assert.equal(room.toggleBot(hostId, slotIndex), null);
    const cleared = room.getLobbyState().slots[slotIndex];
    assert.equal(cleared.playerId, null);
    assert.equal(cleared.isBot, false);

    // Remaining slot is a bot, so host can start
    assert.equal(room.startMatch(hostId), null);
    room.stopLoop();
  });

  it('transfers host on explicit leave both mid-match and on GAME_OVER', () => {
    // Mid-match leave
    const r1 = createRoomWithHost(2, 'light');
    const g1 = addGuest(r1.room, 'Alice', 'tok_alice', 'dark');
    assert.equal(r1.room.setLobbyReady(g1.guestId, true), null);
    assert.equal(r1.room.startMatch(r1.hostId), null);
    r1.room.stopLoop();

    const leaveMid = r1.room.handleExplicitLeave(r1.hostId);
    assert.equal(leaveMid.shouldDestroy, false);
    assert.equal(r1.room.hostPlayerId, g1.guestId);
    assert.equal(r1.room.getLobbyState().slots[0].isBot, true);

    // GAME_OVER leave frees slot instead of turning departed host into a bot
    const r2 = createRoomWithHost(2, 'light');
    const g2 = addGuest(r2.room, 'Bob', 'tok_bob', 'undead');
    assert.equal(r2.room.setLobbyReady(g2.guestId, true), null);
    assert.equal(r2.room.startMatch(r2.hostId), null);
    finishMatch(r2.room);

    const leaveOver = r2.room.handleExplicitLeave(r2.hostId);
    assert.equal(leaveOver.shouldDestroy, false);
    assert.equal(r2.room.hostPlayerId, g2.guestId);
    const slot0 = r2.room.getLobbyState().slots[0];
    assert.equal(slot0.playerId, null);
    assert.equal(slot0.isBot, false);
    assert.equal(r2.room.getLobbyState().slots[1].ready, false);
  });

  it('supports solo + bots match start, return to lobby, faction switch, and restart', () => {
    const { room, hostId } = createRoomWithHost(2, 'light');
    assert.equal(room.addBot(hostId), null);
    assert.equal(room.getLobbyState().slots[1].isBot, true);
    assert.equal(room.getLobbyState().slots[1].ready, true);

    assert.equal(room.startMatch(hostId), null);
    finishMatch(room);

    assert.equal(room.returnToLobby(hostId), null);
    assert.equal(room.setFaction(hostId, 'arcane'), null);
    assert.equal(room.startMatch(hostId), null);
    room.stopLoop();
    assert.equal(room.engine?.getPlayer(hostId)?.citadelFaction, 'arcane');
  });
});

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { legacyUserIdForUser } = require('../../dist/utils/legacyBoxResponse');

const port = Number(process.env.PROJETO_MASTER_POMELO_PORT || 3010);

function encodeVarint(value) {
  const bytes = [];
  do {
    const byte = value & 0x7f;
    value >>>= 7;
    bytes.push(byte | (value ? 0x80 : 0));
  } while (value);
  return Buffer.from(bytes);
}

function request(socket, id, routeName, payload) {
  const route = Buffer.from(routeName);
  const message = Buffer.concat([
    Buffer.from([0]),
    encodeVarint(id),
    Buffer.from([route.length]),
    route,
    Buffer.from(JSON.stringify(payload))
  ]);
  const header = Buffer.alloc(4);
  header[0] = 4;
  header.writeUIntBE(message.length, 1, 3);

  return new Promise((resolve, reject) => {
    let buffered = Buffer.alloc(0);
    const timer = setTimeout(() => finish(new Error(`Pomelo timeout: ${routeName}`)), 5000);
    const onData = chunk => {
      buffered = Buffer.concat([buffered, chunk]);
      if (buffered.length < 4) return;
      const packetLength = buffered.readUIntBE(1, 3);
      if (buffered.length < packetLength + 4) return;
      const body = buffered.subarray(4, packetLength + 4);
      let offset = 1;
      let responseId = 0;
      let shift = 0;
      while (true) {
        const byte = body[offset++];
        responseId |= (byte & 0x7f) << shift;
        if (!(byte & 0x80)) break;
        shift += 7;
      }
      const marker = body[offset++];
      const response = JSON.parse(body.subarray(offset).toString('utf8'));
      if (responseId !== id) return finish(new Error(`Unexpected response id ${responseId}`));
      if (marker !== 0x30) return finish(new Error('Missing Pomelo JSON type marker'));
      finish(null, response);
    };
    const onError = error => finish(error);
    const finish = (error, value) => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onError);
      if (error) reject(error);
      else resolve(value);
    };

    socket.on('data', onData);
    socket.once('error', onError);
    socket.write(Buffer.concat([header, message]));
  });
}

function connect() {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, process.env.PROJETO_MASTER_POMELO_HOST || '127.0.0.1');
    socket.once('connect', () => resolve(socket));
    socket.once('error', reject);
  });
}

test('live Pomelo fastJoin selects a matching Minecraft version without reserving the room', async () => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const roomName = `Pomelo lifecycle fixture ${suffix}`;
  const otherRoomName = `Pomelo other-version fixture ${suffix}`;
  const sockets = [];
  const sessions = [];
  let host;
  let player;

  try {
    host = await prisma.user.create({
      data: { uid: `pomelo-room-host-${suffix}`, nickname: 'Host fixture' }
    });
    player = await prisma.user.create({
      data: { uid: `pomelo-room-player-${suffix}`, nickname: 'Player fixture' }
    });

    const createSession = user => prisma.userSession.create({
      data: {
        user_id: user.id,
        token: `pomelo-room-session-${randomUUID()}`,
        mcbox_key: `pomelo-room-mcbox-${randomUUID()}`,
        expires_at: new Date(Date.now() + 300_000)
      }
    });
    const hostSession = await createSession(host);
    const playerSession = await createSession(player);
    sessions.push(hostSession, playerSession);

    const hostSocket = await connect();
    sockets.push(hostSocket);
    const hostEntry = await request(hostSocket, 1, 'connector.entryHandler.entryV2', { token: hostSession.token });
    assert.equal(hostEntry.code, 200);
    const hostToken = await request(hostSocket, 2, 'lobby.lobbyHandler.returnToken', {
      userId: legacyUserIdForUser(host)
    });
    assert.equal(hostToken.code, 200);
    assert.ok(hostToken.authToken);

    const created = await request(hostSocket, 3, 'lobby.lobbyHandler.gameCreatedV2', {
      authToken: hostToken.authToken,
      uid: legacyUserIdForUser(host),
      name: roomName,
      gameMap: 'integration-map',
      maxPlayers: 4,
      gameMode: 1,
      newGameMode: 1,
      gameVer: '0.15.10.0'
    });
    assert.equal(created.code, 200);
    assert.ok(created.serverKey);
    assert.ok(created.gameId > 0);
    const expectedRoomHost = (hostSocket.localAddress || '').replace(/^::ffff:/i, '');
    assert.equal(created.udpIp, expectedRoomHost);
    assert.equal(created.udpPort, Number(process.env.GAME_ROOM_PORT || 19132));

    const otherVersion = await request(hostSocket, 4, 'lobby.lobbyHandler.gameCreatedV2', {
      authToken: hostToken.authToken,
      uid: legacyUserIdForUser(host),
      name: otherRoomName,
      gameMap: 'integration-map',
      maxPlayers: 4,
      gameMode: 1,
      newGameMode: 1,
      gameVer: '0.16.0.0'
    });
    assert.equal(otherVersion.code, 200);
    assert.ok(otherVersion.serverKey);

    const playerSocket = await connect();
    sockets.push(playerSocket);

    const entered = await request(playerSocket, 1, 'connector.entryHandler.entryV2', {
      token: playerSession.token
    });
    assert.equal(entered.code, 200);
    const playerToken = await request(playerSocket, 2, 'lobby.lobbyHandler.returnToken', {
      userId: legacyUserIdForUser(player)
    });
    assert.equal(playerToken.code, 200);
    assert.ok(playerToken.authToken);

    const noMatch = await request(playerSocket, 3, 'lobby.lobbyHandler.fastJoin', {
      matchVer: '9.9.9.9'
    });
    assert.equal(noMatch.code, 200);
    assert.equal(noMatch.game, null);

    const fastJoined = await request(playerSocket, 4, 'lobby.lobbyHandler.fastJoin', {
      matchVer: '0.15.10.0'
    });
    assert.equal(fastJoined.code, 200);
    assert.equal(fastJoined.game.name, roomName);
    assert.equal(fastJoined.game.gameVer, '0.15.10.0');
    assert.equal(fastJoined.game.udpIp, expectedRoomHost);
    assert.equal(fastJoined.game.udpPort, Number(process.env.GAME_ROOM_PORT || 19132));

    const beforeJoin = await prisma.game.findUnique({
      where: { game_id: created.serverKey },
      include: { players: true }
    });
    assert.equal(beforeJoin.players.length, 1);

    const joined = await request(playerSocket, 5, 'lobby.lobbyHandler.joinGameV2', {
      authToken: playerToken.authToken,
      uid: legacyUserIdForUser(player),
      gameId: fastJoined.game.gameId,
      gameVer: '0.15.10.0'
    });
    assert.deepEqual(
      { code: joined.code, available: joined.available, match: joined.match, deny: joined.deny },
      { code: 200, available: true, match: true, deny: false }
    );

    const game = await prisma.game.findUnique({
      where: { game_id: created.serverKey },
      include: { players: true }
    });
    assert.equal(game.players.length, 2);
    assert.equal(game.name, roomName);

    const unmatchedGame = await prisma.game.findUnique({
      where: { game_id: otherVersion.serverKey },
      include: { players: true }
    });
    assert.equal(unmatchedGame.players.length, 1);
  } finally {
    for (const socket of sockets) socket.destroy();
    if (host) {
      await prisma.game.deleteMany({ where: { creator_id: host.id, name: { in: [roomName, otherRoomName] } } });
    }
    const fixtureUserIds = [host?.id, player?.id].filter(Boolean);
    if (fixtureUserIds.length) {
      await prisma.gamePlayer.deleteMany({ where: { user_id: { in: fixtureUserIds } } });
      await prisma.userSession.deleteMany({ where: { id: { in: sessions.map(session => session.id) } } });
      await prisma.user.deleteMany({ where: { id: { in: fixtureUserIds } } });
    }
    await prisma.$disconnect();
  }
});

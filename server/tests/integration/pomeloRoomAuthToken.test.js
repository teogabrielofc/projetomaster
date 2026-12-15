const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');

process.env.ROOM_AUTH_TOKEN_SECRET = 'room-auth-integration-test-secret-32-bytes';
process.env.GAME_POMELO_PORT = '0';

const { startPomeloServer } = require('../../dist/pomeloServer');
const { verifyRoomAuthToken } = require('../../dist/services/roomAuthTokenService');
const { legacyUserIdForUser } = require('../../dist/utils/legacyBoxResponse');
const { legacyGameId } = require('../../dist/utils/legacyGameResponse');

function encodeVarint(value) {
  const bytes = [];
  do {
    const byte = value & 0x7f;
    value >>>= 7;
    bytes.push(byte | (value ? 0x80 : 0));
  } while (value);
  return Buffer.from(bytes);
}

function request(socket, id, route, payload) {
  const routeBytes = Buffer.from(route);
  const message = Buffer.concat([
    Buffer.from([0]),
    encodeVarint(id),
    Buffer.from([routeBytes.length]),
    routeBytes,
    Buffer.from(JSON.stringify(payload))
  ]);
  const header = Buffer.alloc(4);
  header[0] = 4;
  header.writeUIntBE(message.length, 1, 3);

  return new Promise((resolve, reject) => {
    let buffered = Buffer.alloc(0);
    const timer = setTimeout(() => finish(new Error(`Pomelo timeout: ${route}`)), 5000);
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

test('Pomelo room auth tokens require a live account session and protect all room mutations', async t => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const roomPrefix = `RoomAuthToken ${suffix}`;
  const sockets = [];
  const users = [];
  let server;
  let host;
  let guest;
  let other;
  let hostSession;
  let guestSession;
  let otherSession;

  const newSocket = async () => {
    const socket = net.connect(server.address().port, '127.0.0.1');
    sockets.push(socket);
    await once(socket, 'connect');
    return socket;
  };
  const makeUser = async nickname => {
    const user = await prisma.user.create({
      data: { uid: `room-auth-${nickname}-${suffix}`, nickname: `${nickname} fixture` }
    });
    users.push(user);
    return user;
  };
  const makeSession = (user, expiresAt = new Date(Date.now() + 300_000)) => prisma.userSession.create({
    data: {
      user_id: user.id,
      token: `room-auth-session-${randomUUID()}`,
      mcbox_key: `room-auth-mcbox-${randomUUID()}`,
      expires_at: expiresAt
    }
  });
  const enter = async (socket, session) => {
    const result = await request(socket, 1, 'connector.entryHandler.entryV2', { token: session.token });
    assert.equal(result.code, 200);
    return result;
  };
  const mint = async (socket, user, requestId = 2) => request(
    socket,
    requestId,
    'lobby.lobbyHandler.returnToken',
    { userId: legacyUserIdForUser(user) }
  );
  const createRoomPayload = (name, authToken) => ({
    ...(authToken ? { authToken } : {}),
    uid: legacyUserIdForUser(host),
    name,
    gameMap: 'room-auth-map',
    maxPlayers: 4,
    gameMode: 1,
    newGameMode: 1,
    gameVer: '0.15.10.0'
  });

  try {
    server = startPomeloServer();
    await once(server, 'listening');
    host = await makeUser('host');
    guest = await makeUser('guest');
    other = await makeUser('other');
    hostSession = await makeSession(host);
    guestSession = await makeSession(guest);
    otherSession = await makeSession(other);

    await t.test('returnToken rejects missing session, public UID, and mismatched userId', async () => {
      const anonymous = await newSocket();
      const noSession = await mint(anonymous, host);
      assert.equal(noSession.code, 401);
      assert.equal(noSession.authToken || '', '');

      const publicUid = await newSocket();
      await request(publicUid, 1, 'connector.entryHandler.entryV2', {
        uid: legacyUserIdForUser(host)
      });
      const publicResult = await mint(publicUid, host, 2);
      assert.equal(publicResult.code, 401);
      assert.equal(publicResult.authToken || '', '');

      const authenticated = await newSocket();
      await enter(authenticated, hostSession);
      const mismatch = await request(authenticated, 2, 'lobby.lobbyHandler.returnToken', {
        userId: legacyUserIdForUser(guest)
      });
      assert.equal(mismatch.code, 403);
      assert.equal(mismatch.authToken || '', '');

      const issued = await mint(authenticated, host, 3);
      assert.equal(issued.code, 200);
      assert.ok(issued.authToken);
      const claims = verifyRoomAuthToken(issued.authToken);
      assert.equal(claims.sub, host.id);
      assert.equal(claims.sid, hostSession.id);
    });

    await t.test('returnToken rejects expired and revoked sessions', async () => {
      const expiredSession = await makeSession(host, new Date(Date.now() - 60_000));
      const expiredSocket = await newSocket();
      await request(expiredSocket, 1, 'connector.entryHandler.entryV2', { token: expiredSession.token });
      const expiredResult = await mint(expiredSocket, host, 2);
      assert.equal(expiredResult.code, 401);

      const revokedSession = await makeSession(other);
      const revokedSocket = await newSocket();
      await enter(revokedSocket, revokedSession);
      await prisma.userSession.delete({ where: { id: revokedSession.id } });
      const revokedResult = await mint(revokedSocket, other, 2);
      assert.equal(revokedResult.code, 401);
    });

    await t.test('create and join reject absent, malformed, expired, and cross-session tokens without mutation', async () => {
      const room = await prisma.game.create({
        data: {
          game_id: `ROOMAUTH${suffix.replaceAll('-', '').slice(0, 20)}`,
          legacy_game_id: null,
          name: `${roomPrefix} join-target`,
          creator_id: host.id,
          game_mode: '1',
          game_ver: '0.15.10.0',
          max_players: 4,
          players: { create: { user_id: host.id, role: 'host' } }
        }
      });

      const unauthenticated = await newSocket();
      const beforeCreate = await prisma.game.count({ where: { name: { startsWith: roomPrefix } } });
      const noTokenCreate = await request(
        unauthenticated,
        1,
        'lobby.lobbyHandler.gameCreatedV2',
        createRoomPayload(`${roomPrefix} unauthenticated`)
      );
      assert.equal(noTokenCreate.code, 401);
      assert.equal(await prisma.game.count({ where: { name: { startsWith: roomPrefix } } }), beforeCreate);

      const hostSocket = await newSocket();
      await enter(hostSocket, hostSession);
      const hostTokenResponse = await mint(hostSocket, host, 2);
      assert.equal(hostTokenResponse.code, 200);
      const tampered = `${hostTokenResponse.authToken.slice(0, -1)}x`;
      const beforeTampered = await prisma.game.count({ where: { name: { startsWith: roomPrefix } } });
      const tamperedCreate = await request(
        hostSocket,
        3,
        'lobby.lobbyHandler.gameCreated',
        createRoomPayload(`${roomPrefix} tampered`, tampered)
      );
      assert.equal(tamperedCreate.code, 401);
      assert.equal(await prisma.game.count({ where: { name: { startsWith: roomPrefix } } }), beforeTampered);

      const expiredToken = jwt.sign({
        sub: host.id,
        sid: hostSession.id,
        purpose: 'room-auth',
        iss: 'projeto-master',
        aud: 'multiplayer-room',
        iat: Math.floor(Date.now() / 1000) - 120,
        exp: Math.floor(Date.now() / 1000) - 60
      }, process.env.ROOM_AUTH_TOKEN_SECRET, { algorithm: 'HS256' });
      const expiredCreate = await request(
        hostSocket,
        4,
        'lobby.lobbyHandler.gameCreatedV2',
        createRoomPayload(`${roomPrefix} expired`, expiredToken)
      );
      assert.equal(expiredCreate.code, 401);

      const guestSocket = await newSocket();
      await enter(guestSocket, guestSession);
      const beforeJoin = await prisma.gamePlayer.count({ where: { game_id: room.id, user_id: guest.id } });
      const missingJoin = await request(guestSocket, 2, 'lobby.lobbyHandler.joinGameV2', {
        gameId: legacyGameId(room.game_id)
      });
      assert.equal(missingJoin.code, 401);
      const crossSessionJoin = await request(guestSocket, 3, 'lobby.lobbyHandler.joinGame', {
        gameId: legacyGameId(room.game_id),
        authToken: hostTokenResponse.authToken
      });
      assert.equal(crossSessionJoin.code, 403);
      assert.equal(await prisma.gamePlayer.count({ where: { game_id: room.id, user_id: guest.id } }), beforeJoin);
    });

    await t.test('valid session-bound tokens create and join rooms through V2 and legacy aliases', async () => {
      const hostSocket = await newSocket();
      await enter(hostSocket, hostSession);
      const hostToken = await mint(hostSocket, host, 2);
      assert.equal(hostToken.code, 200);

      const created = await request(
        hostSocket,
        3,
        'lobby.lobbyHandler.gameCreatedV2',
        createRoomPayload(`${roomPrefix} valid-v2`, hostToken.authToken)
      );
      assert.equal(created.code, 200);
      assert.ok(created.serverKey);

      const guestSocket = await newSocket();
      await enter(guestSocket, guestSession);
      const guestToken = await mint(guestSocket, guest, 2);
      assert.equal(guestToken.code, 200);
      const joined = await request(guestSocket, 3, 'lobby.lobbyHandler.joinGameV2', {
        gameId: created.gameId,
        authToken: guestToken.authToken
      });
      assert.equal(joined.code, 200);
      assert.equal(joined.match, true);

      const aliasCreated = await request(
        hostSocket,
        4,
        'lobby.lobbyHandler.gameCreated',
        createRoomPayload(`${roomPrefix} valid-alias`, hostToken.authToken)
      );
      assert.equal(aliasCreated.code, 200);
      const aliasJoined = await request(guestSocket, 5, 'lobby.lobbyHandler.joinGame', {
        gameId: aliasCreated.gameId,
        authToken: guestToken.authToken
      });
      assert.equal(aliasJoined.code, 200);
      assert.equal(aliasJoined.match, true);
    });

    await t.test('leaveGame requires a live account session and only removes that session user', async () => {
      const hostSocket = await newSocket();
      await enter(hostSocket, hostSession);
      const hostToken = await mint(hostSocket, host, 2);
      const created = await request(
        hostSocket,
        3,
        'lobby.lobbyHandler.gameCreatedV2',
        createRoomPayload(`${roomPrefix} leave-auth`, hostToken.authToken)
      );
      assert.equal(created.code, 200);

      const guestSocket = await newSocket();
      await enter(guestSocket, guestSession);
      const guestToken = await mint(guestSocket, guest, 2);
      const joined = await request(guestSocket, 3, 'lobby.lobbyHandler.joinGameV2', {
        gameId: created.gameId,
        authToken: guestToken.authToken
      });
      assert.equal(joined.code, 200);

      const room = await prisma.game.findFirst({
        where: { name: `${roomPrefix} leave-auth` },
        select: { id: true }
      });
      assert.ok(room);

      const publicUidSocket = await newSocket();
      const publicEntry = await request(publicUidSocket, 1, 'connector.entryHandler.entryV2', {
        uid: legacyUserIdForUser(guest)
      });
      assert.equal(publicEntry.code, 200);
      const publicLeave = await request(publicUidSocket, 2, 'lobby.lobbyHandler.leaveGame', {
        gameId: created.gameId
      });
      assert.equal(publicLeave.code, 401);
      assert.equal(await prisma.gamePlayer.count({ where: { game_id: room.id, user_id: guest.id } }), 1);

      const authenticatedLeave = await request(guestSocket, 4, 'lobby.lobbyHandler.leaveGame', {
        gameId: created.gameId
      });
      assert.equal(authenticatedLeave.code, 200);
      assert.equal(await prisma.gamePlayer.count({ where: { game_id: room.id, user_id: guest.id } }), 0);
    });
  } finally {
    for (const socket of sockets) socket.destroy();
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      const userIds = users.map(user => user.id);
      const fixtureGames = await prisma.game.findMany({
        where: { name: { startsWith: roomPrefix } },
        select: { id: true }
      });
      const fixtureGameIds = fixtureGames.map(game => game.id);
      if (fixtureGameIds.length) {
        await prisma.gamePlayer.deleteMany({ where: { game_id: { in: fixtureGameIds } } });
        await prisma.game.deleteMany({ where: { id: { in: fixtureGameIds } } });
      }
      if (userIds.length) {
        await prisma.gamePlayer.deleteMany({ where: { user_id: { in: userIds } } });
        await prisma.userSession.deleteMany({ where: { user_id: { in: userIds } } });
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    } finally {
      await prisma.$disconnect();
    }
  }
});

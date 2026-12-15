const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

process.env.ROOM_AUTH_TOKEN_SECRET = 'lock-game-integration-test-secret-32-bytes';
const deployedPort = Number(process.env.PROJETO_MASTER_POMELO_PORT || 0);
if (!deployedPort) process.env.GAME_POMELO_PORT = '0';

const { startPomeloServer } = require('../../dist/pomeloServer');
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
    const finish = (error, value) => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onError);
      if (error) reject(error);
      else resolve(value);
    };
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

    socket.on('data', onData);
    socket.once('error', onError);
    socket.write(Buffer.concat([header, message]));
  });
}

test('Pomelo lockGame lets only the creator lock a room to its current players', async t => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const sockets = [];
  const users = [];
  const sessions = [];
  const createdGames = [];
  const extraRoomNames = [];
  let server;
  let game;

  const makeUser = async nickname => {
    const user = await prisma.user.create({
      data: { uid: `lock-game-${nickname}-${suffix}`, nickname: `${nickname} fixture` }
    });
    users.push(user);
    return user;
  };
  const makeSession = user => prisma.userSession.create({
    data: {
      user_id: user.id,
      token: `lock-game-session-${randomUUID()}`,
      mcbox_key: `lock-game-key-${randomUUID()}`,
      expires_at: new Date(Date.now() + 300_000)
    }
  }).then(session => {
    sessions.push(session);
    return session;
  });
  const newSocket = async session => {
    const socket = net.connect(deployedPort || server.address().port, '127.0.0.1');
    sockets.push(socket);
    await once(socket, 'connect');
    if (session) {
      const entry = await request(socket, 1, 'connector.entryHandler.entryV2', { token: session.token });
      assert.equal(entry.code, 200);
    }
    return socket;
  };

  try {
    if (!deployedPort) {
      server = startPomeloServer();
      await once(server, 'listening');
    }

    const host = await makeUser('host');
    const guest = await makeUser('guest');
    const outsider = await makeUser('outsider');
    const hostSession = await makeSession(host);
    const guestSession = await makeSession(guest);
    const outsiderSession = await makeSession(outsider);
    game = await prisma.game.create({
      data: {
        game_id: `LOCK${suffix.replaceAll('-', '').slice(0, 24)}`,
        legacy_game_id: null,
        name: `Lock game fixture ${suffix}`,
        creator_id: host.id,
        current_players: 2,
        max_players: 4,
        players: {
          create: [
            { user_id: host.id, role: 'host' },
            { user_id: guest.id, role: 'player' }
          ]
        }
      }
    });

    const anonymousSocket = await newSocket();
    const hostSocket = await newSocket(hostSession);
    const guestSocket = await newSocket(guestSession);
    const outsiderSocket = await newSocket(outsiderSession);
    const gameId = legacyGameId(game.game_id);
    let requestId = 2;
    const lockById = (socket, requestedGameId, lockValue, playerIds, extra = {}) => request(
      socket,
      requestId++,
      'lobby.lobbyHandler.lockGame',
      { gameId: requestedGameId, lock: lockValue, playerIds, ...extra }
    );
    const lock = (socket, lockValue, playerIds, extra = {}) =>
      lockById(socket, gameId, lockValue, playerIds, extra);
    const roomToken = async socket => {
      const result = await request(socket, requestId++, 'lobby.lobbyHandler.returnToken', {
        userId: legacyUserIdForUser(socket === guestSocket ? guest : outsider)
      });
      assert.equal(result.code, 200);
      return result.authToken;
    };
    const join = async (socket, token) => request(socket, requestId++, 'lobby.lobbyHandler.joinGameV2', {
      gameId,
      authToken: token
    });
    const readGame = () => prisma.game.findUnique({ where: { id: game.id } });

    await t.test('gameCreatedV2 persists and lists the explicit lock state', async () => {
      const hostToken = await request(hostSocket, requestId++, 'lobby.lobbyHandler.returnToken', {
        userId: legacyUserIdForUser(host)
      });
      assert.equal(hostToken.code, 200);

      const created = await request(hostSocket, requestId++, 'lobby.lobbyHandler.gameCreatedV2', {
        authToken: hostToken.authToken,
        name: `Initially locked ${suffix}`,
        gameMap: 'lock-map',
        gameMode: 1,
        newGameMode: 1,
        gameVer: '0.15.10.0',
        maxPlayers: 4,
        locked: 1
      });
      assert.equal(created.code, 200);
      const stored = await prisma.game.findUnique({ where: { game_id: created.serverKey } });
      assert.ok(stored);
      createdGames.push(stored);
      assert.equal(created.gameId, stored.legacy_game_id);
      assert.ok(created.gameId >= 1_000_000_000);
      assert.equal(stored.locked, 1);
      assert.deepEqual(stored.locked_player_ids, []);

      const listing = await request(hostSocket, requestId++, 'lobby.lobbyHandler.gameList', {
        gameVer: '0.15.10.0',
        size: 50
      });
      const listed = listing.games.find(candidate => candidate.gameId === created.gameId);
      assert.equal(listed.locked, 1);

      const unlocked = await lockById(hostSocket, created.gameId, 0, '');
      assert.equal(unlocked.code, 200, 'the persistent numeric ID must resolve to the created room');
      assert.equal((await prisma.game.findUnique({ where: { id: stored.id } })).locked, 0);
    });

    await t.test('public UID and non-creator sessions cannot change room access', async () => {
      const unauthenticated = await lock(anonymousSocket, 1, String(legacyUserIdForUser(guest)), {
        uid: legacyUserIdForUser(host)
      });
      assert.equal(unauthenticated.code, 401);

      const nonCreator = await lock(guestSocket, 1, String(legacyUserIdForUser(guest)));
      assert.equal(nonCreator.code, 403);
      assert.equal((await readGame()).locked, 0);
      assert.deepEqual((await readGame()).locked_player_ids, []);
    });

    await t.test('invalid flags and malformed player ID lists do not mutate the room', async () => {
      for (const value of [-1, 2, 0.5, '1', null, true]) {
        const result = await lock(hostSocket, value, '');
        assert.equal(result.code, 400, `lock ${String(value)} must be rejected`);
      }
      for (const playerIds of ['x', '1,,2', '1.5', '0', '2147483648', ',']) {
        const result = await lock(hostSocket, 1, playerIds);
        assert.equal(result.code, 400, `playerIds ${playerIds} must be rejected`);
      }
      const textualGameId = await lockById(hostSocket, String(gameId), 0, '');
      assert.equal(textualGameId.code, 400, 'gameId must use the integer JSON type sent by the APK');
      assert.equal((await readGame()).locked, 0);
      assert.deepEqual((await readGame()).locked_player_ids, []);
    });

    await t.test('creator locks only the currently joined player IDs; outsiders are refused', async () => {
      const guestId = legacyUserIdForUser(guest);
      const outsiderId = legacyUserIdForUser(outsider);
      const result = await lock(hostSocket, 1, `${guestId},${outsiderId}`);

      assert.equal(result.code, 200);
      assert.equal((await readGame()).locked, 1);
      assert.deepEqual((await readGame()).locked_player_ids, [guestId]);

      const outsiderJoin = await join(outsiderSocket, await roomToken(outsiderSocket));
      assert.equal(outsiderJoin.code, 200);
      assert.equal(outsiderJoin.match, false);
      assert.equal(outsiderJoin.deny, true);
      assert.equal(await prisma.gamePlayer.count({ where: { game_id: game.id, user_id: outsider.id } }), 0);
    });

    await t.test('a whitelisted current player can re-enter and the creator can unlock', async () => {
      await prisma.gamePlayer.deleteMany({ where: { game_id: game.id, user_id: guest.id } });
      await prisma.game.update({ where: { id: game.id }, data: { current_players: 1 } });

      const guestJoin = await join(guestSocket, await roomToken(guestSocket));
      assert.equal(guestJoin.code, 200);
      assert.equal(guestJoin.match, true);
      assert.equal(await prisma.gamePlayer.count({ where: { game_id: game.id, user_id: guest.id } }), 1);

      const unlocked = await lock(hostSocket, 0, '');
      assert.equal(unlocked.code, 200);
      assert.equal((await readGame()).locked, 0);
      assert.deepEqual((await readGame()).locked_player_ids, []);

      const outsiderJoin = await join(outsiderSocket, await roomToken(outsiderSocket));
      assert.equal(outsiderJoin.code, 200);
      assert.equal(outsiderJoin.match, true);
    });

    await t.test('resolves a legacy room even when it is older than the newest 100 active rooms', async () => {
      const target = await prisma.game.create({
        data: {
          game_id: `LEGACY876543210${suffix.replaceAll('-', '').slice(0, 8)}`,
          legacy_game_id: null,
          name: `Old legacy target ${suffix}`,
          creator_id: host.id,
          created_at: new Date(Date.now() - 86_400_000)
        }
      });
      createdGames.push(target);
      extraRoomNames.push(`Recent legacy decoy ${suffix}`);
      await prisma.game.createMany({
        data: Array.from({ length: 110 }, (_, index) => ({
          game_id: `DECOY${String(index + 1).padStart(3, '0')}FIX${suffix.replaceAll('-', '').replace(/[0-9]/g, '')}`,
          legacy_game_id: null,
          name: `Recent legacy decoy ${suffix} ${index}`,
          creator_id: host.id,
          created_at: new Date()
        }))
      });

      assert.equal(legacyGameId(target.game_id), 876543210);
      const response = await lockById(hostSocket, 876543210, 1, '');

      assert.equal(response.code, 200);
      assert.equal((await prisma.game.findUnique({ where: { id: target.id } })).locked, 1);
    });

    await t.test('does not mutate either room when legacy IDs collide', async () => {
      const collidingRooms = await Promise.all(['A', 'B'].map(suffixPart => prisma.game.create({
        data: {
          game_id: `COLLIDE987654321${suffixPart}${suffix.replaceAll('-', '').slice(0, 8)}`,
          legacy_game_id: null,
          name: `Colliding legacy room ${suffix} ${suffixPart}`,
          creator_id: host.id
        }
      })));
      const numericKeyRoom = await prisma.game.create({
        data: {
          game_id: '987654321',
          legacy_game_id: null,
          name: `Numeric-key legacy collision ${suffix}`,
          creator_id: host.id,
          status: 'finished'
        }
      });
      collidingRooms.push(numericKeyRoom);
      createdGames.push(...collidingRooms);

      assert.deepEqual(collidingRooms.map(room => legacyGameId(room.game_id)), [987654321, 987654321, 987654321]);
      const response = await lockById(hostSocket, 987654321, 1, '');

      assert.equal(response.code, 404);
      const states = await prisma.game.findMany({
        where: { id: { in: collidingRooms.map(room => room.id) } },
        select: { locked: true }
      });
      assert.deepEqual(states, [{ locked: 0 }, { locked: 0 }, { locked: 0 }]);
    });

    await t.test('a finished numeric key cannot shadow the sole active legacy match', async () => {
      const activeRoom = await prisma.game.create({
        data: {
          game_id: `ACTIVE876543219${suffix.replaceAll('-', '').replace(/[0-9]/g, '')}`,
          legacy_game_id: null,
          name: `Active legacy collision ${suffix}`,
          creator_id: host.id
        }
      });
      const finishedNumericKeyRoom = await prisma.game.create({
        data: {
          game_id: '876543219',
          legacy_game_id: null,
          name: `Finished numeric key collision ${suffix}`,
          creator_id: host.id,
          status: 'finished'
        }
      });
      createdGames.push(activeRoom, finishedNumericKeyRoom);

      assert.equal(legacyGameId(activeRoom.game_id), 876543219);
      const response = await lockById(hostSocket, 876543219, 1, '');

      assert.equal(response.code, 404);
      const states = await prisma.game.findMany({
        where: { id: { in: [activeRoom.id, finishedNumericKeyRoom.id] } },
        select: { locked: true }
      });
      assert.deepEqual(states, [{ locked: 0 }, { locked: 0 }]);
    });
  } finally {
    for (const socket of sockets) socket.destroy();
    if (server?.listening) {
      await new Promise(resolve => server.close(resolve));
    }
    if (game) await prisma.game.deleteMany({ where: { id: game.id } });
    if (createdGames.length) {
      await prisma.game.deleteMany({ where: { id: { in: createdGames.map(created => created.id) } } });
    }
    if (extraRoomNames.length) {
      await prisma.game.deleteMany({
        where: { creator_id: users[0]?.id, name: { startsWith: extraRoomNames[0] } }
      });
    }
    if (sessions.length) {
      await prisma.userSession.deleteMany({ where: { id: { in: sessions.map(session => session.id) } } });
    }
    if (users.length) {
      await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } });
    }
    await prisma.$disconnect();
  }
});

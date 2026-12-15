const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { legacyUserIdForUser } = require('../../dist/utils/legacyBoxResponse');
const { legacyGameId } = require('../../dist/utils/legacyGameResponse');

const port = Number(process.env.PROJETO_MASTER_POMELO_PORT || 3010);
const hostName = process.env.PROJETO_MASTER_POMELO_HOST || '127.0.0.1';
const routeName = 'lobby.lobbyHandler.enterGame';

function encodeVarint(value) {
  const bytes = [];
  do {
    const byte = value & 0x7f;
    value >>>= 7;
    bytes.push(byte | (value ? 0x80 : 0));
  } while (value);
  return Buffer.from(bytes);
}

function connect() {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, hostName);
    socket.once('connect', () => resolve(socket));
    socket.once('error', reject);
  });
}

function request(socket, id, route, payload) {
  const routeBuffer = Buffer.from(route);
  const message = Buffer.concat([
    Buffer.from([0]),
    encodeVarint(id),
    Buffer.from([routeBuffer.length]),
    routeBuffer,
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

test('Pomelo enterGame starts a room only for its authenticated creator', async t => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const sockets = [];
  const users = [];
  const sessions = [];
  let game;
  let requestId = 1;

  const createUser = async name => {
    const user = await prisma.user.create({
      data: { uid: `enter-game-${name}-${suffix}`, nickname: `${name} fixture` }
    });
    users.push(user);
    return user;
  };
  const createSession = async user => {
    const session = await prisma.userSession.create({
      data: {
        user_id: user.id,
        token: `enter-game-token-${randomUUID()}`,
        mcbox_key: `enter-game-key-${randomUUID()}`,
        expires_at: new Date(Date.now() + 60_000)
      }
    });
    sessions.push(session);
    return session;
  };
  const newSocket = async session => {
    const socket = await connect();
    sockets.push(socket);
    if (session) {
      const entry = await request(socket, requestId++, 'connector.entryHandler.entryV2', {
        token: session.token
      });
      assert.equal(entry.code, 200);
    }
    return socket;
  };
  const payloadForRoom = () => ({
    gameId: legacyGameId(game.game_id),
    ups: 3,
    mpUserName: 'HostAccount',
    nickName: 'Host Minecraft',
    clientId: 'minecraft-client-host',
    vipIsExpire: true,
    vipLevel: 0
  });
  const gameSnapshot = () => prisma.game.findUnique({
    where: { id: game.id },
    select: { status: true, current_players: true }
  });

  try {
    const host = await createUser('host');
    const guest = await createUser('guest');
    game = await prisma.game.create({
      data: {
        game_id: `ENTER${suffix.replaceAll('-', '').slice(0, 20)}`,
        legacy_game_id: null,
        name: `Enter game fixture ${suffix}`,
        creator_id: host.id,
        current_players: 1,
        max_players: 4,
        players: { create: [{ user_id: host.id, role: 'host' }] }
      }
    });

    await t.test('public UID and unauthenticated socket cannot start the room', async () => {
      const socket = await newSocket();
      const response = await request(socket, requestId++, routeName, {
        ...payloadForRoom(),
        uid: legacyUserIdForUser(host)
      });

      assert.equal(response.code, 401);
      assert.deepEqual(await gameSnapshot(), { status: 'waiting', current_players: 1 });
    });

    await t.test('authenticated non-creator cannot start the room', async () => {
      const socket = await newSocket(await createSession(guest));
      const response = await request(socket, requestId++, routeName, {
        ...payloadForRoom()
      });

      assert.equal(response.code, 403);
      assert.deepEqual(await gameSnapshot(), { status: 'waiting', current_players: 1 });
    });

    await t.test('creator starts the room and an authenticated guest joins it while playing', async () => {
      const socket = await newSocket(await createSession(host));
      const start = await request(socket, requestId++, routeName, {
        ...payloadForRoom()
      });
      const repeated = await request(socket, requestId++, routeName, {
        ...payloadForRoom()
      });

      assert.equal(start.code, 200);
      assert.equal(repeated.code, 200);
      assert.deepEqual(await gameSnapshot(), { status: 'playing', current_players: 1 });

      const guestSocket = await newSocket(await createSession(guest));
      const token = await request(
        guestSocket,
        requestId++,
        'lobby.lobbyHandler.returnToken',
        { userId: legacyUserIdForUser(guest) }
      );
      assert.equal(token.code, 200);
      assert.equal(typeof token.authToken, 'string');
      assert.ok(token.authToken.length > 0);

      const joined = await request(
        guestSocket,
        requestId++,
        'lobby.lobbyHandler.joinGameV2',
        { gameId: legacyGameId(game.game_id), authToken: token.authToken }
      );
      assert.equal(joined.code, 200);
      assert.equal(joined.match, true);
      assert.equal(joined.deny, false);
      assert.deepEqual(await gameSnapshot(), { status: 'playing', current_players: 2 });
      assert.ok(await prisma.gamePlayer.findFirst({ where: { game_id: game.id, user_id: guest.id } }));

      await prisma.gamePlayer.deleteMany({ where: { game_id: game.id, user_id: guest.id } });
      await prisma.game.update({ where: { id: game.id }, data: { status: 'finished', current_players: 1 } });
      const endedRoom = await request(
        guestSocket,
        requestId++,
        'lobby.lobbyHandler.joinGameV2',
        { gameId: legacyGameId(game.game_id), authToken: token.authToken }
      );
      assert.equal(endedRoom.code, 200);
      assert.equal(endedRoom.match, false);
      assert.deepEqual(await gameSnapshot(), { status: 'finished', current_players: 1 });
      assert.equal(await prisma.gamePlayer.findFirst({ where: { game_id: game.id, user_id: guest.id } }), null);
    });
  } finally {
    for (const socket of sockets) socket.destroy();
    if (game) await prisma.game.deleteMany({ where: { id: game.id } });
    if (sessions.length) {
      await prisma.userSession.deleteMany({ where: { id: { in: sessions.map(session => session.id) } } });
    }
    if (users.length) {
      await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } });
    }
    await prisma.$disconnect();
  }
});

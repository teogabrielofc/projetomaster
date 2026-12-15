const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { legacyUserIdForUser } = require('../../dist/utils/legacyBoxResponse');
const { legacyGameId } = require('../../dist/utils/legacyGameResponse');

const port = Number(process.env.PROJETO_MASTER_POMELO_PORT || 3010);
const hostName = process.env.PROJETO_MASTER_POMELO_HOST || '127.0.0.1';
const routeName = 'lobby.lobbyHandler.updatePlayerNum';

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

test('Pomelo updatePlayerNum requires the authenticated creator and enforces room capacity', async t => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const sockets = [];
  const users = [];
  const sessions = [];
  let game;
  let requestId = 1;

  const createUser = async name => {
    const user = await prisma.user.create({
      data: { uid: `update-player-num-${name}-${suffix}`, nickname: `${name} fixture` }
    });
    users.push(user);
    return user;
  };
  const createSession = async (user, expiresAt = new Date(Date.now() + 60_000)) => {
    const session = await prisma.userSession.create({
      data: {
        user_id: user.id,
        token: `update-player-num-token-${randomUUID()}`,
        mcbox_key: `update-player-num-key-${randomUUID()}`,
        expires_at: expiresAt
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
  const update = (socket, playerNum, extra = {}) => request(
    socket,
    requestId++,
    routeName,
    { gameId: legacyGameId(game.game_id), playerNum, ...extra }
  );
  const currentCount = async () => (await prisma.game.findUnique({ where: { id: game.id } }))?.current_players;

  try {
    const host = await createUser('host');
    const guest = await createUser('guest');
    game = await prisma.game.create({
      data: {
        game_id: `UPDATENUM${suffix.replaceAll('-', '').slice(0, 20)}`,
        legacy_game_id: null,
        name: `updatePlayerNum fixture ${suffix}`,
        creator_id: host.id,
        current_players: 2,
        max_players: 4
      }
    });
    const initialCount = game.current_players;

    await t.test('a public/legacy UID cannot authenticate a caller or mutate the count', async () => {
      const socket = await newSocket();
      const response = await update(socket, 3, { uid: legacyUserIdForUser(host) });

      assert.equal(response.code, 401);
      assert.equal(response.updated, false);
      assert.equal(await currentCount(), initialCount);
    });

    await t.test('an expired session cannot change the count', async () => {
      const expiredSession = await createSession(host, new Date(Date.now() - 60_000));
      const socket = await newSocket(expiredSession);
      const response = await update(socket, 3);

      assert.equal(response.code, 401);
      assert.equal(response.updated, false);
      assert.equal(await currentCount(), initialCount);
    });

    await t.test('an authenticated non-creator cannot change the count', async () => {
      const socket = await newSocket(await createSession(guest));
      const response = await update(socket, 3);

      assert.equal(response.code, 403);
      assert.equal(response.updated, false);
      assert.equal(await currentCount(), initialCount);
    });

    await t.test('negative, fractional, missing, malformed, and over-capacity counts are rejected unchanged', async () => {
      const socket = await newSocket(await createSession(host));
      for (const playerNum of [-1, 1.5, undefined, null, '3', true, 5]) {
        const response = await update(socket, playerNum);
        assert.equal(response.code, 400, `playerNum ${String(playerNum)} should be invalid`);
        assert.equal(response.updated, false);
        assert.equal(await currentCount(), initialCount);
      }
    });

    await t.test('the authenticated creator may set either inclusive boundary', async () => {
      const socket = await newSocket(await createSession(host));

      const zero = await request(socket, requestId++, routeName, {
        game_id: legacyGameId(game.game_id),
        playerNum: 0
      });
      assert.equal(zero.code, 200);
      assert.equal(zero.updated, true);
      assert.equal(await currentCount(), 0);

      const maximum = await request(socket, requestId++, routeName, {
        id: legacyGameId(game.game_id),
        playerNum: game.max_players
      });
      assert.equal(maximum.code, 200);
      assert.equal(maximum.updated, true);
      assert.equal(await currentCount(), game.max_players);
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

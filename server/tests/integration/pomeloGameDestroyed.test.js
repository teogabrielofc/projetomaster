const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { legacyUserIdForUser } = require('../../dist/utils/legacyBoxResponse');
const { legacyGameId } = require('../../dist/utils/legacyGameResponse');

const port = Number(process.env.PROJETO_MASTER_POMELO_PORT || 3010);
const routeName = 'lobby.lobbyHandler.gameDestoryed';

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
    const socket = net.connect(port, process.env.PROJETO_MASTER_POMELO_HOST || '127.0.0.1');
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

test('Pomelo gameDestoryed only removes a room for its authenticated creator', async t => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const sockets = [];
  const users = [];
  const games = [];
  const createUser = async name => {
    const user = await prisma.user.create({
      data: { uid: `destroy-room-${name}-${suffix}`, nickname: `${name} fixture` }
    });
    users.push(user);
    return user;
  };
  const createSession = async (user, expiresAt = new Date(Date.now() + 60_000)) => prisma.userSession.create({
    data: {
      user_id: user.id,
      token: `destroy-session-${randomUUID()}`,
      mcbox_key: `destroy-mcbox-${randomUUID()}`,
      expires_at: expiresAt
    }
  });
  const createRoom = async (creator, name) => {
    const game = await prisma.game.create({
      data: {
        // Keep this manually seeded legacy fixture unambiguous; its suffix is
        // deliberately letter-only so the legacy numeric projection uses the
        // deterministic hash rather than colliding on UUID digits.
        game_id: `DESTROY${suffix.replaceAll('-', '').replace(/[0-9]/g, '')}${name}`,
        legacy_game_id: null,
        name: `gameDestoryed ${name} ${suffix}`,
        creator_id: creator.id,
        game_mode: '1',
        game_ver: '0.15.10.0'
      }
    });
    games.push(game);
    return game;
  };
  const enterWithSession = async session => {
    const socket = await connect();
    sockets.push(socket);
    const entry = await request(socket, 1, 'connector.entryHandler.entryV2', { token: session.token });
    assert.equal(entry.code, 200);
    return socket;
  };

  try {
    const host = await createUser('host');
    const intruder = await createUser('intruder');
    const anonymousRoom = await createRoom(host, 'anonymous');
    const intruderRoom = await createRoom(host, 'intruder');
    const hostRoom = await createRoom(host, 'host');
    assert.equal(new Set([anonymousRoom, intruderRoom, hostRoom]
      .map(room => legacyGameId(room.game_id))).size, 3);
    await prisma.gamePlayer.create({
      data: { game_id: hostRoom.id, user_id: host.id, role: 'host' }
    });

    await t.test('unauthenticated caller cannot delete by supplying the creator legacy UID', async () => {
      const socket = await connect();
      sockets.push(socket);
      const response = await request(socket, 1, routeName, {
        uid: legacyUserIdForUser(host),
        gameId: legacyGameId(anonymousRoom.game_id)
      });

      assert.equal(response.code, 401);
      assert.equal(response.deleted, false);
      assert.ok(await prisma.game.findUnique({ where: { id: anonymousRoom.id } }));
    });

    await t.test('expired session is not accepted as authenticated for room deletion', async () => {
      const expiredSession = await createSession(host, new Date(Date.now() - 60_000));
      const socket = await enterWithSession(expiredSession);
      const response = await request(socket, 2, routeName, {
        gameId: legacyGameId(anonymousRoom.game_id)
      });

      assert.equal(response.code, 401);
      assert.equal(response.deleted, false);
      assert.ok(await prisma.game.findUnique({ where: { id: anonymousRoom.id } }));
    });

    await t.test('authenticated non-owner cannot delete the room', async () => {
      const intruderSession = await createSession(intruder);
      const socket = await enterWithSession(intruderSession);
      const response = await request(socket, 2, routeName, {
        gameId: legacyGameId(intruderRoom.game_id)
      });

      assert.equal(response.code, 403);
      assert.equal(response.deleted, false);
      assert.ok(await prisma.game.findUnique({ where: { id: intruderRoom.id } }));
    });

    await t.test('authenticated creator can delete the room and cascaded room membership', async () => {
      const hostSession = await createSession(host);
      const socket = await enterWithSession(hostSession);
      const response = await request(socket, 2, routeName, {
        gameId: legacyGameId(hostRoom.game_id)
      });

      assert.equal(response.code, 200);
      assert.equal(response.deleted, true);
      assert.equal(await prisma.game.findUnique({ where: { id: hostRoom.id } }), null);
      assert.equal(await prisma.gamePlayer.count({ where: { game_id: hostRoom.id } }), 0);
    });
  } finally {
    for (const socket of sockets) socket.destroy();
    if (games.length) {
      await prisma.game.deleteMany({ where: { id: { in: games.map(game => game.id) } } });
    }
    if (users.length) {
      await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } });
    }
    await prisma.$disconnect();
  }
});

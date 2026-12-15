const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { legacyUserIdForUser } = require('../../dist/utils/legacyBoxResponse');
const { legacyGameId } = require('../../dist/utils/legacyGameResponse');

const port = Number(process.env.PROJETO_MASTER_POMELO_PORT || 3010);
const hostName = process.env.PROJETO_MASTER_POMELO_HOST || '127.0.0.1';
const routeName = 'lobby.lobbyHandler.gameHostStatus';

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

test('Pomelo gameHostStatus persists the APK errcnt only for the authenticated creator', async t => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const sockets = [];
  const users = [];
  const sessions = [];
  let game;
  let requestId = 1;

  const createUser = async name => {
    const user = await prisma.user.create({
      data: { uid: `game-host-status-${name}-${suffix}`, nickname: `${name} fixture` }
    });
    users.push(user);
    return user;
  };
  const createSession = async user => {
    const session = await prisma.userSession.create({
      data: {
        user_id: user.id,
        token: `game-host-status-token-${randomUUID()}`,
        mcbox_key: `game-host-status-key-${randomUUID()}`,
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
  const readErrorCount = async socket => {
    const response = await request(socket, requestId++, 'lobby.lobbyHandler.queryGameById', {
      gameId: legacyGameId(game.game_id)
    });
    assert.equal(response.code, 200);
    return response.game?.errcnt;
  };

  try {
    const host = await createUser('host');
    const guest = await createUser('guest');
    game = await prisma.game.create({
      data: {
        game_id: `HOSTSTATUS${suffix.replaceAll('-', '').slice(0, 20)}`,
        legacy_game_id: null,
        name: `Game host status fixture ${suffix}`,
        creator_id: host.id,
        max_players: 4
      }
    });

    const anonymous = await newSocket();
    const hostSocket = await newSocket(await createSession(host));
    const guestSocket = await newSocket(await createSession(guest));

    await t.test('legacy UID without a session cannot change errcnt', async () => {
      const response = await request(anonymous, requestId++, routeName, {
        gameid: legacyGameId(game.game_id),
        errcnt: 2,
        uid: legacyUserIdForUser(host)
      });

      assert.equal(response.code, 401);
      assert.equal(response.updated, false);
      assert.equal(await readErrorCount(hostSocket), 0);
    });

    await t.test('creator can persist errcnt and a non-creator cannot replace it', async () => {
      const updated = await request(hostSocket, requestId++, routeName, {
        gameid: legacyGameId(game.game_id),
        errcnt: 3
      });
      assert.equal(updated.code, 200);
      assert.equal(updated.updated, true);
      assert.equal(await readErrorCount(hostSocket), 3);

      const forbidden = await request(guestSocket, requestId++, routeName, {
        gameid: legacyGameId(game.game_id),
        errcnt: 8
      });
      assert.equal(forbidden.code, 403);
      assert.equal(forbidden.updated, false);
      assert.equal(await readErrorCount(hostSocket), 3);
    });

    await t.test('negative, fractional, string, and missing errcnt values are rejected unchanged', async () => {
      for (const errcnt of [-1, 1.5, '4', null, undefined]) {
        const response = await request(hostSocket, requestId++, routeName, {
          gameid: legacyGameId(game.game_id),
          errcnt
        });
        assert.equal(response.code, 400, `errcnt ${String(errcnt)} should be invalid`);
        assert.equal(response.updated, false);
        assert.equal(await readErrorCount(hostSocket), 3);
      }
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

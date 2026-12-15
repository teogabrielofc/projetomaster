const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { legacyUserIdForUser } = require('../../dist/utils/legacyBoxResponse');
const { legacyGameId } = require('../../dist/utils/legacyGameResponse');

const port = Number(process.env.PROJETO_MASTER_POMELO_PORT || 3010);
const hostName = process.env.PROJETO_MASTER_POMELO_HOST || '127.0.0.1';
const route = 'lobby.lobbyHandler.reportBadHost';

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

function request(socket, id, requestRoute, payload) {
  const routeBuffer = Buffer.from(requestRoute);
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
    const timer = setTimeout(() => finish(new Error(`Pomelo timeout: ${requestRoute}`)), 5000);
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

test('Pomelo reportBadHost records one authenticated disconnect report per player and room', async t => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const sockets = [];
  const users = [];
  const sessions = [];
  let game;
  let requestId = 1;

  const createUser = async name => {
    const user = await prisma.user.create({
      data: { uid: `report-host-${name}-${suffix}`, nickname: `${name} fixture` }
    });
    users.push(user);
    return user;
  };
  const createSession = async user => {
    const session = await prisma.userSession.create({
      data: {
        user_id: user.id,
        token: `report-host-token-${randomUUID()}`,
        mcbox_key: `report-host-key-${randomUUID()}`,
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
  const report = (socket, user) => request(socket, requestId++, route, {
    gameId: legacyGameId(game.game_id),
    playerId: legacyUserIdForUser(user)
  });

  try {
    const host = await createUser('host');
    const reporter = await createUser('reporter');
    const otherReporter = await createUser('other');
    game = await prisma.game.create({
      data: {
        game_id: `RPT${suffix.replaceAll('-', '').slice(0, 20)}`,
        legacy_game_id: null,
        name: `Report bad host fixture ${suffix}`,
        creator_id: host.id,
        current_players: 1,
        players: { create: [{ user_id: host.id, role: 'host' }] }
      }
    });

    const anonymous = await newSocket();
    const reporterSocket = await newSocket(await createSession(reporter));
    const otherReporterSocket = await newSocket(await createSession(otherReporter));

    await t.test('a public UID cannot report and an authenticated player ID must match', async () => {
      const anonymousReport = await request(anonymous, requestId++, route, {
        gameId: legacyGameId(game.game_id),
        playerId: legacyUserIdForUser(reporter),
        uid: legacyUserIdForUser(reporter)
      });
      assert.equal(anonymousReport.code, 401);

      const mismatched = await request(reporterSocket, requestId++, route, {
        gameId: legacyGameId(game.game_id),
        playerId: legacyUserIdForUser(otherReporter)
      });
      assert.equal(mismatched.code, 403);
      const unchanged = await prisma.game.findUnique({ where: { id: game.id } });
      assert.equal(unchanged.reported_times, 0);
    });

    await t.test('an authenticated disconnect report increments the room count once', async () => {
      const response = await report(reporterSocket, reporter);
      assert.equal(response.code, 200);
      assert.equal(response.reported, true);
      assert.equal(response.updated, true);

      const updated = await prisma.game.findUnique({ where: { id: game.id } });
      assert.equal(updated.reported_times, 1);
    });

    await t.test('repeated reports by the same player are idempotent and visible in GameInfo', async () => {
      const duplicate = await report(reporterSocket, reporter);
      assert.equal(duplicate.code, 200);
      assert.equal(duplicate.reported, true);
      assert.equal(duplicate.updated, false);

      const anotherPlayer = await report(otherReporterSocket, otherReporter);
      assert.equal(anotherPlayer.updated, true);

      const room = await request(reporterSocket, requestId++, 'lobby.lobbyHandler.queryGameById', {
        gameId: legacyGameId(game.game_id)
      });
      assert.equal(room.game.reportedTimes, '2');
      const updated = await prisma.game.findUnique({ where: { id: game.id } });
      assert.equal(updated.reported_times, 2);
    });

    await t.test('a report for a missing room is rejected without creating a record', async () => {
      const missing = await request(reporterSocket, requestId++, route, {
        gameId: 2147483647,
        playerId: legacyUserIdForUser(reporter)
      });
      assert.equal(missing.code, 404);
      const reportCount = await prisma.gameHostReport.count({ where: { game_id: game.id } });
      assert.equal(reportCount, 2);
    });

    await t.test('numeric account UIDs use the same hashed player ID as login', async () => {
      const numericUser = await prisma.user.create({
        data: { uid: '123456789', nickname: 'Numeric UID fixture' }
      });
      users.push(numericUser);
      const numericSocket = await newSocket(await createSession(numericUser));
      const before = await prisma.game.findUnique({ where: { id: game.id } });

      const rawUid = await request(numericSocket, requestId++, route, {
        gameId: legacyGameId(game.game_id),
        playerId: 123456789
      });
      assert.equal(rawUid.code, 403);
      const afterRawUid = await prisma.game.findUnique({ where: { id: game.id } });
      assert.equal(afterRawUid.reported_times, before.reported_times);

      const loginPlayerId = 146166560;
      const canonicalId = await request(numericSocket, requestId++, route, {
        gameId: legacyGameId(game.game_id),
        playerId: loginPlayerId
      });
      assert.equal(canonicalId.code, 200);
      assert.equal(canonicalId.updated, true);
      const afterCanonicalId = await prisma.game.findUnique({ where: { id: game.id } });
      assert.equal(afterCanonicalId.reported_times, before.reported_times + 1);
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

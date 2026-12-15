const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { legacyUserIdForUser } = require('../../dist/utils/legacyBoxResponse');
const { legacyGameId } = require('../../dist/utils/legacyGameResponse');

const port = Number(process.env.PROJETO_MASTER_POMELO_PORT || 3010);
const hostName = process.env.PROJETO_MASTER_POMELO_HOST || '127.0.0.1';
const kickRoute = 'lobby.lobbyHandler.kickPlayer';
const joinRoute = 'lobby.lobbyHandler.joinGameV2';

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

test('Pomelo kickPlayer applies a room-scoped deny and only the authenticated creator controls it', async t => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const sockets = [];
  const users = [];
  const sessions = [];
  let game;
  let requestId = 1;

  const createUser = async name => {
    const user = await prisma.user.create({
      data: { uid: `kick-player-${name}-${suffix}`, nickname: `${name} fixture` }
    });
    users.push(user);
    return user;
  };
  const createSession = async user => {
    const session = await prisma.userSession.create({
      data: {
        user_id: user.id,
        token: `kick-player-token-${randomUUID()}`,
        mcbox_key: `kick-player-key-${randomUUID()}`,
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
  const issueRoomToken = async (socket, user) => {
    const response = await request(socket, requestId++, 'lobby.lobbyHandler.returnToken', {
      userId: legacyUserIdForUser(user)
    });
    assert.equal(response.code, 200);
    assert.ok(response.authToken);
    return response.authToken;
  };
  const currentCount = async () => (await prisma.game.findUnique({ where: { id: game.id } }))?.current_players;
  const waitForRoomLockWaiters = async minimum => {
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline) {
      const rows = await prisma.$queryRaw`
        SELECT count(*)::int AS count
        FROM pg_stat_activity
        WHERE datname = current_database()
          AND state = 'active'
          AND wait_event_type = 'Lock'
          AND query ILIKE '%FROM "games"%'
          AND query ILIKE '%FOR UPDATE%'
      `;
      if (rows[0].count >= minimum) return rows[0].count;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    return 0;
  };
  const isMember = async user => Boolean(await prisma.gamePlayer.findFirst({
    where: { game_id: game.id, user_id: user.id }
  }));
  const kick = (socket, user, deny) => request(socket, requestId++, kickRoute, {
    gameId: legacyGameId(game.game_id),
    playerId: legacyUserIdForUser(user),
    deny
  });
  const join = (socket, token) => request(socket, requestId++, joinRoute, {
    gameId: legacyGameId(game.game_id),
    authToken: token
  });

  try {
    const host = await createUser('host');
    const target = await createUser('target');
    const outsider = await createUser('outsider');
    game = await prisma.game.create({
      data: {
        game_id: `KICK${suffix.replaceAll('-', '').slice(0, 20)}`,
        legacy_game_id: null,
        name: `Kick player fixture ${suffix}`,
        creator_id: host.id,
        current_players: 1,
        max_players: 4,
        players: { create: [{ user_id: host.id, role: 'host' }] }
      }
    });

    const anonymous = await newSocket();
    const hostSocket = await newSocket(await createSession(host));
    const targetSocket = await newSocket(await createSession(target));
    const outsiderSocket = await newSocket(await createSession(outsider));
    const targetRoomToken = await issueRoomToken(targetSocket, target);

    const initialJoin = await join(targetSocket, targetRoomToken);
    assert.equal(initialJoin.match, true);
    assert.equal(await currentCount(), 2);

    await t.test('UID-only and non-creator callers cannot kick or deny a player', async () => {
      const publicUid = await request(anonymous, requestId++, kickRoute, {
        gameId: legacyGameId(game.game_id),
        playerId: legacyUserIdForUser(target),
        deny: 1,
        uid: legacyUserIdForUser(host)
      });
      assert.equal(publicUid.code, 401);
      assert.equal(await isMember(target), true);
      assert.equal(await currentCount(), 2);

      const nonOwner = await kick(outsiderSocket, target, 1);
      assert.equal(nonOwner.code, 403);
      assert.equal(await isMember(target), true);
      assert.equal(await currentCount(), 2);
    });

    await t.test('creator deny removes current presence and blocks later room entry', async () => {
      const denied = await kick(hostSocket, target, 1);
      assert.equal(denied.code, 200);
      assert.equal(denied.updated, true);
      assert.equal(await isMember(target), false);
      assert.equal(await currentCount(), 1);

      const deniedJoin = await join(targetSocket, targetRoomToken);
      assert.equal(deniedJoin.code, 200);
      assert.equal(deniedJoin.available, true);
      assert.equal(deniedJoin.deny, true);
      assert.equal(deniedJoin.match, false);
      assert.equal(await isMember(target), false);
      assert.equal(await currentCount(), 1);
    });

    await t.test('creator clears the room deny and the target can join again', async () => {
      const allowed = await kick(hostSocket, target, 0);
      assert.equal(allowed.code, 200);
      assert.equal(allowed.updated, true);

      const rejoined = await join(targetSocket, targetRoomToken);
      assert.equal(rejoined.code, 200);
      assert.equal(rejoined.match, true);
      assert.equal(rejoined.deny, false);
      assert.equal(await isMember(target), true);
      assert.equal(await currentCount(), 2);
    });

    await t.test('a join already in flight cannot enter after the creator denies that player', async () => {
      const outsiderRoomToken = await issueRoomToken(outsiderSocket, outsider);
      let releaseTargetLock;
      let signalTargetLock;
      const targetLockReleased = new Promise(resolve => { releaseTargetLock = resolve; });
      const targetLockAcquired = new Promise(resolve => { signalTargetLock = resolve; });
      const targetLockTransaction = prisma.$transaction(async transaction => {
        await transaction.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${outsider.id} FOR UPDATE`;
        signalTargetLock();
        await targetLockReleased;
      });

      await targetLockAcquired;
      let joinRequest;
      let kickRequest;
      let kickFinishedBeforeJoinCouldInsert;
      try {
        joinRequest = join(outsiderSocket, outsiderRoomToken);
        await new Promise(resolve => setTimeout(resolve, 250));
        kickRequest = kick(hostSocket, outsider, 1);
        kickFinishedBeforeJoinCouldInsert = await Promise.race([
          kickRequest.then(() => true, () => true),
          new Promise(resolve => setTimeout(() => resolve(false), 250))
        ]);
      } finally {
        releaseTargetLock();
      }

      const [joinResponse, kickResponse] = await Promise.all([joinRequest, kickRequest]);
      await targetLockTransaction;

      assert.equal(kickResponse.code, 200);
      assert.equal(joinResponse.match, true);
      assert.equal(kickFinishedBeforeJoinCouldInsert, false);
      assert.equal(await isMember(outsider), false);
      assert.equal(await currentCount(), 2);
    });

    await t.test('a concurrent rejoin does not report success after a queued creator deny', async () => {
      let releaseRoomLock;
      let signalRoomLock;
      const roomLockReleased = new Promise(resolve => { releaseRoomLock = resolve; });
      const roomLockAcquired = new Promise(resolve => { signalRoomLock = resolve; });
      const roomLockTransaction = prisma.$transaction(async transaction => {
        await transaction.$queryRaw`SELECT "id" FROM "games" WHERE "id" = ${game.id} FOR UPDATE`;
        signalRoomLock();
        await roomLockReleased;
      });

      await roomLockAcquired;
      let kickRequest;
      let joinRequest;
      let queuedKickCount;
      let queuedBothCount;
      try {
        kickRequest = kick(hostSocket, target, 1);
        queuedKickCount = await waitForRoomLockWaiters(1);
        joinRequest = join(targetSocket, targetRoomToken);
        queuedBothCount = await waitForRoomLockWaiters(2);
      } finally {
        releaseRoomLock();
      }

      const [kickResponse, joinResponse] = await Promise.all([kickRequest, joinRequest]);
      await roomLockTransaction;

      const memberAfterRace = await isMember(target);
      const countAfterRace = await currentCount();

      const unblocked = await kick(hostSocket, target, 0);
      assert.equal(unblocked.code, 200);
      const rejoined = await join(targetSocket, targetRoomToken);
      assert.equal(rejoined.match, true);
      assert.equal(await currentCount(), 2);

      assert.equal(kickResponse.code, 200);
      assert.equal(joinResponse.deny, true);
      assert.equal(joinResponse.match, false);
      assert.equal(queuedKickCount, 1);
      assert.equal(queuedBothCount, 2);
      assert.equal(memberAfterRace, false);
      assert.equal(countAfterRace, 1);
    });

    await t.test('invalid player IDs and deny flags are rejected without changing membership', async () => {
      for (const deny of [-1, 2, 0.5, '1', null, undefined]) {
        const response = await kick(hostSocket, target, deny);
        assert.equal(response.code, 400, `deny ${String(deny)} should be invalid`);
        assert.equal(await isMember(target), true);
        assert.equal(await currentCount(), 2);
      }

      const invalidPlayer = await request(hostSocket, requestId++, kickRoute, {
        gameId: legacyGameId(game.game_id),
        playerId: 0,
        deny: 1
      });
      assert.equal(invalidPlayer.code, 400);
      assert.equal(await isMember(target), true);
      assert.equal(await currentCount(), 2);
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

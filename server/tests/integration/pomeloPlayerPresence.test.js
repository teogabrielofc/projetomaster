const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { legacyUserIdForUser } = require('../../dist/utils/legacyBoxResponse');
const { legacyGameId } = require('../../dist/utils/legacyGameResponse');

const port = Number(process.env.PROJETO_MASTER_POMELO_PORT || 3010);
const hostName = process.env.PROJETO_MASTER_POMELO_HOST || '127.0.0.1';
const playerInRoute = 'lobby.lobbyHandler.playerIn';
const playerOutRoute = 'lobby.lobbyHandler.playerOut';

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

test('Pomelo playerIn/playerOut only change the authenticated caller presence idempotently', async t => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const sockets = [];
  const sessions = [];
  const users = [];
  let game;
  let requestId = 1;

  const createUser = async name => {
    const user = await prisma.user.create({
      data: { uid: `player-presence-${name}-${suffix}`, nickname: `${name} fixture` }
    });
    users.push(user);
    return user;
  };
  const createSession = async user => {
    const session = await prisma.userSession.create({
      data: {
        user_id: user.id,
        token: `player-presence-token-${randomUUID()}`,
        mcbox_key: `player-presence-key-${randomUUID()}`,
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
  const payloadFor = user => ({
    gameId: legacyGameId(game.game_id),
    playerId: legacyUserIdForUser(user),
    mpUserName: user.nickname,
    nickName: `${user.nickname} Minecraft`,
    clientId: `client-${user.id}`,
    vipIsExpire: true,
    vipLevel: 0
  });
  const playerRow = userId => prisma.gamePlayer.findFirst({
    where: { game_id: game.id, user_id: userId }
  });
  const currentCount = async () => (await prisma.game.findUnique({ where: { id: game.id } }))?.current_players;

  try {
    const host = await createUser('host');
    const guest = await createUser('guest');
    const outsider = await createUser('outsider');
    game = await prisma.game.create({
      data: {
        game_id: `PRESENCE${suffix.replaceAll('-', '').slice(0, 20)}`,
        legacy_game_id: null,
        name: `Player presence fixture ${suffix}`,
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

    await t.test('public UID and a mismatched playerId cannot mutate presence', async () => {
      const anonymous = await newSocket();
      const anonymousResponse = await request(
        anonymous,
        requestId++,
        playerInRoute,
        { ...payloadFor(guest), uid: legacyUserIdForUser(guest) }
      );
      assert.equal(anonymousResponse.code, 401);
      assert.equal((await playerRow(guest.id)).state, 'joined');
      assert.equal(await currentCount(), 2);

      const guestSocket = await newSocket(await createSession(guest));
      const mismatchedResponse = await request(
        guestSocket,
        requestId++,
        playerInRoute,
        payloadFor(host)
      );
      assert.equal(mismatchedResponse.code, 403);
      assert.equal((await playerRow(guest.id)).state, 'joined');
      assert.equal(await currentCount(), 2);
    });

    await t.test('playerIn marks only an existing authenticated member in-game once', async () => {
      const guestSocket = await newSocket(await createSession(guest));
      const payload = payloadFor(guest);

      const first = await request(guestSocket, requestId++, playerInRoute, payload);
      const second = await request(guestSocket, requestId++, playerInRoute, payload);

      assert.equal(first.code, 200);
      assert.equal(second.code, 200);
      assert.equal((await playerRow(guest.id)).state, 'in_game');
      assert.equal(await currentCount(), 2);

      const outsiderSocket = await newSocket(await createSession(outsider));
      const notMember = await request(
        outsiderSocket,
        requestId++,
        playerInRoute,
        payloadFor(outsider)
      );
      assert.equal(notMember.code, 403);
      assert.equal(await playerRow(outsider.id), null);
      assert.equal(await currentCount(), 2);
    });

    await t.test('playerOut removes only the authenticated member and never decrements twice', async () => {
      const guestSocket = await newSocket(await createSession(guest));
      const payload = payloadFor(guest);

      const first = await request(guestSocket, requestId++, playerOutRoute, payload);
      const second = await request(guestSocket, requestId++, playerOutRoute, payload);

      assert.equal(first.code, 200);
      assert.equal(second.code, 200);
      assert.equal(await playerRow(guest.id), null);
      assert.equal(await currentCount(), 1);

      const hostSocket = await newSocket(await createSession(host));
      const forged = await request(
        hostSocket,
        requestId++,
        playerOutRoute,
        payloadFor(guest)
      );
      assert.equal(forged.code, 403);
      assert.equal(await currentCount(), 1);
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

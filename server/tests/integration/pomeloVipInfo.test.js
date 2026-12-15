const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

const livePort = Number(process.env.PROJETO_MASTER_POMELO_PORT || 0);
const liveHost = process.env.PROJETO_MASTER_POMELO_HOST || '127.0.0.1';
if (!livePort) process.env.GAME_POMELO_PORT = '0';

const { startPomeloServer } = require('../../dist/pomeloServer');
const { legacyUserIdForUser } = require('../../dist/utils/legacyBoxResponse');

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

test('Pomelo VIP queries return only the authenticated caller’s APK-shaped VIP data', async t => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const sockets = [];
  const users = [];
  const sessions = [];
  let server;
  let requestId = 1;

  const makeUser = async (name, vipLevel, vipExpireDate) => {
    const user = await prisma.user.create({
      data: {
        uid: `pomelo-vip-${name}-${suffix}`,
        nickname: `${name} VIP fixture`,
        vip_level: vipLevel,
        vip_expire_date: vipExpireDate
      }
    });
    users.push(user);
    return user;
  };
  const makeSession = async user => {
    const session = await prisma.userSession.create({
      data: {
        user_id: user.id,
        token: `pomelo-vip-token-${randomUUID()}`,
        expires_at: new Date(Date.now() + 300_000)
      }
    });
    sessions.push(session);
    return session;
  };
  const connect = async session => {
    const socket = net.connect(server ? server.address().port : livePort, liveHost);
    sockets.push(socket);
    await once(socket, 'connect');
    if (session) {
      const entry = await request(socket, requestId++, 'connector.entryHandler.entryV2', {
        token: session.token
      });
      assert.equal(entry.code, 200);
    }
    return socket;
  };

  try {
    if (!livePort) {
      server = startPomeloServer();
      await once(server, 'listening');
    }

    const activeVip = await makeUser('active', 3, new Date(Date.now() + 49 * 60 * 60 * 1000));
    const expiredVip = await makeUser('expired', 2, new Date(Date.now() - 60_000));
    const otherUser = await makeUser('other', 9, new Date(Date.now() + 30 * 86_400_000));
    const activeSession = await makeSession(activeVip);
    const expiredSession = await makeSession(expiredVip);
    const activeSocket = await connect(activeSession);
    const expiredSocket = await connect(expiredSession);
    const anonymousSocket = await connect();

    await t.test('getUserVipInfo grants every caller free active VIP', async () => {
      const result = await request(activeSocket, requestId++, 'relation.relationHandler.getUserVipInfo', {
        userId: legacyUserIdForUser(activeVip)
      });

      assert.equal(result.code, 200);
      assert.deepEqual(Object.keys(result.data).sort(), ['expireDay', 'vipExpireDate', 'vipIsExpire', 'vipLevel'].sort());
      assert.equal(result.data.vipLevel, 4);
      assert.match(result.data.vipExpireDate, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
      assert.equal(result.data.vipIsExpire, false);
      assert.equal(result.data.expireDay, 36500);
    });

    await t.test('getUserAllVipInfo returns the caller’s free active VIP list DTO', async () => {
      const result = await request(activeSocket, requestId++, 'relation.relationHandler.getUserAllVipInfo', {
        userId: legacyUserIdForUser(activeVip)
      });

      assert.equal(result.code, 200);
      assert.equal(result.data.length, 1);
      assert.equal(result.data[0].vipIsExpire, false);
      assert.equal(result.data[0].vipLevel, 4);
      assert.match(result.data[0].vipExpireDate, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    });

    await t.test('expired database VIP is still free active, and another user ID is still rejected', async () => {
      const expired = await request(expiredSocket, requestId++, 'relation.relationHandler.getUserVipInfo', {
        userId: legacyUserIdForUser(expiredVip)
      });
      assert.equal(expired.code, 200);
      assert.equal(expired.data.vipIsExpire, false);
      assert.equal(expired.data.vipLevel, 4);
      assert.equal(expired.data.expireDay, 36500);

      const mismatch = await request(activeSocket, requestId++, 'relation.relationHandler.getUserVipInfo', {
        userId: legacyUserIdForUser(otherUser)
      });
      assert.equal(mismatch.code, 403);
      assert.equal(mismatch.desc, 'user_id_mismatch');

      for (const userId of [undefined, null, 0, -1, 1.5, 'not-a-user-id', true]) {
        const invalid = await request(activeSocket, requestId++, 'relation.relationHandler.getUserVipInfo', {
          userId
        });
        assert.equal(invalid.code, 400);
        assert.equal(invalid.desc, 'invalid_user_id');
      }
    });

    await t.test('VIP routes reject callers without a live account session', async () => {
      const result = await request(anonymousSocket, requestId++, 'relation.relationHandler.getUserAllVipInfo', {
        userId: legacyUserIdForUser(activeVip)
      });
      assert.equal(result.code, 401);
      assert.equal(result.desc, 'authentication_required');
    });
  } finally {
    for (const socket of sockets) socket.destroy();
    if (server) await new Promise(resolve => server.close(resolve));
    if (sessions.length) {
      await prisma.userSession.deleteMany({ where: { id: { in: sessions.map(session => session.id) } } });
    }
    if (users.length) {
      await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } });
    }
    await prisma.$disconnect();
  }
});

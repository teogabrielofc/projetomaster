const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

const baseUrl = (process.env.PROJETO_MASTER_TEST_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const pomeloPort = Number(process.env.PROJETO_MASTER_POMELO_PORT || 3010);
const pomeloHost = process.env.PROJETO_MASTER_POMELO_HOST || '127.0.0.1';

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

async function logout(cookie, mcboxKey) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (mcboxKey) headers.mcboxkey = mcboxKey;
  const response = await fetch(`${baseUrl}/api/m/mc/v4/user/logout`, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(15000)
  });
  const contentType = response.headers.get('content-type') || '';
  const body = contentType.includes('application/json') ? await response.json() : null;
  return { response, body, setCookie: response.headers.get('set-cookie') || '' };
}

test('logout revokes only its own account session and clears the legacy cookie', async () => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const users = [];
  const sessions = [];
  const sockets = [];

  const createFixture = async label => {
    const user = await prisma.user.create({
      data: { uid: `logout-fixture-${label}-${suffix}`, nickname: `Logout ${label}` }
    });
    users.push(user);
    const session = await prisma.userSession.create({
      data: {
        user_id: user.id,
        token: `logout-session-${randomUUID()}`,
        mcbox_key: `logout-cookie-${randomUUID()}`,
        expires_at: new Date(Date.now() + 300_000)
      }
    });
    sessions.push(session);
    return { user, session };
  };

  try {
    const primary = await createFixture('primary');
    const unrelated = await createFixture('unrelated');
    const pomeloSocket = net.connect(pomeloPort, pomeloHost);
    sockets.push(pomeloSocket);
    await new Promise((resolve, reject) => {
      pomeloSocket.once('connect', resolve);
      pomeloSocket.once('error', reject);
    });
    const entered = await request(pomeloSocket, 1, 'connector.entryHandler.entryV2', {
      token: primary.session.token
    });
    assert.equal(entered.code, 200);

    const cookie = `mcboxkey=${primary.session.mcbox_key}`;
    // The APK captures this header before it clears its local cookie jar.
    const result = await logout(undefined, primary.session.mcbox_key);
    assert.equal(result.response.status, 200);
    assert.equal(result.body?.code, 200);
    assert.match(result.setCookie, /mcboxkey=;/i);
    assert.match(result.setCookie, /Expires=Thu, 01 Jan 1970 00:00:00 GMT|Max-Age=0/i);
    assert.equal(await prisma.userSession.findUnique({ where: { id: primary.session.id } }), null);
    assert.ok(await prisma.userSession.findUnique({ where: { id: unrelated.session.id } }));

    const revoked = await request(pomeloSocket, 2, 'lobby.lobbyHandler.returnToken', {
      userId: require('../../dist/utils/legacyBoxResponse').legacyUserIdForUser(primary.user)
    });
    assert.equal(revoked.code, 401);

    const repeated = await logout(cookie);
    assert.equal(repeated.response.status, 200);
    assert.equal(repeated.body?.code, 200);
    assert.match(repeated.setCookie, /Expires=Thu, 01 Jan 1970 00:00:00 GMT|Max-Age=0/i);

    const noCredential = await logout(undefined);
    assert.equal(noCredential.response.status, 200);
    assert.equal(noCredential.body?.code, 200);
  } finally {
    for (const socket of sockets) socket.destroy();
    try {
      const userIds = users.map(user => user.id);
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

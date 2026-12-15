const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

process.env.GAME_POMELO_PORT = '0';
process.env.GAME_SERVER_HOST = '127.0.0.1';
process.env.GAME_SERVER_PORT = '30222';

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

test('Pomelo changeServer returns configured endpoints and only session-bound identity', async t => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const users = [];
  const sockets = [];
  let server;

  const connect = async () => {
    const socket = net.connect(server.address().port, '127.0.0.1');
    sockets.push(socket);
    await once(socket, 'connect');
    return socket;
  };
  const makeUser = nickname => prisma.user.create({
    data: { uid: `change-server-${nickname}-${suffix}`, nickname }
  }).then(user => {
    users.push(user);
    return user;
  });

  try {
    server = startPomeloServer();
    await once(server, 'listening');

    const account = await makeUser('authenticated');
    const session = await prisma.userSession.create({
      data: {
        user_id: account.id,
        token: `change-server-token-${suffix}`,
        mcbox_key: `change-server-key-${suffix}`,
        expires_at: new Date(Date.now() + 300_000)
      }
    });
    const other = await makeUser('other');
    const expectedUid = legacyUserIdForUser(account);

    await t.test('anonymous discovery returns only the configured endpoints', async () => {
      const socket = await connect();
      const response = await request(socket, 1, 'lobby.lobbyHandler.changeServer', {
        userId: 123456789,
        area: 'test'
      });

      assert.equal(response.code, 200);
      assert.equal(response.host, '127.0.0.1');
      assert.equal(response.port, server.address().port);
      assert.equal(response.gateIp, '127.0.0.1');
      assert.equal(response.gatePort, 30222);
      assert.equal('uid' in response, false);
      assert.equal('token' in response, false);
    });

    await t.test('authenticated calls return canonical session identity and reject invalid claims', async () => {
      const socket = await connect();
      const valid = await request(socket, 1, 'lobby.lobbyHandler.changeServer', {
        userId: expectedUid,
        token: session.token,
        area: 'test'
      });
      assert.equal(valid.code, 200);
      assert.equal(valid.uid, expectedUid);
      assert.equal(valid.token, session.token);

      const mismatch = await request(socket, 2, 'lobby.lobbyHandler.changeServer', {
        userId: legacyUserIdForUser(other),
        token: session.token,
        area: 'test'
      });
      assert.equal(mismatch.code, 403);

      const invalid = await request(socket, 3, 'lobby.lobbyHandler.changeServer', {
        userId: expectedUid,
        token: `invalid-${suffix}`,
        area: 'test'
      });
      assert.equal(invalid.code, 401);
    });

    await t.test('a live socket session can refresh without resending its credential', async () => {
      const socket = await connect();
      const entry = await request(socket, 1, 'connector.entryHandler.entryV2', { token: session.token });
      assert.equal(entry.code, 200);

      const response = await request(socket, 2, 'lobby.lobbyHandler.changeServer', {
        userId: expectedUid,
        area: 'test'
      });
      assert.equal(response.code, 200);
      assert.equal(response.uid, expectedUid);
      assert.equal(response.token, session.token);
    });
  } finally {
    for (const socket of sockets) socket.destroy();
    if (server) await new Promise(resolve => server.close(resolve));
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } });
    await prisma.$disconnect();
  }
});

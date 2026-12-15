const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { legacyUserIdForUser } = require('../../dist/utils/legacyBoxResponse');

const port = Number(process.env.PROJETO_MASTER_POMELO_PORT || 3010);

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

function request(socket, id, routeName, payload) {
  const route = Buffer.from(routeName);
  const message = Buffer.concat([
    Buffer.from([0]),
    encodeVarint(id),
    Buffer.from([route.length]),
    route,
    Buffer.from(JSON.stringify(payload))
  ]);
  const header = Buffer.alloc(4);
  header[0] = 4;
  header.writeUIntBE(message.length, 1, 3);

  return new Promise((resolve, reject) => {
    let buffered = Buffer.alloc(0);
    const timer = setTimeout(() => finish(new Error(`Pomelo timeout: ${routeName}`)), 5000);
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

test('live Pomelo entryV2 returns the canonical legacy ID for an authenticated local session', async () => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const sockets = [];
  let user;

  try {
    user = await prisma.user.create({
      data: { uid: `local_identity_${suffix}`, nickname: 'Local identity fixture' }
    });
    const session = await prisma.userSession.create({
      data: {
        user_id: user.id,
        token: `session_${suffix}`,
        im_token: `im_${suffix}`,
        mcbox_key: `mcbox_${suffix}`,
        expires_at: new Date(Date.now() + 60_000)
      }
    });

    const socket = await connect();
    sockets.push(socket);
    const entry = await request(socket, 1, 'connector.entryHandler.entryV2', {
      token: session.token
    });

    assert.equal(entry.code, 200);
    assert.equal(entry.uid, legacyUserIdForUser(user));
  } finally {
    for (const socket of sockets) socket.destroy();
    if (user) await prisma.user.deleteMany({ where: { id: user.id } });
    await prisma.$disconnect();
  }
});

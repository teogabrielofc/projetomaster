const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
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
      if (responseId !== id) return finish(new Error(`Unexpected response id ${responseId}`));
      if (marker !== 0x30) return finish(new Error('Missing Pomelo JSON type marker'));
      finish(null, JSON.parse(body.subarray(offset).toString('utf8')));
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

async function connectPomelo() {
  const socket = net.connect(pomeloPort, pomeloHost);
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });
  return socket;
}

test('local login authenticates Pomelo room creation and logout revokes the same session', async () => {
  const prisma = new PrismaClient();
  const localKey = randomBytes(32).toString('hex');
  const uid = `local_${createHash('sha256').update(localKey).digest('hex')}`;
  const roomName = `LocalLoginPomelo ${randomUUID()}`;
  let socket;

  try {
    const loginResponse = await fetch(`${baseUrl}/api/m/mc/v4/user/login_local`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ localKey, nickname: 'Local flow fixture' }),
      signal: AbortSignal.timeout(15000)
    });
    const login = await loginResponse.json();
    assert.equal(loginResponse.status, 200);
    assert.equal(login.code, 200);
    assert.equal(login.authProvider, 'local');
    const sessionCredential = login.result?.token;
    const userId = login.result?.userSimple?.userId;
    assert.equal(typeof sessionCredential, 'string');
    assert.ok(sessionCredential.length > 0);
    assert.ok(userId);

    socket = await connectPomelo();
    const entry = await request(socket, 1, 'connector.entryHandler.entryV2', { token: sessionCredential });
    assert.equal(entry.code, 200);

    const tokenResponse = await request(socket, 2, 'lobby.lobbyHandler.returnToken', { userId });
    assert.equal(tokenResponse.code, 200);
    assert.ok(tokenResponse.authToken);

    const created = await request(socket, 3, 'lobby.lobbyHandler.gameCreatedV2', {
      authToken: tokenResponse.authToken,
      uid: userId,
      name: roomName,
      gameMap: 'local-login-flow-map',
      maxPlayers: 4,
      gameMode: 1,
      newGameMode: 1,
      gameVer: '0.15.10.0'
    });
    assert.equal(created.code, 200);
    assert.ok(created.serverKey);

    const cookie = loginResponse.headers.get('set-cookie') || '';
    const cookieCredential = cookie.match(/(?:^|;\s*)mcboxkey=([^;]+)/i)?.[1];
    assert.equal(cookieCredential, sessionCredential);
    const logoutResponse = await fetch(`${baseUrl}/api/m/mc/v4/user/logout`, {
      method: 'POST',
      headers: { mcboxkey: sessionCredential },
      signal: AbortSignal.timeout(15000)
    });
    assert.equal(logoutResponse.status, 200);

    const revoked = await request(socket, 4, 'lobby.lobbyHandler.returnToken', { userId });
    assert.equal(revoked.code, 401);
  } finally {
    if (socket) socket.destroy();
    try {
      const user = await prisma.user.findUnique({ where: { uid } });
      const games = await prisma.game.findMany({ where: { name: roomName }, select: { id: true } });
      const gameIds = games.map(game => game.id);
      if (gameIds.length) {
        await prisma.gamePlayer.deleteMany({ where: { game_id: { in: gameIds } } });
        await prisma.game.deleteMany({ where: { id: { in: gameIds } } });
      }
      if (user) {
        await prisma.gamePlayer.deleteMany({ where: { user_id: user.id } });
        await prisma.userSession.deleteMany({ where: { user_id: user.id } });
        await prisma.user.delete({ where: { id: user.id } });
      }
    } finally {
      await prisma.$disconnect();
    }
  }
});

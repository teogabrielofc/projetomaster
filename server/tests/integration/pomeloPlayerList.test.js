const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { legacyUserIdForUser } = require('../../dist/utils/legacyBoxResponse');
const { legacyGameId } = require('../../dist/utils/legacyGameResponse');

const port = Number(process.env.PROJETO_MASTER_POMELO_PORT || 3010);
const routeName = 'lobby.lobbyHandler.playerList';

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

test('public Pomelo playerList returns APK-shaped persisted players without mutating the room', async () => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const sockets = [];
  const users = [];
  let game;

  try {
    const host = await prisma.user.create({
      data: { uid: `player-list-host-${suffix}`, nickname: 'Roster Host' }
    });
    users.push(host);
    const guest = await prisma.user.create({
      data: { uid: `player-list-guest-${suffix}`, nickname: 'Roster Guest' }
    });
    users.push(guest);
    game = await prisma.game.create({
      data: {
        game_id: `player-list-${suffix}`,
        legacy_game_id: null,
        name: `Player list fixture ${suffix}`,
        creator_id: host.id,
        current_players: 2,
        max_players: 4,
        players: {
          create: [
            { user_id: host.id, role: 'host', joined_at: new Date('2026-10-15T10:00:00.000Z') },
            { user_id: guest.id, role: 'player', joined_at: new Date('2026-10-15T10:05:00.000Z') }
          ]
        }
      }
    });

    const socket = await connect();
    sockets.push(socket);
    const response = await request(socket, 1, routeName, {
      gameId: legacyGameId(game.game_id)
    });
    const expectedPlayers = [
      {
        appVer: 0,
        clientId: '',
        gameName: '',
        id: legacyUserIdForUser(host),
        joinTime: new Date('2026-10-15T10:00:00.000Z').getTime(),
        micStatus: 0,
        name: '',
        nickName: 'Roster Host',
        reportedTimes: 0,
        vipIsExpire: true,
        vipLevel: 0
      },
      {
        appVer: 0,
        clientId: '',
        gameName: '',
        id: legacyUserIdForUser(guest),
        joinTime: new Date('2026-10-15T10:05:00.000Z').getTime(),
        micStatus: 0,
        name: '',
        nickName: 'Roster Guest',
        reportedTimes: 0,
        vipIsExpire: true,
        vipLevel: 0
      }
    ];

    assert.equal(response.code, 200);
    assert.equal(response.desc, 'success');
    assert.ok(Array.isArray(response.players));
    assert.deepEqual(
      response.players.slice().sort((a, b) => a.id - b.id),
      expectedPlayers.slice().sort((a, b) => a.id - b.id)
    );

    const missing = await request(socket, 2, routeName, {
      gameId: `missing-player-list-${suffix}`
    });
    assert.deepEqual(missing, { code: 200, desc: 'success', players: [] });

    const unchanged = await prisma.game.findUnique({
      where: { id: game.id },
      include: { players: true }
    });
    assert.equal(unchanged.current_players, 2);
    assert.equal(unchanged.players.length, 2);
  } finally {
    for (const socket of sockets) socket.destroy();
    if (game) await prisma.game.deleteMany({ where: { id: game.id } });
    if (users.length) {
      await prisma.gamePlayer.deleteMany({ where: { user_id: { in: users.map(user => user.id) } } });
      await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } });
    }
    await prisma.$disconnect();
  }
});

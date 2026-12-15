const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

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

function connect() {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, process.env.PROJETO_MASTER_POMELO_HOST || '127.0.0.1');
    socket.once('connect', () => resolve(socket));
    socket.once('error', reject);
  });
}

test('Pomelo gameList applies the APK offset and size to matching rooms', async () => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const gameVersion = `pagination-${suffix}`;
  const roomIds = [0, 1, 2].map(index => `pagination-${suffix}-${index}`);
  const roomNames = [0, 1, 2].map(index => `Pagination fixture ${suffix} ${index}`);
  const sockets = [];
  let host;

  try {
    host = await prisma.user.create({
      data: { uid: `pomelo-pagination-${suffix}`, nickname: 'Pagination fixture host' }
    });

    for (const index of [0, 1, 2]) {
      await prisma.game.create({
        data: {
          game_id: roomIds[index],
          name: roomNames[index],
          creator_id: host.id,
          game_mode: '1',
          game_ver: gameVersion,
          max_players: 4,
          current_players: 1,
          status: 'waiting',
          created_at: new Date(`2026-01-01T00:00:0${index + 1}.000Z`)
        }
      });
    }

    const socket = await connect();
    sockets.push(socket);
    const firstPage = await request(socket, 1, 'lobby.lobbyHandler.gameList', {
      gameMode: 1,
      gameVer: gameVersion,
      offset: 0,
      size: 1
    });
    const secondPage = await request(socket, 2, 'lobby.lobbyHandler.gameList', {
      gameMode: 1,
      gameVer: gameVersion,
      offset: 1,
      size: 1
    });

    assert.equal(firstPage.code, 200);
    assert.equal(secondPage.code, 200);
    assert.deepEqual(firstPage.games.map(game => game.name), [roomNames[2]]);
    assert.deepEqual(secondPage.games.map(game => game.name), [roomNames[1]]);
  } finally {
    for (const socket of sockets) socket.destroy();
    await prisma.game.deleteMany({ where: { game_id: { in: roomIds } } });
    if (host) await prisma.user.deleteMany({ where: { id: host.id } });
    await prisma.$disconnect();
  }
});

test('Pomelo gameByCreatorIds returns active rooms for the requested legacy creators', async () => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const roomIds = [0, 1, 2, 3, 4].map(index => `creator-lookup-${suffix}-${index}`);
  const roomNames = [
    `Creator A room 1 ${suffix}`,
    `Creator A room 2 ${suffix}`,
    `Creator B room ${suffix}`,
    `Finished room ${suffix}`,
    `Unrequested creator room ${suffix}`
  ];
  const sockets = [];
  const users = [];

  try {
    const creatorA = await prisma.user.create({
      data: { uid: `987654321creator-a-${suffix}`, nickname: 'Creator A' }
    });
    users.push(creatorA);
    const creatorB = await prisma.user.create({
      data: { uid: `987654322creator-b-${suffix}`, nickname: 'Creator B' }
    });
    users.push(creatorB);
    const otherCreator = await prisma.user.create({
      data: { uid: `987654323creator-c-${suffix}`, nickname: 'Creator C' }
    });
    users.push(otherCreator);

    const gameRows = [
      { creator_id: creatorA.id, status: 'waiting' },
      { creator_id: creatorA.id, status: 'playing' },
      { creator_id: creatorB.id, status: 'waiting' },
      { creator_id: creatorA.id, status: 'finished' },
      { creator_id: otherCreator.id, status: 'waiting' }
    ];
    for (let index = 0; index < gameRows.length; index += 1) {
      await prisma.game.create({
        data: {
          game_id: roomIds[index],
          name: roomNames[index],
          creator_id: gameRows[index].creator_id,
          status: gameRows[index].status,
          game_ver: '0.15.10',
          created_at: new Date(`2026-01-01T00:00:0${index + 1}.000Z`)
        }
      });
    }

    const socket = await connect();
    sockets.push(socket);
    const response = await request(socket, 1, 'lobby.lobbyHandler.gameByCreatorIds', {
      creatorIds: '987654321,987654322'
    });

    assert.equal(response.code, 200);
    assert.equal(response.desc, 'success');
    assert.ok(Array.isArray(response.games), 'gameByCreatorIds must return the APK QueryGameRsp.games list');
    assert.deepEqual(response.games.map(game => game.name), roomNames.slice(0, 3).reverse());

    const searchResponse = await request(socket, 2, 'lobby.lobbyHandler.searchGameFromAllNet', {
      creatorIds: '987654321,987654322'
    });
    assert.equal(searchResponse.code, 200);
    assert.equal(searchResponse.desc, 'success');
    assert.ok(Array.isArray(searchResponse.games), 'searchGameFromAllNet must return the APK QueryGameRsp.games list');
    assert.deepEqual(searchResponse.games.map(game => game.name), roomNames.slice(0, 3).reverse());

    const invalidIds = await request(socket, 3, 'lobby.lobbyHandler.gameByCreatorIds', {
      creatorIds: 'not-a-number,-1,0'
    });
    assert.equal(invalidIds.code, 200);
    assert.deepEqual(invalidIds.games, []);
  } finally {
    for (const socket of sockets) socket.destroy();
    await prisma.game.deleteMany({ where: { game_id: { in: roomIds } } });
    if (users.length) {
      await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } });
    }
    await prisma.$disconnect();
  }
});

test('Pomelo search returns matching active rooms in ten-item pages', async () => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const roomIds = Array.from({ length: 14 }, (_, index) => `keyword-search-${suffix}-${index}`);
  const matchingNames = Array.from({ length: 12 }, (_, index) =>
    `${index % 2 ? 'mixed' : 'MIXED'} Search Fixture ${suffix} ${index}`);
  const otherName = `Unrelated Search Fixture ${suffix}`;
  const finishedName = `Mixed Search Finished Fixture ${suffix}`;
  const sockets = [];
  let host;

  try {
    host = await prisma.user.create({
      data: { uid: `pomelo-search-${suffix}`, nickname: 'Search fixture host' }
    });

    const gameRows = [
      ...matchingNames.map((name, index) => ({ name, status: 'waiting', index })),
      { name: finishedName, status: 'finished', index: 12 },
      { name: otherName, status: 'playing', index: 13 }
    ];
    for (let index = 0; index < gameRows.length; index += 1) {
      const row = gameRows[index];
      await prisma.game.create({
        data: {
          game_id: roomIds[index],
          name: row.name,
          creator_id: host.id,
          status: row.status,
          game_ver: '0.15.10',
          created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, row.index))
        }
      });
    }

    const socket = await connect();
    sockets.push(socket);
    const firstPage = await request(socket, 1, 'lobby.lobbyHandler.search', {
      keyword: 'MiXeD sEaRcH',
      offset: 0
    });
    assert.equal(firstPage.code, 200);
    assert.equal(firstPage.desc, 'success');
    assert.ok(Array.isArray(firstPage.games), 'search must return the APK QueryGameRsp.games list');
    assert.deepEqual(firstPage.games.map(game => game.name), matchingNames.slice().reverse().slice(0, 10));

    const secondPage = await request(socket, 2, 'lobby.lobbyHandler.search', {
      keyword: 'MiXeD sEaRcH',
      offset: 10
    });
    assert.equal(secondPage.code, 200);
    assert.deepEqual(secondPage.games.map(game => game.name), matchingNames.slice().reverse().slice(10));

    const emptyKeyword = await request(socket, 3, 'lobby.lobbyHandler.search', {
      keyword: '   ',
      offset: 0
    });
    assert.equal(emptyKeyword.code, 200);
    assert.deepEqual(emptyKeyword.games, []);
  } finally {
    for (const socket of sockets) socket.destroy();
    await prisma.game.deleteMany({ where: { game_id: { in: roomIds } } });
    if (host) await prisma.user.deleteMany({ where: { id: host.id } });
    await prisma.$disconnect();
  }
});

const test = require('node:test');
const assert = require('node:assert/strict');

test('buildLegacyGameListResponse returns the UserServerInfoRes shape expected by the APK', () => {
  const { buildLegacyGameListResponse } = require('../dist/utils/legacyGameResponse');

  const response = buildLegacyGameListResponse([
    {
      game_id: '12345',
      name: 'Sala do Teo',
      max_players: 8,
      ip: '10.0.2.2',
      port: 19132,
      game_mode: 'survival',
      game_map: 'world',
      status: 'waiting',
      created_at: new Date('2026-05-06T12:00:00Z'),
      creator: {
        uid: 'google_123456',
        nickname: 'Teo'
      }
    }
  ]);

  assert.equal(response.code, 200);
  assert.equal(response.desc, 'success');
  assert.equal(response.auth, 1);
  assert.equal(Array.isArray(response.servers), true);
  assert.equal(Array.isArray(response.games), true);
  assert.equal(response.servers.length, 1);
  assert.equal(response.games.length, 1);
  assert.equal(response.servers[0].id, 12345);
  assert.equal(response.servers[0].boxId, 123456);
  assert.equal(response.servers[0].name, 'Sala do Teo');
  assert.equal(response.servers[0].host, '10.0.2.2');
  assert.equal(response.servers[0].port, 19132);
  assert.equal(response.servers[0].maxPlayerCnt, 8);
  assert.equal(response.servers[0].showIpPort, 1);
  assert.equal(response.servers[0].oneKeyJoin, 1);
  assert.deepEqual(response.servers[0].snapshots, []);
  assert.deepEqual(response.servers[0].tagIds, []);
  assert.equal(response.games[0].gameId, 12345);
  assert.equal(response.games[0].id, 12345);
  assert.equal(response.games[0].creatorId, 123456);
  assert.equal(response.games[0].creatorName, 'Teo');
  assert.equal(response.games[0].ip, '10.0.2.2');
  assert.equal(response.games[0].port, 19132);
  assert.equal(response.games[0].udpIp, '10.0.2.2');
  assert.equal(response.games[0].udpPort, 19132);
  assert.equal(response.games[0].active, true);
});

test('buildLegacyGameListResponse keeps empty list compatible with the APK list models', () => {
  const { buildLegacyGameListResponse } = require('../dist/utils/legacyGameResponse');

  const response = buildLegacyGameListResponse([]);

  assert.deepEqual(response, {
    code: 200,
    desc: 'success',
    auth: 1,
    servers: [],
    games: []
  });
});

test('buildLegacyGameListResponse mirrors requested version when room has no stored version', () => {
  const { buildLegacyGameListResponse } = require('../dist/utils/legacyGameResponse');

  const response = buildLegacyGameListResponse([
    {
      game_id: 'codex-room-1001',
      name: 'Sala Codex Local',
      game_mode: '1',
      status: 'waiting'
    }
  ], '0.15.10.0');

  assert.equal(response.servers[0].gameVer, '0.15.10.0');
  assert.equal(response.games[0].gameVer, '0.15.10.0');
  assert.equal(response.games[0].matchVer, '0.15.10.0');
});

test('resolveRoomHost advertises the creator IPv4 observed by the Pomelo socket', () => {
  const { resolveRoomHost } = require('../dist/utils/legacyGameResponse');

  assert.equal(typeof resolveRoomHost, 'function', 'room host resolver should be exported');
  assert.equal(resolveRoomHost('::ffff:192.0.2.5', '', '192.0.2.10'), '192.0.2.5');
  assert.equal(resolveRoomHost('192.0.2.6', '', '192.0.2.10'), '192.0.2.6');
});

test('resolveRoomHost honors explicit room host and falls back for non-IPv4 socket addresses', () => {
  const { resolveRoomHost } = require('../dist/utils/legacyGameResponse');

  assert.equal(typeof resolveRoomHost, 'function', 'room host resolver should be exported');
  assert.equal(resolveRoomHost('192.0.2.5', '203.0.113.7', '192.0.2.10'), '203.0.113.7');
  assert.equal(resolveRoomHost('2001:db8::5', '', '192.0.2.10'), '192.0.2.10');
  assert.equal(resolveRoomHost(undefined, '', '192.0.2.10'), '192.0.2.10');
});

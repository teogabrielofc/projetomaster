const test = require('node:test');
const assert = require('node:assert/strict');

test('buildGameListWhere treats legacy gameMode 0 as all modes', () => {
  const { buildGameListWhere } = require('../dist/services/gameService');

  assert.deepEqual(buildGameListWhere({ game_mode: '0' }), {
    status: { in: ['waiting', 'playing'] }
  });
});

test('buildGameListWhere filters concrete game modes', () => {
  const { buildGameListWhere } = require('../dist/services/gameService');

  assert.deepEqual(buildGameListWhere({ game_mode: '1' }), {
    game_mode: '1',
    status: { in: ['waiting', 'playing'] }
  });
});

test('buildGameListWhere filters an exact Minecraft version', () => {
  const { buildGameListWhere } = require('../dist/services/gameService');

  assert.deepEqual(buildGameListWhere({ game_ver: '0.15.10.0' }), {
    game_ver: '0.15.10.0',
    status: { in: ['waiting', 'playing'] }
  });
});

const test = require('node:test');
const assert = require('node:assert/strict');

test('apiLimiter skips public game list routes', () => {
  const { shouldSkipApiRateLimit } = require('../dist/middleware/rateLimiter');

  assert.equal(shouldSkipApiRateLimit({ path: '/api/game/list' }), true);
  assert.equal(shouldSkipApiRateLimit({ path: '/api/m/mc/v6/1/getMcOnlineRes-1.html' }), true);
  assert.equal(shouldSkipApiRateLimit({ path: '/api/game/create' }), false);
});

test('apiLimiter skips legacy APK endpoints that poll heavily', () => {
  const { shouldSkipApiRateLimit } = require('../dist/middleware/rateLimiter');

  assert.equal(shouldSkipApiRateLimit({ path: '/api/m/mc/v4/push/getPushToken' }), true);
  assert.equal(shouldSkipApiRateLimit({ path: '/api/notice/list.do' }), true);
  assert.equal(shouldSkipApiRateLimit({ path: '/mc/oversea/api/v1/pay/balance' }), true);
  assert.equal(shouldSkipApiRateLimit({ path: '/mc/oversea/api/v1/mutiplayerMarket/chestList' }), true);
  assert.equal(shouldSkipApiRateLimit({ path: '/friend_list' }), true);
});

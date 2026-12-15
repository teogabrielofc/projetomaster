const test = require('node:test');
const assert = require('node:assert/strict');

test('buildBoxUserInfoResponse returns the BoxUserInfoResp shape expected by the APK', () => {
  const { buildBoxUserInfoResponse } = require('../dist/utils/legacyBoxResponse');
  const user = {
    id: '00000000-0000-0000-0000-000000000001',
    uid: 'google_1234567890',
    nickname: 'Teo',
    avatar_url: 'https://example.test/avatar.png',
    vip_level: 2,
    sex: 1,
    created_at: new Date('2024-01-02T03:04:05Z'),
    vip_expire_date: null
  };
  const session = { mcbox_key: 'mcbox_test_key' };

  const response = buildBoxUserInfoResponse(user, session);

  assert.equal(response.code, 200);
  assert.equal(response.msg, 'success');
  assert.equal(response.result.token, 'mcbox_test_key');
  assert.equal(response.result.registerCouponsReware, 0);
  assert.equal(response.result.userSimple.yyuid, 'google_1234567890');
  assert.equal(response.result.userSimple.onlineNickName, 'Teo');
  assert.equal(response.result.userSimple.nickName, 'Teo');
  assert.equal(response.result.userSimple.avatarUrl, 'https://example.test/avatar.png');
  assert.equal(typeof response.result.userSimple.userId, 'number');
  assert.ok(response.result.userSimple.userId > 0);
  assert.ok(response.result.userSimple.userId < 1000000000);
});

test('buildBoxUserInfoResponse keeps userId stable for the same uid', () => {
  const { buildBoxUserInfoResponse } = require('../dist/utils/legacyBoxResponse');
  const user = {
    uid: 'stable_uid',
    nickname: null,
    avatar_url: null,
    vip_level: 0,
    sex: 0,
    created_at: new Date('2024-01-02T03:04:05Z'),
    vip_expire_date: null
  };

  const first = buildBoxUserInfoResponse(user, { mcbox_key: 'a' }).result.userSimple.userId;
  const second = buildBoxUserInfoResponse(user, { mcbox_key: 'b' }).result.userSimple.userId;

  assert.equal(first, second);
});

test('buildIMTokenInfoResponse returns the IMTokenInfo shape expected by the APK', () => {
  const { buildIMTokenInfoResponse } = require('../dist/utils/legacyBoxResponse');
  const response = buildIMTokenInfoResponse(
    { uid: 'stable_uid', nickname: 'Teo' },
    { im_token: 'rong_token', mcbox_key: 'mcbox_key' }
  );

  assert.equal(response.code, 200);
  assert.equal(response.msg, 'success');
  assert.equal(response.result.pushToken.code, 200);
  assert.equal(response.result.pushToken.token, 'rong_token');
  assert.equal(typeof response.result.pushToken.userId, 'number');
  assert.ok(response.result.pushToken.userId > 0);
});

test('buildAnonymousIMTokenInfoResponse returns push token for legacy unauthenticated calls', () => {
  const { buildAnonymousIMTokenInfoResponse } = require('../dist/utils/legacyBoxResponse');
  const response = buildAnonymousIMTokenInfoResponse(123456, 'fallback_token');

  assert.equal(response.code, 200);
  assert.equal(response.msg, 'success');
  assert.equal(response.result.pushToken.code, 200);
  assert.equal(response.result.pushToken.token, 'fallback_token');
  assert.equal(response.result.pushToken.userId, 123456);
});

test('buildLoginOnlineResponse returns root fields expected by LoginOnlineResponse.smali', () => {
  const { buildLoginOnlineResponse } = require('../dist/utils/legacyBoxResponse');
  const response = buildLoginOnlineResponse(
    { uid: 'stable_uid', nickname: 'Teo' },
    { token: 'online_token', im_token: 'im_token', mcbox_key: 'mcbox_key' }
  );

  assert.equal(response.code, 200);
  assert.equal(typeof response.uid, 'number');
  assert.equal(response.token, 'online_token');
  assert.equal(response.imtoken, 'im_token');
  assert.equal(response.activate, 1);
  assert.deepEqual(response.gameservers, [
    {
      ip: '127.0.0.1',
      port: 3000
    }
  ]);
});

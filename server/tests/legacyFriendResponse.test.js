const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildLegacyFriendActionResponse,
  buildLegacyFriendListResponse,
  buildLegacySearchFriendResponse
} = require('../dist/utils/legacyFriendResponse');

test('legacy friend list response matches the APK FriendListInfo model', () => {
  const response = buildLegacyFriendListResponse([{ uid: 123, nickname: 'Codex' }]);

  assert.equal(response.code, 200);
  assert.equal(response.msg, 'success');
  assert.equal(response.data[0].userId, 123);
  assert.equal(response.data[0].onlineNickName, 'Codex');
  assert.equal(response.data[0].game, null);
});

test('legacy search friend response matches the APK SearchFriendInfo model', () => {
  const response = buildLegacySearchFriendResponse([], 20);

  assert.deepEqual(response, {
    code: 200,
    msg: 'success',
    data: {
      docs: [],
      numFound: 0,
      start: 20
    }
  });
});

test('legacy friend actions return BaseFriendResp shape', () => {
  assert.deepEqual(buildLegacyFriendActionResponse(), {
    code: 200,
    msg: 'success',
    data: 'success'
  });
});

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildLegacyJoinRoomResponse } = require('../dist/utils/legacyJoinResponse');

test('legacy join room response matches the APK JoinRoomRsp success path', () => {
  assert.deepEqual(buildLegacyJoinRoomResponse(), {
    code: 200,
    desc: 'success',
    available: true,
    online: true,
    deny: false,
    full: false,
    match: true
  });
});

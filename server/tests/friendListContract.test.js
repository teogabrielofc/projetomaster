const test = require('node:test');
const assert = require('node:assert/strict');
const { FriendService } = require('../dist/services/friendService');
const { getFriendList } = require('../dist/controllers/friendController');

function invoke(handler, body, user) {
  return new Promise((resolve, reject) => {
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ status: this.statusCode, body: payload }); }
    };
    handler({ body, user }, response, reject);
  });
}

test('Android friend list types select incoming requests and accepted friends', async () => {
  const originalResolveUserId = FriendService.prototype.resolveUserId;
  const originalGetFriendList = FriendService.prototype.getFriendList;
  const calls = [];

  FriendService.prototype.resolveUserId = async userId => userId;
  FriendService.prototype.getFriendList = async (userId, listType) => {
    calls.push({ userId, listType });
    return [];
  };

  try {
    await invoke(getFriendList, { listType: 0 }, { id: 'recipient-id' });
    await invoke(getFriendList, { listType: 2 }, { id: 'accepted-user-id' });

    assert.deepEqual(calls, [
      { userId: 'recipient-id', listType: 'received' },
      { userId: 'accepted-user-id', listType: 'all' }
    ]);
  } finally {
    FriendService.prototype.resolveUserId = originalResolveUserId;
    FriendService.prototype.getFriendList = originalGetFriendList;
  }
});

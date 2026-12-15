const test = require('node:test');
const assert = require('node:assert/strict');
const { AuthService } = require('../dist/services/authService');
const { updateAccount, updateOnlineNickName } = require('../dist/controllers/authController');

function invoke(handler, body) {
  return new Promise((resolve, reject) => {
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ status: this.statusCode, body: payload }); return this; }
    };

    handler({
      body,
      headers: {},
      method: 'POST',
      url: '/profile-test',
      user: { id: 'authenticated-profile-user' },
      session: { mcbox_key: 'profile-session' }
    }, response, reject);
  });
}

const updatedUser = {
  id: 'authenticated-profile-user',
  uid: 'profile-test-user',
  nickname: 'Updated name',
  avatar_url: 'https://example.test/avatar.png',
  sex: 0,
  vip_level: 0,
  created_at: new Date('2026-01-01T00:00:00Z'),
  vip_expire_date: null
};

test('updateOnlineNickName maps the APK nickName field to the authenticated user', async () => {
  const original = AuthService.prototype.updateNickname;
  let update;
  AuthService.prototype.updateNickname = async (userId, nickname) => {
    update = { userId, nickname };
    return updatedUser;
  };

  try {
    const result = await invoke(updateOnlineNickName, {
      userId: 12345,
      nickName: 'Player from APK'
    });

    assert.equal(result.status, 200);
    assert.deepEqual(update, {
      userId: 'authenticated-profile-user',
      nickname: 'Player from APK'
    });
  } finally {
    AuthService.prototype.updateNickname = original;
  }
});

test('account update maps APK nickName and avatarUrl fields to the service schema', async () => {
  const original = AuthService.prototype.updateAccount;
  let update;
  AuthService.prototype.updateAccount = async (userId, data) => {
    update = { userId, data };
    return updatedUser;
  };

  try {
    const result = await invoke(updateAccount, {
      userId: 12345,
      nickName: 'Player from APK',
      avatarUrl: 'https://example.test/legacy-avatar.png',
      sex: 1
    });

    assert.equal(result.status, 200);
    assert.equal(update.userId, 'authenticated-profile-user');
    assert.equal(update.data.nickname, 'Player from APK');
    assert.equal(update.data.avatar_url, 'https://example.test/legacy-avatar.png');
    assert.equal(update.data.sex, 1);
  } finally {
    AuthService.prototype.updateAccount = original;
  }
});

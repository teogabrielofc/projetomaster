const test = require('node:test');
const assert = require('node:assert/strict');
const { AuthService } = require('../dist/services/authService');
const { genericAuth, loginGoogle } = require('../dist/controllers/authController');
const { formatUserSimple } = require('../dist/utils/legacyBoxResponse');

function invoke(handler, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const response = { statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ status: this.statusCode, body: payload }); }
    };
    handler({ body, headers, query: {}, method: 'POST', url: '/api/auth' }, response, reject);
  });
}

test('a public user ID cannot authenticate as that user; a session can', async () => {
  // Replace only persistence, exercising the real controller and legacy response.
  const victim = { id: 'existing-account', uid: 'local_existing', nickname: 'Existing' };
  const visitor = { id: 'new-visitor', uid: 'new_visitor', nickname: 'Visitor' };
  const replacements = {
    getUserByUid: async () => victim,
    getUserByLegacyId: async () => victim,
    getUserByMcboxKey: async key => key === 'valid-private-cookie' ? victim : undefined,
    createUser: async () => visitor,
    createSession: async () => ({ token: 'session', mcbox_key: 'cookie' })
  };
  const originals = {};
  for (const [name, fn] of Object.entries(replacements)) {
    originals[name] = AuthService.prototype[name];
    AuthService.prototype[name] = fn;
  }
  try {
    for (const claim of [{ uid: victim.uid }, { userId: formatUserSimple(victim).userId }]) {
      const result = await invoke(genericAuth, claim);
      assert.notEqual(result.body.uid, formatUserSimple(victim).userId);
    }
    const authenticated = await invoke(genericAuth, {}, { cookie: 'mcboxkey=valid-private-cookie' });
    assert.equal(authenticated.body.uid, formatUserSimple(victim).userId);
  } finally {
    Object.assign(AuthService.prototype, originals);
  }
});

test('a plain Google ID cannot mint a Google session', async () => {
  const result = await invoke(loginGoogle, { googleId: 'public-google-id' });
  assert.equal(result.status, 401);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');

// Uses the running stack and its database. Creates isolated local test users;
// never supplies a Google identity or touches an existing account.
const baseUrl = (process.env.PROJETO_MASTER_TEST_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const localPath = '/api/m/mc/v4/user/login_local';
const newKey = () => randomBytes(32).toString('hex');

async function post(path, body, cookie) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000)
  });
  return { response, body: await response.json() };
}

test('Android form login receives the legacy encrypted response and session cookie', async () => {
  const key = newKey();
  const response = await fetch(`${baseUrl}${localPath}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'okhttp/3.2.0' },
    body: new URLSearchParams({ localKey: key, nickname: 'Teste Android local' }),
    signal: AbortSignal.timeout(30000)
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /mcboxkey=.*HttpOnly/i);
  const bytes = Buffer.from(await response.text(), 'base64');
  const mask = Buffer.from('kj9T6NgLyGz0ehs6');
  for (let i = bytes.length - 1, k = 0; i >= 0; i--, k++) bytes[i] ^= mask[k % mask.length];
  const decoded = JSON.parse(bytes.toString('utf8'));
  assert.equal(decoded.code, 200);
  assert.equal(decoded.authProvider, 'local');
  assert.equal(decoded.result.userSimple.onlineNickName, 'Teste Android local');
  assert.equal(JSON.stringify(decoded).includes(key), false);
});

test('local login creates a local identity and a usable authenticated session', async () => {
  const key = newKey();
  const result = await post(localPath, { localKey: key, nickname: 'Teste local de integração' });
  assert.equal(result.response.status, 200);
  assert.equal(result.body.authProvider, 'local');
  assert.match(result.body.result.userSimple.yyuid, /^local_/);
  assert.equal(typeof result.body.result.userSimple.userId, 'number');
  assert.ok(result.body.result.token);
  assert.equal(JSON.stringify(result.body).includes(key), false, 'registration must not echo the installation secret');

  const setCookie = result.response.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/i);
  const cookie = setCookie.split(';')[0];
  const online = await post('/api/auth', { deviceId: 'integration-local-auth' }, cookie);
  assert.equal(online.response.status, 200);
  assert.equal(online.body.uid, result.body.result.userSimple.userId);
  const friends = await post('/friend_list', { userId: online.body.uid, listType: 'all' }, cookie);
  assert.equal(friends.response.status, 200);
  assert.equal(friends.body.code, 200);
});

test('a local credential keeps its identity on relogin but does not alias another credential', async () => {
  const key = newKey();
  const first = await post(localPath, { localKey: key });
  const repeat = await post(localPath, { localKey: key.toUpperCase() });
  const other = await post(localPath, { localKey: newKey() });
  for (const result of [first, repeat, other]) assert.equal(result.response.status, 200);
  assert.equal(repeat.body.result.userSimple.userId, first.body.result.userSimple.userId);
  assert.notEqual(other.body.result.userSimple.userId, first.body.result.userSimple.userId);
});

test('simultaneous first local logins resolve the same account', async () => {
  const key = newKey();
  const results = await Promise.all([
    post(localPath, { localKey: key }), post(localPath, { localKey: key })
  ]);
  for (const result of results) assert.equal(result.response.status, 200);
  assert.equal(results[0].body.result.userSimple.userId, results[1].body.result.userSimple.userId);
});

// Invalid attempts run last so they do not consume the legitimate login
// rate-limit allowance needed by the concurrent success case above.
test('local login rejects Android IDs and Google claims as local credentials', async () => {
  for (const body of [
    { localKey: '0123456789abcdef' },
    { googleId: 'claimed-google-user' },
    { localKey: 'z'.repeat(64) },
    { localKey: [newKey()] }
  ]) {
    const result = await post(localPath, body);
    assert.equal(result.response.status, 400);
    assert.equal(result.body.code, 400);
  }
});

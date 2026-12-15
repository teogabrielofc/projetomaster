const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const testSecret = 'room-token-test-secret-with-at-least-32-bytes';
process.env.ROOM_AUTH_TOKEN_SECRET = testSecret;

const {
  issueRoomAuthToken,
  verifyRoomAuthToken
} = require('../dist/services/roomAuthTokenService');
const { validateRoomAuthTokenSecret } = require('../dist/config');

const now = new Date('2026-10-15T12:00:00.000Z');
const nowSeconds = Math.floor(now.getTime() / 1000);
const sessionExpiresAt = new Date(now.getTime() + 60_000);

const issue = (overrides = {}) => issueRoomAuthToken({
  userId: 'internal-user-1',
  sessionId: 'account-session-1',
  expiresAt: sessionExpiresAt,
  ...overrides
}, now);

const signedClaims = (overrides = {}) => jwt.sign({
  sub: 'internal-user-1',
  sid: 'account-session-1',
  purpose: 'room-auth',
  iss: 'projeto-master',
  aud: 'multiplayer-room',
  iat: nowSeconds,
  exp: nowSeconds + 60,
  ...overrides
}, testSecret, { algorithm: 'HS256' });

test('issues and verifies a room token bound to its account user and session', () => {
  const claims = verifyRoomAuthToken(issue(), now);

  assert.equal(claims.sub, 'internal-user-1');
  assert.equal(claims.sid, 'account-session-1');
  assert.equal(claims.purpose, 'room-auth');
  assert.equal(typeof claims.iss, 'string');
  assert.ok(claims.aud);
  assert.equal(claims.iat, nowSeconds);
  assert.ok(claims.exp <= Math.floor(sessionExpiresAt.getTime() / 1000));
});

test('caps room-token expiry at the account-session expiry', () => {
  const tokenExpiry = verifyRoomAuthToken(issue(), now).exp;

  assert.equal(tokenExpiry, Math.floor(sessionExpiresAt.getTime() / 1000));
});

test('rejects issuance for an expired or non-finite account-session expiry', () => {
  assert.throws(() => issue({ expiresAt: new Date(now.getTime()) }));
  assert.throws(() => issue({ expiresAt: new Date(Number.NaN) }));
});

test('rejects a token whose signature was tampered with', () => {
  const token = issue();
  const replacement = token.endsWith('a') ? 'b' : 'a';

  assert.throws(() => verifyRoomAuthToken(`${token.slice(0, -1)}${replacement}`, now));
});

test('rejects malformed JWT input', () => {
  assert.throws(() => verifyRoomAuthToken('not.a.jwt', now));
});

test('rejects a token with the wrong issuer', () => {
  assert.throws(() => verifyRoomAuthToken(signedClaims({ iss: 'other-service' }), now));
});

test('rejects a token with the wrong audience', () => {
  assert.throws(() => verifyRoomAuthToken(signedClaims({ aud: 'account-api' }), now));
});

test('rejects a token with the wrong purpose', () => {
  assert.throws(() => verifyRoomAuthToken(signedClaims({ purpose: 'account-auth' }), now));
});

test('requires a dedicated strong room-token secret in production', () => {
  assert.throws(
    () => validateRoomAuthTokenSecret({ NODE_ENV: 'production', ROOM_AUTH_TOKEN_SECRET: '' }),
    /ROOM_AUTH_TOKEN_SECRET/
  );
  assert.throws(
    () => validateRoomAuthTokenSecret({ NODE_ENV: 'production', ROOM_AUTH_TOKEN_SECRET: 'short' }),
    /ROOM_AUTH_TOKEN_SECRET/
  );
  assert.doesNotThrow(() => validateRoomAuthTokenSecret({
    NODE_ENV: 'production',
    ROOM_AUTH_TOKEN_SECRET: '0123456789abcdef0123456789abcdef'
  }));
});

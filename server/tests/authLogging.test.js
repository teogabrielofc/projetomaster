const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Writable } = require('node:stream');
const winston = require('winston');

function captureLogs(logger) {
  const previousTransports = [...logger.transports];
  const entries = [];
  const transport = new winston.transports.Stream({
    stream: new Writable({
      write(chunk, _encoding, callback) {
        entries.push(chunk.toString());
        callback();
      }
    }),
    format: winston.format.json()
  });

  logger.clear();
  logger.add(transport);

  return {
    entries,
    restore() {
      logger.clear();
      for (const previousTransport of previousTransports) logger.add(previousTransport);
    }
  };
}

function invoke(handler, request) {
  return new Promise((resolve, reject) => {
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      cookie() { return this; },
      type() { return this; },
      json(payload) { resolve(payload); return this; },
      send(payload) { resolve(payload); return this; }
    };
    handler(request, response, reject);
  });
}

test('HTTP auth handlers do not write issued session credentials to logs', async () => {
  const logger = require('../dist/utils/logger').default;
  const logs = captureLogs(logger);
  const { AuthService } = require('../dist/services/authService');
  const originals = {
    createUser: AuthService.prototype.createUser,
    createSession: AuthService.prototype.createSession,
    findOrCreateUserBySocial: AuthService.prototype.findOrCreateUserBySocial,
    getUserBySessionToken: AuthService.prototype.getUserBySessionToken
  };
  const sessionSecret = 'issued-session-secret-must-not-appear-in-logs';
  const user = {
    id: 'logging-test-user',
    uid: 'logging-test-uid',
    nickname: 'Logging test',
    avatar_url: '',
    vip_level: 0,
    sex: 0,
    created_at: new Date('2026-01-01T00:00:00Z'),
    vip_expire_date: null
  };

  AuthService.prototype.createUser = async () => user;
  AuthService.prototype.createSession = async () => ({
    id: 'logging-test-session',
    token: sessionSecret,
    mcbox_key: sessionSecret,
    im_token: sessionSecret
  });
  AuthService.prototype.findOrCreateUserBySocial = async () => user;
  AuthService.prototype.getUserBySessionToken = async () => undefined;

  try {
    const { createVisitor, genericAuth, loginFacebook, loginTwitter } = require('../dist/controllers/authController');
    const request = (body) => ({
      body,
      headers: { 'user-agent': 'test-agent' },
      method: 'POST',
      url: '/test-login',
      ip: '127.0.0.1',
      secure: false
    });

    await invoke(createVisitor, request({ deviceId: 'logging-test-device' }));
    await invoke(loginFacebook, request({ facebookId: 'logging-test-facebook-id' }));
    await invoke(loginTwitter, request({ twitterId: 'logging-test-twitter-id' }));
    await invoke(genericAuth, {
      ...request({}),
      url: `/api/auth?access_token=${sessionSecret}`,
      query: { access_token: sessionSecret }
    });

    const logText = logs.entries.join('');
    assert.equal(logText.includes(sessionSecret), false, 'full session credentials must not be logged');
    assert.equal(logText.includes(sessionSecret.slice(0, 10)), false,
      'truncated session credentials must not be logged either');
  } finally {
    AuthService.prototype.createUser = originals.createUser;
    AuthService.prototype.createSession = originals.createSession;
    AuthService.prototype.findOrCreateUserBySocial = originals.findOrCreateUserBySocial;
    AuthService.prototype.getUserBySessionToken = originals.getUserBySessionToken;
    logs.restore();
  }
});

test('request logging redacts nested credentials in query and body data', () => {
  const logger = require('../dist/utils/logger').default;
  const logs = captureLogs(logger);
  const requestSecret = 'query-and-body-credential-must-not-be-logged';
  const requestLogger = require('../dist/middleware/requestLogger').requestLogger;
  const response = new EventEmitter();
  const request = {
    body: { nested: { installationKey: requestSecret } },
    query: { credentials: { accessToken: requestSecret } },
    headers: {},
    method: 'GET',
    originalUrl: `/test?accessToken=${requestSecret}`,
    path: '/test',
    ip: '127.0.0.1'
  };

  try {
    requestLogger(request, response, () => {});
    const logText = logs.entries.join('');
    assert.equal(logText.includes(requestSecret), false,
      'nested query and body credentials must not be logged');
  } finally {
    logs.restore();
  }
});

const test = require('node:test');
const assert = require('node:assert/strict');

test('extractSessionCredentials reads mcboxkey from Cookie header', () => {
  const { extractSessionCredentials } = require('../dist/utils/authCredentials');

  const credentials = extractSessionCredentials({
    headers: {
      cookie: 'theme=dark; mcboxkey=from_cookie; other=1'
    }
  });

  assert.equal(credentials.mcboxKey, 'from_cookie');
  assert.equal(credentials.token, undefined);
});

test('extractSessionCredentials prefers explicit mcboxkey header over Cookie header', () => {
  const { extractSessionCredentials } = require('../dist/utils/authCredentials');

  const credentials = extractSessionCredentials({
    headers: {
      mcboxkey: 'from_header',
      cookie: 'mcboxkey=from_cookie',
      authorization: 'Bearer jwt_token'
    }
  });

  assert.equal(credentials.mcboxKey, 'from_header');
  assert.equal(credentials.token, 'jwt_token');
});

test('extractSessionCredentials reads legacy mcboxkey and token from form body', () => {
  const { extractSessionCredentials } = require('../dist/utils/authCredentials');

  const credentials = extractSessionCredentials({
    headers: {},
    body: {
      mcboxkey: 'from_body',
      token: 'body_token'
    }
  });

  assert.equal(credentials.mcboxKey, 'from_body');
  assert.equal(credentials.token, 'body_token');
});

test('extractSessionCredentials reads legacy mcboxkey and token from query string', () => {
  const { extractSessionCredentials } = require('../dist/utils/authCredentials');

  const credentials = extractSessionCredentials({
    headers: {},
    query: {
      mcbox_key: 'from_query',
      access_token: 'query_token'
    }
  });

  assert.equal(credentials.mcboxKey, 'from_query');
  assert.equal(credentials.token, 'query_token');
});

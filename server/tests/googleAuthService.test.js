const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const { GoogleAuthService } = require('../dist/services/googleAuthService');

test('Google verification fails closed without a configured audience', async () => {
  const saved = [process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_IDS];
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_IDS;
  try {
    assert.equal(await new GoogleAuthService().verifyToken('not-a-verified-google-token'), null);
  } finally {
    for (const [i, name] of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_IDS'].entries()) {
      if (saved[i] === undefined) delete process.env[name]; else process.env[name] = saved[i];
    }
  }
});

test('Google verification requires issuer, audience, subject and future expiry', async () => {
  const saved = process.env.GOOGLE_CLIENT_IDS;
  const originalGet = axios.get;
  process.env.GOOGLE_CLIENT_IDS = 'test-client.apps.googleusercontent.com';
  const valid = {
    iss: 'https://accounts.google.com', aud: process.env.GOOGLE_CLIENT_IDS,
    azp: process.env.GOOGLE_CLIENT_IDS, sub: 'verified-subject', exp: Math.floor(Date.now() / 1000) + 3600
  };
  try {
    const service = new GoogleAuthService();
    for (const invalid of [
      { ...valid, aud: 'someone-elses-client' },
      { ...valid, iss: 'https://not-google.example' },
      { ...valid, exp: undefined },
      { ...valid, exp: 'not-a-number' },
      { ...valid, exp: 1 },
      { ...valid, sub: '' }
    ]) {
      axios.get = async () => ({ data: invalid });
      assert.equal(await service.verifyToken('test-token'), null);
    }
    axios.get = async () => ({ data: valid });
    assert.deepEqual(await service.verifyToken('test-token'), valid);
    axios.get = async () => { throw new Error('verification service unavailable'); };
    assert.equal(await service.verifyToken('test-token'), null);
  } finally {
    axios.get = originalGet;
    if (saved === undefined) delete process.env.GOOGLE_CLIENT_IDS; else process.env.GOOGLE_CLIENT_IDS = saved;
  }
});

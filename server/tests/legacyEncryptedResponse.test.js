const test = require('node:test');
const assert = require('node:assert/strict');

const decryptLikeApk = (value) => {
  const key = Buffer.from('kj9T6NgLyGz0ehs6', 'utf8');
  const input = Buffer.from(value, 'base64');
  const output = Buffer.alloc(input.length);

  let keyIndex = 0;
  for (let i = input.length - 1; i >= 0; i -= 1) {
    output[i] = input[i] ^ key[keyIndex];
    keyIndex = (keyIndex + 1) % key.length;
  }

  return output.toString('utf8');
};

test('encryptLegacyPayload matches the APK response decoder', () => {
  const { encryptLegacyPayload } = require('../dist/utils/legacyEncryptedResponse');
  const payload = {
    code: 200,
    msg: 'success',
    result: {
      token: 'mcbox_key',
      registerCouponsReware: 0
    }
  };

  assert.deepEqual(JSON.parse(decryptLikeApk(encryptLegacyPayload(payload))), payload);
});

test('shouldEncryptLegacyResponse only targets the old APK user agent', () => {
  const { shouldEncryptLegacyResponse } = require('../dist/utils/legacyEncryptedResponse');

  assert.equal(
    shouldEncryptLegacyResponse({ headers: { 'user-agent': 'okhttp/3.2.0' } }),
    true
  );
  assert.equal(
    shouldEncryptLegacyResponse({ headers: { 'user-agent': 'curl/8.0.0' } }),
    false
  );
});

const test = require('node:test');
const assert = require('node:assert/strict');

test('getOnlineParams returns the BaseOVersionResp data shape expected by the APK', async () => {
  const { SystemService } = require('../dist/services/systemService');
  const service = new SystemService();

  const params = await service.getOnlineParams();

  assert.ok(Array.isArray(params.onlineParam));
  assert.ok(params.onlineParam.length > 0);
  for (const item of params.onlineParam) {
    assert.equal(typeof item.name, 'string');
    assert.equal(typeof item.value, 'string');
  }
});

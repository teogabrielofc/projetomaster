const test = require('node:test');
const assert = require('node:assert/strict');

const { ShopService } = require('../dist/services/shopService');

test('shop chest list uses numeric ids expected by APK shop item models', async () => {
  const service = new ShopService();
  const items = await service.getChestList();

  assert.equal(typeof items[0].id, 'number');
  assert.equal(typeof items[0].category, 'number');
  assert.equal(Array.isArray(items[0].scopeList), true);
});

test('shop scope list returns scope/name pairs expected by APK shop type model', async () => {
  const service = new ShopService();
  const scopes = await service.getScopeList();

  assert.deepEqual(Object.keys(scopes[0]).sort(), ['name', 'scope']);
  assert.match(scopes[0].scope, /^\d+$/);
});

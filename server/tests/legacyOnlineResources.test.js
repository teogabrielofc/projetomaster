const test = require('node:test');
const assert = require('node:assert/strict');
const { buildLegacyOnlineResourcesResponse } = require('../dist/utils/legacyOnlineResources');

test('online-resource response matches the APK TgMapResource model', () => {
  assert.deepEqual(buildLegacyOnlineResourcesResponse(), {
    code: 200,
    msg: 'success',
    result: {
      ApiOnlineResources: []
    }
  });
});

test('online-resource response keeps available resource fields under the expected list', () => {
  const resource = {
    id: 17,
    name: 'Parkour map',
    fileMd5: 'abc123',
    fileUrl: 'https://example.invalid/map.zip'
  };

  const response = buildLegacyOnlineResourcesResponse([resource]);

  assert.deepEqual(response.result.ApiOnlineResources, [resource]);
  assert.equal(Object.hasOwn(response, 'data'), false);
});

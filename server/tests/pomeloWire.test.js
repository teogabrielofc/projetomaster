const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');

// Captured protocol shape from NetEase libpomelo2 pr_msg.c: request IDs
// use least-significant seven-bit groups first, including in responses.
test('Pomelo preserves native request IDs across the 127-byte boundary', async () => {
  const previous = process.env.GAME_POMELO_PORT;
  process.env.GAME_POMELO_PORT = '0';
  const { startPomeloServer } = require('../dist/pomeloServer');
  if (previous === undefined) delete process.env.GAME_POMELO_PORT;
  else process.env.GAME_POMELO_PORT = previous;
  const server = startPomeloServer();
  await once(server, 'listening');
  const socket = net.connect(server.address().port, '127.0.0.1');
  const packets = [];
  let buffered = Buffer.alloc(0);
  socket.on('data', chunk => {
    buffered = Buffer.concat([buffered, chunk]);
    while (buffered.length >= 4) {
      const length = buffered.readUIntBE(1, 3);
      if (buffered.length < length + 4) break;
      packets.push(buffered.subarray(0, length + 4));
      buffered = buffered.subarray(length + 4);
      socket.emit('packet');
    }
  });
  try {
    await once(socket, 'connect');
    for (const [id, wireId] of [
      [1, [1]], [127, [127]], [128, [128, 1]],
      [16384, [128, 128, 1]], [0xffffffff, [255, 255, 255, 255, 15]]
    ]) {
      const route = Buffer.from('gate.gateHandler.queryEntry');
      const body = Buffer.concat([
        Buffer.from([0, ...wireId, route.length]), route,
        Buffer.from('{"uid":123}')
      ]);
      const header = Buffer.alloc(4);
      header[0] = 4;
      header.writeUIntBE(body.length, 1, 3);
      socket.write(Buffer.concat([header, body]));
      while (!packets.length) {
        await once(socket, 'packet', { signal: AbortSignal.timeout(3000) });
      }
      const response = packets.shift();
      assert.equal(response[0], 4);
      assert.equal(response[4], 4);
      assert.deepEqual([...response.subarray(5, 5 + wireId.length)], wireId,
        `response must preserve native ID ${id}`);
      const payloadOffset = 5 + wireId.length;
      // The shipped libmcnetwork.so is a modified libpomelo2. Its decoder
      // advances past the type byte at 0xecde before parsing the JSON body;
      // pc_lib_strdup_json_with_type (0xc570) writes ASCII '0'.
      assert.equal(response[payloadOffset], 0x30,
        'native client requires its JSON type marker before the opening brace');
      const json = JSON.parse(response.subarray(payloadOffset + 1).toString());
      assert.equal(json.code, 200);
      assert.ok(json.host);
    }

    const missingRoute = Buffer.from('lobby.lobbyHandler.unknownWireTest');
    const unknownBody = Buffer.concat([
      Buffer.from([0, 42, missingRoute.length]), missingRoute,
      Buffer.from('{}')
    ]);
    const unknownHeader = Buffer.alloc(4);
    unknownHeader[0] = 4;
    unknownHeader.writeUIntBE(unknownBody.length, 1, 3);
    socket.write(Buffer.concat([unknownHeader, unknownBody]));
    while (!packets.length) {
      await once(socket, 'packet', { signal: AbortSignal.timeout(3000) });
    }
    const unknownResponse = packets.shift();
    const unknownPayloadOffset = 5 + 1;
    assert.equal(unknownResponse[unknownPayloadOffset], 0x30);
    const unknownJson = JSON.parse(unknownResponse.subarray(unknownPayloadOffset + 1).toString());
    assert.equal(unknownJson.code, 501);
    assert.equal(unknownJson.desc, 'route_not_implemented');
  } finally {
    socket.destroy();
    await new Promise(resolve => server.close(resolve));
  }
});

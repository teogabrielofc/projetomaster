const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

const port = Number(process.env.PROJETO_MASTER_POMELO_PORT || 3010);
const routeName = 'lobby.lobbyHandler.miniGamePrivilege';

function encodeVarint(value) {
  const bytes = [];
  do {
    const byte = value & 0x7f;
    value >>>= 7;
    bytes.push(byte | (value ? 0x80 : 0));
  } while (value);
  return Buffer.from(bytes);
}

function connect() {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, process.env.PROJETO_MASTER_POMELO_HOST || '127.0.0.1');
    socket.once('connect', () => resolve(socket));
    socket.once('error', reject);
  });
}

function request(socket, id, route, payload) {
  const routeBuffer = Buffer.from(route);
  const message = Buffer.concat([
    Buffer.from([0]),
    encodeVarint(id),
    Buffer.from([routeBuffer.length]),
    routeBuffer,
    Buffer.from(JSON.stringify(payload))
  ]);
  const header = Buffer.alloc(4);
  header[0] = 4;
  header.writeUIntBE(message.length, 1, 3);

  return new Promise((resolve, reject) => {
    let buffered = Buffer.alloc(0);
    const finish = (error, value) => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onError);
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error(`Pomelo timeout: ${route}`)), 5000);
    const onData = chunk => {
      buffered = Buffer.concat([buffered, chunk]);
      if (buffered.length < 4) return;
      const packetLength = buffered.readUIntBE(1, 3);
      if (buffered.length < packetLength + 4) return;
      const body = buffered.subarray(4, packetLength + 4);
      let offset = 1;
      let responseId = 0;
      let shift = 0;
      while (true) {
        const byte = body[offset++];
        responseId |= (byte & 0x7f) << shift;
        if (!(byte & 0x80)) break;
        shift += 7;
      }
      const marker = body[offset++];
      const response = JSON.parse(body.subarray(offset).toString('utf8'));
      if (responseId !== id) return finish(new Error(`Unexpected response id ${responseId}`));
      if (marker !== 0x30) return finish(new Error('Missing Pomelo JSON type marker'));
      finish(null, response);
    };
    const onError = error => finish(error);

    socket.on('data', onData);
    socket.once('error', onError);
    socket.write(Buffer.concat([header, message]));
  });
}

test('Pomelo miniGamePrivilege returns every minigame unlocked for free', async () => {
  const socket = await connect();

  try {
    const response = await request(socket, 1, routeName, {
      userId: 12345,
      gameMode: '9,10,11,12,13'
    });

    assert.equal(response.code, 200);
    assert.equal(response.desc, 'success');
    assert.equal(response.data.length, 5);
    assert.deepEqual(response.data.map(item => item.gameMode), [9, 10, 11, 12, 13]);
    for (const item of response.data) {
      assert.match(item.id, /^\d+$/);
      assert.equal(item.privilege, true);
      assert.equal(item.price, 0);
      assert.equal(item.discount, 0);
    }
  } finally {
    socket.destroy();
  }
});

test('Pomelo miniGamePrivilege answers a single requested gameMode with that mode unlocked', async () => {
  const socket = await connect();

  try {
    const response = await request(socket, 1, routeName, {
      userId: 12345,
      gameMode: '10'
    });

    assert.equal(response.code, 200);
    assert.equal(response.data.length, 1);
    assert.equal(response.data[0].id, '10');
    assert.equal(response.data[0].gameMode, 10);
    assert.equal(response.data[0].privilege, true);
  } finally {
    socket.destroy();
  }
});

test('Pomelo gameSkills returns an empty skill-score list when none are stored', async () => {
  const socket = await connect();

  try {
    const response = await request(socket, 1, 'lobby.miniGameHandler.gameSkills', {
      gameMode: 'reckless_hero'
    });

    assert.deepEqual(response, {
      code: 200,
      desc: 'success',
      data: []
    });
  } finally {
    socket.destroy();
  }
});

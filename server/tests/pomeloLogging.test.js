const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');
const { Writable } = require('node:stream');
const winston = require('winston');

test('Pomelo logs never persist credentials from inbound request packets', async () => {
  const previousPort = process.env.GAME_POMELO_PORT;
  process.env.GAME_POMELO_PORT = '0';
  const { startPomeloServer } = require('../dist/pomeloServer');
  const logger = require('../dist/utils/logger').default;
  if (previousPort === undefined) delete process.env.GAME_POMELO_PORT;
  else process.env.GAME_POMELO_PORT = previousPort;

  const output = [];
  const capture = new winston.transports.Stream({
    stream: new Writable({
      write(chunk, _encoding, callback) {
        output.push(chunk.toString());
        callback();
      }
    }),
    format: winston.format.json()
  });
  logger.add(capture);

  const server = startPomeloServer();
  await once(server, 'listening');
  const socket = net.connect(server.address().port, '127.0.0.1');
  const secret = 'pomelo-test-secret-that-must-not-be-logged';

  try {
    await once(socket, 'connect');

    const route = Buffer.from('unimplemented.sensitiveRoute');
    const payload = Buffer.from(JSON.stringify({ token: secret, nested: { authToken: secret } }));
    const body = Buffer.concat([Buffer.from([0, 1, route.length]), route, payload]);
    const header = Buffer.alloc(4);
    header[0] = 4;
    header.writeUIntBE(body.length, 1, 3);
    const responseReceived = once(socket, 'data', { signal: AbortSignal.timeout(3000) });
    socket.write(Buffer.concat([header, body]));
    await responseReceived;

    const logText = output.join('');
    assert.equal(logText.includes(secret), false, 'credential text must not be logged');
    assert.equal(logText.includes(Buffer.from(secret).toString('hex')), false,
      'raw packet hex must not expose credential text');
  } finally {
    socket.destroy();
    logger.remove(capture);
    await new Promise(resolve => server.close(resolve));
  }
});

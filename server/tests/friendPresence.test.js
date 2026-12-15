const test = require('node:test');
const assert = require('node:assert/strict');
const { FriendPresenceRegistry } = require('../dist/utils/friendPresence');

test('tracking the same authenticated socket repeatedly is idempotent', () => {
  const registry = new FriendPresenceRegistry();
  const socket = {};

  registry.track(socket, 'user-a', 'session-a');
  registry.track(socket, 'user-a', 'session-a');

  assert.deepEqual(registry.connectedSessions(), [{ userId: 'user-a', sessionId: 'session-a' }]);
});

test('a session remains present until its final socket closes', () => {
  const registry = new FriendPresenceRegistry();
  const firstSocket = {};
  const secondSocket = {};

  registry.track(firstSocket, 'user-a', 'session-a');
  registry.track(secondSocket, 'user-a', 'session-a');
  assert.equal(registry.connectedSessions().length, 1);

  registry.untrack(firstSocket);
  assert.deepEqual(registry.connectedSessions(), [{ userId: 'user-a', sessionId: 'session-a' }]);

  registry.untrack(secondSocket);
  assert.deepEqual(registry.connectedSessions(), []);
});

test('tracking a socket under a replacement session detaches its prior session', () => {
  const registry = new FriendPresenceRegistry();
  const socket = {};

  registry.track(socket, 'user-a', 'session-old');
  registry.track(socket, 'user-b', 'session-new');

  assert.deepEqual(registry.connectedSessions(), [{ userId: 'user-b', sessionId: 'session-new' }]);
});

test('an untracked anonymous socket cannot create presence', () => {
  const registry = new FriendPresenceRegistry();
  const anonymousSocket = {};

  registry.untrack(anonymousSocket);

  assert.deepEqual(registry.connectedSessions(), []);
});

test('a socket closed during session lookup cannot be registered after the close event', () => {
  const registry = new FriendPresenceRegistry();
  const socket = { destroyed: false };

  registry.track(socket, 'user-a', 'session-a');
  socket.destroyed = true;
  registry.untrack(socket);

  registry.track(socket, 'user-a', 'session-a');

  assert.deepEqual(registry.connectedSessions(), []);
});

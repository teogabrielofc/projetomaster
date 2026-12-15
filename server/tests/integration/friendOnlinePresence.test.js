const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { legacyUserIdForUser } = require('../../dist/utils/legacyBoxResponse');

const baseUrl = (process.env.PROJETO_MASTER_TEST_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const pomeloPort = Number(process.env.PROJETO_MASTER_POMELO_PORT || 3010);
const pomeloHost = process.env.PROJETO_MASTER_POMELO_HOST || '127.0.0.1';

function encodeVarint(value) {
  const bytes = [];
  do {
    const byte = value & 0x7f;
    value >>>= 7;
    bytes.push(byte | (value ? 0x80 : 0));
  } while (value);
  return Buffer.from(bytes);
}

function connectPomelo() {
  return new Promise((resolve, reject) => {
    const socket = net.connect(pomeloPort, pomeloHost);
    socket.once('connect', () => resolve(socket));
    socket.once('error', reject);
  });
}

function pomeloRequest(socket, id, route, payload) {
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

async function closeSocket(socket) {
  if (!socket || socket.destroyed) return;
  const closed = once(socket, 'close').catch(() => {});
  socket.destroy();
  await closed;
}

test('friend_list reports only authenticated active Pomelo sessions as online', async () => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const users = [];
  const sessions = [];
  const friendships = [];
  const sockets = [];
  let requestId = 1;

  const createUser = async name => {
    const user = await prisma.user.create({
      data: { uid: `friend-online-${name}-${suffix}`, nickname: `${name} friend fixture` }
    });
    users.push(user);
    return user;
  };
  const createSession = async (user, expiresAt = new Date(Date.now() + 120_000)) => {
    const session = await prisma.userSession.create({
      data: {
        user_id: user.id,
        token: `friend-online-token-${randomUUID()}`,
        mcbox_key: `friend-online-key-${randomUUID()}`,
        expires_at: expiresAt
      }
    });
    sessions.push(session);
    return session;
  };
  const connectAs = async (user, session) => {
    const socket = await connectPomelo();
    sockets.push(socket);
    const payload = session ? { token: session.token } : { uid: legacyUserIdForUser(user) };
    const response = await pomeloRequest(
      socket,
      requestId++,
      'connector.entryHandler.entryV2',
      payload
    );
    assert.equal(response.code, 200);
    return socket;
  };
  const list = async (owner, session, listType) => {
    const response = await fetch(`${baseUrl}/friend_list`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `mcboxkey=${session.mcbox_key}`
      },
      body: JSON.stringify({ userId: legacyUserIdForUser(owner), listType }),
      signal: AbortSignal.timeout(10_000)
    });
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };
  const closeAndForget = async socket => {
    const index = sockets.indexOf(socket);
    if (index >= 0) sockets.splice(index, 1);
    await closeSocket(socket);
  };

  try {
    const owner = await createUser('owner');
    const onlineFriend = await createUser('online');
    const offlineFriend = await createUser('offline');
    const revokedFriend = await createUser('revoked');
    const expiredFriend = await createUser('expired');
    const noExpiryFriend = await createUser('no-expiry');

    for (const friend of [onlineFriend, offlineFriend, revokedFriend, expiredFriend, noExpiryFriend]) {
      const relation = await prisma.friend.create({
        data: { user_id: owner.id, friend_id: friend.id, status: 'accepted' }
      });
      friendships.push(relation);
    }

    const ownerSession = await createSession(owner);
    const onlineSession = await createSession(onlineFriend);
    const revokedSession = await createSession(revokedFriend);
    const expiredSession = await createSession(expiredFriend);
    const noExpirySession = await createSession(noExpiryFriend, null);

    const crossAccountList = await fetch(`${baseUrl}/friend_list`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `mcboxkey=${onlineSession.mcbox_key}`
      },
      body: JSON.stringify({ userId: legacyUserIdForUser(owner), listType: 2 }),
      signal: AbortSignal.timeout(10_000)
    });
    assert.equal(crossAccountList.status, 403, 'a session cannot query another user friend list');

    const onlineSocket1 = await connectAs(onlineFriend, onlineSession);
    const onlineSocket2 = await connectAs(onlineFriend, onlineSession);
    const revokedSocket = await connectAs(revokedFriend, revokedSession);
    await connectAs(expiredFriend, expiredSession);
    await connectAs(noExpiryFriend, noExpirySession);
    await connectAs(offlineFriend, undefined);

    await prisma.userSession.delete({ where: { id: revokedSession.id } });
    await prisma.userSession.update({
      where: { id: expiredSession.id },
      data: { expires_at: new Date(Date.now() - 1000) }
    });

    const expectedInitiallyOnline = [
      legacyUserIdForUser(onlineFriend),
      legacyUserIdForUser(noExpiryFriend)
    ].sort((a, b) => a - b);
    const onlineList = await list(owner, ownerSession, 1);
    assert.deepEqual(
      onlineList.map(friend => friend.userId).sort((a, b) => a - b),
      expectedInitiallyOnline,
      'listType=1 must exclude offline, UID-only, and revoked-session friends'
    );

    const allList = await list(owner, ownerSession, 2);
    const statusById = Object.fromEntries(allList.map(friend => [friend.userId, friend.onlineStatus]));
    assert.equal(statusById[legacyUserIdForUser(onlineFriend)], 'online');
    assert.equal(statusById[legacyUserIdForUser(noExpiryFriend)], 'online');
    assert.equal(statusById[legacyUserIdForUser(offlineFriend)], 'offline');
    assert.equal(statusById[legacyUserIdForUser(revokedFriend)], 'offline');
    assert.equal(statusById[legacyUserIdForUser(expiredFriend)], 'offline');

    await closeAndForget(onlineSocket1);
    const afterPartialClose = await list(owner, ownerSession, 1);
    assert.ok(
      afterPartialClose.some(friend => friend.userId === legacyUserIdForUser(onlineFriend)),
      'one remaining socket must preserve session presence'
    );

    await closeAndForget(onlineSocket2);
    const afterFinalClose = await list(owner, ownerSession, 1);
    assert.ok(
      !afterFinalClose.some(friend => friend.userId === legacyUserIdForUser(onlineFriend)),
      'closing the final socket must clear presence'
    );

    assert.equal(revokedSocket.destroyed, false, 'revocation is checked while its socket remains open');
  } finally {
    await Promise.all(sockets.map(closeSocket));
    if (friendships.length) {
      await prisma.friend.deleteMany({ where: { id: { in: friendships.map(row => row.id) } } });
    }
    if (sessions.length) {
      await prisma.userSession.deleteMany({ where: { id: { in: sessions.map(row => row.id) } } });
    }
    if (users.length) {
      await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } });
    }
    await prisma.$disconnect();
  }
});

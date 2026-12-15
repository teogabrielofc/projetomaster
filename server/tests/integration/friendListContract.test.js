const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { FriendService } = require('../../dist/services/friendService');
const { buildLegacyFriendListResponse } = require('../../dist/utils/legacyFriendResponse');

test('incoming requests and friend profiles match the Android friend list model', async () => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const createdUserIds = [];
  let requestId;

  try {
    const sender = await prisma.user.create({
      data: { uid: `friend-list-sender-${suffix}`, nickname: 'Remetente fixture', avatar_url: 'sender.png' }
    });
    createdUserIds.push(sender.id);
    const recipient = await prisma.user.create({
      data: { uid: `friend-list-recipient-${suffix}`, nickname: 'Destinatário fixture', avatar_url: 'recipient.png' }
    });
    createdUserIds.push(recipient.id);
    const request = await prisma.friend.create({
      data: { user_id: sender.id, friend_id: recipient.id, status: 'pending' }
    });
    requestId = request.id;

    const service = new FriendService();
    const received = await service.getFriendList(recipient.id, 'received');
    assert.equal(received.length, 1, 'the recipient must see a pending request from its sender');

    const response = buildLegacyFriendListResponse(received);
    assert.equal(response.data[0].userId > 0, true);
    assert.equal(response.data[0].onlineNickName, 'Remetente fixture');
    assert.equal(response.data[0].avatarUrl, 'sender.png');

    const accepted = await service.getFriendList(recipient.id, 'all');
    assert.equal(accepted.length, 0, 'pending requests must not appear as accepted friends');
  } finally {
    if (requestId) await prisma.friend.deleteMany({ where: { id: requestId } });
    if (createdUserIds.length) {
      await prisma.friend.deleteMany({
        where: { OR: [{ user_id: { in: createdUserIds } }, { friend_id: { in: createdUserIds } }] }
      });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  }
});

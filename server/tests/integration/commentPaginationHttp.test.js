const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const {
  decryptLegacyCommentBody,
  encryptLegacyCommentResult
} = require('../../dist/utils/legacyCommentResponse');

const baseUrl = (process.env.PROJETO_MASTER_TEST_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');

async function postLegacy(path, body) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ body: encryptLegacyCommentResult(body), keyType: '1' }),
    signal: AbortSignal.timeout(30000)
  });
}

test('deployed legacy comment routes return encrypted cursor pages matching the APK contract', async () => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  let userId;
  let gameId;

  try {
    const user = await prisma.user.create({
      data: { uid: `comment-http-user-${suffix}`, nickname: 'Comentário HTTP fixture' }
    });
    userId = user.id;
    const game = await prisma.game.create({
      data: {
        game_id: `comment-http-game-${suffix}`,
        name: 'Comment HTTP pagination fixture',
        creator_id: user.id
      }
    });
    gameId = game.id;

    await prisma.comment.createMany({
      data: Array.from({ length: 22 }, (_, index) => ({
        user_id: user.id,
        game_id: game.id,
        content: `http-comment-${index}`,
        created_at: new Date(Date.UTC(2026, 1, 1, 0, 0, index))
      }))
    });
    const parent = await prisma.comment.findFirst({ where: { game_id: game.id } });
    await prisma.commentReply.createMany({
      data: Array.from({ length: 12 }, (_, index) => ({
        comment_id: parent.id,
        user_id: user.id,
        content: `http-reply-${index}`,
        created_at: new Date(Date.UTC(2026, 1, 2, 0, 0, index))
      }))
    });

    const listResponse = await postLegacy(
      '/comments/m/mc/v6/comment/getCommentForMutiplayer',
      { gameId: game.game_id, index: 11, pageSize: 10 }
    );
    assert.equal(listResponse.status, 200);
    const listEnvelope = await listResponse.json();
    const list = decryptLegacyCommentBody(listEnvelope.result);
    assert.equal(listEnvelope.code, 200);
    assert.deepEqual(list.result.comments.map(item => item.commentContent),
      Array.from({ length: 10 }, (_, index) => `http-comment-${11 - index}`));

    const detailResponse = await postLegacy(
      '/comments/m/mc/v6/comment/getCommentDetailForMutiplayer',
      { mainCommentId: parent.id, index: 6, pageSize: 10 }
    );
    assert.equal(detailResponse.status, 200);
    const detailEnvelope = await detailResponse.json();
    const detail = decryptLegacyCommentBody(detailEnvelope.result);
    assert.equal(detailEnvelope.code, 200);
    assert.deepEqual(detail.result.comments[0].reply.map(item => item.content),
      ['http-reply-5', 'http-reply-6', 'http-reply-7', 'http-reply-8', 'http-reply-9']);
  } finally {
    if (gameId) await prisma.game.deleteMany({ where: { id: gameId } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  }
});

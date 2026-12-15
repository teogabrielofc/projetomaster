const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { CommentService } = require('../../dist/services/commentService');

test('comment and reply cursor requests return consecutive non-overlapping pages', async () => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  let userId;
  let gameId;

  try {
    const user = await prisma.user.create({
      data: { uid: `comment-page-user-${suffix}`, nickname: 'Comentário fixture' }
    });
    userId = user.id;
    const game = await prisma.game.create({
      data: {
        game_id: `comment-page-game-${suffix}`,
        name: 'Comment pagination fixture',
        creator_id: user.id
      }
    });
    gameId = game.id;

    const commentCount = 22;
    await prisma.comment.createMany({
      data: Array.from({ length: commentCount }, (_, index) => ({
        user_id: user.id,
        game_id: game.id,
        content: `comment-${index}`,
        created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, index))
      }))
    });

    const service = new CommentService();
    const firstComments = await service.getCommentsForGame(game.id, 0, 10);
    const secondComments = await service.getCommentsForGame(game.id, 11, 10);
    assert.deepEqual(firstComments.comments.map(item => item.content),
      Array.from({ length: 10 }, (_, index) => `comment-${21 - index}`));
    assert.deepEqual(secondComments.comments.map(item => item.content),
      Array.from({ length: 10 }, (_, index) => `comment-${11 - index}`));

    const parent = await prisma.comment.findFirst({ where: { game_id: game.id } });
    const replyCount = 12;
    await prisma.commentReply.createMany({
      data: Array.from({ length: replyCount }, (_, index) => ({
        comment_id: parent.id,
        user_id: user.id,
        content: `reply-${index}`,
        created_at: new Date(Date.UTC(2026, 0, 2, 0, 0, index))
      }))
    });

    const firstReplies = await service.getCommentDetail(parent.id, 0, 5);
    const secondReplies = await service.getCommentDetail(parent.id, 6, 10);
    const thirdReplies = await service.getCommentDetail(parent.id, 11, 15);
    assert.deepEqual(firstReplies.replies.map(item => item.content),
      ['reply-0', 'reply-1', 'reply-2', 'reply-3', 'reply-4']);
    assert.deepEqual(secondReplies.replies.map(item => item.content),
      ['reply-5', 'reply-6', 'reply-7', 'reply-8', 'reply-9']);
    assert.deepEqual(thirdReplies.replies.map(item => item.content), ['reply-10', 'reply-11']);
  } finally {
    if (gameId) await prisma.game.deleteMany({ where: { id: gameId } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  }
});

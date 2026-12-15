const test = require('node:test');
const assert = require('node:assert/strict');
const { CommentService } = require('../dist/services/commentService');
const { getCommentsForGame, getCommentDetail } = require('../dist/controllers/commentController');

function invoke(handler, body) {
  return new Promise((resolve, reject) => {
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ status: this.statusCode, body: payload }); }
    };
    handler({ body }, response, reject);
  });
}

test('legacy comment endpoints forward cursor index and cumulative reply pageSize', async () => {
  const originals = {
    resolveLegacyGameId: CommentService.prototype.resolveLegacyGameId,
    getCommentsForGame: CommentService.prototype.getCommentsForGame,
    getCommentDetail: CommentService.prototype.getCommentDetail
  };
  const calls = [];

  CommentService.prototype.resolveLegacyGameId = async () => 'fixture-game-id';
  CommentService.prototype.getCommentsForGame = async (...args) => {
    calls.push(['comments', ...args]);
    return { comments: [], total: 0, index: args[1], pageSize: args[2] };
  };
  CommentService.prototype.getCommentDetail = async (...args) => {
    calls.push(['detail', ...args]);
    return { id: 'fixture-comment-id', content: 'fixture', user: null, replies: [] };
  };

  try {
    await invoke(getCommentsForGame, { objId: 1, index: 11, pageSize: 10 });
    await invoke(getCommentDetail, { mainCommentId: 5, index: 6, pageSize: 10 });

    assert.deepEqual(calls, [
      ['comments', 'fixture-game-id', 11, 10],
      ['detail', '5', 6, 10]
    ]);
  } finally {
    CommentService.prototype.resolveLegacyGameId = originals.resolveLegacyGameId;
    CommentService.prototype.getCommentsForGame = originals.getCommentsForGame;
    CommentService.prototype.getCommentDetail = originals.getCommentDetail;
  }
});

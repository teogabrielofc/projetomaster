import { Request, Response } from 'express';
import { CommentService } from '../services/commentService';
import { successResponse, errorResponse, asyncHandler } from '../utils/response';
import {
  parseLegacyCommentBody,
  sendLegacyCommentResponse,
  toLegacyComment,
  toLegacyCommentDetail
} from '../utils/legacyCommentResponse';

const commentService = new CommentService();

const nonNegativeInteger = (value: unknown, fallback: number): number => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
};

const positiveInteger = (value: unknown, fallback: number): number => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export const getCommentsForGame = asyncHandler(async (req: Request, res: Response) => {
  const body = parseLegacyCommentBody(req.body?.body || req.body);
  const explicitGameId = body.gameId || body.game_id;
  const gameId = explicitGameId || body.objId;

  if (!gameId) {
    return res.status(400).json(errorResponse('Game ID is required', 400));
  }

  const pageSize = positiveInteger(body.pageSize, 20);
  const page = positiveInteger(body.page, 1);
  const index = body.index === undefined
    ? (page === 1 ? 0 : (page - 1) * pageSize + 1)
    : nonNegativeInteger(body.index, 0);

  const internalGameId = explicitGameId
    ? await commentService.resolveGameId(String(explicitGameId))
    : await commentService.resolveLegacyGameId(undefined, false);

  if (!internalGameId) {
    return sendLegacyCommentResponse(res, {
      code: 200,
      msg: 'success',
      result: {
        comments: [],
        statistics: { totalCount: 0 }
      }
    }, { comments: [], total: 0, page, index, pageSize });
  }

  const result = await commentService.getCommentsForGame(internalGameId, index, pageSize);

  sendLegacyCommentResponse(res, {
    code: 200,
    msg: 'success',
    result: {
      comments: result.comments.map(toLegacyComment),
      statistics: { totalCount: result.total }
    }
  }, result);
});

export const getCommentDetail = asyncHandler(async (req: Request, res: Response) => {
  const body = parseLegacyCommentBody(req.body?.body || req.body);
  const commentId = body.commentId || body.comment_id || body.mainCommentId;
  const index = nonNegativeInteger(body.index, 0);
  const pageSize = positiveInteger(body.pageSize, 5);

  if (!commentId) {
    return res.status(400).json(errorResponse('Comment ID is required', 400));
  }

  const comment = await commentService.getCommentDetail(String(commentId), index, pageSize);

  sendLegacyCommentResponse(res, {
    code: 200,
    msg: 'success',
    result: toLegacyCommentDetail(comment)
  }, comment);
});

export const createComment = asyncHandler(async (req: Request, res: Response) => {
  const body = parseLegacyCommentBody(req.body?.body || req.body);
  const explicitGameId = body.gameId || body.game_id;
  const gameId = explicitGameId || body.objId;
  const content = body.content || body.context;

  if (!gameId || !content) {
    return res.status(400).json(errorResponse('Game ID and content are required', 400));
  }

  const internalGameId = explicitGameId
    ? await commentService.resolveGameId(String(explicitGameId))
    : await commentService.resolveLegacyGameId(req.user.id, true);

  if (!internalGameId) {
    return res.status(404).json(errorResponse('Comment target not found', 404));
  }

  const comment = await commentService.createComment(req.user.id, internalGameId, content);

  sendLegacyCommentResponse(res, {
    code: 200,
    msg: 'success',
    result: {}
  }, comment);
});

export const createReply = asyncHandler(async (req: Request, res: Response) => {
  const body = parseLegacyCommentBody(req.body?.body || req.body);
  const commentId = body.commentId || body.comment_id || body.mainCommentId;
  const content = body.content || body.context;

  if (!commentId || !content) {
    return res.status(400).json(errorResponse('Comment ID and content are required', 400));
  }

  const reply = await commentService.createReply(req.user.id, String(commentId), content);

  sendLegacyCommentResponse(res, {
    code: 200,
    msg: 'success',
    result: {}
  }, reply);
});

export const likeComment = asyncHandler(async (req: Request, res: Response) => {
  const { commentId } = req.body;

  if (!commentId) {
    return res.status(400).json(errorResponse('Comment ID is required', 400));
  }

  const comment = await commentService.likeComment(commentId);

  res.json(successResponse(comment));
});

export const deleteComment = asyncHandler(async (req: Request, res: Response) => {
  const { commentId } = req.body;

  if (!commentId) {
    return res.status(400).json(errorResponse('Comment ID is required', 400));
  }

  const result = await commentService.deleteComment(commentId, req.user.id);

  res.json(successResponse(result));
});

export const deleteReply = asyncHandler(async (req: Request, res: Response) => {
  const { replyId } = req.body;

  if (!replyId) {
    return res.status(400).json(errorResponse('Reply ID is required', 400));
  }

  const result = await commentService.deleteReply(replyId, req.user.id);

  res.json(successResponse(result));
});

import express from 'express';
import * as commentController from '../controllers/commentController';
import { authenticateToken } from '../middleware/auth';

const router = express.Router();

router.post('/comments/m/mc/v6/comment/getCommentForMutiplayer', commentController.getCommentsForGame);
router.post('/comments/m/mc/v6/comment/getCommentDetailForMutiplayer', commentController.getCommentDetail);
router.post('/comments/m/mc/v6/commitCommentForMutiplayer', authenticateToken, commentController.createComment);
router.post('/comments/m/mc/v6/commitReCommentForMutiplayer', authenticateToken, commentController.createReply);
router.post('/api/comment/like', authenticateToken, commentController.likeComment);
router.delete('/api/comment/:commentId', authenticateToken, commentController.deleteComment);
router.delete('/api/reply/:replyId', authenticateToken, commentController.deleteReply);

export default router;

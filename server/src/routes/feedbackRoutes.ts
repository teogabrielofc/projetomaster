import express from 'express';
import * as feedbackController from '../controllers/feedbackController';
import { authenticateToken } from '../middleware/auth';

const router = express.Router();

router.post('/insert_user_feedback', authenticateToken, feedbackController.insertUserFeedback);
router.get('/api/feedback/:feedbackId', authenticateToken, feedbackController.getFeedbackById);
router.get('/api/feedback/user/list', authenticateToken, feedbackController.getFeedbacksByUser);
router.get('/api/feedback/all', authenticateToken, feedbackController.getAllFeedbacks);

export default router;

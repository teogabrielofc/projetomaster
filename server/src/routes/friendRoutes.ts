import express from 'express';
import * as friendController from '../controllers/friendController';
import { authenticateToken } from '../middleware/auth';

const router = express.Router();

router.post('/friend_list', authenticateToken, friendController.getFriendList);
router.post('/searchFriends', authenticateToken, friendController.searchFriends);
router.post('/friend_application', authenticateToken, friendController.sendFriendApplication);
router.post('/friend_accept', authenticateToken, friendController.acceptFriend);
router.post('/friend_refuse', authenticateToken, friendController.refuseFriend);
router.post('/friend_del', authenticateToken, friendController.deleteFriend);
router.post('/person_info', authenticateToken, friendController.getPersonInfo);

export default router;

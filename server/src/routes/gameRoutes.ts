import express from 'express';
import * as gameController from '../controllers/gameController';
import { authenticateToken, optionalAuthenticateToken } from '../middleware/auth';

const router = express.Router();

router.get('/api/game/list', gameController.getGameList);
router.post('/api/game/list', gameController.getGameList);
router.get('/api/m/mc/v6/1/getMcOnlineRes-1.html', gameController.getGameResources);
router.post('/setQueueUid', gameController.setQueueUid);
router.post('/api/game/create', authenticateToken, gameController.createGame);
router.post('/api/game/join', optionalAuthenticateToken, gameController.joinGame);
router.post('/api/game/leave', authenticateToken, gameController.leaveGame);
router.post('/api/game/status', authenticateToken, gameController.updateGameStatus);

export default router;

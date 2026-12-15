import express from 'express';
import * as authController from '../controllers/authController';
import { authLimiter } from '../middleware/rateLimiter';
import { authenticateToken } from '../middleware/auth';

const router = express.Router();

router.post('/api/m/mc/v4/user/login_facebook', authLimiter, authController.loginFacebook);
router.post('/api/m/mc/v4/user/login_twitter', authLimiter, authController.loginTwitter);
router.post('/api/m/mc/v4/user/login_google', authLimiter, authController.loginGoogle);
router.post('/api/m/mc/v4/user/login_local', authLimiter, authController.loginLocal);
router.post('/api/m/mc/v4/user/logout', authController.logout);
router.post('/api/auth', authLimiter, authController.genericAuth);
router.post('/api/visitor', authController.createVisitor);
router.post('/api/m/mc/v4/user/loginedInfo', authenticateToken, authController.getLoginedInfo);
router.post('/api/m/mc/v4/user/updateOnlineNickName', authenticateToken, authController.updateOnlineNickName);
router.post('/api/m/mc/v4/user/updateFace', authenticateToken, authController.updateFace);
router.post('/api/account/update', authenticateToken, authController.updateAccount);
router.post('/api/m/mc/v4/push/getPushToken', authController.getPushToken);
router.get('/api/test-login', authController.testLoginGoogle);
router.get('/api/test-google-login-response', authController.testGoogleLoginResponse);

export default router;

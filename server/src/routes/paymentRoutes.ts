import express from 'express';
import * as paymentController from '../controllers/paymentController';
import { authenticateToken, optionalAuthenticateToken } from '../middleware/auth';
import { paymentLimiter } from '../middleware/rateLimiter';

const router = express.Router();

router.get('/mc/oversea/api/v1/mutiplayerPay/packageList', paymentController.getPackages);
router.post('/mc/oversea/api/v2/mutiplayerPay/vip/packages', paymentController.getVIPPackages);
router.get('/mc/oversea/api/v1/pay/balance', optionalAuthenticateToken, paymentController.getBalance);
router.get('/mc/oversea/api/v1/couponsPay/balance', optionalAuthenticateToken, paymentController.getCouponBalance);
router.post('/mc/oversea/api/v1/pay/consume', authenticateToken, paymentLimiter, paymentController.consumeItem);
router.post('/mc/oversea/api/v1/couponsPay/consumeCoupon', authenticateToken, paymentLimiter, paymentController.consumeCoupon);
router.post('/mc/oversea/api/v1/pay/genOrderId', authenticateToken, paymentLimiter, paymentController.generateOrder);
router.get('/mc/oversea/api/v1/pay/queryOrder', authenticateToken, paymentController.queryOrder);
router.get('/mc/oversea/api/v1/history/list', authenticateToken, paymentController.getOrderHistory);
router.post('/mc/oversea/api/v1/pay/process', authenticateToken, paymentLimiter, paymentController.processPayment);
router.post('/mc/oversea/api/v2/pay/vip/purchase', authenticateToken, paymentLimiter, paymentController.purchaseVIPPackage);

export default router;

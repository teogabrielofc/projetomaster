import { Request, Response } from 'express';
import { PaymentService } from '../services/paymentService';
import { BalanceService } from '../services/balanceService';
import { successResponse, errorResponse, asyncHandler } from '../utils/response';
import {
  toLegacyOrder,
  toLegacyOrderHistory,
  toLegacyPackage,
  toLegacyVipPackage
} from '../utils/legacyPaymentResponse';

const paymentService = new PaymentService();
const balanceService = new BalanceService();

export const getPackages = asyncHandler(async (req: Request, res: Response) => {
  const packages = await paymentService.getPackages();

  res.json({
    code: 200,
    msg: 'success',
    message: 'success',
    desc: 'success',
    data: packages.map(toLegacyPackage)
  });
});

export const getVIPPackages = asyncHandler(async (req: Request, res: Response) => {
  const packages = await paymentService.getVIPPackages();

  res.json({
    code: 200,
    msg: 'success',
    message: 'success',
    desc: 'success',
    data: packages.map(toLegacyVipPackage)
  });
});

export const getBalance = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user?.id || req.body.uid || req.query.uid;

  if (!userId) {
    return res.json({
      code: 200,
      message: 'success',
      msg: 'success',
      data: 0
    });
  }

  const balance = await paymentService.getBalance(userId);

  res.json({
    code: 200,
    message: 'success',
    msg: 'success',
    data: balance.balance
  });
});

export const getCouponBalance = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user?.id || req.body.uid || req.query.uid;

  if (!userId) {
    return res.json({
      code: 200,
      message: 'success',
      msg: 'success',
      data: 0
    });
  }

  const balance = await paymentService.getBalance(userId);

  res.json({
    code: 200,
    message: 'success',
    msg: 'success',
    data: balance.coupon_balance
  });
});

export const consumeItem = asyncHandler(async (req: Request, res: Response) => {
  const { propsId, count: countRaw, currency } = req.body;
  const count = Number(countRaw);

  if (!propsId || !Number.isSafeInteger(count) || count <= 0) {
    return res.status(400).json(errorResponse('Props ID and a positive integer count are required', 400));
  }

  const result = await paymentService.consumeItem(req.user.id, propsId, count, currency || 'USD');

  res.json({
    code: 201,
    msg: 'success',
    message: 'success',
    data: JSON.stringify({ icon: '', ...result })
  });
});

export const consumeCoupon = asyncHandler(async (req: Request, res: Response) => {
  const { propsId, count: countRaw, currency } = req.body;
  const count = Number(countRaw);

  if (!propsId || !Number.isSafeInteger(count) || count <= 0) {
    return res.status(400).json(errorResponse('Props ID and a positive integer count are required', 400));
  }

  const result = await paymentService.consumeCoupon(req.user.id, propsId, count, currency || 'USD');

  res.json({
    code: 200,
    msg: 'success',
    message: 'success',
    data: JSON.stringify({ icon: '', ...result })
  });
});

export const generateOrder = asyncHandler(async (req: Request, res: Response) => {
  const { type, propsId: legacyPropsIdRaw, propsCount: propsCountRaw, currency } = req.body;
  const legacyPropsId = Number(legacyPropsIdRaw);
  const propsCount = propsCountRaw === undefined || propsCountRaw === ''
    ? undefined
    : Number(propsCountRaw);

  if ((typeof type !== 'string' && typeof type !== 'number') || !String(type).trim()) {
    return res.status(400).json(errorResponse('Type is required', 400));
  }

  if (!Number.isSafeInteger(legacyPropsId) || legacyPropsId <= 0) {
    return res.status(400).json(errorResponse('A valid package ID is required', 400));
  }

  if (propsCount !== undefined && (!Number.isSafeInteger(propsCount) || propsCount <= 0)) {
    return res.status(400).json(errorResponse('Props count must be a positive integer', 400));
  }

  const order = await paymentService.generateOrder(req.user.id, {
    type: String(type),
    legacy_props_id: legacyPropsId,
    props_count: propsCount,
    currency: typeof currency === 'string' && currency.trim() ? currency : 'USD'
  });

  res.json({
    code: 200,
    msg: 'success',
    message: 'success',
    data: order.order_id
  });
});

export const queryOrder = asyncHandler(async (req: Request, res: Response) => {
  const orderId = req.params.orderId || req.query.orderId || req.body.orderId;

  if (!orderId) {
    return res.status(400).json(errorResponse('Order ID is required', 400));
  }

  const order = await paymentService.queryOrder(orderId, req.user.id);

  if (!order) {
    return res.status(404).json(errorResponse('Order not found', 404));
  }

  const resultCode = order.status === 'completed'
    ? 200
    : order.status === 'pending'
      ? 406
      : 500;

  res.json({
    code: resultCode,
    msg: 'success',
    message: 'success',
    data: toLegacyOrder(order)
  });
});

export const getOrderHistory = asyncHandler(async (req: Request, res: Response) => {
  const source = { ...(req.query as any), ...(req.body || {}) };
  const { uid, type, isFinish, queryType, offset = 0, size = 20 } = source;
  const parsedIsFinish = isFinish === undefined || isFinish === ''
    ? undefined
    : ['1', 'true', 'yes'].includes(String(isFinish).toLowerCase());
  const parsedOffset = Math.max(0, Number.parseInt(String(offset), 10) || 0);
  const parsedSize = Math.max(1, Number.parseInt(String(size), 10) || 20);

  const userId = req.user?.id || uid;

  if (!userId) {
    return res.status(401).json(errorResponse('Authentication required', 401));
  }

  const orders = await paymentService.getOrderHistory(userId, {
    type,
    is_finish: parsedIsFinish,
    query_type: queryType,
    offset: parsedOffset,
    size: parsedSize
  });

  res.json({
    code: 200,
    msg: 'success',
    message: 'success',
    data: toLegacyOrderHistory(orders)
  });
});

export const processPayment = asyncHandler(async (req: Request, res: Response) => {
  const { orderId, paymentMethod } = req.body;

  if (!orderId) {
    return res.status(400).json(errorResponse('Order ID is required', 400));
  }

  const result = await paymentService.processPayment(req.user.id, orderId, paymentMethod || 'balance');

  res.json(successResponse(result));
});

export const purchaseVIPPackage = asyncHandler(async (req: Request, res: Response) => {
  const { packageId } = req.body;

  if (!packageId) {
    return res.status(400).json(errorResponse('Package ID is required', 400));
  }

  const result = await paymentService.purchaseVIPPackage(req.user.id, packageId);

  res.json(successResponse(result));
});

export const addBonusBalance = asyncHandler(async (req: Request, res: Response) => {
  const { amount, userId } = req.body;

  if (!amount) {
    return res.status(400).json(errorResponse('Amount is required', 400));
  }

  const targetUserId = userId || req.user?.id;

  if (!targetUserId) {
    return res.status(401).json(errorResponse('Authentication required', 401));
  }

  const balance = await balanceService.addBonusBalance(targetUserId, amount);

  res.json(successResponse(balance));
});

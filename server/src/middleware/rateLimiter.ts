import rateLimit from 'express-rate-limit';
import logger from '../utils/logger';

export const shouldSkipApiRateLimit = (req: { path?: string; url?: string }): boolean => {
  const path = req.path || req.url || '';

  const legacyPrefixes = [
    '/api/m/',
    '/mc/oversea/',
    '/friend_',
    '/searchFriends',
    '/person_info'
  ];

  return (
    path === '/api/game/list' ||
    path === '/api/m/mc/v6/1/getMcOnlineRes-1.html' ||
    path === '/api/notice/list.do' ||
    path === '/api/onlineParam/list.do' ||
    legacyPrefixes.some((prefix) => path.startsWith(prefix))
  );
};

export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  skip: shouldSkipApiRateLimit,
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res, next, options) => {
    logger.warn(`Rate limit exceeded for IP: ${req.ip}`);
    res.status(429).json({
      code: 429,
      msg: 'Too many requests from this IP, please try again later.',
      data: null
    });
  }
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  message: 'Too many login attempts from this IP, please try again later.',
  handler: (req, res, next, options) => {
    logger.warn(`Auth rate limit exceeded for IP: ${req.ip}`);
    res.status(429).json({
      code: 429,
      msg: 'Too many login attempts, please try again later.',
      data: null
    });
  }
});

export const paymentLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  message: 'Too many payment requests, please try again later.',
  handler: (req, res, next, options) => {
    logger.warn(`Payment rate limit exceeded for IP: ${req.ip}`);
    res.status(429).json({
      code: 429,
      msg: 'Too many payment requests, please try again later.',
      data: null
    });
  }
});

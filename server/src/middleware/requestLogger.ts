import { Request, Response, NextFunction } from 'express';
import logger from '../utils/logger';

export const requestLogger = (req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();

  const sanitizeForLog = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sanitizeForLog);
    if (!value || typeof value !== 'object') return value;

    return Object.fromEntries(Object.entries(value).map(([key, entry]) => {
      const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (/(token|password|secret|credential|signature|authorization|key|sign)$/.test(normalizedKey)) {
        return [key, '[REDACTED]'];
      }
      return [key, sanitizeForLog(entry)];
    }));
  };
  
  logger.info('=== Incoming Request ===', {
    method: req.method,
    path: req.path,
    query: sanitizeForLog(req.query),
    body: sanitizeForLog(req.body),
    ip: req.ip,
    contentType: req.headers['content-type'],
    userAgent: req.headers['user-agent'],
  });

  res.on('finish', () => {
    const duration = Date.now() - start;
    const statusColor = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
    
    logger[statusColor]('=== Request Completed ===', {
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      duration: `${duration}ms`,
      ip: req.ip,
      contentLength: res.getHeader('content-length')
    });
  });
  
  res.on('error', (err) => {
    logger.error('=== Request Error ===', {
      method: req.method,
      path: req.path,
      error: err.message,
      stack: err.stack
    });
  });

  next();
};

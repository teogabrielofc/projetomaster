import { Request, Response, NextFunction } from 'express';
import logger from '../utils/logger';
import { AppError } from '../utils/response';
import stateManager from '../utils/stateManager';

export const errorHandler = (err: Error, req: Request, res: Response, next: NextFunction) => {
  stateManager.incrementError();
  
  logger.error('Error:', {
    message: err.message,
    stack: err.stack,
    path: req.path,
    method: req.method,
    ip: req.ip
  });

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      code: err.code,
      msg: err.message,
      data: null
    });
  }

  res.status(500).json({
    code: 500,
    msg: 'Internal server error',
    data: null
  });
};

export const notFoundHandler = (req: Request, res: Response) => {
  res.status(404).json({
    code: 404,
    msg: 'Route not found',
    data: null
  });
};

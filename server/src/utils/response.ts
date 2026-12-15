import { ApiResponse } from '../types';

export class AppError extends Error {
  statusCode: number;
  code: number;

  constructor(message: string, statusCode: number = 500, code: number = 500) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.name = 'AppError';
  }
}

export const successResponse = <T>(data: T, message: string = 'success'): ApiResponse<T> => {
  return {
    code: 200,
    msg: message,
    data
  };
};

export const errorResponse = (message: string, code: number = 500, statusCode: number = 500): ApiResponse => {
  return {
    code,
    msg: message,
    data: null
  };
};

export const asyncHandler = (fn: Function) => (req: any, res: any, next: any) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

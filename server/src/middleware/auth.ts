import { Request, Response, NextFunction } from 'express';
import { PrismaClient } from '@prisma/client';
import { AppError } from '../utils/response';
import { extractSessionCredentials } from '../utils/authCredentials';
import { isTokenExpired } from '../utils/helpers';

const prisma = new PrismaClient();

const attachAuthenticatedUser = async (req: Request): Promise<boolean> => {
  const { mcboxKey, token } = extractSessionCredentials(req);

  if (!mcboxKey && !token) {
    return false;
  }

  const session = mcboxKey
    ? await prisma.userSession.findFirst({ where: { mcbox_key: mcboxKey } })
    : await prisma.userSession.findFirst({ where: { token } });

  if (!session) {
    throw new AppError('Invalid session', 401, 401);
  }

  if (isTokenExpired(session.expires_at)) {
    throw new AppError('Session expired', 401, 401);
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user_id }
  });

  if (!user) {
    throw new AppError('User not found', 404, 404);
  }

  req.user = user;
  req.session = session;
  return true;
};

export const authenticateToken = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authenticated = await attachAuthenticatedUser(req);

    if (!authenticated) {
      throw new AppError('Authentication required', 401, 401);
    }

    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Populate req.user when a legacy cookie/header is present, while keeping
 * public compatibility for endpoints that also serve anonymous clients.
 */
export const optionalAuthenticateToken = async (req: Request, res: Response, next: NextFunction) => {
  try {
    await attachAuthenticatedUser(req);
    next();
  } catch (error) {
    next(error);
  }
};

declare global {
  namespace Express {
    interface Request {
      user?: any;
      session?: any;
    }
  }
}

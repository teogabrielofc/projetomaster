import dotenv from 'dotenv';

dotenv.config();

type RoomAuthTokenEnvironment = Record<string, string | undefined>;

export const validateRoomAuthTokenSecret = (
  environment: RoomAuthTokenEnvironment = process.env
): void => {
  const secretBytes = Buffer.byteLength(environment.ROOM_AUTH_TOKEN_SECRET || '', 'utf8');

  if (environment.NODE_ENV === 'production' && secretBytes < 32) {
    throw new Error('ROOM_AUTH_TOKEN_SECRET must be configured with at least 32 bytes in production');
  }
};

export const config = {
  port: process.env.PORT || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',
  database: {
    url: process.env.DATABASE_URL || 'file:./dev.db'
  },
  jwt: {
    secret: process.env.JWT_SECRET || 'your-secret-key-change-in-production'
  },
  roomAuthTokenSecret: process.env.ROOM_AUTH_TOKEN_SECRET || '',
  signature: {
    key: process.env.SIGNATURE_KEY || 'KsUl8L9meIulSf8GZJJbQKlyOPFBDBBlpPCkGNjuB'
  },
  rongcloud: {
    appKey: process.env.RONGCLOUD_APP_KEY || '',
    appSecret: process.env.RONGCLOUD_APP_SECRET || ''
  },
  jpush: {
    appKey: process.env.JPUSH_APP_KEY || '',
    masterSecret: process.env.JPUSH_MASTER_SECRET || ''
  },
  cors: {
    origin: process.env.CORS_ORIGIN || '*',
    credentials: true
  }
};

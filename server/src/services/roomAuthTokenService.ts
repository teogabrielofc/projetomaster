import jwt, { JwtPayload } from 'jsonwebtoken';
import { config } from '../config';

const ROOM_AUTH_TOKEN_ISSUER = 'projeto-master';
const ROOM_AUTH_TOKEN_AUDIENCE = 'multiplayer-room';
const ROOM_AUTH_TOKEN_PURPOSE = 'room-auth' as const;

export interface IssueRoomAuthTokenInput {
  userId: string;
  sessionId: string;
  expiresAt: Date;
}

export interface RoomAuthClaims extends JwtPayload {
  sub: string;
  sid: string;
  purpose: typeof ROOM_AUTH_TOKEN_PURPOSE;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}

const signingSecret = (): string => {
  const secret = config.roomAuthTokenSecret;
  if (Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error('ROOM_AUTH_TOKEN_SECRET must contain at least 32 bytes');
  }
  return secret;
};

export const issueRoomAuthToken = (
  input: IssueRoomAuthTokenInput,
  now: Date = new Date()
): string => {
  const nowMs = now.getTime();
  const expiresAtMs = input.expiresAt instanceof Date ? input.expiresAt.getTime() : Number.NaN;

  if (!input.userId || !input.sessionId || !Number.isFinite(nowMs) || !Number.isFinite(expiresAtMs)) {
    throw new Error('Room auth token requires a user, session, and finite timestamps');
  }

  const issuedAt = Math.floor(nowMs / 1000);
  const expiresAt = Math.floor(expiresAtMs / 1000);
  if (expiresAt <= issuedAt) {
    throw new Error('Room auth token cannot outlive an expired account session');
  }

  const claims: RoomAuthClaims = {
    sub: input.userId,
    sid: input.sessionId,
    purpose: ROOM_AUTH_TOKEN_PURPOSE,
    iss: ROOM_AUTH_TOKEN_ISSUER,
    aud: ROOM_AUTH_TOKEN_AUDIENCE,
    iat: issuedAt,
    exp: expiresAt
  };

  return jwt.sign(claims, signingSecret(), { algorithm: 'HS256' });
};

export const verifyRoomAuthToken = (token: string, now: Date = new Date()): RoomAuthClaims => {
  if (typeof token !== 'string' || token.length === 0 || !Number.isFinite(now.getTime())) {
    throw new Error('Invalid room auth token');
  }

  const decoded = jwt.verify(token, signingSecret(), {
    algorithms: ['HS256'],
    issuer: ROOM_AUTH_TOKEN_ISSUER,
    audience: ROOM_AUTH_TOKEN_AUDIENCE,
    clockTimestamp: Math.floor(now.getTime() / 1000)
  });

  if (typeof decoded === 'string'
    || typeof decoded.sub !== 'string'
    || typeof decoded.sid !== 'string'
    || decoded.purpose !== ROOM_AUTH_TOKEN_PURPOSE
    || !Number.isFinite(decoded.iat)
    || !Number.isFinite(decoded.exp)) {
    throw new Error('Invalid room auth token claims');
  }

  return decoded as RoomAuthClaims;
};

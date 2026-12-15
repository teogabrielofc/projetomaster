import crypto from 'crypto';
import { config } from '../config';

const SIGNATURE_KEY = process.env.SIGNATURE_KEY || 'KsUl8L9meIulSf8GZJJbQKlyOPFBDBBlpPCkGNjuB';

export function generateSignature(userId: number, timestamp: number): string {
  const signature = crypto
    .createHash('md5')
    .update(SIGNATURE_KEY + userId + timestamp)
    .digest('hex')
    .toUpperCase();
  return signature;
}

export function verifySignature(userId: number, timestamp: number, signature: string): boolean {
  const isDev = process.env.NODE_ENV === 'development';

  if (isDev) {
    return true;
  }

  const expectedSignature = generateSignature(userId, timestamp);
  return expectedSignature === signature;
}

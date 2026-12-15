import { Request, Response } from 'express';

const LEGACY_RESPONSE_KEY = 'kj9T6NgLyGz0ehs6';

export const encryptLegacyPayload = (payload: unknown): string => {
  const plain = Buffer.from(JSON.stringify(payload), 'utf8');
  const key = Buffer.from(LEGACY_RESPONSE_KEY, 'utf8');
  const encrypted = Buffer.alloc(plain.length);

  let keyIndex = 0;
  for (let i = plain.length - 1; i >= 0; i -= 1) {
    encrypted[i] = plain[i] ^ key[keyIndex];
    keyIndex = (keyIndex + 1) % key.length;
  }

  return encrypted.toString('base64');
};

export const shouldEncryptLegacyResponse = (req: Request): boolean => {
  const userAgent = String(req.headers['user-agent'] || '').toLowerCase();
  return userAgent.includes('okhttp/3.2.0');
};

export const sendLegacyResponse = (req: Request, res: Response, payload: unknown): void => {
  if (!shouldEncryptLegacyResponse(req)) {
    res.json(payload);
    return;
  }

  res.type('text/plain').send(encryptLegacyPayload(payload));
};

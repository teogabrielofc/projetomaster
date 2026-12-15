export const generateToken = (): string => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let token = '';
  for (let i = 0; i < 64; i++) {
    token += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return token;
};

export const generateUID = (): string => {
  const timestamp = Date.now().toString(36);
  const randomPart = Math.random().toString(36).substring(2, 9);
  return `${timestamp}${randomPart}`;
};

export const generateMcboxKey = (): string => {
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(2);
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let key = '';
  for (let i = 0; i < 16; i++) {
    key += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `${key}${timestamp}`;
};

export const generateOrderId = (): string => {
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(2, 10);
  return `ORD${timestamp}${random.toUpperCase()}`;
};

export const generateGameId = (): string => {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 8);
  return `GAME${timestamp}${random}`.toUpperCase();
};

export const isTokenExpired = (expiresAt: Date | null): boolean => {
  if (!expiresAt) return false;
  return new Date() > expiresAt;
};

export const sanitizeEmail = (email: string): string => {
  return email.toLowerCase().trim();
};

export const validateNickname = (nickname: string): boolean => {
  return nickname.length >= 2 && nickname.length <= 20 && /^[a-zA-Z0-9_]+$/.test(nickname);
};

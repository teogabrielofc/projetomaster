import crypto from 'crypto';
import { legacyGameId } from './legacyGameResponse';
import { legacyUserIdForUser } from './legacyBoxResponse';

const COMMENT_KEY = 'GybSD2Dxmhxk3IPC';

const cipherKey = (value: string): Buffer => Buffer.from(value.padEnd(16, '0').slice(0, 16), 'utf8');

export const decryptLegacyCommentBody = (value: unknown): Record<string, any> | null => {
  if (typeof value !== 'string' || value.length === 0) return null;

  try {
    const decipher = crypto.createDecipheriv('aes-128-cbc', cipherKey(COMMENT_KEY), cipherKey(COMMENT_KEY));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(value, 'hex')),
      decipher.final()
    ]).toString('utf8');

    const parsed = JSON.parse(plain);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
};

export const parseLegacyCommentBody = (value: unknown): Record<string, any> => {
  if (value && typeof value === 'object') return value as Record<string, any>;

  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // The old Android client sends an AES-encrypted hexadecimal string.
    }

    return decryptLegacyCommentBody(value) || {};
  }

  return {};
};

export const encryptLegacyCommentResult = (payload: unknown): string => {
  const cipher = crypto.createCipheriv('aes-128-cbc', cipherKey(COMMENT_KEY), cipherKey(COMMENT_KEY));
  return Buffer.concat([
    cipher.update(JSON.stringify(payload), 'utf8'),
    cipher.final()
  ]).toString('hex').toUpperCase();
};

export const legacyCommentId = (value: string): number => legacyGameId(value);

const dateString = (value: unknown): string => {
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
};

const toLegacyReply = (reply: any, parent: any) => ({
  content: reply.content || '',
  createTime: dateString(reply.created_at),
  id: legacyCommentId(String(reply.id || `${parent.id}:reply`)),
  isFirstComment: false,
  nickName: reply.user?.nickname || '',
  objectId: legacyGameId(String(parent.game_id || '1')),
  objectType: 1000,
  patentId: legacyCommentId(String(parent.id || '1')),
  patentUserId: legacyUserIdForUser(parent.user),
  publisherId: legacyUserIdForUser(reply.user),
  replyCId: legacyCommentId(String(parent.id || '1')),
  replyUserId: legacyUserIdForUser(reply.user),
  updateTime: dateString(reply.created_at)
});

export const toLegacyComment = (comment: any) => ({
  commentContent: comment.content || '',
  commentId: legacyCommentId(String(comment.id || 'comment')),
  commentUserFace: comment.user?.avatar_url || '',
  commentUserId: legacyUserIdForUser(comment.user),
  createTime: dateString(comment.created_at),
  likeCount: Number(comment.likes) || 0,
  moreReply: comment.replies?.length ? 1 : 0,
  nickName: comment.user?.nickname || '',
  reply: (comment.replies || []).map((reply: any) => toLegacyReply(reply, comment))
});

export const toLegacyCommentDetail = (comment: any) => ({
  comments: [toLegacyComment(comment)]
});

export const sendLegacyCommentResponse = (
  res: { json: (body: unknown) => void },
  payload: unknown,
  data?: unknown
): void => {
  res.json({
    code: 200,
    msg: 'success',
    result: encryptLegacyCommentResult(payload),
    ...(data === undefined ? {} : { data })
  });
};

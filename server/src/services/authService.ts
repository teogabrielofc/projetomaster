import { PrismaClient } from '@prisma/client';
import { generateToken, generateMcboxKey, generateUID, isTokenExpired } from '../utils/helpers';
import { legacyUserIdForUser } from '../utils/legacyBoxResponse';

const prisma = new PrismaClient();

export class AuthService {
  async findOrCreateLocalUser(uid: string, nickname: string) {
    try {
      return await prisma.user.upsert({
        where: { uid },
        update: {},
        create: { uid, nickname, device_info: 'local', balance: { create: {} } }
      });
    } catch (error: any) {
      // Nested creates can race before Prisma resolves the unique uid.
      if (error?.code !== 'P2002') throw error;
      const existing = await prisma.user.findUnique({ where: { uid } });
      if (!existing) throw error;
      return existing;
    }
  }

  async createUser(userData: {
    uid?: string;
    nickname?: string;
    avatar_url?: string;
    sex?: number;
    email?: string;
    device_info?: string;
  }) {
    const uid = userData.uid || generateUID();

    const user = await prisma.user.create({
      data: {
        uid,
        nickname: userData.nickname || `User_${uid.substring(0, 6)}`,
        avatar_url: userData.avatar_url,
        sex: userData.sex,
        email: userData.email,
        device_info: userData.device_info,
        balance: {
          create: {}
        }
      }
    });

    return user;
  }

  async createSession(userId: string, deviceId?: string) {
    const token = generateToken();
    const mcboxKey = generateMcboxKey();
    const imToken = generateToken();

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 30);

    const session = await prisma.userSession.create({
      data: {
        user_id: userId,
        token,
        im_token: imToken,
        mcbox_key: mcboxKey,
        device_id: deviceId,
        expires_at: expiresAt
      }
    });

    return session;
  }

  async findOrCreateUserBySocial(socialId: string, provider: 'facebook' | 'twitter' | 'google') {
    let user = await prisma.user.findFirst({
      where: {
        device_info: `${provider}_${socialId}`
      }
    });

    if (!user) {
      user = await this.createUser({
        device_info: `${provider}_${socialId}`,
        nickname: `${provider}User`
      });
    }

    return user;
  }

  async getUserByUid(uid: string) {
    return await prisma.user.findUnique({
      where: { uid }
    });
  }

  /**
   * Resolves the numeric ID used by the original Android client.
   *
   * The legacy API exposes a stable number derived from the user's uid,
   * while the recreated server stores the uid as text.  Keep this lookup
   * in the auth service so the follow-up /api/auth request can continue the
   * same social-login account instead of creating an anonymous duplicate.
   */
  async getUserByLegacyId(value: unknown) {
    const numericId = Number(value);

    if (!Number.isSafeInteger(numericId) || numericId <= 0) {
      return undefined;
    }

    const users = await prisma.user.findMany({
      select: {
        id: true,
        uid: true,
        nickname: true,
        avatar_url: true,
        sex: true,
        email: true,
        vip_level: true,
        vip_expire_date: true,
        created_at: true
      }
    });

    return users.find((user) => legacyUserIdForUser(user) === numericId);
  }

  async getUserById(id: string) {
    return await prisma.user.findUnique({
      where: { id },
      include: {
        balance: true,
        sessions: true
      }
    });
  }

  async updateNickname(userId: string, nickname: string) {
    return await prisma.user.update({
      where: { id: userId },
      data: { nickname }
    });
  }

  async updateAvatar(userId: string, avatarUrl: string) {
    return await prisma.user.update({
      where: { id: userId },
      data: { avatar_url: avatarUrl }
    });
  }

  async updateAccount(userId: string, data: {
    nickname?: string;
    avatar_url?: string;
    email?: string;
    sex?: number;
  }) {
    return await prisma.user.update({
      where: { id: userId },
      data
    });
  }

  async updateVipStatus(userId: string, level: number, durationDays: number) {
    const expireDate = new Date();
    expireDate.setDate(expireDate.getDate() + durationDays);

    return await prisma.user.update({
      where: { id: userId },
      data: {
        vip_level: level,
        vip_expire_date: expireDate
      }
    });
  }

  async deleteSession(sessionId: string) {
    return await prisma.userSession.delete({
      where: { id: sessionId }
    });
  }

  async deleteSessionByCredential(credential: string): Promise<boolean> {
    if (!credential) return false;

    const session = await prisma.userSession.findFirst({
      where: {
        OR: [
          { token: credential },
          { mcbox_key: credential }
        ]
      },
      select: { id: true }
    });

    if (!session) return false;

    const deleted = await prisma.userSession.deleteMany({
      where: {
        id: session.id,
        OR: [
          { token: credential },
          { mcbox_key: credential }
        ]
      }
    });
    return deleted.count === 1;
  }

  async getUserByMcboxKey(mcboxKey: string) {
    const session = await prisma.userSession.findFirst({
      where: { mcbox_key: mcboxKey },
      include: { user: true }
    });

    return session?.user;
  }

  async getUserBySessionToken(token: string) {
    const session = await prisma.userSession.findFirst({
      where: { token },
      include: { user: true }
    });

    return session?.user;
  }

  async getValidSessionByCredential(credential: string) {
    const session = await prisma.userSession.findFirst({
      where: {
        OR: [
          { token: credential },
          { mcbox_key: credential }
        ]
      },
      include: { user: true }
    });

    if (!session || isTokenExpired(session.expires_at)) {
      return undefined;
    }

    return session;
  }

  async getValidSessionById(sessionId: string) {
    const session = await prisma.userSession.findUnique({
      where: { id: sessionId },
      include: { user: true }
    });

    const expiresAt = session?.expires_at instanceof Date ? session.expires_at.getTime() : Number.NaN;
    if (!session || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      return undefined;
    }

    return session;
  }

  async getUserByValidSessionId(sessionId: string) {
    const session = await prisma.userSession.findUnique({
      where: { id: sessionId },
      include: { user: true }
    });

    if (!session || isTokenExpired(session.expires_at)) {
      return undefined;
    }

    return session.user;
  }
}

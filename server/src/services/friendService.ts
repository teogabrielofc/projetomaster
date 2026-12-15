import { PrismaClient } from '@prisma/client';
import { AppError } from '../utils/response';
import { legacyUserIdForUser } from '../utils/legacyBoxResponse';
import { friendPresence } from '../utils/friendPresence';

const prisma = new PrismaClient();

export class FriendService {
  private async getOnlineUserIds(): Promise<Set<string>> {
    const connectedSessions = friendPresence.connectedSessions();
    if (connectedSessions.length === 0) return new Set<string>();

    const connectedBySession = new Map(
      connectedSessions.map(({ sessionId, userId }) => [sessionId, userId])
    );
    const activeSessions = await prisma.userSession.findMany({
      where: {
        id: { in: Array.from(connectedBySession.keys()) },
        OR: [
          { expires_at: null },
          { expires_at: { gt: new Date() } }
        ]
      },
      select: { id: true, user_id: true }
    });

    const onlineUserIds = new Set<string>();
    for (const session of activeSessions) {
      if (connectedBySession.get(session.id) === session.user_id) {
        onlineUserIds.add(session.user_id);
      }
    }
    return onlineUserIds;
  }

  async resolveUserId(identifier: string): Promise<string> {
    const normalized = String(identifier);
    const direct = await prisma.user.findFirst({
      where: {
        OR: [
          { id: normalized },
          { uid: normalized }
        ]
      },
      select: { id: true }
    });

    if (direct) {
      return direct.id;
    }

    const numericId = Number(normalized);
    if (Number.isSafeInteger(numericId) && numericId > 0) {
      const users = await prisma.user.findMany({
        select: { id: true, uid: true, nickname: true }
      });
      const legacyUser = users.find((user) => legacyUserIdForUser(user) === numericId);

      if (legacyUser) {
        return legacyUser.id;
      }
    }

    throw new AppError('User not found', 404, 404);
  }

  async getFriendList(userId: string, listType: 'all' | 'online' | 'pending' | 'received') {
    const received = listType === 'received';
    const onlineUserIds = listType === 'all' || listType === 'online'
      ? await this.getOnlineUserIds()
      : new Set<string>();

    if (listType === 'online' && onlineUserIds.size === 0) return [];

    let statusFilter: string[] = [];

    switch (listType) {
      case 'all':
        statusFilter = ['accepted'];
        break;
      case 'online':
        statusFilter = ['accepted'];
        break;
      case 'pending':
      case 'received':
        statusFilter = ['pending'];
        break;
    }

    const friends = await prisma.friend.findMany({
      where: received
        ? { friend_id: userId, status: { in: statusFilter } }
        : { user_id: userId, status: { in: statusFilter } },
      include: {
        user: {
          select: {
            id: true,
            uid: true,
            nickname: true,
            avatar_url: true,
            vip_level: true
          }
        },
        friend: {
          select: {
            id: true,
            uid: true,
            nickname: true,
            avatar_url: true,
            vip_level: true
          }
        }
      },
      orderBy: received ? { request_time: 'desc' } : { accepted_time: 'desc' }
    });

    return friends.map(f => {
      const profile = received ? f.user : f.friend;
      const isOnline = Boolean(profile && onlineUserIds.has(profile.id));
      return {
        userId: legacyUserIdForUser(profile),
        nickname: profile?.nickname,
        avatar_url: profile?.avatar_url,
        vip_level: profile?.vip_level,
        status: f.status,
        onlineStatus: isOnline ? 'online' : 'offline'
      };
    }).filter(friend => listType !== 'online' || friend.onlineStatus === 'online');
  }

  async searchFriends(userId: string, searchKey: string, start: number = 0, rows: number = 20) {
    const users = await prisma.user.findMany({
      where: {
        OR: [
          { nickname: { contains: searchKey } },
          { uid: { contains: searchKey } }
        ],
        NOT: { id: userId }
      },
      select: {
        id: true,
        uid: true,
        nickname: true,
        avatar_url: true,
        vip_level: true,
        email: true
      },
      skip: start,
      take: rows
    });

    return users;
  }

  async sendFriendRequest(fromUserId: string, toFriendId: string) {
    if (fromUserId === toFriendId) {
      throw new AppError('Cannot add yourself as a friend', 400, 400);
    }

    const existingFriend = await prisma.friend.findFirst({
      where: {
        OR: [
          { user_id: fromUserId, friend_id: toFriendId },
          { user_id: toFriendId, friend_id: fromUserId }
        ]
      }
    });

    if (existingFriend) {
      if (existingFriend.status === 'accepted') {
        throw new AppError('Already friends', 400, 400);
      }
      if (existingFriend.status === 'pending') {
        throw new AppError('Friend request already sent', 400, 400);
      }
    }

    return await prisma.friend.create({
      data: {
        user_id: fromUserId,
        friend_id: toFriendId,
        status: 'pending'
      }
    });
  }

  async acceptFriendRequest(userId: string, friendId: string) {
    const friendRequest = await prisma.friend.findFirst({
      where: {
        user_id: friendId,
        friend_id: userId,
        status: 'pending'
      }
    });

    if (!friendRequest) {
      throw new AppError('Friend request not found', 404, 404);
    }

    const now = new Date();

    await prisma.friend.update({
      where: { id: friendRequest.id },
      data: {
        status: 'accepted',
        accepted_time: now
      }
    });

    const reciprocalFriend = await prisma.friend.findFirst({
      where: {
        user_id: userId,
        friend_id: friendId
      }
    });

    if (reciprocalFriend) {
      await prisma.friend.update({
        where: { id: reciprocalFriend.id },
        data: {
          status: 'accepted',
          accepted_time: now
        }
      });
    } else {
      await prisma.friend.create({
        data: {
          user_id: userId,
          friend_id: friendId,
          status: 'accepted',
          accepted_time: now
        }
      });
    }

    return friendRequest;
  }

  async refuseFriendRequest(userId: string, friendId: string) {
    const friendRequest = await prisma.friend.findFirst({
      where: {
        user_id: friendId,
        friend_id: userId,
        status: 'pending'
      }
    });

    if (!friendRequest) {
      throw new AppError('Friend request not found', 404, 404);
    }

    await prisma.friend.delete({
      where: { id: friendRequest.id }
    });

    const reciprocalRequest = await prisma.friend.findFirst({
      where: {
        user_id: userId,
        friend_id: friendId
      }
    });

    if (reciprocalRequest) {
      await prisma.friend.delete({
        where: { id: reciprocalRequest.id }
      });
    }

    return { message: 'Friend request refused' };
  }

  async deleteFriend(userId: string, friendId: string) {
    const friend = await prisma.friend.findFirst({
      where: {
        user_id: userId,
        friend_id: friendId,
        status: 'accepted'
      }
    });

    if (!friend) {
      throw new AppError('Friend not found', 404, 404);
    }

    await prisma.friend.delete({
      where: { id: friend.id }
    });

    const reciprocalFriend = await prisma.friend.findFirst({
      where: {
        user_id: friendId,
        friend_id: userId
      }
    });

    if (reciprocalFriend) {
      await prisma.friend.delete({
        where: { id: reciprocalFriend.id }
      });
    }

    return { message: 'Friend removed' };
  }

  async getPersonInfo(targetUserId: string) {
    const user = await prisma.user.findUnique({
      where: { id: targetUserId },
      select: {
        id: true,
        uid: true,
        nickname: true,
        avatar_url: true,
        sex: true,
        vip_level: true,
        vip_expire_date: true,
        created_at: true
      }
    });

    if (!user) {
      throw new AppError('User not found', 404, 404);
    }

    return user;
  }

  async checkFriendStatus(userId: string, targetUserId: string) {
    const friend = await prisma.friend.findFirst({
      where: {
        user_id: userId,
        friend_id: targetUserId
      }
    });

    return {
      isFriend: friend?.status === 'accepted',
      status: friend?.status || null
    };
  }
}

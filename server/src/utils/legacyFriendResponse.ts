type FriendLike = {
  userId?: number | string;
  uid?: number | string;
  nickname?: string;
  onlineNickName?: string;
  avatarUrl?: string;
  avatar_url?: string;
  sex?: number;
  status?: string;
  onlineStatus?: string;
  vipLevel?: number;
};

const toLegacyFriend = (friend: FriendLike = {}) => ({
  userId: Number(friend.userId || friend.uid || 0),
  onlineNickName: friend.onlineNickName || friend.nickname || 'Projeto Master',
  avatarUrl: friend.avatarUrl || friend.avatar_url || '',
  sex: Number(friend.sex || 0),
  status: friend.status || 'none',
  onlineStatus: friend.onlineStatus || 'offline',
  lastLoginTime: '',
  _version_: Date.now(),
  vipLevel: Number(friend.vipLevel || 0),
  game: null
});

export const buildLegacyFriendListResponse = (friends: FriendLike[] = []) => ({
  code: 200,
  msg: 'success',
  data: friends.map(toLegacyFriend)
});

export const buildLegacySearchFriendResponse = (
  friends: FriendLike[] = [],
  start: number | string = 0
) => ({
  code: 200,
  msg: 'success',
  data: {
    docs: friends.map(toLegacyFriend),
    numFound: friends.length,
    start: Number(start) || 0
  }
});

export const buildLegacyFriendActionResponse = (data = 'success') => ({
  code: 200,
  msg: 'success',
  data
});

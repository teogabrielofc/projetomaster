import { BoxUserInfoResp, UserSimple } from '../types';

const stableLegacyUserId = (uid: string): number => {
  let hash = 2166136261;

  for (let i = 0; i < uid.length; i += 1) {
    hash ^= uid.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  return ((hash >>> 0) % 999999999) + 1;
};

export const legacyUserIdFromValue = (value: any): number => {
  const numeric = Number(value);

  if (Number.isFinite(numeric) && numeric > 0) {
    return Math.floor(numeric);
  }

  return stableLegacyUserId(String(value || 'anonymous'));
};

export const legacyUserIdForUser = (user: any): number =>
  stableLegacyUserId(String(user?.uid || user?.id || user?.nickname || 'googleUser'));

export const FREE_VIP_LEVEL = 4;
export const FREE_VIP_DAYS = 36500;
export const FREE_BALANCE = 999999999;

export const freeVipExpireDate = (): string =>
  new Date(Date.now() + FREE_VIP_DAYS * 86400000).toISOString().slice(0, 16).replace('T', ' ');

export const formatUserSimple = (user: any): UserSimple => {
  const sex = Number(user.sex) || 0;
  const nickname = user.nickname || 'googleUser';

  return {
    userId: stableLegacyUserId(String(user.uid || user.id || nickname)),
    yyuid: user.uid || '',
    onlineNickName: nickname,
    avatarUrl: user.avatar_url || '',
    nickName: nickname,
    userFaceType: '',
    yy: '',
    qq: '',
    qqId: '',
    signature: '',
    userAuth: '',
    faceTimeTip: '',
    nickNameTimeTip: '',
    facebookName: '',
    facebookId: '',
    twitterName: '',
    twitterId: '',
    vipIsExpire: false,
    vipLevel: FREE_VIP_LEVEL,
    vipType: 1,
    vipExpireDate: freeVipExpireDate(),
    authed: true,
    status: 0,
    thirdType: 0,
    sex,
    birthday: 0,
    createTime: user.created_at ? Math.floor(user.created_at.getTime() / 1000) : 0,
    contributedCount: 0,
    expireDay: FREE_VIP_DAYS,
    lastLoginDeviceId: 0,
    lastUpdateFaceTime: 0,
    lastUpdateNickNameTime: 0,
    updateFace: false,
    updateNickName: false,
    userAuthStatus: 0
  };
};

export const buildBoxUserInfoResponse = (
  user: any,
  session: any,
  registerCouponsReware = 0
): BoxUserInfoResp => ({
  code: 200,
  msg: 'success',
  result: {
    userSimple: formatUserSimple(user),
    token: session?.mcbox_key || '',
    registerCouponsReware
  }
});

export const buildLoginOnlineResponse = (user: any, session: any) => ({
  code: 200,
  uid: formatUserSimple(user).userId,
  token: session?.token || session?.mcbox_key || '',
  imtoken: session?.im_token || session?.mcbox_key || '',
  activate: 1,
  gameservers: [
    {
      ip: process.env.GAME_SERVER_HOST || '127.0.0.1',
      // The original client calls this the game server, but it is the
      // Pomelo gate/connector endpoint used by create/join room flows.
      port: Number(process.env.GAME_SERVER_PORT || process.env.POMELO_PORT || process.env.PORT || 3000)
    }
  ]
});

export const buildIMTokenInfoResponse = (user: any, session: any) => ({
  code: 200,
  msg: 'success',
  result: {
    pushToken: {
      code: 200,
      token: session?.im_token || session?.mcbox_key || '',
      userId: formatUserSimple(user).userId
    }
  }
});

export const buildAnonymousIMTokenInfoResponse = (userId: any, token: string = '') => ({
  code: 200,
  msg: 'success',
  result: {
    pushToken: {
      code: 200,
      token,
      userId: legacyUserIdFromValue(userId)
    }
  }
});

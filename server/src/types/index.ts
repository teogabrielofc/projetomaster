export interface ApiResponse<T = any> {
  code: number;
  msg: string;
  data: T;
}

export interface User {
  id: string;
  uid: string;
  nickname: string | null;
  avatar_url: string | null;
  sex: number | null;
  email: string | null;
  device_info: string | null;
  vip_level: number;
  vip_expire_date: Date | null;
  created_at: Date;
}

export interface UserSession {
  id: string;
  user_id: string;
  token: string | null;
  im_token: string | null;
  mcbox_key: string | null;
  device_id: string | null;
  created_at: Date;
  expires_at: Date | null;
}

export interface UserBalance {
  id: string;
  user_id: string;
  balance: number;
  coupon_balance: number;
  currency: string;
}

export interface Game {
  id: string;
  game_id: string;
  name: string;
  creator_id: string;
  game_mode: string | null;
  game_map: string | null;
  max_players: number;
  current_players: number;
  password: string | null;
  status: string;
  ip: string | null;
  port: number | null;
  udp_ip: string | null;
  udp_port: number | null;
  created_at: Date;
}

export interface GameServer {
  id: string;
  ip: string;
  port: number;
  udp_ip: string;
  udp_port: number;
  name: string;
  region: string;
}

export interface LoginOnlineResponse {
  user: User;
  session: UserSession;
  gameservers: GameServer[];
}

export interface BoxUserInfoResp {
  code: number;
  msg: string;
  result: {
    userSimple: UserSimple;
    token: string;
    registerCouponsReware: number;
  };
}

export interface BoxUserInfoRespLegacy {
  user: User;
  balance: UserBalance;
  vipInfo: {
    level: number;
    expireDate: Date | null;
    benefits: string[];
  };
}

export interface GameInfo {
  id: string;
  game_id: string;
  name: string;
  creator: User;
  game_mode: string;
  game_map: string;
  max_players: number;
  current_players: number;
  status: string;
  password: boolean;
  created_at: Date;
}

export interface FriendListInfo {
  id: string;
  friend_id: string;
  user: User;
  status: string;
  accepted_time: Date | null;
}

export interface BalanceResponse {
  balance: number;
  coupon_balance: number;
  currency: string;
}

export interface OrderInfo {
  id: string;
  order_id: string;
  type: string;
  price: number;
  props_id: string | null;
  count: number | null;
  package_id: string | null;
  currency: string;
  status: string;
  created_at: Date;
}

export interface CommentModel {
  id: string;
  user_id: string;
  game_id: string;
  content: string;
  likes: number;
  created_at: Date;
  user: User;
  replies: CommentReplyModel[];
}

export interface CommentReplyModel {
  id: string;
  comment_id: string;
  user_id: string;
  content: string;
  created_at: Date;
  user: User;
}

export interface CommentListModel {
  comments: CommentModel[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PackageInfo {
  id: string;
  name: string;
  description: string | null;
  price: number;
  props_id: string | null;
  count: number | null;
  package_type: string | null;
}

export interface VIPPackageInfo {
  id: string;
  name: string;
  price: number;
  duration: number;
  benefits: string | null;
}

export interface UserSimple {
  userId: number;
  yyuid: string;
  onlineNickName: string;
  avatarUrl: string;
  nickName: string;
  userFaceType: string;
  yy: string;
  qq: string;
  qqId: string;
  signature: string;
  userAuth: string;
  faceTimeTip: string;
  nickNameTimeTip: string;
  facebookName: string;
  facebookId: string;
  twitterName: string;
  twitterId: string;
  vipIsExpire: boolean;
  vipLevel: number;
  vipType: number;
  vipExpireDate: string;
  authed: boolean;
  status: number;
  thirdType: number;
  sex: number;
  birthday: number;
  createTime: number;
  contributedCount: number;
  expireDay: number;
  lastLoginDeviceId: number;
  lastUpdateFaceTime: number;
  lastUpdateNickNameTime: number;
  updateFace: boolean;
  updateNickName: boolean;
  userAuthStatus: number;
}

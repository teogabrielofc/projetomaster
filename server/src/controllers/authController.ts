import { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { AuthService } from '../services/authService';
import googleAuthService from '../services/googleAuthService';
import { errorResponse, asyncHandler } from '../utils/response';
import { BoxUserInfoResp } from '../types';
import {
  buildBoxUserInfoResponse,
  buildIMTokenInfoResponse,
  buildAnonymousIMTokenInfoResponse,
  buildLoginOnlineResponse,
  formatUserSimple
} from '../utils/legacyBoxResponse';
import { sendLegacyResponse } from '../utils/legacyEncryptedResponse';
import { extractSessionCredentials } from '../utils/authCredentials';
import logger from '../utils/logger';

const authService = new AuthService();

// An installation credential is deliberately separate from Google identity.
// Store only its digest, and never accept a public Android ID as a password.
export const loginLocal = asyncHandler(async (req: Request, res: Response) => {
  const { localKey, nickname } = req.body;
  if (typeof localKey !== 'string' || !/^[a-f0-9]{64}$/i.test(localKey)) {
    return res.status(400).json(errorResponse('A 256-bit local installation credential is required', 400));
  }
  const uid = `local_${createHash('sha256').update(localKey.toLowerCase()).digest('hex')}`;
  const displayName = typeof nickname === 'string' && nickname.trim()
    ? nickname.trim().slice(0, 40) : 'Jogador local';
  const user = await authService.findOrCreateLocalUser(uid, displayName);
  const session = await authService.createSession(user.id);
  const response = { ...buildBoxUserInfoResponse(user, session), authProvider: 'local' };
  res.cookie('mcboxkey', response.result.token, {
    httpOnly: true, secure: req.secure, sameSite: 'lax', path: '/',
    maxAge: 30 * 24 * 60 * 60 * 1000
  });
  sendLegacyResponse(req, res, response);
});

export const logout = asyncHandler(async (req: Request, res: Response) => {
  const { mcboxKey, token } = extractSessionCredentials(req);
  const credential = mcboxKey || token;

  if (credential) {
    await authService.deleteSessionByCredential(credential);
  }

  res.clearCookie('mcboxkey', {
    httpOnly: true,
    secure: req.secure,
    sameSite: 'lax',
    path: '/'
  });
  res.json({ code: 200, msg: 'success' });
});

export const loginFacebook = asyncHandler(async (req: Request, res: Response) => {
  const { facebookId, email, name, avatarUrl } = req.body;

  if (!facebookId) {
    return res.status(400).json(errorResponse('Facebook ID is required', 400));
  }

  let user = await authService.findOrCreateUserBySocial(facebookId, 'facebook');

  if (email) {
    user = await authService.updateAccount(user.id, { email });
  }

  if (name || avatarUrl) {
    user = await authService.updateAccount(user.id, {
      nickname: name,
      avatar_url: avatarUrl
    });
  }

  const session = await authService.createSession(user.id);
  const response: BoxUserInfoResp = buildBoxUserInfoResponse(user, session);

  logger.info('Social login response prepared', {
    provider: 'facebook',
    code: response.code,
    userId: response.result?.userSimple?.userId
  });

  res.cookie('mcboxkey', response.result.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 365 * 24 * 60 * 60 * 1000
  });

  logger.info('=== ENVIANDO RESPOSTA (Facebook) ===');
  sendLegacyResponse(req, res, response);
  logger.info('=== RESPOSTA ENVIADA (Facebook) ===');
});

export const loginTwitter = asyncHandler(async (req: Request, res: Response) => {
  const { twitterId, email, name, avatarUrl } = req.body;

  if (!twitterId) {
    return res.status(400).json(errorResponse('Twitter ID is required', 400));
  }

  let user = await authService.findOrCreateUserBySocial(twitterId, 'twitter');

  if (email) {
    user = await authService.updateAccount(user.id, { email });
  }

  if (name || avatarUrl) {
    user = await authService.updateAccount(user.id, {
      nickname: name,
      avatar_url: avatarUrl
    });
  }

  const session = await authService.createSession(user.id);
  const response: BoxUserInfoResp = buildBoxUserInfoResponse(user, session);

  logger.info('Social login response prepared', {
    provider: 'twitter',
    code: response.code,
    userId: response.result?.userSimple?.userId
  });

  res.cookie('mcboxkey', response.result.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 365 * 24 * 60 * 60 * 1000
  });

  logger.info('=== ENVIANDO RESPOSTA (Twitter) ===');
  sendLegacyResponse(req, res, response);
  logger.info('=== RESPOSTA ENVIADA (Twitter) ===');
});

export const loginGoogle = asyncHandler(async (req: Request, res: Response) => {
  // O app pode enviar:
  //  - googleId (ID já resolvido), OU
  //  - idToken/token/credential (JWT do Google Sign-In / One Tap),
  //  - OU (em alguns builds) o idToken dentro do campo googleId
  const {
    googleId: googleIdRaw,
    google,
    avatar,
    email: emailRaw,
    name: nameRaw,
    avatarUrl: avatarUrlRaw,
    idToken,
    token,
    credential
  } = req.body;

  logger.info('=== Login Google Request ===', {
    bodyKeys: Object.keys(req.body || {}),
    ip: req.ip,
    headers: {
      'content-type': req.headers['content-type'],
      'user-agent': req.headers['user-agent']
    }
  });

  const isLikelyJwt = (val?: string) => {
    if (!val || typeof val !== 'string') return false;
    const parts = val.split('.');
    return parts.length === 3 && val.length > 30;
  };

  // Detecta token (prioridade para campos explícitos, mas aceita googleIdRaw se parecer JWT)
  const idTokenCandidate: string | undefined =
    (typeof idToken === 'string' && idToken) ||
    (typeof credential === 'string' && credential) ||
    (isLikelyJwt(token) ? token : undefined) ||
    (isLikelyJwt(googleIdRaw) ? googleIdRaw : undefined);

  let googleId: string | undefined = typeof googleIdRaw === 'string' ? googleIdRaw : undefined;
  let email: string | undefined = typeof emailRaw === 'string' ? emailRaw : undefined;

  // Para manter compatibilidade com builds antigos: eles mandavam "google" e "avatar"
  let name: string | undefined =
    (typeof google === 'string' && google) ||
    (typeof nameRaw === 'string' && nameRaw) ||
    undefined;
  let avatarUrl: string | undefined =
    (typeof avatar === 'string' && avatar) ||
    (typeof avatarUrlRaw === 'string' && avatarUrlRaw) ||
    undefined;

  if (!idTokenCandidate) {
    return res.status(401).json(errorResponse('A verified Google ID token is required; use login_local for local accounts', 401));
  }

  // Se veio token, valida e extrai sub/email/nome/foto
  if (idTokenCandidate) {
    const tokenInfo = await googleAuthService.verifyToken(idTokenCandidate);

    if (!tokenInfo) {
      return res.status(401).json(errorResponse('Invalid Google token', 401));
    }

    googleId = tokenInfo.sub;
    email = email || (tokenInfo.email || undefined);
    name = name || (tokenInfo.name || undefined);
    avatarUrl = avatarUrl || (tokenInfo.picture || undefined);

    logger.info('=== Login Google (Token OK) ===', {
      sub: tokenInfo.sub,
      aud: tokenInfo.aud,
      azp: tokenInfo.azp,
      email: tokenInfo.email,
      email_verified: tokenInfo.email_verified
    });
  }

  if (!googleId || typeof googleId !== 'string' || googleId.trim().length === 0) {
    return res.status(400).json(errorResponse('Google ID or token is required', 400));
  }

  let user = await authService.findOrCreateUserBySocial(googleId, 'google');

  logger.info('=== Login Google - Campos Mapeados ===', {
    hasGoogleId: !!googleId,
    hasName: !!name,
    hasAvatarUrl: !!avatarUrl,
    hasEmail: !!email,
    usedToken: !!idTokenCandidate
  });

  if (email) {
    user = await authService.updateAccount(user.id, { email });
  }

  if (name || avatarUrl) {
    user = await authService.updateAccount(user.id, {
      nickname: name,
      avatar_url: avatarUrl
    });
  }

  const session = await authService.createSession(user.id);
  const response: BoxUserInfoResp = buildBoxUserInfoResponse(user, session);

  res.cookie('mcboxkey', response.result.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 365 * 24 * 60 * 60 * 1000
  });

  // Alguns clientes Android “esperam” ver Set-Cookie explícito
  res.setHeader('Set-Cookie', `mcboxkey=${response.result.token}; Path=/; Max-Age=${365 * 24 * 60 * 60}`);

  sendLegacyResponse(req, res, response);
});

export const genericAuth = asyncHandler(async (req: Request, res: Response) => {
  const { deviceId } = req.body;
  const { mcboxKey, token } = extractSessionCredentials(req);

  logger.info('=== Incoming Request /api/auth ===', {
    method: req.method,
    path: req.path,
    bodyKeys: Object.keys(req.body || {}),
    ip: req.ip,
    headers: {
      'content-type': req.headers['content-type'],
      'user-agent': req.headers['user-agent']
    }
  });

  let user;

  if (mcboxKey) {
    user = await authService.getUserByMcboxKey(mcboxKey);
  }

  if (!user && token) {
    user = await authService.getUserBySessionToken(token);
  }

  // Public uid/userId values identify accounts, but do not authenticate them.
  // Legacy clients must carry the cookie obtained by their login request.

  if (!user) {
    user = await authService.createUser({ device_info: deviceId });
  }

  const session = await authService.createSession(user.id, deviceId);

  const loginResponse = buildLoginOnlineResponse(user, session);

  logger.info('=== Response to /api/auth ===', {
    status: 'success',
    userId: user.id
  });

  res.json(loginResponse);
});

export const createVisitor = asyncHandler(async (req: Request, res: Response) => {
  const { deviceId, nickname } = req.body;

  logger.info('=== Incoming Request /api/visitor ===', {
    method: req.method,
    path: req.path,
    bodyKeys: Object.keys(req.body || {}),
    ip: req.ip,
    headers: {
      'content-type': req.headers['content-type'],
      'user-agent': req.headers['user-agent']
    }
  });

  const user = await authService.createUser({
    device_info: deviceId,
    nickname: nickname || `Visitor_${Date.now()}`
  });

  const session = await authService.createSession(user.id, deviceId);

  const loginResponse = buildLoginOnlineResponse(user, session);

  logger.info('=== Response to /api/visitor ===', {
    status: 'success',
    userId: user.id
  });

  res.json(loginResponse);
});

export const getLoginedInfo = asyncHandler(async (req: Request, res: Response) => {
  const { uid } = req.body;

  if (!req.user && !uid) {
    return res.status(401).json(errorResponse('Authentication required', 401));
  }

  let userId = req.user?.id;

  if (!userId && uid) {
    const user = await authService.getUserByUid(uid);
    userId = user?.id;
  }

  if (!userId) {
    return res.status(404).json(errorResponse('User not found', 404));
  }

  const userWithInfo = await authService.getUserById(userId);

  if (!userWithInfo) {
    return res.status(404).json(errorResponse('User not found', 404));
  }

  sendLegacyResponse(req, res, buildBoxUserInfoResponse(userWithInfo, req.session || userWithInfo.sessions?.[0]));
});

export const updateOnlineNickName = asyncHandler(async (req: Request, res: Response) => {
  const nickname = req.body.nickname ?? req.body.nickName;

  if (!nickname) {
    return res.status(400).json(errorResponse('Nickname is required', 400));
  }

  const user = await authService.updateNickname(req.user.id, nickname);

  sendLegacyResponse(req, res, buildBoxUserInfoResponse(user, req.session));
});

export const updateFace = asyncHandler(async (req: Request, res: Response) => {
  const { avatarUrl } = req.body;

  if (!avatarUrl) {
    return res.status(400).json(errorResponse('Avatar URL is required', 400));
  }

  const user = await authService.updateAvatar(req.user.id, avatarUrl);

  sendLegacyResponse(req, res, buildBoxUserInfoResponse(user, req.session));
});

export const updateAccount = asyncHandler(async (req: Request, res: Response) => {
  const nickname = req.body.nickname ?? req.body.nickName;
  const avatar_url = req.body.avatar_url ?? req.body.avatarUrl;
  const { email, sex } = req.body;

  const user = await authService.updateAccount(req.user.id, {
    nickname,
    avatar_url,
    email,
    sex
  });

  sendLegacyResponse(req, res, buildBoxUserInfoResponse(user, req.session));
});

export const getPushToken = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    const { fromUserId, userId, uid } = req.body;
    const legacyUserId = fromUserId || userId || uid || 1;
    const token = `legacy_push_${legacyUserId}`;

    return sendLegacyResponse(req, res, buildAnonymousIMTokenInfoResponse(legacyUserId, token));
  }

  const user = await authService.getUserById(req.user.id);

  if (!user) {
    return res.status(404).json(errorResponse('User not found', 404));
  }

  const activeSession = req.session || user.sessions[0];

  if (!activeSession) {
    return res.status(404).json(errorResponse('No active session found', 404));
  }

  sendLegacyResponse(req, res, buildIMTokenInfoResponse(user, activeSession));
});

export const testGoogleLoginResponse = asyncHandler(async (req: Request, res: Response) => {
  const testUser = {
    id: '00000000-0000-0000-0000-000000000001',
    uid: 'test123',
    nickname: 'Test User',
    avatar_url: 'https://example.com/avatar.jpg',
    vip_level: 0,
    sex: 0,
    created_at: new Date(),
    vip_expire_date: null
  };

  const testSession = {
    id: 'test-session-id',
    mcbox_key: 'test_mcbox_key_12345',
    im_token: 'test_im_token',
    token: 'test_token'
  };

  const response = {
    code: 200,
    msg: 'success',
    result: {
      userSimple: formatUserSimple(testUser),
      token: testSession.mcbox_key,
      registerCouponsReware: 0
    }
  };

  logger.info('=== Test Response ===', JSON.stringify(response, null, 2));

  res.send(`
    <html>
    <body>
      <h1>Resposta do Login Google (TEST)</h1>
      <pre>${JSON.stringify(response, null, 2)}</pre>
    </body>
    </html>
  `);
});

export const testLoginGoogle = asyncHandler(async (req: Request, res: Response) => {
  const testUser = {
    id: '00000000-0000-0000-0000-000000000001',
    uid: 'test123',
    nickname: 'Test User',
    avatar_url: 'https://example.com/avatar.jpg',
    vip_level: 0,
    sex: 0,
    created_at: new Date()
  };

  const testSession = {
    id: 'test-session-id',
    mcbox_key: 'test_mcbox_key_12345'
  };

  const userSimple = formatUserSimple(testUser);

  logger.info('=== DADOS DO USUÁRIO (TEST) ===', {
    userIdNum: userSimple.userId,
    userIdStr: userSimple.userId.toString(),
    yyuid: userSimple.yyuid,
    onlineNickName: userSimple.onlineNickName,
    avatarUrlLength: userSimple.avatarUrl?.length || 0,
    vipLevel: userSimple.vipLevel,
    token: testSession.mcbox_key || 'MISSING'
  });

  const response: BoxUserInfoResp = {
    code: 200,
    msg: 'success',
    result: {
      userSimple,
      token: testSession.mcbox_key,
      registerCouponsReware: 0
    }
  };

  logger.info('=== DADOS DA RESPOSTA (TEST) ===', {
    code: response.code,
    msg: response.msg,
    hasResult: !!response.result,
    hasUserSimple: !!response.result?.userSimple,
    userId: response.result?.userSimple?.userId,
    yyuid: response.result?.userSimple?.yyuid,
    onlineNickName: response.result?.userSimple?.onlineNickName,
    token: response.result?.token || 'MISSING',
    tokenLength: response.result?.token?.length || 0,
    registerCouponsReware: response.result?.registerCouponsReware
  });

  logger.info('=== JSON TESTE COMPLETO ===', {
    fullResponse: JSON.stringify(response)
  });

  res.cookie('mcboxkey', response.result.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 365 * 24 * 60 * 60 * 1000
  });

  logger.info('=== RESPOSTA ENVIADA COM SUCESSO (TEST) ===');
  res.json(response);
});

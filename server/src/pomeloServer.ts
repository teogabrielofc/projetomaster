import net, { Socket } from 'net';
import logger from './utils/logger';
import { AuthService } from './services/authService';
import { GameService } from './services/gameService';
import { ShopService } from './services/shopService';
import {
  buildLegacyGameInfo,
  legacyPublicGameId,
  resolveRoomHost
} from './utils/legacyGameResponse';
import { legacyUserIdForUser } from './utils/legacyBoxResponse';
import { generateMcboxKey } from './utils/helpers';
import { issueRoomAuthToken, verifyRoomAuthToken } from './services/roomAuthTokenService';
import { friendPresence } from './utils/friendPresence';

/**
 * Minimal Pomelo wire compatibility layer for the original Android client.
 *
 * The APK's Retrofit calls cover account and room discovery, but the original
 * create/join flow uses the native Pomelo TCP client.  Pomelo has a small
 * packet envelope (type + 3-byte length) and a message envelope (flag + varint
 * request id + route + JSON payload).  Keeping this adapter here lets the
 * recreated HTTP API and the legacy TCP API use the same database services.
 */

const PACKET_HANDSHAKE = 1;
const PACKET_HANDSHAKE_ACK = 2;
const PACKET_HEARTBEAT = 3;
const PACKET_DATA = 4;

const MESSAGE_REQUEST = 0;
const MESSAGE_NOTIFY = 1;
const MESSAGE_RESPONSE = 2;

const pomeloPort = Number(process.env.GAME_POMELO_PORT || process.env.POMELO_PORT || 3010);
const publicHost = process.env.GAME_SERVER_HOST || process.env.GAME_ROOM_HOST || '127.0.0.1';
const roomPort = Number(process.env.GAME_ROOM_PORT || 19132);

type JsonObject = Record<string, any>;

interface PomeloSocket extends Socket {
  pomeloBuffer?: Buffer;
  pomeloHandshake?: boolean;
  pomeloUid?: number;
  pomeloUser?: any;
  pomeloSessionId?: string;
}

const authService = new AuthService();
const gameService = new GameService();
const shopService = new ShopService();

const encodeVarint = (value: number): Buffer => {
  let normalized = Math.max(0, Math.floor(Number(value) || 0));
  const bytes: number[] = [];

  do {
    const byte = normalized & 0x7f;
    normalized >>>= 7;
    bytes.push(byte | (normalized > 0 ? 0x80 : 0));
  } while (normalized > 0);

  return Buffer.from(bytes);
};

const decodeVarint = (body: Buffer, offset: number): { value: number; offset: number } => {
  let value = 0;
  let cursor = offset;
  let shift = 0;

  while (cursor < body.length) {
    const byte = body[cursor];
    cursor += 1;
    if (shift > 28 || (shift === 28 && byte > 0x0f)) {
      throw new Error('Pomelo request ID exceeds uint32');
    }
    value += (byte & 0x7f) * (2 ** shift);
    if ((byte & 0x80) === 0) {
      return { value, offset: cursor };
    }
    shift += 7;
  }

  throw new Error('Incomplete Pomelo varint');
};

const packet = (type: number, body: Buffer = Buffer.alloc(0)): Buffer => {
  const header = Buffer.alloc(4);
  header[0] = type;
  header[1] = (body.length >>> 16) & 0xff;
  header[2] = (body.length >>> 8) & 0xff;
  header[3] = body.length & 0xff;
  return Buffer.concat([header, body]);
};

const sendPacket = (socket: PomeloSocket, type: number, body: Buffer = Buffer.alloc(0)) => {
  if (!socket.destroyed) {
    logger.info('Pomelo outbound packet', {
      type,
      length: body.length
    });
    socket.write(packet(type, body));
  }
};

const sendResponse = (socket: PomeloSocket, id: number, value: JsonObject) => {
  if (!id || socket.destroyed) return;

  const json = Buffer.from(JSON.stringify(value), 'utf8');
  const body = Buffer.concat([
    // response message: (MESSAGE_RESPONSE << 1), no route in responses
    Buffer.from([(MESSAGE_RESPONSE << 1) & 0xff]),
    encodeVarint(id),
    // This APK's modified libpomelo2 consumes a JSON/binary type marker
    // before the body. pc_lib_strdup_json_with_type uses ASCII '0'.
    Buffer.from('0'),
    json
  ]);

  sendPacket(socket, PACKET_DATA, body);
};

const responseOk = (data: JsonObject = {}): JsonObject => ({
  code: 200,
  desc: 'success',
  ...data
});

const numeric = (...values: any[]): number => {
  for (const value of values) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
};

const text = (...values: any[]): string => {
  for (const value of values) {
    if (value !== undefined && value !== null && String(value).length > 0) {
      return String(value);
    }
  }
  return '';
};

const FREE_VIP_LEVEL = 4;
const FREE_VIP_DAYS = 36500;

const legacyVipInfoForUser = (_user: any) => {
  const vipExpireDate = new Date(Date.now() + FREE_VIP_DAYS * 86400000)
    .toISOString()
    .slice(0, 16)
    .replace('T', ' ');

  return {
    expireDay: FREE_VIP_DAYS,
    vipExpireDate,
    vipIsExpire: false,
    vipLevel: FREE_VIP_LEVEL
  };
};

const requestedMiniGameModes = (payload: any): number[] => {
  const modes: number[] = [];
  const addMode = (value: any) => {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && !modes.includes(value)) {
      modes.push(value);
    }
  };
  const addRaw = (value: any) => {
    if (typeof value === 'string') {
      for (const part of value.split(',')) {
        const parsed = Number(part.trim());
        if (Number.isSafeInteger(parsed) && parsed > 0) addMode(parsed);
      }
    } else if (Array.isArray(value)) {
      for (const item of value) addRaw(item);
    } else {
      addMode(value);
    }
  };

  addRaw(payload?.gameMode);
  return modes.length > 0 ? modes : [9, 10, 11, 12, 13];
};

const parseLegacyCreatorIds = (value: unknown): number[] => {
  if (typeof value !== 'string' || value.length > 2048) return [];

  return [...new Set(value.split(',')
    .map((part) => part.trim())
    .filter((part) => /^\d{1,9}$/.test(part))
    .map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0))];
};

const parseRoomPlayerIds = (value: unknown): number[] | undefined => {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  if (value === '') return [];

  const ids: number[] = [];
  for (const part of value.split(',')) {
    const normalized = part.trim();
    if (!/^\d{1,10}$/.test(normalized)) return undefined;
    const playerId = Number(normalized);
    if (!Number.isSafeInteger(playerId) || playerId < 1 || playerId > 2147483647) {
      return undefined;
    }
    ids.push(playerId);
  }

  return [...new Set(ids)];
};

const parsePayload = (payload: Buffer): JsonObject => {
  let value = payload.toString('utf8').replace(/^\u0000+/, '');
  // Some old native builds preserve the one-byte string marker in the body.
  if (value.charCodeAt(0) === 0x30) value = value.slice(1);
  if (!value.trim()) return {};

  const parsed = JSON.parse(value);
  if (typeof parsed === 'string') {
    const nested = JSON.parse(parsed);
    return nested && typeof nested === 'object' ? nested : {};
  }
  return parsed && typeof parsed === 'object' ? parsed : {};
};

const parseMessage = (body: Buffer): { id: number; type: number; route: string; payload: JsonObject } => {
  if (body.length < 1) throw new Error('Empty Pomelo message');

  const flag = body[0];
  const type = (flag >> 1) & 0x07;
  const compressedRoute = (flag & 0x01) === 1;
  let offset = 1;
  let id = 0;

  if (type === MESSAGE_REQUEST || type === MESSAGE_RESPONSE) {
    const decoded = decodeVarint(body, offset);
    id = decoded.value;
    offset = decoded.offset;
  }

  let route = '';
  if (type === MESSAGE_REQUEST || type === MESSAGE_NOTIFY || type === 3) {
    if (compressedRoute) {
      if (offset + 2 > body.length) throw new Error('Incomplete compressed route');
      route = `#${body.readUInt16BE(offset)}`;
      offset += 2;
    } else {
      if (offset >= body.length) throw new Error('Missing Pomelo route length');
      const routeLength = body[offset];
      offset += 1;
      route = body.subarray(offset, offset + routeLength).toString('utf8');
      offset += routeLength;
    }
  }

  return {
    id,
    type,
    route,
    payload: parsePayload(body.subarray(offset))
  };
};

const findUserForSocket = async (socket: PomeloSocket, payload: JsonObject = {}) => {
  const token = text(payload.token, payload.accessToken, payload.mcboxKey);
  let user;

  if (token) {
    const session = await authService.getValidSessionByCredential(token);
    if (session) {
      user = session.user;
      socket.pomeloSessionId = session.id;
      if (user) friendPresence.track(socket, user.id, session.id);
    }

    if (user) {
      socket.pomeloUser = user;
      socket.pomeloUid = legacyUserIdForUser(user);
      return user;
    }

    user = await authService.getUserBySessionToken(token);
    if (!user) user = await authService.getUserByMcboxKey(token);
  }

  if (socket.pomeloUser) return socket.pomeloUser;

  if (!user && socket.pomeloUid) {
    user = await authService.getUserByLegacyId(socket.pomeloUid);
  }

  if (!user && payload.uid) {
    user = await authService.getUserByLegacyId(payload.uid);
  }

  if (!user) {
    user = await authService.createUser({
      device_info: `pomelo_${socket.pomeloUid || Date.now()}`
    });
  }

  socket.pomeloUser = user;
  socket.pomeloUid = legacyUserIdForUser(user);
  return user;
};

const getAuthenticatedSocketUser = async (socket: PomeloSocket, payload: JsonObject) => {
  const credential = text(payload.token, payload.accessToken, payload.mcboxKey);
  let sessionId = socket.pomeloSessionId;

  if (credential) {
    const session = await authService.getValidSessionByCredential(credential);
    if (!session) return undefined;
    sessionId = session.id;
  }

  if (!sessionId) return undefined;

  const user = await authService.getUserByValidSessionId(sessionId);
  if (!user) {
    if (socket.pomeloSessionId === sessionId) {
      friendPresence.untrack(socket);
      socket.pomeloSessionId = undefined;
    }
    return undefined;
  }

  socket.pomeloSessionId = sessionId;
  socket.pomeloUser = user;
  socket.pomeloUid = legacyUserIdForUser(user);
  friendPresence.track(socket, user.id, sessionId);
  return user;
};

const issueRoomToken = async (socket: PomeloSocket, payload: JsonObject): Promise<JsonObject> => {
  const user = await getAuthenticatedSocketUser(socket, {});
  const sessionId = socket.pomeloSessionId;
  const session = sessionId ? await authService.getValidSessionById(sessionId) : undefined;

  if (!user || !session || session.user_id !== user.id) {
    return { code: 401, desc: 'authentication_required', authToken: '' };
  }

  const requestedUserId = Number(payload.userId);
  if (!Number.isSafeInteger(requestedUserId) || requestedUserId !== legacyUserIdForUser(user)) {
    return { code: 403, desc: 'user_id_mismatch', authToken: '' };
  }

  try {
    const authToken = issueRoomAuthToken({
      userId: user.id,
      sessionId: session.id,
      expiresAt: session.expires_at
    });
    return responseOk({ authToken });
  } catch {
    logger.error('Pomelo room token issuance unavailable', { route: 'lobby.lobbyHandler.returnToken' });
    return { code: 503, desc: 'room_auth_unavailable', authToken: '' };
  }
};

const resolveRoomTokenUser = async (
  socket: PomeloSocket,
  payload: JsonObject
): Promise<{ user?: any; code: number; desc: string }> => {
  const authToken = text(payload.authToken);
  if (!authToken) return { code: 401, desc: 'authentication_required' };

  let claims;
  try {
    claims = verifyRoomAuthToken(authToken);
  } catch {
    return { code: 401, desc: 'invalid_room_auth_token' };
  }

  const user = await getAuthenticatedSocketUser(socket, {});
  const activeSessionId = socket.pomeloSessionId;
  if (!user || !activeSessionId) {
    return { code: 401, desc: 'authentication_required' };
  }

  const session = await authService.getValidSessionById(claims.sid);
  if (!session) return { code: 401, desc: 'invalid_room_auth_token' };

  if (claims.sid !== activeSessionId || claims.sub !== user.id || session.user_id !== user.id) {
    return { code: 403, desc: 'room_auth_forbidden' };
  }

  return { user, code: 200, desc: 'success' };
};

const createRoom = async (socket: PomeloSocket, payload: JsonObject) => {
  const authorization = await resolveRoomTokenUser(socket, payload);
  if (!authorization.user) {
    return { code: authorization.code, desc: authorization.desc };
  }

  // The APK's GameConfigParams constructor initializes locked to -1 when the
  // user did not lock the room on creation; normalize that sentinel to 0.
  const locked = payload.locked === undefined ? 0 : payload.locked === -1 ? 0 : payload.locked;
  if (typeof locked !== 'number' || !Number.isSafeInteger(locked) || (locked !== 0 && locked !== 1)) {
    return { code: 400, desc: 'invalid_lock_flag' };
  }

  const user = authorization.user;
  const name = text(payload.name, payload.roomName, 'Minecraft Server');
  const map = text(payload.gameMap, payload.game_map, payload.map);
  const gameVersion = text(payload.gameVer, payload.game_ver);
  const maxPlayers = Math.max(1, Math.floor(numeric(payload.maxPlayers, payload.max_players, 10)));
  const mode = text(payload.newGameMode, payload.gameMode, payload.game_mode, '1');
  const password = text(payload.password);
  const roomHost = resolveRoomHost(socket.remoteAddress);

  const game = await gameService.createGame({
    name,
    creator_id: user.id,
    game_mode: mode,
    game_ver: gameVersion || undefined,
    game_map: map,
    max_players: maxPlayers,
    locked,
    locked_player_ids: [],
    password: password && password !== 'null' ? password : undefined,
    ip: roomHost,
    port: roomPort,
    udp_ip: roomHost,
    udp_port: roomPort
  });

  const joined = await gameService.joinGame(game.game_id, user.id, 'host');
  const gameId = legacyPublicGameId(game);

  logger.info('Pomelo created room', {
    route: 'lobby.lobbyHandler.gameCreatedV2',
    gameId,
    gameKey: game.game_id,
    userId: user.id,
    name
  });

  return responseOk({
    gameId,
    serverKey: game.game_id,
    udpIp: joined.udp_ip || roomHost,
    udpPort: joined.udp_port || roomPort,
    like: 0,
    likeRank: '',
    reportedTimes: ''
  });
};

const joinRoom = async (socket: PomeloSocket, payload: JsonObject) => {
  const authorization = await resolveRoomTokenUser(socket, payload);
  if (!authorization.user) {
    return {
      code: authorization.code,
      desc: authorization.desc,
      available: false,
      online: false,
      match: false,
      deny: false,
      full: false
    };
  }

  const gameIdentifier = text(payload.gameId, payload.game_id, payload.id);
  const game = await gameService.getGame(gameIdentifier);

  if (!game) {
    return responseOk({ available: false, online: false, match: false, deny: false, full: false });
  }

  const user = authorization.user;
  if (await gameService.isPlayerDenied(game.id, legacyUserIdForUser(user))) {
    return responseOk({ available: true, online: true, match: false, deny: true, full: false });
  }

  const full = game.current_players >= game.max_players;
  const alreadyJoined = game.players?.some((player: any) => player.user_id === user.id);
  if (full && !alreadyJoined) {
    return responseOk({ available: true, online: true, match: false, deny: false, full: true });
  }

  try {
    await gameService.joinGame(gameIdentifier, user.id, 'player');
  } catch (error: any) {
    logger.warn('Pomelo join room rejected', { gameIdentifier, error: error?.message || String(error) });
    return responseOk({ available: true, online: true, match: false, deny: true, full: false });
  }

  return responseOk({ available: true, online: true, match: true, deny: false, full: false });
};

const handleRoute = async (socket: PomeloSocket, route: string, payload: JsonObject): Promise<JsonObject> => {
  switch (route) {
    case 'gate.gateHandler.queryEntry':
      socket.pomeloUid = numeric(payload.uid) || socket.pomeloUid;
      return responseOk({ host: publicHost, port: pomeloPort, key: generateMcboxKey() });

    case 'connector.entryHandler.entry':
    case 'connector.entryHandler.entryV2': {
      const user = await findUserForSocket(socket, payload);
      return responseOk({ uid: numeric(socket.pomeloUid, legacyUserIdForUser(user)), key: generateMcboxKey() });
    }

    case 'lobby.lobbyHandler.changeServer': {
      const credential = text(payload.token, payload.accessToken, payload.mcboxKey);
      const hasAuthenticationContext = Boolean(credential || socket.pomeloSessionId);
      const user = hasAuthenticationContext
        ? await getAuthenticatedSocketUser(socket, payload)
        : undefined;

      if (hasAuthenticationContext && !user) {
        return { code: 401, desc: 'authentication_required' };
      }

      let identity: { uid: number; token: string } | undefined;
      if (user) {
        if (typeof payload.userId !== 'number' && typeof payload.userId !== 'string') {
          return { code: 400, desc: 'invalid_user_id' };
        }

        const requestedUserId = Number(payload.userId);
        if (!Number.isSafeInteger(requestedUserId) || requestedUserId < 1) {
          return { code: 400, desc: 'invalid_user_id' };
        }

        const uid = legacyUserIdForUser(user);
        if (requestedUserId !== uid) {
          return { code: 403, desc: 'user_id_mismatch' };
        }

        const sessionId = socket.pomeloSessionId;
        const session = sessionId ? await authService.getValidSessionById(sessionId) : undefined;
        if (!session || session.user_id !== user.id) {
          return { code: 401, desc: 'authentication_required' };
        }

        const sessionToken = credential || session.token || session.mcbox_key;
        if (typeof sessionToken !== 'string' || !sessionToken) {
          return { code: 401, desc: 'session_credential_unavailable' };
        }
        identity = { uid, token: sessionToken };
      }

      const gateIp = process.env.GAME_SERVER_HOST || publicHost;
      const gatePort = Number(
        process.env.GAME_SERVER_PORT || process.env.POMELO_PORT || process.env.PORT || 3000
      );
      const port = Number(socket.localPort || pomeloPort);
      const isValidPort = (value: number) => Number.isInteger(value) && value > 0 && value <= 65535;
      if (!gateIp.trim() || !publicHost.trim() || !isValidPort(gatePort) || !isValidPort(port)) {
        return { code: 503, desc: 'server_address_unavailable' };
      }

      return responseOk({
        gateIp,
        gatePort,
        host: publicHost,
        port,
        ...(identity || {})
      });
    }

    case 'relation.relationHandler.getUserVipInfo':
    case 'relation.relationHandler.getUserAllVipInfo': {
      const user = await getAuthenticatedSocketUser(socket, payload);
      if (!user) {
        return { code: 401, desc: 'authentication_required' };
      }

      if (typeof payload.userId !== 'number' && typeof payload.userId !== 'string') {
        return { code: 400, desc: 'invalid_user_id' };
      }
      const requestedUserId = Number(payload.userId);
      if (!Number.isSafeInteger(requestedUserId) || requestedUserId < 1) {
        return { code: 400, desc: 'invalid_user_id' };
      }
      if (requestedUserId !== legacyUserIdForUser(user)) {
        return { code: 403, desc: 'user_id_mismatch' };
      }

      const vipInfo = legacyVipInfoForUser(user);
      if (route === 'relation.relationHandler.getUserAllVipInfo') {
        const { vipExpireDate, vipIsExpire, vipLevel } = vipInfo;
        return responseOk({ data: [{ vipExpireDate, vipIsExpire, vipLevel }] });
      }
      return responseOk({ data: vipInfo });
    }

    case 'lobby.lobbyHandler.marketItemList': {
      const marketItemList = await shopService.getShopItems();
      return responseOk({ marketItemList });
    }

    case 'lobby.lobbyHandler.market4DSkinList':
      return responseOk({ data: [] });

    case 'lobby.lobbyHandler.packageInsideGameList':
      return responseOk({ data: [] });

    case 'lobby.lobbyHandler.miniGamePrivilege':
      return responseOk({
        data: requestedMiniGameModes(payload).map((mode) => ({
          // The APK parses this id with Integer.valueOf(); keep it numeric.
          id: String(mode),
          gameMode: mode,
          privilege: true,
          price: 0,
          discount: 0,
          googleId: '',
          googleName: '',
          googlePrice: '0',
          googleStatus: ''
        }))
      });

    case 'lobby.miniGameHandler.gameSkills':
      // Skill scores are not persisted by this server; the APK accepts an empty list.
      return responseOk({ data: [] });

    case 'lobby.lobbyHandler.returnToken':
      return issueRoomToken(socket, payload);

    case 'lobby.lobbyHandler.gameCreated':
    case 'lobby.lobbyHandler.gameCreatedV2':
      return createRoom(socket, payload);

    case 'lobby.lobbyHandler.joinGame':
    case 'lobby.lobbyHandler.joinGameV2':
      return joinRoom(socket, payload);

    case 'lobby.lobbyHandler.gameDestoryed': {
      const user = await getAuthenticatedSocketUser(socket, payload);
      if (!user) {
        return { code: 401, desc: 'authentication_required', deleted: false };
      }

      const gameIdentifier = text(payload.gameId, payload.game_id, payload.id);
      const deleted = await gameService.deleteGameIfCreator(gameIdentifier, user.id);
      if (!deleted) {
        return { code: 403, desc: 'forbidden', deleted: false };
      }

      return responseOk({ deleted: true });
    }

    case 'lobby.lobbyHandler.lockGame': {
      const user = await getAuthenticatedSocketUser(socket, payload);
      if (!user) {
        return { code: 401, desc: 'authentication_required', updated: false };
      }

      const rawGameIdentifier = payload.gameId ?? payload.gameid ?? payload.game_id ?? payload.id;
      if (typeof rawGameIdentifier !== 'number'
        || !Number.isSafeInteger(rawGameIdentifier)
        || rawGameIdentifier < 1
        || rawGameIdentifier > 2147483647) {
        return { code: 400, desc: 'invalid_game_id', updated: false };
      }

      const locked = payload.lock;
      if (typeof locked !== 'number' || !Number.isSafeInteger(locked) || (locked !== 0 && locked !== 1)) {
        return { code: 400, desc: 'invalid_lock_flag', updated: false };
      }

      const playerIds = parseRoomPlayerIds(payload.playerIds);
      if (!playerIds) {
        return { code: 400, desc: 'invalid_player_ids', updated: false };
      }

      const result = await gameService.updateGameLockIfCreator(
        String(rawGameIdentifier),
        user.id,
        locked,
        playerIds
      );
      if (result === 'not_found') {
        return { code: 404, desc: 'game_not_found', updated: false };
      }
      if (result === 'forbidden') {
        return { code: 403, desc: 'forbidden', updated: false };
      }

      return responseOk({ updated: true });
    }

    case 'lobby.lobbyHandler.kickPlayer': {
      const user = await getAuthenticatedSocketUser(socket, payload);
      if (!user) {
        return { code: 401, desc: 'authentication_required', updated: false };
      }

      const gameIdentifier = text(payload.gameId, payload.gameid, payload.game_id, payload.id);
      if (!gameIdentifier) {
        return { code: 400, desc: 'invalid_game_id', updated: false };
      }

      const playerId = payload.playerId;
      if (typeof playerId !== 'number' || !Number.isSafeInteger(playerId) || playerId < 1 || playerId > 2147483647) {
        return { code: 400, desc: 'invalid_player_id', updated: false };
      }

      const deny = payload.deny;
      if (typeof deny !== 'number' || (deny !== 0 && deny !== 1)) {
        return { code: 400, desc: 'invalid_deny_flag', updated: false };
      }

      const result = await gameService.setGamePlayerDenied(
        gameIdentifier,
        user.id,
        playerId,
        deny === 1
      );
      if (result === 'not_found') {
        return { code: 404, desc: 'game_not_found', updated: false };
      }
      if (result === 'forbidden') {
        return { code: 403, desc: 'forbidden', updated: false };
      }

      return responseOk({ updated: result === 'updated' });
    }

    case 'lobby.lobbyHandler.reportBadHost': {
      const user = await getAuthenticatedSocketUser(socket, payload);
      if (!user) {
        return { code: 401, desc: 'authentication_required', reported: false };
      }

      const gameIdentifier = text(payload.gameId, payload.game_id, payload.id);
      if (!gameIdentifier) {
        return { code: 400, desc: 'invalid_game_id', reported: false };
      }

      const playerId = payload.playerId;
      if (typeof playerId !== 'number' || !Number.isSafeInteger(playerId) || playerId < 1 || playerId > 2147483647) {
        return { code: 400, desc: 'invalid_player_id', reported: false };
      }
      if (playerId !== legacyUserIdForUser(user)) {
        return { code: 403, desc: 'player_id_mismatch', reported: false };
      }

      const result = await gameService.reportHostDisconnect(gameIdentifier, user.id);
      if (result === 'not_found') {
        return { code: 404, desc: 'game_not_found', reported: false };
      }

      return responseOk({ reported: true, updated: result === 'updated' });
    }

    case 'lobby.lobbyHandler.gameList': {
      const games = await gameService.listGames({
        game_mode: text(payload.gameMode, payload.game_mode),
        game_ver: text(payload.gameVer, payload.game_ver),
        app_ver_code: text(payload.appVersionCode, payload.app_ver_code),
        offset: payload.offset,
        size: payload.size
      });
      return responseOk({ games: games.map((game: any) => buildLegacyGameInfo(game, text(payload.gameVer, payload.game_ver))) });
    }

    case 'lobby.lobbyHandler.search': {
      const keyword = typeof payload.keyword === 'string' ? payload.keyword.trim() : '';
      const games = keyword && keyword.length <= 128
        ? await gameService.listGames({ keyword, offset: payload.offset, size: 10 })
        : [];
      return responseOk({ games: games.map((game: any) => buildLegacyGameInfo(game)) });
    }

    case 'lobby.lobbyHandler.gameByCreatorIds':
    case 'lobby.lobbyHandler.searchGameFromAllNet': {
      const creatorIds = parseLegacyCreatorIds(payload.creatorIds);
      const games = await gameService.listGamesByCreatorIds(creatorIds);
      return responseOk({ games: games.map((game: any) => buildLegacyGameInfo(game)) });
    }

    case 'lobby.lobbyHandler.playerList': {
      const game = await gameService.getGame(text(payload.gameId, payload.game_id, payload.id));
      const players = game?.players?.map((player: any) => {
        const joinedAt = player.joined_at instanceof Date
          ? player.joined_at.getTime()
          : new Date(player.joined_at).getTime();

        return {
          appVer: 0,
          clientId: '',
          gameName: '',
          id: legacyUserIdForUser(player.user),
          joinTime: Number.isFinite(joinedAt) ? joinedAt : 0,
          micStatus: 0,
          name: '',
          nickName: player.user?.nickname || '',
          reportedTimes: 0,
          vipIsExpire: true,
          vipLevel: 0
        };
      }) || [];

      return responseOk({ players });
    }

    case 'lobby.lobbyHandler.updatePlayerNum': {
      const user = await getAuthenticatedSocketUser(socket, payload);
      if (!user) {
        return { code: 401, desc: 'authentication_required', updated: false };
      }

      const playerCount = payload.playerNum;
      if (typeof playerCount !== 'number' || !Number.isSafeInteger(playerCount) || playerCount < 0) {
        return { code: 400, desc: 'invalid_player_count', updated: false };
      }

      const gameIdentifier = text(payload.gameId, payload.game_id, payload.id);
      if (!gameIdentifier) {
        return { code: 400, desc: 'invalid_game_id', updated: false };
      }

      const result = await gameService.updatePlayerCountIfCreator(
        gameIdentifier,
        user.id,
        playerCount
      );
      if (result === 'not_found') {
        return { code: 404, desc: 'game_not_found', updated: false };
      }
      if (result === 'forbidden') {
        return { code: 403, desc: 'forbidden', updated: false };
      }
      if (result === 'capacity_exceeded') {
        return { code: 400, desc: 'player_count_exceeds_capacity', updated: false };
      }

      return responseOk({ updated: true });
    }

    case 'lobby.lobbyHandler.gameHostStatus': {
      const user = await getAuthenticatedSocketUser(socket, payload);
      if (!user) {
        return { code: 401, desc: 'authentication_required', updated: false };
      }

      const gameId = text(payload.gameid, payload.gameId, payload.game_id, payload.id);
      if (!gameId) {
        return { code: 400, desc: 'invalid_game_id', updated: false };
      }

      const errorCount = payload.errcnt;
      if (typeof errorCount !== 'number' || !Number.isSafeInteger(errorCount) || errorCount < 0 || errorCount > 2147483647) {
        return { code: 400, desc: 'invalid_error_count', updated: false };
      }

      const result = await gameService.updateGameErrorCountIfCreator(gameId, user.id, errorCount);
      if (result === 'not_found') {
        return { code: 404, desc: 'game_not_found', updated: false };
      }
      if (result === 'forbidden') {
        return { code: 403, desc: 'forbidden', updated: false };
      }

      return responseOk({ updated: true });
    }

    case 'lobby.lobbyHandler.playerIn':
    case 'lobby.lobbyHandler.playerOut': {
      const user = await getAuthenticatedSocketUser(socket, payload);
      if (!user) {
        return { code: 401, desc: 'authentication_required', updated: false };
      }

      const playerId = payload.playerId;
      if (typeof playerId !== 'number' || !Number.isSafeInteger(playerId) || playerId < 1) {
        return { code: 400, desc: 'invalid_player_id', updated: false };
      }

      if (playerId !== legacyUserIdForUser(user)) {
        return { code: 403, desc: 'player_id_mismatch', updated: false };
      }

      const gameId = text(payload.gameId, payload.game_id, payload.id);
      if (!gameId) {
        return { code: 400, desc: 'invalid_game_id', updated: false };
      }

      if (route === 'lobby.lobbyHandler.playerIn') {
        const result = await gameService.markPlayerInGame(gameId, user.id);
        if (result === 'not_found') {
          return { code: 404, desc: 'game_not_found', updated: false };
        }
        if (result === 'not_member') {
          return { code: 403, desc: 'game_membership_required', updated: false };
        }

        return responseOk({ updated: true });
      }

      const result = await gameService.reportPlayerOut(gameId, user.id);
      if (result === 'not_found') {
        return { code: 404, desc: 'game_not_found', updated: false };
      }

      return responseOk({ updated: result === 'updated' });
    }

    case 'lobby.lobbyHandler.queryGameById': {
      const game = await gameService.getGame(text(payload.gameId, payload.game_id, payload.id));
      return responseOk({
        game: game ? buildLegacyGameInfo(game, text(payload.gameVer, payload.game_ver)) : null,
        games: game ? [buildLegacyGameInfo(game, text(payload.gameVer, payload.game_ver))] : []
      });
    }

    case 'lobby.lobbyHandler.leaveGame': {
      const user = await getAuthenticatedSocketUser(socket, payload);
      if (!user) {
        return { code: 401, desc: 'authentication_required' };
      }

      const gameId = text(payload.gameId, payload.game_id, payload.id);
      if (!gameId) {
        return { code: 400, desc: 'invalid_game_id' };
      }

      try {
        await gameService.leaveGame(gameId, user.id);
      } catch (error: any) {
        if (error?.statusCode === 404) {
          return { code: 404, desc: 'game_not_found' };
        }
        throw error;
      }
      return responseOk();
    }

    case 'lobby.lobbyHandler.fastJoin': {
      const gameVersion = text(payload.matchVer, payload.match_ver);
      if (!gameVersion) return responseOk({ game: null });

      const games = await gameService.listGames({ game_ver: gameVersion });
      const game = games.find((candidate: any) =>
        candidate.current_players < candidate.max_players && !candidate.password
      );

      return responseOk({ game: game ? buildLegacyGameInfo(game) : null });
    }

    case 'lobby.lobbyHandler.enterGame': {
      const user = await getAuthenticatedSocketUser(socket, payload);
      if (!user) {
        return { code: 401, desc: 'authentication_required', updated: false };
      }

      const gameId = text(payload.gameId, payload.game_id, payload.id);
      if (!gameId) {
        return { code: 400, desc: 'invalid_game_id', updated: false };
      }

      const result = await gameService.startGameIfCreator(gameId, user.id);
      if (result === 'not_found') {
        return { code: 404, desc: 'game_not_found', updated: false };
      }
      if (result === 'forbidden') {
        return { code: 403, desc: 'forbidden', updated: false };
      }
      if (result === 'inactive') {
        return { code: 409, desc: 'game_not_waiting', updated: false };
      }

      return responseOk({ updated: result === 'updated' });
    }

    case 'connector.entryHandler.ping':
    case 'connector.entryHandler.pingV2':
    case 'connector.entryHandler.test':
      return responseOk();

    default:
      logger.debug('Pomelo route not implemented', {
        route,
        payloadKeys: Object.keys(payload)
      });
      return { code: 501, desc: 'route_not_implemented' };
  }
};

const processPacket = async (socket: PomeloSocket, type: number, body: Buffer) => {
  logger.info('Pomelo inbound packet', {
    type,
    length: body.length
  });

  if (type === PACKET_HANDSHAKE) {
    socket.pomeloHandshake = true;
    sendPacket(socket, PACKET_HANDSHAKE, Buffer.from(JSON.stringify({
      code: 200,
      sys: {
        heartbeat: 10,
        dict: {},
        protos: {}
      }
    }), 'utf8'));
    return;
  }

  if (type === PACKET_HANDSHAKE_ACK) return;

  if (type === PACKET_HEARTBEAT) {
    sendPacket(socket, PACKET_HEARTBEAT);
    return;
  }

  if (type !== PACKET_DATA) return;

  const message = parseMessage(body);
  logger.info('Pomelo request', {
    route: message.route,
    id: message.id,
    payloadKeys: Object.keys(message.payload)
  });

  if (message.type !== MESSAGE_REQUEST && message.type !== MESSAGE_NOTIFY) return;

  const result = await handleRoute(socket, message.route, message.payload);
  if (message.type === MESSAGE_REQUEST) {
    sendResponse(socket, message.id, result);
  }
};

const attachSocket = (socket: PomeloSocket) => {
  socket.pomeloBuffer = Buffer.alloc(0);

  socket.on('data', (chunk: Buffer) => {
    socket.pomeloBuffer = Buffer.concat([socket.pomeloBuffer || Buffer.alloc(0), chunk]);

    void (async () => {
      while ((socket.pomeloBuffer?.length || 0) >= 4) {
        const buffer = socket.pomeloBuffer as Buffer;
        const length = (buffer[1] << 16) | (buffer[2] << 8) | buffer[3];
        if (buffer.length < length + 4) return;

        const type = buffer[0];
        const body = buffer.subarray(4, length + 4);
        socket.pomeloBuffer = buffer.subarray(length + 4);

        try {
          await processPacket(socket, type, body);
        } catch (error: any) {
          logger.error('Pomelo packet failed', {
            error: error?.stack || error?.message || String(error)
          });
          if (type === PACKET_DATA) {
            // Keep the connection alive and let the client receive a normal
            // protocol error rather than silently timing out.
            try {
              const message = parseMessage(body);
              sendResponse(socket, message.id, { code: 500, desc: 'server_error' });
            } catch {
              socket.destroy();
            }
          }
        }
      }
    })();
  });

  socket.on('connect', () => logger.debug('Pomelo socket connected'));
  socket.on('close', () => {
    friendPresence.untrack(socket);
    logger.debug('Pomelo socket closed');
  });
  socket.on('error', (error) => logger.warn('Pomelo socket error', { error: error.message }));
};

export const startPomeloServer = () => {
  const server = net.createServer((socket) => {
    logger.info('Pomelo client connected', { address: socket.remoteAddress, port: socket.remotePort });
    attachSocket(socket as PomeloSocket);
  });

  server.on('error', (error) => logger.error('Pomelo server error', { error: error.message }));
  server.listen(pomeloPort, '0.0.0.0', () => {
    logger.info(`Pomelo compatibility server is running on port ${pomeloPort}`);
  });

  return server;
};

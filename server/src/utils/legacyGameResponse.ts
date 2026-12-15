import { isIPv4 } from 'node:net';

export const legacyGameId = (value: string): number => {
  const numeric = value.match(/\d+/g)?.join('');

  if (numeric) {
    const parsed = Number(numeric.slice(0, 9));
    if (parsed > 0) return parsed;
  }

  let hash = 2166136261;

  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  return ((hash >>> 0) % 999999999) + 1;
};

export const legacyPublicGameId = (game: any): number => {
  const persistedId = game?.legacy_game_id;
  if (Number.isSafeInteger(persistedId) && persistedId > 0) return persistedId;

  return legacyGameId(String(game?.game_id || game?.id || game?.name || '1'));
};

const formatDate = (value: any): string => {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
};

const numberOrDefault = (value: any, fallback: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const legacyMode = (value: any): number => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 1;
  const parsed = Number(value);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;

  return 1;
};

export const resolveRoomHost = (
  remoteAddress: string | undefined,
  roomHostOverride = process.env.GAME_ROOM_HOST,
  fallbackHost = process.env.GAME_SERVER_HOST || '127.0.0.1'
): string => {
  const configuredHost = roomHostOverride?.trim();
  if (configuredHost) return configuredHost;

  const peerAddress = (remoteAddress || '').trim().replace(/^::ffff:/i, '');
  return isIPv4(peerAddress) ? peerAddress : fallbackHost;
};

const legacyHost = (game: any): string => {
  const configuredHost = process.env.GAME_ROOM_HOST || process.env.GAME_SERVER_HOST || '127.0.0.1';
  const storedHost = String(game.ip || '').trim();

  // Seeded rows from the old service often contain loopback, which is only
  // reachable from inside the Docker container. Expose the LAN endpoint to
  // the Android client when the row still has that placeholder.
  if (!storedHost || storedHost === '127.0.0.1' || storedHost === 'localhost' || storedHost === '::1') {
    return configuredHost;
  }

  return storedHost;
};

const legacyPort = (game: any): number => numberOrDefault(game.port || process.env.GAME_ROOM_PORT, 19132);

const legacyGameVersion = (game: any, requestedGameVer = ''): string =>
  game.game_ver || game.gameVer || requestedGameVer || '';

const legacyLockedState = (game: any): number =>
  game.locked === 0 || game.locked === 1 ? game.locked : game.password ? 1 : 0;

const buildLegacyServerInfo = (game: any, requestedGameVer = '') => {
  const id = legacyPublicGameId(game);
  const creatorId = legacyGameId(String(game.creator?.uid || game.creator_id || game.creator?.id || '1'));
  const host = legacyHost(game);
  const port = legacyPort(game);

  return {
    id,
    boxId: creatorId,
    name: game.name || 'Minecraft Server',
    score: 0,
    maxPlayerCnt: numberOrDefault(game.max_players, 10),
    host,
    port,
    gameVer: legacyGameVersion(game, requestedGameVer),
    onlineTime: '',
    qq: '',
    authType: game.password ? 1 : 0,
    oneKeyJoin: 1,
    showIpPort: 1,
    autoActive: 1,
    author: game.creator?.nickname || '',
    contract: '',
    status: game.status === 'finished' ? 0 : 1,
    description: game.game_map || game.game_mode || '',
    updateAt: formatDate(game.created_at || game.updated_at),
    snapshots: [],
    tagIds: []
  };
};

export const buildLegacyGameInfo = (game: any, requestedGameVer = '') => {
  const id = legacyPublicGameId(game);
  const creatorId = legacyGameId(String(game.creator?.uid || game.creator_id || game.creator?.id || '1'));
  const host = legacyHost(game);
  const port = legacyPort(game);
  const mode = legacyMode(game.game_mode || game.gameMode);
  const playerCount = Number(game.current_players || game.cur_players || game.curPlayers);

  return {
    id,
    gameId: id,
    active: game.status !== 'finished',
    createdAt: formatDate(game.created_at || game.updated_at),
    creatorIcon: game.creator?.avatar_url || game.creator?.avatar || '',
    creatorId,
    creatorName: game.creator?.nickname || '',
    curPlayers: Number.isFinite(playerCount) && playerCount >= 0 ? playerCount : 0,
    description: game.game_map || game.game_mode || '',
    errcnt: Number.isSafeInteger(game.errcnt) && game.errcnt >= 0 ? game.errcnt : 0,
    gameMap: game.game_map || '',
    gameMode: mode,
    gameVer: legacyGameVersion(game, requestedGameVer),
    ip: host,
    like: 0,
    likeRank: '',
    locked: legacyLockedState(game),
    mapCodeName: '',
    mapSize: '',
    mapTypeName: '',
    matchVer: legacyGameVersion(game, requestedGameVer),
    maxPlayers: numberOrDefault(game.max_players, 10),
    name: game.name || 'Minecraft Server',
    newGameMode: mode > 8 ? 7 : mode,
    newGameModeV2: mode,
    nickName: game.creator?.nickname || '',
    password: game.password || '',
    ping: -1,
    port,
    reportedTimes: Number.isSafeInteger(game.reported_times) && game.reported_times >= 0
      ? String(game.reported_times)
      : '0',
    serverKey: String(game.game_id || id),
    showGameState: true,
    showTimeout: false,
    udpIp: game.udp_ip || host,
    udpPort: numberOrDefault(game.udp_port || port, port),
    ups: -1,
    vipIsExpire: true,
    vipLevel: 0
  };
};

export const buildLegacyGameListResponse = (games: any[], requestedGameVer = '') => ({
  code: 200,
  desc: 'success',
  auth: 1,
  servers: games.map((game) => buildLegacyServerInfo(game, requestedGameVer)),
  games: games.map((game) => buildLegacyGameInfo(game, requestedGameVer))
});

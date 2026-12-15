import { Request, Response } from 'express';
import { GameService } from '../services/gameService';
import { successResponse, errorResponse, asyncHandler } from '../utils/response';
import { buildLegacyGameListResponse } from '../utils/legacyGameResponse';
import { buildLegacyJoinRoomResponse } from '../utils/legacyJoinResponse';
import { buildLegacyOnlineResourcesResponse } from '../utils/legacyOnlineResources';

const gameService = new GameService();

export const getGameList = asyncHandler(async (req: Request, res: Response) => {
  const { gameMode, gameVer, appVerCode } = { ...req.query, ...req.body };

  const games = await gameService.listGames({
    game_mode: gameMode,
    game_ver: gameVer,
    app_ver_code: appVerCode
  });

  res.json(buildLegacyGameListResponse(games, gameVer));
});

export const getGameResources = asyncHandler(async (req: Request, res: Response) => {
  // The APK deserializes this legacy endpoint as TgMapResource, whose list
  // lives at result.ApiOnlineResources (not the generic response `data`).
  // No downloadable resource catalog is configured yet, so report an honest
  // empty catalog instead of returning unrelated room details.
  res.json(buildLegacyOnlineResourcesResponse());
});

export const setQueueUid = asyncHandler(async (req: Request, res: Response) => {
  const { clientId, uid } = req.body;

  res.json(successResponse({
    clientId,
    uid,
    queued: true,
    position: Math.floor(Math.random() * 100)
  }));
});

export const createGame = asyncHandler(async (req: Request, res: Response) => {
  const { name, game_mode, game_map, max_players, password } = req.body;

  if (!name) {
    return res.status(400).json(errorResponse('Game name is required', 400));
  }

  const game = await gameService.createGame({
    name,
    creator_id: req.user.id,
    game_mode,
    game_map,
    max_players,
    password
  });

  const joinedGame = await gameService.joinGame(game.game_id, req.user.id, 'host');

  res.json(successResponse(joinedGame));
});

export const joinGame = asyncHandler(async (req: Request, res: Response) => {
  const { gameId, password } = req.body;

  if (!gameId) {
    return res.status(400).json(errorResponse('Game ID is required', 400));
  }

  const game = await gameService.getGame(String(gameId));

  if (!game) {
    return res.json(buildLegacyJoinRoomResponse({ available: false, online: false, match: false }));
  }

  if (game.password && String(password || '') !== game.password) {
    return res.json(buildLegacyJoinRoomResponse({
      available: true,
      online: true,
      deny: true,
      match: false
    }));
  }

  if (!req.user) {
    return res.json(buildLegacyJoinRoomResponse({
      full: game.current_players >= game.max_players,
      available: game.status === 'waiting' || game.status === 'playing',
      online: true,
      match: true
    }));
  }

  const joinedGame = await gameService.joinGame(String(gameId), req.user.id, 'player');

  res.json(buildLegacyJoinRoomResponse({
    full: joinedGame.current_players >= joinedGame.max_players
  }));
});

export const leaveGame = asyncHandler(async (req: Request, res: Response) => {
  const { gameId } = req.body;

  if (!gameId) {
    return res.status(400).json(errorResponse('Game ID is required', 400));
  }

  const game = await gameService.leaveGame(gameId, req.user.id);

  res.json(successResponse(game));
});

export const updateGameStatus = asyncHandler(async (req: Request, res: Response) => {
  const { gameId, status } = req.body;

  if (!gameId || !status) {
    return res.status(400).json(errorResponse('Game ID and status are required', 400));
  }

  const game = await gameService.updateGameStatus(gameId, status);

  res.json(successResponse(game));
});

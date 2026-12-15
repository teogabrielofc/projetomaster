import { Request, Response } from 'express';
import { FriendService } from '../services/friendService';
import { successResponse, errorResponse, asyncHandler } from '../utils/response';
import {
  buildLegacyFriendActionResponse,
  buildLegacyFriendListResponse,
  buildLegacySearchFriendResponse
} from '../utils/legacyFriendResponse';

const friendService = new FriendService();

const normalizeFriendListType = (listType: unknown): 'all' | 'online' | 'pending' | 'received' => {
  const normalized = String(listType);
  const legacyTypes: Record<string, 'all' | 'online' | 'pending' | 'received'> = {
    '0': 'received',
    '1': 'online',
    '2': 'all',
    all: 'all',
    online: 'online',
    pending: 'pending',
    received: 'received'
  };

  return legacyTypes[normalized] || 'all';
};

export const getFriendList = asyncHandler(async (req: Request, res: Response) => {
  const { userId, listType = 'all' } = req.body;

  if (!req.user) {
    return res.status(401).json(errorResponse('Authentication required', 401));
  }

  const targetUserId = await friendService.resolveUserId(String(userId || req.user.id));
  if (targetUserId !== req.user.id) {
    return res.status(403).json(errorResponse('Cannot access another user friend list', 403));
  }

  const friends = await friendService.getFriendList(targetUserId, normalizeFriendListType(listType));

  res.json(buildLegacyFriendListResponse(friends));
});

export const searchFriends = asyncHandler(async (req: Request, res: Response) => {
  const { searchKey, start = 0, rows = 20 } = req.body;

  if (!searchKey) {
    return res.json(buildLegacySearchFriendResponse([], start));
  }

  if (!req.user) {
    return res.status(401).json(errorResponse('Authentication required', 401));
  }

  const users = await friendService.searchFriends(req.user.id, searchKey, start, rows);

  res.json(buildLegacySearchFriendResponse(users, start));
});

export const sendFriendApplication = asyncHandler(async (req: Request, res: Response) => {
  const { friendId } = req.body;

  if (!friendId || !req.user) {
    return res.status(401).json(errorResponse('Authentication required', 401));
  }

  const friendRequest = await friendService.sendFriendRequest(
    req.user.id,
    await friendService.resolveUserId(String(friendId))
  );

  res.json(buildLegacyFriendActionResponse());
});

export const acceptFriend = asyncHandler(async (req: Request, res: Response) => {
  const { friendId } = req.body;

  if (!friendId || !req.user) {
    return res.status(401).json(errorResponse('Authentication required', 401));
  }

  const friend = await friendService.acceptFriendRequest(
    req.user.id,
    await friendService.resolveUserId(String(friendId))
  );

  res.json(buildLegacyFriendActionResponse());
});

export const refuseFriend = asyncHandler(async (req: Request, res: Response) => {
  const { friendId } = req.body;

  if (!friendId || !req.user) {
    return res.status(401).json(errorResponse('Authentication required', 401));
  }

  const result = await friendService.refuseFriendRequest(
    req.user.id,
    await friendService.resolveUserId(String(friendId))
  );

  res.json(buildLegacyFriendActionResponse());
});

export const deleteFriend = asyncHandler(async (req: Request, res: Response) => {
  const { friendId } = req.body;

  if (!friendId || !req.user) {
    return res.status(401).json(errorResponse('Authentication required', 401));
  }

  const result = await friendService.deleteFriend(
    req.user.id,
    await friendService.resolveUserId(String(friendId))
  );

  res.json(buildLegacyFriendActionResponse());
});

export const getPersonInfo = asyncHandler(async (req: Request, res: Response) => {
  const { userId, ids } = req.body;
  const requestedUserId = userId || ids;

  if (!requestedUserId) {
    return res.json(buildLegacyFriendListResponse([]));
  }

  if (!req.user) {
    return res.status(401).json(errorResponse('Authentication required', 401));
  }

  const personInfo = await friendService.getPersonInfo(
    await friendService.resolveUserId(String(requestedUserId))
  );

  res.json(buildLegacyFriendListResponse([personInfo]));
});

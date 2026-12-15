import { PrismaClient } from '@prisma/client';
import { generateGameId } from '../utils/helpers';
import { AppError } from '../utils/response';
import { legacyGameId } from '../utils/legacyGameResponse';
import { legacyUserIdForUser } from '../utils/legacyBoxResponse';

const prisma = new PrismaClient();

const ALL_GAME_MODES = new Set(['', '0', '0_all', 'all']);

const normalizeFilterValue = (value: unknown) => {
  if (Array.isArray(value)) {
    return value[0];
  }

  return value;
};

export const buildGameListPagination = (filters: { offset?: unknown; size?: unknown }) => {
  const offset = Number(normalizeFilterValue(filters.offset));
  const requestedSize = Number(normalizeFilterValue(filters.size));

  return {
    skip: Number.isSafeInteger(offset) && offset >= 0 ? offset : 0,
    take: Number.isSafeInteger(requestedSize) && requestedSize > 0
      ? Math.min(requestedSize, 50)
      : 50
  };
};

export const buildGameListWhere = (filters: {
  game_mode?: unknown;
  game_ver?: unknown;
  keyword?: unknown;
  status?: unknown;
}) => {
  const where: any = {};
  const gameMode = normalizeFilterValue(filters.game_mode);
  const gameVersion = normalizeFilterValue(filters.game_ver);
  const keyword = normalizeFilterValue(filters.keyword);
  const status = normalizeFilterValue(filters.status);

  if (gameMode !== undefined && gameMode !== null) {
    const normalizedMode = String(gameMode).trim();

    if (!ALL_GAME_MODES.has(normalizedMode.toLowerCase())) {
      where.game_mode = normalizedMode;
    }
  }

  if (gameVersion !== undefined && gameVersion !== null && String(gameVersion).trim()) {
    where.game_ver = String(gameVersion).trim();
  }

  if (typeof keyword === 'string' && keyword.trim()) {
    where.name = {
      contains: keyword.trim(),
      mode: 'insensitive'
    };
  }

  if (status) {
    where.status = String(status);
  } else {
    where.status = { in: ['waiting', 'playing'] };
  }

  return where;
};

export class GameService {
  private readonly gameInclude = {
    creator: {
      select: {
        id: true,
        uid: true,
        nickname: true,
        avatar_url: true
      }
    },
    players: {
      include: {
        user: {
          select: {
            id: true,
            uid: true,
            nickname: true,
            avatar_url: true
          }
        }
      }
    }
  } as const;

  async getGameByIdentifier(identifier: string) {
    if (!/^\d+$/.test(identifier)) {
      return prisma.game.findUnique({
        where: { game_id: identifier },
        include: this.gameInclude
      });
    }

    const numericId = Number(identifier);
    if (!Number.isSafeInteger(numericId) || numericId <= 0 || numericId > 2_147_483_647) return null;

    const persisted = await prisma.game.findUnique({
      where: { legacy_game_id: numericId },
      include: this.gameInclude
    });
    if (persisted) return persisted;

    const legacyCandidates = await prisma.game.findMany({
      where: { legacy_game_id: null },
      select: { id: true, game_id: true, status: true }
    });
    const matches = legacyCandidates.filter((game) => legacyGameId(game.game_id) === numericId);

    // The APK's numeric ID is a lossy projection of game_id. Never guess which
    // room to mutate when old records collide on that projection.
    if (matches.length !== 1 || !['waiting', 'playing'].includes(matches[0].status)) return null;

    return prisma.game.findUnique({
      where: { id: matches[0].id },
      include: this.gameInclude
    });
  }

  async createGame(data: {
    name: string;
    creator_id: string;
    game_mode?: string;
    game_map?: string;
    game_ver?: string;
    max_players?: number;
    locked?: number;
    locked_player_ids?: number[];
    password?: string;
    ip?: string;
    port?: number;
    udp_ip?: string;
    udp_port?: number;
  }) {
    const gameId = generateGameId();

    return await prisma.game.create({
      data: {
        game_id: gameId,
        name: data.name,
        creator_id: data.creator_id,
        game_mode: data.game_mode,
        game_ver: data.game_ver,
        game_map: data.game_map,
        max_players: data.max_players || 10,
        current_players: 0,
        locked: data.locked ?? 0,
        locked_player_ids: data.locked_player_ids ?? [],
        password: data.password,
        ip: data.ip || '127.0.0.1',
        port: data.port || 19132,
        udp_ip: data.udp_ip || '127.0.0.1',
        udp_port: data.udp_port || 19132,
        status: 'waiting'
      }
    });
  }

  async getGame(gameId: string) {
    return this.getGameByIdentifier(gameId);
  }

  async listGames(filters: {
    game_mode?: string;
    game_ver?: string;
    keyword?: string;
    app_ver_code?: string;
    status?: string;
    offset?: unknown;
    size?: unknown;
  }) {
    const where = buildGameListWhere(filters);
    const pagination = buildGameListPagination(filters);

    return await prisma.game.findMany({
      where,
      include: {
        creator: {
          select: {
            id: true,
            uid: true,
            nickname: true,
            avatar_url: true
          }
        }
      },
      orderBy: {
        created_at: 'desc'
      },
      ...pagination
    });
  }

  async listGamesByCreatorIds(legacyCreatorIds: number[]) {
    const requestedIds = new Set(legacyCreatorIds);
    if (!requestedIds.size) return [];

    // The APK sends the numeric creatorId produced by the legacy serializer,
    // while this database stores the source UID. Resolve with the exact same
    // mapping before querying the indexed game.creator_id relation.
    const users = await prisma.user.findMany({
      select: { id: true, uid: true }
    });
    const creatorUserIds = users
      .filter((user) => requestedIds.has(legacyGameId(user.uid)))
      .map((user) => user.id);

    if (!creatorUserIds.length) return [];

    return await prisma.game.findMany({
      where: {
        creator_id: { in: creatorUserIds },
        status: { in: ['waiting', 'playing'] }
      },
      include: this.gameInclude,
      orderBy: { created_at: 'desc' }
    });
  }

  async updateGameStatus(gameId: string, status: 'waiting' | 'playing' | 'finished') {
    const game = await this.getGameByIdentifier(gameId);

    if (!game) {
      throw new AppError('Game not found', 404, 404);
    }

    return await prisma.game.update({
      where: { id: game.id },
      data: { status },
      include: this.gameInclude
    });
  }

  async joinGame(gameId: string, userId: string, role: string = 'player') {
    const gameReference = await this.getGameByIdentifier(gameId);

    if (!gameReference) {
      throw new AppError('Game not found', 404, 404);
    }

    return prisma.$transaction(async transaction => {
      const lockedGames = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "games" WHERE "id" = ${gameReference.id} FOR UPDATE
      `;
      if (lockedGames.length === 0) {
        throw new AppError('Game not found', 404, 404);
      }

      const game = await transaction.game.findUnique({
        where: { id: gameReference.id },
        select: {
          id: true,
          creator_id: true,
          current_players: true,
          max_players: true,
          status: true,
          locked: true,
          locked_player_ids: true
        }
      });
      if (!game) {
        throw new AppError('Game not found', 404, 404);
      }

      if (game.status !== 'waiting' && game.status !== 'playing') {
        throw new AppError('Game has already started', 400, 400);
      }

      const user = await transaction.user.findUnique({
        where: { id: userId },
        select: { uid: true }
      });
      if (!user) {
        throw new AppError('User not found', 404, 404);
      }

      const denied = await transaction.gameDeniedPlayer.findFirst({
        where: { game_id: game.id, player_id: legacyUserIdForUser(user) },
        select: { id: true }
      });
      if (denied) {
        throw new AppError('Player is denied from this game', 403, 403);
      }

      const existingPlayer = await transaction.gamePlayer.findFirst({
        where: { game_id: game.id, user_id: userId }
      });
      if (existingPlayer) {
        const existingGame = await transaction.game.findUnique({
          where: { id: game.id },
          include: this.gameInclude
        });
        if (!existingGame) {
          throw new AppError('Game not found', 404, 404);
        }
        return existingGame;
      }

      const legacyPlayerId = legacyUserIdForUser(user);
      if (game.locked === 1
        && game.creator_id !== userId
        && !game.locked_player_ids.includes(legacyPlayerId)) {
        throw new AppError('Game is locked', 403, 403);
      }

      if (game.current_players >= game.max_players) {
        throw new AppError('Game is full', 400, 400);
      }

      await transaction.gamePlayer.create({
        data: {
          game_id: game.id,
          user_id: userId,
          role,
          state: 'joined'
        }
      });

      return transaction.game.update({
        where: { id: game.id },
        data: { current_players: { increment: 1 } },
        include: this.gameInclude
      });
    });
  }

  async leaveGame(gameId: string, userId: string) {
    const game = await this.getGameByIdentifier(gameId);

    if (!game) {
      throw new AppError('Game not found', 404, 404);
    }

    const player = await prisma.gamePlayer.findFirst({
      where: {
        game_id: game.id,
        user_id: userId
      }
    });

    if (player) {
      await prisma.gamePlayer.delete({
        where: { id: player.id }
      });

      await prisma.game.update({
        where: { id: game.id },
        data: { current_players: { decrement: 1 } }
      });
    }

    return game;
  }

  async markPlayerInGame(gameId: string, userId: string) {
    const game = await this.getGameByIdentifier(gameId);

    if (!game) {
      return 'not_found' as const;
    }

    const result = await prisma.gamePlayer.updateMany({
      where: {
        game_id: game.id,
        user_id: userId
      },
      data: { state: 'in_game' }
    });

    return result.count > 0 ? 'updated' as const : 'not_member' as const;
  }

  async reportPlayerOut(gameId: string, userId: string) {
    const game = await this.getGameByIdentifier(gameId);

    if (!game) {
      return 'not_found' as const;
    }

    return prisma.$transaction(async transaction => {
      const removed = await transaction.gamePlayer.deleteMany({
        where: {
          game_id: game.id,
          user_id: userId
        }
      });

      if (removed.count === 0) {
        return 'unchanged' as const;
      }

      await transaction.game.updateMany({
        where: {
          id: game.id,
          current_players: { gt: 0 }
        },
        data: { current_players: { decrement: 1 } }
      });

      return 'updated' as const;
    });
  }

  async updateGame(gameId: string, data: {
    name?: string;
    game_mode?: string;
    game_map?: string;
    max_players?: number;
    status?: string;
    ip?: string;
    port?: number;
    udp_ip?: string;
    udp_port?: number;
  }) {
    return await prisma.game.update({
      where: { game_id: gameId },
      data
    });
  }

  async startGameIfCreator(gameId: string, creatorId: string) {
    const game = await this.getGameByIdentifier(gameId);

    if (!game) {
      return 'not_found' as const;
    }
    if (game.creator_id !== creatorId) {
      return 'forbidden' as const;
    }
    if (game.status === 'playing') {
      return 'unchanged' as const;
    }
    if (game.status !== 'waiting') {
      return 'inactive' as const;
    }

    const result = await prisma.game.updateMany({
      where: {
        id: game.id,
        creator_id: creatorId,
        status: 'waiting'
      },
      data: { status: 'playing' }
    });

    if (result.count > 0) {
      return 'updated' as const;
    }

    const latest = await prisma.game.findUnique({
      where: { id: game.id },
      select: { status: true }
    });

    return latest?.status === 'playing' ? 'unchanged' as const : 'inactive' as const;
  }

  async deleteGame(gameId: string) {
    return await prisma.game.delete({
      where: { game_id: gameId }
    });
  }

  async deleteGameIfCreator(identifier: string, creatorId: string) {
    const game = await this.getGameByIdentifier(identifier);

    if (!game) {
      return false;
    }

    const result = await prisma.game.deleteMany({
      where: {
        id: game.id,
        creator_id: creatorId
      }
    });

    return result.count === 1;
  }

  async updatePlayerCountIfCreator(identifier: string, creatorId: string, playerCount: number) {
    const game = await this.getGameByIdentifier(identifier);

    if (!game) {
      return 'not_found' as const;
    }

    if (game.creator_id !== creatorId) {
      return 'forbidden' as const;
    }

    if (playerCount > game.max_players) {
      return 'capacity_exceeded' as const;
    }

    const result = await prisma.game.updateMany({
      where: {
        id: game.id,
        creator_id: creatorId,
        max_players: { gte: playerCount }
      },
      data: { current_players: playerCount }
    });

    if (result.count === 1) {
      return 'updated' as const;
    }

    const current = await prisma.game.findUnique({
      where: { id: game.id },
      select: { creator_id: true, max_players: true }
    });

    if (!current) {
      return 'not_found' as const;
    }
    if (current.creator_id !== creatorId) {
      return 'forbidden' as const;
    }
    return 'capacity_exceeded' as const;
  }

  async updateGameLockIfCreator(
    identifier: string,
    creatorId: string,
    locked: 0 | 1,
    requestedPlayerIds: number[]
  ) {
    const gameReference = await this.getGameByIdentifier(identifier);

    if (!gameReference) {
      return 'not_found' as const;
    }

    return prisma.$transaction(async transaction => {
      const lockedGames = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "games" WHERE "id" = ${gameReference.id} FOR UPDATE
      `;
      if (lockedGames.length === 0) {
        return 'not_found' as const;
      }

      const game = await transaction.game.findUnique({
        where: { id: gameReference.id },
        include: this.gameInclude
      });
      if (!game) {
        return 'not_found' as const;
      }
      if (game.creator_id !== creatorId) {
        return 'forbidden' as const;
      }

      const currentPlayerIds = new Set(game.players.map((player) => legacyUserIdForUser(player.user)));
      const allowedPlayerIds = locked === 1
        ? [...new Set(requestedPlayerIds.filter((playerId) => currentPlayerIds.has(playerId)))]
        : [];

      await transaction.game.update({
        where: { id: game.id },
        data: {
          locked,
          locked_player_ids: allowedPlayerIds
        }
      });

      return 'updated' as const;
    });
  }

  async updateGameErrorCountIfCreator(identifier: string, creatorId: string, errorCount: number) {
    const game = await this.getGameByIdentifier(identifier);

    if (!game) {
      return 'not_found' as const;
    }

    if (game.creator_id !== creatorId) {
      return 'forbidden' as const;
    }

    const result = await prisma.game.updateMany({
      where: {
        id: game.id,
        creator_id: creatorId
      },
      data: { errcnt: errorCount }
    });

    if (result.count === 1) {
      return 'updated' as const;
    }

    return await prisma.game.findUnique({ where: { id: game.id }, select: { id: true } })
      ? 'forbidden' as const
      : 'not_found' as const;
  }

  async setGamePlayerDenied(identifier: string, creatorId: string, playerId: number, denied: boolean) {
    const game = await this.getGameByIdentifier(identifier);

    if (!game) {
      return 'not_found' as const;
    }

    return prisma.$transaction(async transaction => {
      const lockedGames = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "games" WHERE "id" = ${game.id} FOR UPDATE
      `;
      if (lockedGames.length === 0) {
        return 'not_found' as const;
      }

      const currentGame = await transaction.game.findUnique({
        where: { id: game.id },
        select: { creator_id: true }
      });
      if (!currentGame) {
        return 'not_found' as const;
      }
      if (currentGame.creator_id !== creatorId) {
        return 'forbidden' as const;
      }

      let changed = 0;
      if (denied) {
        const result = await transaction.gameDeniedPlayer.createMany({
          data: [{ game_id: game.id, player_id: playerId }],
          skipDuplicates: true
        });
        changed += result.count;
      } else {
        const result = await transaction.gameDeniedPlayer.deleteMany({
          where: { game_id: game.id, player_id: playerId }
        });
        changed += result.count;
      }

      if (denied) {
        const currentPlayers = await transaction.gamePlayer.findMany({
          where: { game_id: game.id },
          select: { user_id: true, user: { select: { uid: true } } }
        });
        const targetUserIds = currentPlayers
          .filter(player => legacyUserIdForUser(player.user) === playerId)
          .map(player => player.user_id);

        if (targetUserIds.length === 0) {
          return changed > 0 ? 'updated' as const : 'unchanged' as const;
        }

        const removed = await transaction.gamePlayer.deleteMany({
          where: { game_id: game.id, user_id: { in: targetUserIds } }
        });

        if (removed.count > 0) {
          const decremented = await transaction.game.updateMany({
            where: { id: game.id, current_players: { gte: removed.count } },
            data: { current_players: { decrement: removed.count } }
          });

          if (decremented.count === 0) {
            await transaction.game.updateMany({
              where: { id: game.id, current_players: { lt: removed.count } },
              data: { current_players: 0 }
            });
          }
          changed += removed.count;
        }
      }

      return changed > 0 ? 'updated' as const : 'unchanged' as const;
    });
  }

  async isPlayerDenied(gameId: string, playerId: number) {
    return Boolean(await prisma.gameDeniedPlayer.findFirst({
      where: { game_id: gameId, player_id: playerId },
      select: { id: true }
    }));
  }

  async reportHostDisconnect(identifier: string, reporterId: string) {
    const game = await this.getGameByIdentifier(identifier);
    if (!game) {
      return 'not_found' as const;
    }

    return prisma.$transaction(async transaction => {
      const lockedGames = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "games" WHERE "id" = ${game.id} FOR UPDATE
      `;
      if (lockedGames.length === 0) {
        return 'not_found' as const;
      }

      const report = await transaction.gameHostReport.createMany({
        data: [{ game_id: game.id, user_id: reporterId }],
        skipDuplicates: true
      });
      if (report.count === 0) {
        return 'unchanged' as const;
      }

      await transaction.game.update({
        where: { id: game.id },
        data: { reported_times: { increment: 1 } }
      });

      return 'updated' as const;
    });
  }

  async getGamesByCreator(creatorId: string) {
    return await prisma.game.findMany({
      where: { creator_id: creatorId },
      orderBy: {
        created_at: 'desc'
      }
    });
  }

  async getGameResources(gameId: string) {
    const game = await this.getGameByIdentifier(gameId);

    if (!game) {
      throw new AppError('Game not found', 404, 404);
    }

    return {
      game_id: game.game_id,
      name: game.name,
      game_mode: game.game_mode,
      game_map: game.game_map,
      max_players: game.max_players,
      current_players: game.current_players,
      status: game.status,
      creator: game.creator,
      server: {
        ip: game.ip,
        port: game.port,
        udp_ip: game.udp_ip,
        udp_port: game.udp_port
      }
    };
  }
}

import { PrismaClient } from '@prisma/client';
import { AppError } from '../utils/response';
import { GameService } from './gameService';
import { legacyCommentId } from '../utils/legacyCommentResponse';

const prisma = new PrismaClient();
const gameService = new GameService();

export class CommentService {
  async resolveLegacyGameId(userId?: string, create = false): Promise<string | null> {
    const existing = await prisma.game.findUnique({
      where: { game_id: 'LEGACY_COMMENTS' }
    });

    if (existing) return existing.id;
    if (!create || !userId) return null;

    const created = await prisma.game.create({
      data: {
        game_id: 'LEGACY_COMMENTS',
        name: 'Multiplayer Master Comments',
        creator_id: userId,
        max_players: 1,
        current_players: 0,
        status: 'waiting'
      }
    });

    return created.id;
  }

  async resolveGameId(identifier: string): Promise<string> {
    const game = await gameService.getGameByIdentifier(identifier);

    if (!game) {
      throw new AppError('Game not found', 404, 404);
    }

    return game.id;
  }

  async getCommentsForGame(gameId: string, index: number = 0, pageSize: number = 20) {
    const skip = index <= 0 ? 0 : index - 1;

    const [comments, total] = await Promise.all([
      prisma.comment.findMany({
        where: { game_id: gameId },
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
          replies: {
            include: {
              user: {
                select: {
                  id: true,
                  uid: true,
                  nickname: true,
                  avatar_url: true
                }
              }
            },
            orderBy: {
              created_at: 'asc'
            }
          }
        },
        orderBy: {
          created_at: 'desc'
        },
        skip,
        take: pageSize
      }),
      prisma.comment.count({
        where: { game_id: gameId }
      })
    ]);

    return {
      comments,
      total,
      page: Math.floor(skip / pageSize) + 1,
      index,
      pageSize
    };
  }

  async getCommentDetail(commentId: string, index: number = 0, pageSize: number = 5) {
    const skip = index <= 0 ? 0 : index - 1;
    const take = Math.max(0, pageSize - skip);
    const comment = await prisma.comment.findFirst({
      where: await this.resolveCommentWhere(commentId),
      include: {
        user: {
          select: {
            id: true,
            uid: true,
            nickname: true,
            avatar_url: true
          }
        },
        replies: {
          skip,
          take,
          include: {
            user: {
              select: {
                id: true,
                uid: true,
                nickname: true,
                avatar_url: true
              }
            }
          },
          orderBy: {
            created_at: 'asc'
          }
        }
      }
    });

    if (!comment) {
      throw new AppError('Comment not found', 404, 404);
    }

    return comment;
  }

  async resolveCommentId(identifier: string): Promise<string> {
    const comment = await prisma.comment.findUnique({ where: { id: identifier } });
    if (comment) return comment.id;

    const numericId = Number(identifier);
    if (Number.isFinite(numericId) && numericId > 0) {
      const candidates = await prisma.comment.findMany({
        select: { id: true },
        orderBy: { created_at: 'desc' },
        take: 1000
      });
      const legacy = candidates.find((item) => legacyCommentId(item.id) === Math.floor(numericId));
      if (legacy) return legacy.id;
    }

    throw new AppError('Comment not found', 404, 404);
  }

  private async resolveCommentWhere(identifier: string): Promise<{ id: string }> {
    return { id: await this.resolveCommentId(identifier) };
  }

  async createComment(userId: string, gameId: string, content: string) {
    if (!content || content.trim().length === 0) {
      throw new AppError('Comment content cannot be empty', 400, 400);
    }

    if (content.length > 500) {
      throw new AppError('Comment content too long', 400, 400);
    }

    return await prisma.comment.create({
      data: {
        user_id: userId,
        game_id: gameId,
        content: content.trim(),
        likes: 0
      },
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
    });
  }

  async createReply(userId: string, commentId: string, content: string) {
    if (!content || content.trim().length === 0) {
      throw new AppError('Reply content cannot be empty', 400, 400);
    }

    if (content.length > 500) {
      throw new AppError('Reply content too long', 400, 400);
    }

    const internalCommentId = await this.resolveCommentId(commentId);
    const comment = await prisma.comment.findUnique({
      where: { id: internalCommentId }
    });

    if (!comment) {
      throw new AppError('Comment not found', 404, 404);
    }

    return await prisma.commentReply.create({
      data: {
        comment_id: internalCommentId,
        user_id: userId,
        content: content.trim()
      },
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
    });
  }

  async likeComment(commentId: string) {
    const comment = await prisma.comment.findUnique({
      where: { id: commentId }
    });

    if (!comment) {
      throw new AppError('Comment not found', 404, 404);
    }

    return await prisma.comment.update({
      where: { id: commentId },
      data: { likes: comment.likes + 1 }
    });
  }

  async deleteComment(commentId: string, userId: string) {
    const comment = await prisma.comment.findUnique({
      where: { id: commentId }
    });

    if (!comment) {
      throw new AppError('Comment not found', 404, 404);
    }

    if (comment.user_id !== userId) {
      throw new AppError('Not authorized to delete this comment', 403, 403);
    }

    await prisma.commentReply.deleteMany({
      where: { comment_id: commentId }
    });

    await prisma.comment.delete({
      where: { id: commentId }
    });

    return { message: 'Comment deleted' };
  }

  async deleteReply(replyId: string, userId: string) {
    const reply = await prisma.commentReply.findUnique({
      where: { id: replyId }
    });

    if (!reply) {
      throw new AppError('Reply not found', 404, 404);
    }

    if (reply.user_id !== userId) {
      throw new AppError('Not authorized to delete this reply', 403, 403);
    }

    await prisma.commentReply.delete({
      where: { id: replyId }
    });

    return { message: 'Reply deleted' };
  }

  async getCommentsByUser(userId: string, page: number = 1, pageSize: number = 20) {
    const skip = (page - 1) * pageSize;

    return await prisma.comment.findMany({
      where: { user_id: userId },
      include: {
        game: true,
        replies: true
      },
      orderBy: {
        created_at: 'desc'
      },
      skip,
      take: pageSize
    });
  }
}

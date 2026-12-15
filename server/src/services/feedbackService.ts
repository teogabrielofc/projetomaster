import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

export class FeedbackService {
  async createFeedback(userId: string, data: {
    app_type?: string;
    feedback_type?: string;
    box_id?: string;
    nickname?: string;
    content: string;
    game_version?: string;
    product_version?: string;
    android_version?: string;
    device_name?: string;
    email?: string;
    country?: string;
    language?: string;
    network?: string;
    imei?: string;
    ip?: string;
  }) {
    if (!data.content || data.content.trim().length === 0) {
      throw new Error('Feedback content is required');
    }

    return await prisma.feedback.create({
      data: {
        user_id: userId,
        app_type: data.app_type,
        feedback_type: data.feedback_type,
        box_id: data.box_id,
        nickname: data.nickname,
        content: data.content,
        game_version: data.game_version,
        product_version: data.product_version,
        android_version: data.android_version,
        device_name: data.device_name,
        email: data.email,
        country: data.country,
        language: data.language,
        network: data.network,
        imei: data.imei,
        ip: data.ip
      }
    });
  }

  async getFeedbackById(feedbackId: string) {
    return await prisma.feedback.findUnique({
      where: { id: feedbackId },
      include: {
        user: {
          select: {
            id: true,
            uid: true,
            nickname: true,
            email: true
          }
        }
      }
    });
  }

  async getFeedbacksByUser(userId: string, page: number = 1, pageSize: number = 20) {
    const skip = (page - 1) * pageSize;

    return await prisma.feedback.findMany({
      where: { user_id: userId },
      orderBy: {
        created_at: 'desc'
      },
      skip,
      take: pageSize
    });
  }

  async getAllFeedbacks(page: number = 1, pageSize: number = 20, filters?: {
    feedback_type?: string;
    app_type?: string;
  }) {
    const skip = (page - 1) * pageSize;
    const where: any = {};

    if (filters?.feedback_type) {
      where.feedback_type = filters.feedback_type;
    }

    if (filters?.app_type) {
      where.app_type = filters.app_type;
    }

    return await prisma.feedback.findMany({
      where,
      include: {
        user: {
          select: {
            id: true,
            uid: true,
            nickname: true
          }
        }
      },
      orderBy: {
        created_at: 'desc'
      },
      skip,
      take: pageSize
    });
  }
}
